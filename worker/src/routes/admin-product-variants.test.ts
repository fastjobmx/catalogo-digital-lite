import { beforeEach, describe, expect, it } from 'vitest'
import { createHarness, seedCatalog, superadminToken, type Harness } from '../testing/harness'

let h: Harness
let token: string
let productId: number

type VariantRow = { id: number; sku: string; size: string | null; color: string | null; stock: number; is_active: number }

beforeEach(async () => {
  h = createHarness()
  token = await superadminToken()
  await seedCatalog(h.db, 1, {
    products: [{ sku: 'RBK-2514', name: 'Reebok 2514', price: 250000, variants: [{ size: '38', color: 'Negro', stock: 20 }, { size: '39', color: 'Negro', stock: 5 }] }],
  })
  productId = h.db.query<{ id: number }>('SELECT id FROM products WHERE sku = ?', 'RBK-2514')[0]!.id
})

const variants = () => h.db.query<VariantRow>('SELECT id, sku, size, color, stock, is_active FROM product_variants WHERE product_id = ? ORDER BY id', productId)
const formBody = (rows: unknown[]) => ({ name: 'Reebok 2514', price: 250000, variants: rows })
const save = (rows: unknown[]) => h.request(`/api/admin/products/${productId}`, { method: 'PUT', token, body: formBody(rows) })

describe('PUT /api/admin/products/:id con variantes (Editar producto)', () => {
  it('guarda el stock cambiado desde Editar producto y deja el movimiento de inventario', async () => {
    const [v38, v39] = variants()
    const response = await save([
      { id: v38!.id, size: '38', color: 'Negro', stock: 12 },
      { id: v39!.id, size: '39', color: 'Negro', stock: 5 },
    ])
    expect(response.status).toBe(200)
    expect(variants().map((v) => v.stock)).toEqual([12, 5])
    expect(h.db.query('SELECT variant_id, quantity, stock_before, stock_after FROM inventory_movements WHERE variant_id = ?', v38!.id))
      .toEqual([{ variant_id: v38!.id, quantity: -8, stock_before: 20, stock_after: 12 }])
    expect(h.db.query("SELECT entity_id FROM audit_log WHERE action = 'product_variants_updated'")).toEqual([{ entity_id: String(productId) }])
  })

  it('no toca el stock de una variante si el formulario no lo envía (no pisa reservas de pedidos)', async () => {
    const [v38, v39] = variants()
    h.db.query('UPDATE product_variants SET stock = 17 WHERE id = ?', v38!.id)
    const response = await save([{ id: v38!.id, size: '38', color: 'Rojo' }, { id: v39!.id, size: '39', color: 'Negro' }])
    expect(response.status).toBe(200)
    expect(variants()[0]).toMatchObject({ stock: 17, color: 'Rojo' })
  })

  it('añade una variante nueva y oculta (sin borrar) la que se quitó del formulario', async () => {
    const [v38, v39] = variants()
    const response = await save([
      { id: v38!.id, size: '38', color: 'Negro', stock: 20 },
      { size: '40', color: 'Negro', stock: 7 },
    ])
    expect(response.status).toBe(200)
    expect(variants()).toEqual([
      expect.objectContaining({ id: v38!.id, is_active: 1 }),
      expect.objectContaining({ id: v39!.id, is_active: 0, stock: 5 }),
      expect.objectContaining({ sku: 'RBK-2514-40', size: '40', stock: 7, is_active: 1 }),
    ])
    const storefront = await (await h.request('/api/products/RBK-2514')).json() as { variants: Array<{ size: string }> }
    expect(storefront.variants.map((v) => v.size)).toEqual(['38', '40'])
  })

  it('vuelve a activar una talla quitada antes si se añade otra vez con la misma referencia', async () => {
    const [v38, v39] = variants()
    await save([{ id: v38!.id, size: '38', stock: 20 }])
    expect(variants()[1]!.is_active).toBe(0)
    const response = await save([{ id: v38!.id, size: '38', stock: 20 }, { sku: v39!.sku, size: '39', color: 'Negro', stock: 3 }])
    expect(response.status).toBe(200)
    expect(variants()).toHaveLength(2)
    expect(variants()[1]).toMatchObject({ id: v39!.id, is_active: 1, stock: 3 })
  })

  it('rechaza todo sin escribir nada si una variante trae stock inválido', async () => {
    const [v38, v39] = variants()
    const response = await h.request(`/api/admin/products/${productId}`, {
      method: 'PUT', token, body: { name: 'Nombre nuevo', price: 1, variants: [{ id: v38!.id, stock: -3 }, { id: v39!.id, stock: 5 }] },
    })
    expect(response.status).toBe(400)
    expect(((await response.json()) as { error: string }).error).toMatch(/stock/)
    expect(h.db.query('SELECT name FROM products WHERE id = ?', productId)).toEqual([{ name: 'Reebok 2514' }])
    expect(variants().map((v) => v.stock)).toEqual([20, 5])
  })

  it('rechaza variantes de otro producto, tallas repetidas y dejar el producto sin variantes', async () => {
    await seedCatalog(h.db, 1, { products: [{ sku: 'OTRO-1', name: 'Otro', price: 1, variants: [{ size: 'U', stock: 1 }] }] })
    const foreign = h.db.query<{ id: number }>("SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id WHERE p.sku = 'OTRO-1'")[0]!.id
    const [v38, v39] = variants()
    expect((await save([{ id: foreign, stock: 99 }])).status).toBe(400)
    expect((await save([{ id: v38!.id, stock: 1 }, { id: v39!.id, stock: 1 }, { size: '38', stock: 1 }])).status).toBe(400)
    expect((await save([])).status).toBe(400)
    expect(h.db.query('SELECT stock FROM product_variants WHERE id = ?', foreign)).toEqual([{ stock: 1 }])
    expect(variants().every((v) => v.is_active === 1)).toBe(true)
  })

  it('sigue aceptando ediciones sin variantes (por ejemplo, solo las fotos desde el Estudio)', async () => {
    const response = await h.request(`/api/admin/products/${productId}`, { method: 'PUT', token, body: { imageUrls: [] } })
    expect(response.status).toBe(200)
    expect(variants().map((v) => v.stock)).toEqual([20, 5])
  })
})
