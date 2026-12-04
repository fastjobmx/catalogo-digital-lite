import { Hono } from 'hono'
import type { Env } from '../index'
import { adminAuth, requireCapability, requireRole } from '../middleware/auth'
import { createAdminToken, validateCredentials, getJwtSecret, isAuthConfigurationReady, isSuperadminEmail, verifyPasswordHash } from '../services/auth'
import { createCatalogCategory, createCatalogProduct, deactivateCatalogCategory, planProductVariantSync, productLimit, setProductArchived, updateCatalogCategory, updateCatalogProduct, updateStoreConfiguration, updateStoreTemplate, updateVariantStocksById, type AuditContext, type ProductVariantEdit, type VariantSyncPlan } from '../services/business'
import { normalizeStoreBody } from '../lib/storeMap'
import { findForeignAssetUrl } from '../lib/assets'
import { TEMPLATE_KEYS } from '../services/templates'
import { clearAdminLoginFailures, isAdminLoginBlocked, recordAdminLoginFailure } from '../services/loginRateLimit'
import { INVITABLE_ROLES, listUserMemberships, ROLE_LABELS, type StoreRole } from '../tenancy/access'
import { PRIMARY_STORE_ID } from '../tenancy/stores'
import { createAccessToken, ensureUser, findUserByEmail, normalizeEmail, storeAllowsTeam, TEAM_PLAN_MESSAGE, upsertMembership } from '../services/platformUsers'
import { getStoreAiUsage } from '../ai/usage'
import { storeConsumption } from '../services/aiMessageAdmin'
import { studioModel } from '../ai/imageStudio'
import { AccessError, listStoreMembers, requestEmailVerification, resendInvitation, resetMemberPassword, sendInvitation, setMemberAccess } from '../services/userAccess'
import { roleAllows } from '../tenancy/access'
import { AiCatalogError, photoToProduct, readCatalogPage, studioEdit } from '../services/aiCatalog'
import { ImportError, applyImportBatch, createImportJob, finishImportJob, listImportJobs, previewImport } from '../services/catalogImport'
import { aiOverview } from '../ai/aiOverview'
import { BoldError, boldSettingsView, getGateway, lastWebhookHit, saveBoldSettings } from '../services/bold'
import { connectOwnKey, declareOwnKeyTier, disconnectOwnKey, OwnKeyError, ownKeyStatus, revalidateOwnKey, setBuyerDataPolicy, updateOwnKeyUses } from '../ai/ownKey'
import { CreditError, createCreditRequest, creditSummary, listCreditCosts, listCreditMovements, listCreditRequests } from '../ai/credits'
import { getTelegramBatchPhoto, getTelegramBatchReview, listTelegramBatches, updateTelegramBatchReviewItem } from '../services/telegramProductBatches'
import type { Context } from 'hono'
import { getTrialStatus, requestPlan, TrialFlowError } from '../services/freeTrial'
import { createPlanCheckout, planPaymentStatus, platformBoldPublic } from '../services/planPayments'
import { safeReturnUrl } from './payments'
import { launchChecklist } from '../services/launchChecklist'

const app = new Hono<Env>()

function auditContext(c: Context<Env>): AuditContext {
 return { actor: c.get('adminEmail') || 'unknown', source: 'admin', storeId: c.get('storeId')! }
}

// POST /api/admin/login - Autenticación con JWT real (superadmin o usuario de tienda)
app.post('/login', async (c) => {
 if (!isAuthConfigurationReady(c.env)) {
 return c.json({ error: 'Authentication service is not configured' }, 503)
 }

 const body = await c.req.json().catch(() => null)
 const email = typeof body?.email === 'string' ? body.email : undefined
 const password = typeof body?.password === 'string' ? body.password : undefined

 if (!email || !password || email.length > 320 || password.length > 1024) {
 return c.json({ error: 'Email and password required' }, 400)
 }

 const clientIp = c.req.header('CF-Connecting-IP') || 'unknown'
 if (await isAdminLoginBlocked(c.env.DB, clientIp, email)) {
 return c.json({ error: 'Too many failed login attempts. Try again later.' }, 429, { 'Retry-After': '900' })
 }

 const secret = getJwtSecret(c.env)
 if (!secret) return c.json({ error: 'Authentication service is not configured' }, 503)

 // The platform superadmin is validated only against Worker secrets.
 if (isSuperadminEmail(email, c.env)) {
  const isValid = await validateCredentials(email, password, c.env)
  if (!isValid) {
   await recordAdminLoginFailure(c.env.DB, clientIp, email)
   return c.json({ error: 'Invalid credentials' }, 401)
  }
  await clearAdminLoginFailures(c.env.DB, clientIp, email)
  const token = await createAdminToken(email, secret, { sa: true })
  await c.env.DB.prepare(
   `INSERT INTO audit_log (action, entity_type, entity_id, payload, performed_by, source, store_id)
    VALUES ('admin_login', 'admin', ?, '{}', ?, 'api', NULL)`
  ).bind(email, email).run()
  const stores = await c.env.DB.prepare(`SELECT id AS storeId, slug, name, status FROM stores WHERE status <> 'cancelled' ORDER BY id`).all()
  return c.json({
   token, email, role: 'superadmin',
   stores: (stores.results || []).map((store) => ({ ...store, role: 'superadmin' })),
   expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  })
 }

 const user = await findUserByEmail(c.env.DB, email)
 const isValid = Boolean(user && user.status === 'active' && user.password_hash && await verifyPasswordHash(password, user.password_hash))
 if (!user || !isValid) {
  await recordAdminLoginFailure(c.env.DB, clientIp, email)
  return c.json({ error: 'Invalid credentials' }, 401)
 }
 await clearAdminLoginFailures(c.env.DB, clientIp, email)
 const memberships = await listUserMemberships(c.env.DB, user.id)
 if (!memberships.length) return c.json({ error: 'Your account has no active store' }, 403)
 const token = await createAdminToken(user.email, secret, { sub: String(user.id) })
 await c.env.DB.batch([
  c.env.DB.prepare("UPDATE platform_users SET last_login_at = datetime('now') WHERE id = ?").bind(user.id),
  ...memberships.map((membership) => c.env.DB.prepare(
   `INSERT INTO audit_log (action, entity_type, entity_id, payload, performed_by, source, store_id) VALUES ('admin_login', 'user', ?, '{}', ?, 'api', ?)`,
  ).bind(String(user.id), user.email, membership.storeId)),
 ])
 return c.json({
  token, email: user.email, role: 'user', stores: memberships,
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
 })
})

// GET /api/admin/session - Identidad, tienda activa y rol efectivo
app.get('/session', adminAuth, async (c) => {
 const principal = c.get('principal')!
 const store = c.get('store')!
 const stores = principal.kind === 'superadmin'
  ? ((await c.env.DB.prepare(`SELECT id AS storeId, slug, name, status FROM stores WHERE status <> 'cancelled' ORDER BY id`).all()).results || []).map((s) => ({ ...s, role: 'superadmin' }))
  : await listUserMemberships(c.env.DB, principal.userId)
 return c.json({
  email: principal.email,
  kind: principal.kind,
  role: c.get('role'),
  roleLabel: ROLE_LABELS[c.get('role')!],
  store: { id: store.id, slug: store.slug, name: store.name, status: store.status, planCode: store.plan_code, isPrimary: store.id === PRIMARY_STORE_ID },
  stores,
 })
})

// GET /api/admin/stats - Resumen para dashboard (protegido)
app.get('/stats', adminAuth, async (c) => {
 const db = c.env.DB
 const storeId = c.get('storeId')!

 const [productsResult, categoriesResult, variantsResult, ordersResult] = await Promise.all([
 db.prepare('SELECT COUNT(*) as count FROM products WHERE store_id = ? AND is_active = 1 AND is_archived = 0').bind(storeId).first(),
 db.prepare('SELECT COUNT(*) as count FROM categories WHERE store_id = ? AND is_active = 1').bind(storeId).first(),
 db.prepare('SELECT SUM(v.stock) as total FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.store_id = ? AND v.is_active = 1').bind(storeId).first(),
 db.prepare("SELECT COUNT(*) as count FROM orders WHERE store_id = ? AND date(created_at) = date('now')").bind(storeId).first(),
 ])

 return c.json({
 products: (productsResult as any)?.count ?? 0,
 categories: (categoriesResult as any)?.count ?? 0,
 totalStock: (variantsResult as any)?.total ?? 0,
 ordersToday: (ordersResult as any)?.count ?? 0,
 })
})

// PUT /api/admin/store - Actualizar configuración de la tienda (protegido)
app.put('/store', adminAuth, requireRole('admin'), async (c) => {
 const body = await c.req.json().catch(() => null)
 if (!body) {
 return c.json({ error: 'Invalid JSON body' }, 400)
 }

 const normalized = normalizeStoreBody(body as Record<string, unknown>)
 const foreign = findForeignAssetUrl(normalized, c.get('storeId')!)
 if (foreign) return c.json({ error: 'An image belongs to another store', code: 'ASSET_NOT_OWNED' }, 400)
 const { template, ...configuration } = normalized
 if (template !== undefined && (typeof template !== 'string' || !(TEMPLATE_KEYS as readonly string[]).includes(template))) return c.json({ error: 'Invalid store template' }, 400)
 const updatedConfig = await updateStoreConfiguration(c.env.DB, configuration, auditContext(c))
 let updatedTemplate = 0
 if (typeof template === 'string') {
  try { updatedTemplate = await updateStoreTemplate(c.env.DB, template, auditContext(c)) }
  catch (error) {
   if (error instanceof Error && error.message === 'INVALID_STORE_TEMPLATE') return c.json({ error: 'Invalid store template' }, 400)
   throw error
  }
 }
 const updated = updatedConfig + updatedTemplate
 if (updated === 0) {
 return c.json({ error: 'No valid fields to update' }, 400)
 }
 return c.json({ success: true, updated })
})

// ============================================
// Telegram Linking (Onboarding)
// ============================================

// POST /api/admin/telegram/link-code - Generar código de vinculación temporal
app.post('/telegram/link-code', adminAuth, async (c) => {
 const db = c.env.DB
 const principal = c.get('principal')!
 const storeId = c.get('storeId')!
 const adminEmail = c.get('adminEmail') || 'unknown'

 if (principal.kind === 'user') {
  const code = await createAccessToken(db, { userId: principal.userId, storeId, purpose: 'telegram_link', ttlSeconds: 24 * 60 * 60, createdBy: adminEmail })
  await db.prepare(
   `INSERT INTO audit_log (action, entity_type, entity_id, payload, performed_by, source, store_id)
    VALUES ('telegram_link_code_generated', 'user', ?, '{}', ?, 'admin', ?)`
  ).bind(String(principal.userId), adminEmail, storeId).run()
  const username = c.env.TELEGRAM_BOT_USERNAME?.replace(/^@/, '')
  return c.json({
   code,
   expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
   expiresInMinutes: 24 * 60,
   deepLink: username ? `https://t.me/${username}?start=link_${code.replaceAll('-', '')}` : null,
   instructions: `Envía este comando a tu asistente de Telegram:\n/link ${code}`,
  })
 }

 if (storeId !== PRIMARY_STORE_ID) {
  return c.json({ error: 'The store owner must generate the Telegram code from their own account', code: 'OWNER_ACCOUNT_REQUIRED' }, 400)
 }

 // Legacy single-owner link for the primary store (kept for SneakerHub).
 const code = crypto.randomUUID().replaceAll('-', '')
 const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

 await db.prepare(
 `UPDATE store_config SET telegram_link_code = ?, telegram_link_expires_at = ?, updated_at = datetime('now') WHERE id = ?`
 ).bind(code, expiresAt, PRIMARY_STORE_ID).run()

 await db.prepare(
 `INSERT INTO audit_log (action, entity_type, entity_id, payload, performed_by, source, store_id)
 VALUES ('telegram_link_code_generated', 'store', ?, ?, ?, 'admin', ?)`
 ).bind(String(PRIMARY_STORE_ID), JSON.stringify({ expiresAt }), adminEmail, PRIMARY_STORE_ID).run()

 return c.json({
 code,
 expiresAt,
 expiresInMinutes: 10,
 instructions: `Envía este comando a tu bot de Telegram:\n/link ${code}`,
 })
})

// GET /api/admin/telegram/status - Verificar estado de vinculación
app.get('/telegram/status', adminAuth, async (c) => {
 const principal = c.get('principal')!
 if (principal.kind === 'user') {
  const row = await c.env.DB.prepare('SELECT telegram_user_id FROM platform_users WHERE id = ?').bind(principal.userId).first<{ telegram_user_id: string | null }>()
  return c.json({ linked: Boolean(row?.telegram_user_id), ownerId: row?.telegram_user_id || null })
 }
 const result = await c.env.DB.prepare(
 `SELECT telegram_owner_id FROM store_config WHERE id = ?`
 ).bind(c.get('storeId')).first()

 const ownerId = (result as any)?.telegram_owner_id

 return c.json({
 linked: !!ownerId,
 ownerId: ownerId || null,
 })
})

// ============================================
// Equipo de la tienda (propietario)
// ============================================

app.get('/team', adminAuth, requireRole('admin'), async (c) => {
 const { results } = await c.env.DB.prepare(
  `SELECT u.id, u.email, u.display_name AS displayName, u.status, m.role, m.status AS membershipStatus,
          CASE WHEN u.telegram_user_id IS NULL THEN 0 ELSE 1 END AS telegramLinked
   FROM store_memberships m JOIN platform_users u ON u.id = m.user_id
   WHERE m.store_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.email`,
 ).bind(c.get('storeId')).all()
 return c.json({ items: (results || []).map((row) => ({ ...row, telegramLinked: Boolean((row as any).telegramLinked) })) })
})

app.post('/team', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as { email?: unknown; role?: unknown; displayName?: unknown } | null
 const email = normalizeEmail(body?.email)
 const role = typeof body?.role === 'string' && (INVITABLE_ROLES as string[]).includes(body.role) ? body.role as StoreRole : null
 if (!email || !role) return c.json({ error: 'A valid email and role (admin, operator, seller or inventory) are required' }, 400)
 if (isSuperadminEmail(email, c.env)) return c.json({ error: 'This email is reserved' }, 400)
 const actor = c.get('adminEmail') || 'unknown'
 const storeId = c.get('storeId')!
 if (!(await storeAllowsTeam(c.env.DB, storeId))) return c.json({ error: TEAM_PLAN_MESSAGE, code: 'PLAN_WITHOUT_TEAM' }, 403)
 const userId = await ensureUser(c.env.DB, { email, displayName: typeof body?.displayName === 'string' ? body.displayName : '', createdBy: actor })
 const existingOwner = await c.env.DB.prepare("SELECT role FROM store_memberships WHERE store_id = ? AND user_id = ? AND role = 'owner'").bind(storeId, userId).first()
 if (existingOwner) return c.json({ error: 'The owner role cannot be changed here' }, 409)
 await upsertMembership(c.env.DB, { storeId, userId, role, createdBy: actor })
 const user = await c.env.DB.prepare('SELECT status, password_hash, display_name FROM platform_users WHERE id = ?').bind(userId).first<{ status: string; password_hash: string | null; display_name: string }>()
 let activationUrl: string | null = null
 let delivery: 'email' | 'manual' | null = null
 if (!user?.password_hash) {
  // Invitation by email when configured; otherwise the one-time link is shown to share privately (as before).
  const store = c.get('store')!
  const invitation = await sendInvitation(c.env.DB, c.env, { userId, email, displayName: user?.display_name || '', storeId, slug: store.slug, storeName: store.name }, actor)
  activationUrl = invitation.activationUrl
  delivery = invitation.delivery
 }
 await c.env.DB.prepare(
  `INSERT INTO audit_log (action, entity_type, entity_id, payload, performed_by, source, store_id) VALUES ('team_member_added', 'user', ?, ?, ?, 'admin', ?)`,
 ).bind(String(userId), JSON.stringify({ role }), actor, storeId).run()
 return c.json({ success: true, userId, role, activationUrl, delivery }, 201)
})

app.delete('/team/:userId', adminAuth, requireRole('owner'), async (c) => {
 const userId = Number(c.req.param('userId'))
 const principal = c.get('principal')!
 if (!Number.isSafeInteger(userId) || userId < 1) return c.json({ error: 'Invalid user' }, 400)
 if (principal.kind === 'user' && principal.userId === userId) return c.json({ error: 'You cannot remove your own access' }, 409)
 const result = await c.env.DB.prepare(
  `UPDATE store_memberships SET status = 'revoked', updated_at = datetime('now') WHERE store_id = ? AND user_id = ? AND role <> 'owner' AND status = 'active'`,
 ).bind(c.get('storeId'), userId).run()
 if (!result.meta.changes) return c.json({ error: 'Member not found or cannot be removed' }, 404)
 await c.env.DB.prepare(
  `INSERT INTO audit_log (action, entity_type, entity_id, payload, performed_by, source, store_id) VALUES ('team_member_revoked', 'user', ?, '{}', ?, 'admin', ?)`,
 ).bind(String(userId), c.get('adminEmail') || 'unknown', c.get('storeId')).run()
 return c.json({ success: true })
})

// ============================================
// Auditoría y consumo de IA de la tienda
// ============================================

app.get('/audit', adminAuth, requireRole('admin'), async (c) => {
 const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 30)))
 const { results } = await c.env.DB.prepare(
  `SELECT id, action, entity_type AS entityType, entity_id AS entityId, performed_by AS performedBy, source, created_at AS createdAt
   FROM audit_log WHERE store_id = ? ORDER BY id DESC LIMIT ?`,
 ).bind(c.get('storeId'), limit).all()
 return c.json({ items: results || [] })
})

app.get('/ai-usage', adminAuth, requireRole('admin'), async (c) => {
 return c.json(await getStoreAiUsage(c.env.DB, c.get('storeId')!))
})

// AI messages used in the current billing cycle of this store (same numbers as the /consumo command).
app.get('/ai-messages', adminAuth, requireRole('admin'), async (c) => {
 return c.json(await storeConsumption(c.env.DB, c.env, c.get('storeId')!))
})

// AI credits of the current store: read-only balance and history, plus recharge requests.
// Merchants can never add or change credits; that happens only in /api/platform.
app.get('/credits', adminAuth, requireRole('admin'), async (c) => {
 const storeId = c.get('storeId')!
 const store = await c.env.DB.prepare('SELECT ai_enabled FROM stores WHERE id = ?').bind(storeId).first<{ ai_enabled: number }>()
 const costs = (await listCreditCosts(c.env.DB)).map(({ feature, label, configured, credits, enabled }) => ({ feature, label, configured, credits, enabled }))
 return c.json({
  aiEnabled: Boolean(store?.ai_enabled) && Boolean(c.env.GEMINI_API_KEY),
 studioAvailable: Boolean(store?.ai_enabled) && Boolean(c.env.GEMINI_API_KEY) && Boolean(studioModel(c.env)),
  ...(await creditSummary(c.env.DB, storeId)),
  costs,
  movements: (await listCreditMovements(c.env.DB, storeId, 30)).map((row: any) => ({ ...row, actor: row.actor === 'system' ? 'system' : String(row.actor).startsWith('platform:') ? 'platform' : 'store' })),
  requests: (await listCreditRequests(c.env.DB, { storeId, limit: 10 })).map((row: any) => ({ id: row.id, credits: row.credits, note: row.note, status: row.status, approvedCredits: row.approvedCredits, resolutionNote: row.resolutionNote, createdAt: row.createdAt, resolvedAt: row.resolvedAt })),
 })
})

// Configuración → Inteligencia artificial: consultas de la sesión y del mes, créditos artísticos, API propia e historial.
app.get('/ai/overview', adminAuth, requireRole('admin'), async (c) => {
 return c.json(await aiOverview(c.env.DB, c.env, c.get('storeId')!))
})

// Mi API: solo el propietario conecta, valida, cambia o desconecta su clave. La clave nunca vuelve en una respuesta.
const KEY_CHANGES_PER_HOUR = 10
async function ownKeyAction(c: Context<Env>, run: (storeId: number, actor: string) => Promise<unknown>) {
 const storeId = c.get('storeId')!
 const recent = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM store_ai_key_events WHERE store_id = ? AND actor <> 'system' AND created_at > datetime('now', '-1 hour')`).bind(storeId).first<{ n: number }>()
 if (Number(recent?.n || 0) >= KEY_CHANGES_PER_HOUR) return c.json({ error: 'Hiciste muchos intentos con la API propia. Espera una hora.', code: 'TOO_MANY_KEY_CHANGES' }, 429)
 try {
  return c.json(await run(storeId, c.get('adminEmail') || 'unknown'))
 } catch (error) {
  if (error instanceof OwnKeyError) return c.json({ error: error.message, code: error.code }, error.status)
  throw error
 }
}
app.get('/ai/key', adminAuth, requireRole('admin'), async (c) => c.json(await ownKeyStatus(c.env.DB, c.env, c.get('storeId')!)))
app.put('/ai/key', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 return ownKeyAction(c, (storeId, actor) => connectOwnKey(c.env.DB, c.env, fetch, storeId, body, actor))
})
app.post('/ai/key/validate', adminAuth, requireRole('owner'), (c) => ownKeyAction(c, (storeId, actor) => revalidateOwnKey(c.env.DB, c.env, fetch, storeId, actor)))
app.patch('/ai/key', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 return ownKeyAction(c, (storeId, actor) => updateOwnKeyUses(c.env.DB, c.env, fetch, storeId, body, actor))
})
app.post('/ai/key/tier', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 return ownKeyAction(c, (storeId, actor) => declareOwnKeyTier(c.env.DB, c.env, storeId, body, actor))
})
app.post('/ai/key/buyer-data', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 return ownKeyAction(c, (storeId, actor) => setBuyerDataPolicy(c.env.DB, c.env, storeId, body, actor))
})
app.delete('/ai/key', adminAuth, requireRole('owner'), (c) => ownKeyAction(c, (storeId, actor) => disconnectOwnKey(c.env.DB, c.env, storeId, actor)))
// Free trial: status, limits, days left, plans and the history of important messages (own store only).
// Pago en línea con Bold: la llave secreta nunca vuelve al navegador (solo su pista).
app.get('/payments/bold', adminAuth, requireRole('admin'), async (c) => {
  const view = boldSettingsView(await getGateway(c.env.DB, c.get('storeId')!))
  return c.json({ ...view, webhookUrl: `${new URL(c.req.url).origin}/api/payments/bold/webhook`, lastWebhook: await lastWebhookHit(c.env.DB, c.get('store')!.id) })
})
app.put('/payments/bold', adminAuth, requireRole('owner'), async (c) => {
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return c.json({ error: 'Invalid request' }, 400)
  try {
    const view = await saveBoldSettings(c.env.DB, c.env, c.get('storeId')!, body, c.get('adminEmail') || 'unknown')
    return c.json({ ...view, webhookUrl: `${new URL(c.req.url).origin}/api/payments/bold/webhook`, lastWebhook: await lastWebhookHit(c.env.DB, c.get('store')!.id) })
  } catch (error) {
    if (error instanceof BoldError) return c.json({ error: error.message, code: error.code }, error.status)
    throw error
  }
})

app.get('/trial', adminAuth, async (c) => c.json({ ...await getTrialStatus(c.env.DB, c.get('storeId')!), onlinePayment: platformBoldPublic(c.env) }))
// Pago del plan en línea con Bold (cuenta de la plataforma): solo el propietario; el monto sale de la contratación abierta.
app.post('/trial/plan-payment', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as { returnUrl?: unknown } | null
 const returnUrl = safeReturnUrl(String(body?.returnUrl || ''), c.req.header('Origin'))
 if (!returnUrl) return c.json({ error: 'Dirección de regreso no válida', code: 'INVALID_RETURN_URL' }, 400)
 try {
  return c.json(await createPlanCheckout(c.env.DB, c.env, { storeId: c.get('storeId')!, returnUrl, actor: c.get('adminEmail') || 'unknown' }), 201)
 } catch (error) {
  if (error instanceof TrialFlowError) return c.json({ error: error.message, code: error.code }, error.status)
  throw error
 }
})
app.post('/trial/plan-payment/status', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as { reference?: unknown } | null
 const reference = String(body?.reference || '')
 if (!/^ACT-[A-Z0-9]{6}-[A-Z0-9]{4,20}$/.test(reference)) return c.json({ error: 'Referencia no válida', code: 'INVALID_REFERENCE' }, 400)
 try {
  return c.json(await planPaymentStatus(c.env.DB, c.env, c.get('storeId')!, reference))
 } catch (error) {
  if (error instanceof TrialFlowError) return c.json({ error: error.message, code: error.code }, error.status)
  throw error
 }
})
// «Listo para vender»: steps computed from the store's real data (own store only).
app.get('/launch-checklist', adminAuth, async (c) => c.json(await launchChecklist(c.env.DB, c.get('storeId')!)))
// «Activar mi tienda»: only the owner contracts. The plan is enabled after the platform verifies the payment.
app.post('/trial/plan-request', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 try {
  const result = await requestPlan(c.env.DB, c.env, c.get('storeId')!, body, c.get('adminEmail') || 'unknown')
  return c.json(result, result.replayed ? 200 : 201)
 } catch (error) {
  if (error instanceof TrialFlowError) return c.json({ error: error.message, code: error.code }, error.status)
  throw error
 }
})

app.post('/credits/requests', adminAuth, requireRole('admin'), async (c) => {
 const body = await c.req.json().catch(() => null) as { credits?: unknown; note?: unknown; packCode?: unknown } | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 // Premium AI credits are not part of the free trial (they unlock with a paid plan).
 if (await c.env.DB.prepare(`SELECT 1 AS hit FROM store_trials WHERE store_id = ? AND status <> 'convertida'`).bind(c.get('storeId')).first()) {
  return c.json({ error: 'Los créditos de IA se habilitan cuando activas tu tienda con un plan.', code: 'TRIAL_FEATURE_UNAVAILABLE' }, 403)
 }
 try {
  return c.json(await createCreditRequest(c.env.DB, c.get('storeId')!, body, c.get('adminEmail') || 'unknown'), 201)
 } catch (error) {
  if (error instanceof CreditError) return c.json({ error: error.message, code: error.code }, error.status)
  throw error
 }
})

// Bulk product import. Files are read in the browser; these routes receive normalized rows in
// batches, validate everything again and only touch existing products when the job allows it.
function importFail(c: Context<Env>, error: unknown) {
 if (error instanceof ImportError) return c.json({ error: error.message, code: error.code }, error.status)
 throw error
}
app.get('/imports', adminAuth, requireRole('admin'), async (c) => c.json({ items: await listImportJobs(c.env.DB, c.get('storeId')!) }))
app.get('/telegram-imports', adminAuth, requireRole('admin'), async (c) => c.json({ items: await listTelegramBatches(c.env.DB, c.get('storeId')!) }))
app.get('/telegram-imports/:id', adminAuth, requireRole('admin'), async (c) => {
 const result = await getTelegramBatchReview(c.env.DB, c.get('storeId')!, c.req.param('id'))
 return result ? c.json(result) : c.json({ error: 'Telegram import not found' }, 404)
})
app.get('/telegram-imports/:id/items/:itemId/photo', adminAuth, requireRole('admin'), async (c) => {
 const itemId = Number(c.req.param('itemId'))
 if (!Number.isSafeInteger(itemId) || itemId <= 0) return c.json({ error: 'Invalid item' }, 400)
 const photo = await getTelegramBatchPhoto(c.env.DB, c.env.ASSETS, c.get('storeId')!, c.req.param('id'), itemId)
 if (!photo) return c.json({ error: 'Photo not found' }, 404)
 return c.body(photo.body, 200, { 'Content-Type': photo.httpMetadata?.contentType || 'application/octet-stream', 'Cache-Control': 'private, no-store' })
})
app.put('/telegram-imports/:id/items/:itemId', adminAuth, requireRole('admin'), async (c) => {
 const itemId = Number(c.req.param('itemId'))
 const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
 if (!Number.isSafeInteger(itemId) || itemId <= 0 || !body || Array.isArray(body)) return c.json({ error: 'Invalid item update' }, 400)
 try {
  return c.json(await updateTelegramBatchReviewItem(c.env.DB, c.get('storeId')!, c.req.param('id'), itemId, body, c.get('adminEmail') || 'unknown'))
 } catch (error) {
  const code = error instanceof Error ? error.message : 'UPDATE_FAILED'
  if (code === 'BATCH_NOT_FOUND' || code === 'BATCH_ITEM_NOT_FOUND') return c.json({ error: 'Telegram import item not found' }, 404)
  if (code === 'INVALID_SKU' || code === 'INVALID_PRICE' || code === 'INVALID_STOCK') return c.json({ error: code }, 400)
  if (code === 'BATCH_NOT_EDITABLE' || code === 'BATCH_ITEM_NOT_EDITABLE' || code === 'SKU_ALREADY_EXISTS') return c.json({ error: code }, 409)
  throw error
 }
})
app.post('/imports', adminAuth, requireRole('admin'), async (c) => {
 const body = await c.req.json().catch(() => null)
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 try { return c.json(await createImportJob(c.env.DB, c.get('storeId')!, body, c.get('adminEmail') || 'unknown'), 201) } catch (error) { return importFail(c, error) }
})
app.post('/imports/:id/preview', adminAuth, requireRole('admin'), async (c) => {
 const body = await c.req.json().catch(() => null) as { products?: unknown } | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 try { return c.json(await previewImport(c.env.DB, c.get('storeId')!, c.req.param('id'), body.products)) } catch (error) { return importFail(c, error) }
})
app.post('/imports/:id/batches/:index', adminAuth, requireRole('admin'), async (c) => {
 const body = await c.req.json().catch(() => null) as { products?: unknown } | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 try { return c.json(await applyImportBatch(c.env.DB, auditContext(c), c.req.param('id'), Number(c.req.param('index')), body.products)) } catch (error) { return importFail(c, error) }
})
app.post('/imports/:id/finish', adminAuth, requireRole('admin'), async (c) => {
 try { return c.json(await finishImportJob(c.env.DB, c.get('storeId')!, c.req.param('id'))) } catch (error) { return importFail(c, error) }
})

// AI for the catalogue (photo → product suggestion, scanned PDF page → rows). Each call goes through
// the store AI switch, the monthly budget and credits; failed calls never consume credits.
async function aiAction(c: Context<Env>, action: (key: string, body: Record<string, unknown>) => Promise<unknown>) {
 const body = await c.req.json().catch(() => null) as Record<string, unknown> | null
 if (!body) return c.json({ error: 'Invalid JSON body' }, 400)
 try { return c.json(await action((c.req.header('Idempotency-Key') || '').trim(), body)) } catch (error) {
  if (error instanceof AiCatalogError) return c.json({ error: error.message, code: error.code }, error.status)
  throw error
 }
}
app.post('/ai/photo-product', adminAuth, requireRole('admin'), (c) => aiAction(c, (key, body) => photoToProduct(c.env, c.get('storeId')!, c.get('adminEmail') || 'unknown', key, body)))
app.post('/ai/catalog-page', adminAuth, requireRole('admin'), (c) => aiAction(c, (key, body) => readCatalogPage(c.env, c.get('storeId')!, c.get('adminEmail') || 'unknown', key, body)))
app.post('/ai/studio', adminAuth, requireRole('admin'), (c) => aiAction(c, (key, body) => studioEdit(c.env, c.get('storeId')!, c.get('adminEmail') || 'unknown', key, body)))

// ============================================
// Usuarios y accesos (one store; the backend scopes every action to the resolved store)
// ============================================
function accessFail(c: Context<Env>, error: unknown) {
 if (error instanceof AccessError) return c.json({ error: error.message, code: error.code }, error.status)
 throw error
}
const memberId = (c: Context<Env>) => { const id = Number(c.req.param('id')); return Number.isSafeInteger(id) && id > 0 ? id : 0 }
const actorUserId = (c: Context<Env>) => { const principal = c.get('principal'); return principal?.kind === 'user' ? principal.userId : null }

app.get('/users', adminAuth, requireRole('admin'), async (c) => c.json({ items: await listStoreMembers(c.env.DB, c.get('storeId')!) }))
app.post('/users/:id/password-reset', adminAuth, requireRole('owner'), async (c) => {
 try { return c.json(await resetMemberPassword(c.env.DB, c.env, c.get('storeId')!, memberId(c), c.get('adminEmail') || 'unknown')) } catch (error) { return accessFail(c, error) }
})
app.post('/users/:id/invitation', adminAuth, requireRole('owner'), async (c) => {
 try { return c.json(await resendInvitation(c.env.DB, c.env, c.get('storeId')!, memberId(c), c.get('adminEmail') || 'unknown')) } catch (error) { return accessFail(c, error) }
})
// The owner can ask for any member's verification; everyone can ask for their own.
app.post('/users/:id/verify-email', adminAuth, async (c) => {
 const id = memberId(c)
 if (actorUserId(c) !== id && !roleAllows(c.get('role'), 'owner')) return c.json({ error: 'Your role does not allow this action', code: 'ROLE_FORBIDDEN' }, 403)
 try { return c.json(await requestEmailVerification(c.env.DB, c.env, c.get('storeId')!, id, c.get('adminEmail') || 'unknown')) } catch (error) { return accessFail(c, error) }
})
app.post('/users/:id/access', adminAuth, requireRole('owner'), async (c) => {
 const body = await c.req.json().catch(() => null) as { active?: unknown } | null
 if (typeof body?.active !== 'boolean') return c.json({ error: 'active must be true or false' }, 400)
 try { return c.json(await setMemberAccess(c.env.DB, c.get('storeId')!, memberId(c), body.active, c.get('adminEmail') || 'unknown', actorUserId(c))) } catch (error) { return accessFail(c, error) }
})

// ============================================
// CRUD Productos (protegido)
// ============================================

// POST /api/admin/products - Crear producto
app.post('/products', adminAuth, requireRole('admin'), async (c) => {
 const body = await c.req.json().catch(() => null)
 if (!body || !body.sku || !body.name) {
 return c.json({ error: 'SKU and name are required' }, 400)
 }
 if (findForeignAssetUrl(body.imageUrls, c.get('storeId')!)) return c.json({ error: 'An image belongs to another store', code: 'ASSET_NOT_OWNED' }, 400)

 try {
 const product = await createCatalogProduct(c.env.DB, body, auditContext(c))
 return c.json(product, 201)
 } catch (error) {
 if (error instanceof Error && error.message === 'SKU_ALREADY_EXISTS') return c.json({ error: 'SKU already exists' }, 409)
 if (error instanceof Error && error.message === 'PLAN_PRODUCT_LIMIT') return productLimitResponse(c)
 if (error instanceof Error && error.message === 'CATEGORY_NOT_FOUND') return c.json({ error: 'Category not found' }, 400)
 throw error
 }
})

/** Product limit reached: during the free trial the answer says which limit applies and what to do. */
async function productLimitResponse(c: Context<Env>) {
 const limit = await productLimit(c.env.DB, c.get('storeId')!)
 if (limit.trial === 'vencida') return c.json({ error: 'Tu prueba gratis terminó. Activa tu tienda con un plan para crear productos.', code: 'TRIAL_EXPIRED' }, 409)
 if (limit.trial === 'activa') return c.json({ error: `Durante la prueba gratis puedes tener hasta ${limit.max} productos. Archiva uno o activa tu tienda con un plan.`, code: 'TRIAL_PRODUCT_LIMIT', limit: limit.max, count: limit.count }, 409)
 return c.json({ error: 'Your plan product limit was reached. Archive products or change plan.', code: 'PLAN_PRODUCT_LIMIT' }, 409)
}

const VARIANT_ERRORS: Record<string, string> = {
 PRODUCT_NOT_FOUND: 'Product not found',
 INVALID_STOCK: 'El stock de cada variante debe ser un número entero desde 0.',
 VARIANT_NOT_FOUND: 'Una de las variantes ya no existe. Recarga la página e inténtalo de nuevo.',
 VARIANT_DUPLICATED: 'Una variante aparece dos veces en el formulario.',
 VARIANT_SKU_DUPLICATED: 'Dos variantes tienen la misma talla o referencia. Cambia una de ellas.',
 VARIANTS_REQUIRED: 'El producto necesita al menos una variante. Añade una antes de guardar.',
}

/** Accepts only the variant fields the product form edits; anything malformed rejects the whole list. */
function parseVariantEdits(value: unknown): ProductVariantEdit[] | null {
 if (!Array.isArray(value) || value.length > 200) return null
 const optionalText = (field: unknown) => field === undefined || field === null || (typeof field === 'string' && field.length <= 120)
 const edits: ProductVariantEdit[] = []
 for (const item of value) {
  if (!item || typeof item !== 'object') return null
  const row = item as Record<string, unknown>
  if (row.id !== undefined && row.id !== null && (!Number.isInteger(row.id) || (row.id as number) <= 0)) return null
  if (row.stock !== undefined && typeof row.stock !== 'number') return null
  if (row.priceOverride !== undefined && row.priceOverride !== null && (!Number.isInteger(row.priceOverride) || (row.priceOverride as number) < 0)) return null
  if (![row.sku, row.name, row.size, row.color].every(optionalText)) return null
  edits.push({
   id: row.id == null ? undefined : row.id as number,
   sku: row.sku as string | undefined, name: row.name as string | undefined,
   size: row.size as string | null | undefined, color: row.color as string | null | undefined,
   priceOverride: row.priceOverride as number | null | undefined, stock: row.stock as number | undefined,
  })
 }
 return edits
}

// PUT /api/admin/products/:id - Actualizar producto
app.put('/products/:id', adminAuth, requireRole('admin'), async (c) => {
 const id = parseInt(c.req.param('id'))
 const body = await c.req.json().catch(() => null)
 if (!body || isNaN(id)) {
 return c.json({ error: 'Invalid request' }, 400)
 }
 if (findForeignAssetUrl((body as Record<string, unknown>).imageUrls ?? (body as Record<string, unknown>).image_urls, c.get('storeId')!)) {
  return c.json({ error: 'An image belongs to another store', code: 'ASSET_NOT_OWNED' }, 400)
 }

 const exists = await c.env.DB.prepare('SELECT id FROM products WHERE id = ? AND store_id = ?').bind(id, c.get('storeId')).first()
 if (!exists) return c.json({ error: 'Product not found' }, 404)

 // The variants typed in "Editar producto" (size, color, stock, added or removed rows) are validated
 // before anything is written, so a bad row never leaves the product half saved.
 const rawVariants = (body as Record<string, unknown>).variants
 let variantPlan: VariantSyncPlan | null = null
 if (rawVariants !== undefined) {
  const variants = parseVariantEdits(rawVariants)
  if (!variants) return c.json({ error: 'Las variantes enviadas no son válidas.', code: 'INVALID_VARIANTS' }, 400)
  try {
   variantPlan = await planProductVariantSync(c.env.DB, id, variants, auditContext(c))
  } catch (error) {
   const message = error instanceof Error ? VARIANT_ERRORS[error.message] : undefined
   if (message) return c.json({ error: message, code: (error as Error).message }, (error as Error).message === 'PRODUCT_NOT_FOUND' ? 404 : 400)
   throw error
  }
 }

 let updated: boolean
 try {
  updated = await updateCatalogProduct(c.env.DB, { id }, body as Record<string, unknown>, auditContext(c))
 } catch (error) {
  if (error instanceof Error && error.message === 'CATEGORY_NOT_FOUND') return c.json({ error: 'Category not found' }, 400)
  throw error
 }
 if (variantPlan) await c.env.DB.batch(variantPlan.statements)
 if (!updated && !variantPlan) {
 return c.json({ error: 'No valid fields to update' }, 400)
 }
 return c.json({ success: true, id, ...(variantPlan ? { variants: variantPlan.summary } : {}) })
})

// DELETE /api/admin/products/:id - Archivar producto (soft delete)
app.delete('/products/:id', adminAuth, requireRole('admin'), async (c) => {
 const id = parseInt(c.req.param('id'))
 if (isNaN(id)) return c.json({ error: 'Invalid ID' }, 400)

 const archived = await setProductArchived(c.env.DB, { id }, true, auditContext(c))
 if (!archived) return c.json({ error: 'Product not found' }, 404)
 return c.json({ success: true, archived: id })
})

// ============================================
// CRUD Categorías (protegido)
// ============================================

// POST /api/admin/categories - Crear categoría
app.post('/categories', adminAuth, requireRole('admin'), async (c) => {
 const body = await c.req.json().catch(() => null)
 if (!body || !body.name || !body.slug) {
 return c.json({ error: 'Name and slug are required' }, 400)
 }

 try {
 const category = await createCatalogCategory(c.env.DB, body, auditContext(c))
 return c.json(category, 201)
 } catch (error) {
 if (error instanceof Error && error.message === 'CATEGORY_SLUG_EXISTS') return c.json({ error: 'Slug already exists' }, 409)
 throw error
 }
})

// PUT /api/admin/categories/:id - Editar categoría
app.put('/categories/:id', adminAuth, requireRole('admin'), async (c) => {
 const id = Number(c.req.param('id'))
 const body = await c.req.json().catch(() => null) as { name?: string; slug?: string } | null
 const name = typeof body?.name === 'string' ? body.name.trim() : ''
 const slug = typeof body?.slug === 'string' ? body.slug.trim() : ''
 if (!Number.isInteger(id) || id <= 0 || !name || !slug) return c.json({ error: 'Valid category name and slug are required' }, 400)
 try {
 await updateCatalogCategory(c.env.DB, id, { name, slug }, auditContext(c))
 } catch (error) {
 if (error instanceof Error && error.message === 'CATEGORY_NOT_FOUND') return c.json({ error: 'Category not found' }, 404)
 if (error instanceof Error && error.message === 'CATEGORY_SLUG_EXISTS') return c.json({ error: 'Slug already exists' }, 409)
 throw error
 }
 return c.json({ success: true, id, slug })
})

// DELETE /api/admin/categories/:id - Desactivar categoría
app.delete('/categories/:id', adminAuth, requireRole('admin'), async (c) => {
 const id = parseInt(c.req.param('id'))
 if (isNaN(id)) return c.json({ error: 'Invalid ID' }, 400)
 const changed = await deactivateCatalogCategory(c.env.DB, id, auditContext(c))
 if (!changed) return c.json({ error: 'Category not found' }, 404)
 return c.json({ success: true, deactivated: id })
})

app.put('/products/:id/variants', adminAuth, requireCapability('inventory.manage'), async (c) => {
  const id = parseInt(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  if (!body?.variants || isNaN(id)) return c.json({ error: 'Invalid request' }, 400)
  const updates = body.variants as Array<{ id: number; stock: number }>
  const variants = await c.env.DB.prepare(
    'SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.product_id = ? AND p.store_id = ?',
  ).bind(id, c.get('storeId')).all<{ id: number }>()
  const ownedIds = new Set((variants.results || []).map((variant) => variant.id))
  if (!ownedIds.size) return c.json({ error: 'Product not found' }, 404)
  if (updates.some((variant) => !ownedIds.has(variant.id) || !Number.isInteger(variant.stock) || variant.stock < 0)) {
    return c.json({ error: 'Invalid variant or stock value' }, 400)
  }
  await updateVariantStocksById(c.env.DB, updates, auditContext(c), { productId: id, variants: updates })
  return c.json({ success: true })
})

// GET /api/admin/products/archived - Productos archivados de la tienda (bloque «Archivados» del panel)
app.get('/products/archived', adminAuth, requireRole('admin'), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.sku, p.name, p.description, p.brand, p.price, p.compare_at_price, p.is_featured, p.image_urls, p.category_id,
       c.name AS category_name, c.slug AS category_slug,
       v.id AS variant_id, v.sku AS variant_sku, v.name AS variant_name, v.size AS variant_size, v.color AS variant_color,
       v.price_override AS variant_price_override, v.stock AS variant_stock, v.is_active AS variant_is_active
     FROM products p
     LEFT JOIN categories c ON p.category_id = c.id AND c.store_id = p.store_id
     LEFT JOIN product_variants v ON v.product_id = p.id AND v.is_active = 1
     WHERE p.store_id = ? AND p.is_archived = 1
     ORDER BY p.updated_at DESC, p.id DESC, v.sort_order ASC`,
  ).bind(c.get('storeId')).all<Record<string, any>>()
  const byId = new Map<number, Record<string, any>>()
  for (const row of results || []) {
    let item = byId.get(row.id)
    if (!item) {
      item = {
        id: row.id, sku: row.sku, name: row.name, description: row.description, brand: row.brand, price: row.price,
        compareAtPrice: row.compare_at_price, isFeatured: Boolean(row.is_featured), imageUrls: JSON.parse(row.image_urls || '[]'),
        categoryId: row.category_id, categoryName: row.category_name, categorySlug: row.category_slug, isActive: false, variants: [],
      }
      byId.set(row.id, item)
    }
    if (row.variant_id != null) item.variants.push({
      id: row.variant_id, sku: row.variant_sku, name: row.variant_name, size: row.variant_size, color: row.variant_color,
      priceOverride: row.variant_price_override, stock: row.variant_stock, isActive: Boolean(row.variant_is_active),
    })
  }
  return c.json([...byId.values()])
})

app.post('/products/:id/restore', adminAuth, requireRole('admin'), async (c) => {
  const id = parseInt(c.req.param('id'))
  if (isNaN(id)) return c.json({ error: 'Invalid ID' }, 400)
  let restored: boolean
  try {
    restored = await setProductArchived(c.env.DB, { id }, false, auditContext(c))
  } catch (error) {
    if (error instanceof Error && error.message === 'PLAN_PRODUCT_LIMIT') return productLimitResponse(c)
    throw error
  }
  if (!restored) return c.json({ error: 'Product not found' }, 404)
  return c.json({ success: true, id })
})

export default app
