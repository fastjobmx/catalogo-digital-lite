import { Hono } from 'hono'
import type { Env } from '../index'
import { adminAuth } from '../middleware/auth'
import { uploadStoreImage } from '../services/business'

const app = new Hono<Env>()

app.post('/image', adminAuth, async (c) => {
 const formData = await c.req.formData()
 const file = formData.get('file') as File | null
 const folder = (formData.get('folder') as string) || 'products'

 if (!file || !(file instanceof File)) {
 return c.json({ error: 'No llegó ninguna foto. Elige un archivo e inténtalo de nuevo.', code: 'NO_FILE' }, 400)
 }

 // Validar tipo de archivo
 const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
 if (!allowedTypes.includes(file.type)) {
 return c.json({ error: 'Esa foto no sirve: usa una imagen JPG, PNG, WEBP o GIF.', code: 'INVALID_FILE_TYPE' }, 400)
 }

 // Validar tamaño máximo (5MB)
 const MAX_SIZE = 5 * 1024 * 1024
 if (file.size > MAX_SIZE) {
 return c.json({ error: 'La foto pesa más de 5 MB. Usa una más liviana o redúcela antes de subirla.', code: 'FILE_TOO_LARGE' }, 400)
 }

 try {
 // Intentar subir a R2 si está disponible
 if (c.env.ASSETS) {
 const asset = await uploadStoreImage(c.env.ASSETS, file, folder, c.get('storeId')!)

 // URL pública via R2 public bucket o worker proxy
 const url = `/api/assets/${asset.key}`
 return c.json({ url, ...asset })
 }

 // Fallback para desarrollo sin R2: retornar URL mock
 // En producción siempre se requiere R2 configurado
 return c.json({
 url: `https://placehold.co/800x800/0057FF/FFFFFF?text=${encodeURIComponent(file.name)}`,
 key: `stores/${c.get('storeId')}/${folder}/${file.name}`,
 size: file.size,
 type: file.type,
 warning: 'El almacenamiento de fotos no está configurado: se usó una imagen de muestra.',
 })
 } catch (err) {
 console.error('Upload failed:', err)
 return c.json({ error: 'No se pudo subir la foto. Inténtalo de nuevo en un momento.', code: 'UPLOAD_FAILED' }, 500)
 }
})

// GET /api/assets/:key+ - Servir imagen desde R2
app.get('/:key{.+}', async (c) => {
 const key = c.req.param('key')

 // Draft uploads, order documents (shipping guides with personal data) and Estudio Creativo originals are private and never
 // exposed by the public asset route.
 if (key.startsWith('telegram-drafts/') || key.startsWith('trials/') || key.startsWith('order-docs/') || key.startsWith('creative-private/') || key.includes('..')) return c.json({ error: 'Asset not found' }, 404)

 if (!c.env.ASSETS) {
 return c.json({ error: 'Assets storage not configured' }, 503)
 }

 const object = await c.env.ASSETS.get(key)
 if (!object) {
 return c.json({ error: 'Asset not found' }, 404)
 }

 const headers = new Headers()
 object.writeHttpMetadata(headers)
 headers.set('etag', object.httpEtag)
 headers.set('cache-control', 'public, max-age=31536000, immutable')
 headers.set('x-content-type-options', 'nosniff')

 return new Response(object.body, { headers })
})

export default app
