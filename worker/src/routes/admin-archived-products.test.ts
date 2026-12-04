/** «Archivados» block of the panel: archived products are listed per store and can be restored. */
import { beforeEach, describe, expect, it } from 'vitest'
import { createHarness, createStoreUser, seedCatalog, seedStore, userToken, type Harness } from '../testing/harness'

let h: Harness
let storeA: number
let storeB: number
let tokenA: string
let ids: Record<string, number>

beforeEach(async () => {
  h = createHarness()
  storeA = await seedStore(h.db, { slug: 'tienda-a', name: 'Tienda A' })
  storeB = await seedStore(h.db, { slug: 'tienda-b', name: 'Tienda B' })
  const ownerA = await createStoreUser(h.db, { email: 'a@tiendas.test', password: 'clave-segura-123', storeId: storeA, role: 'owner' })
  tokenA = await userToken(ownerA, 'a@tiendas.test')
  ids = await seedCatalog(h.db, storeA, {
    products: [
      { sku: 'TEN-1', name: 'Tenis Gris', price: 180000, variants: [{ size: '38', stock: 2 }, { size: '39', stock: 0 }] },
      { sku: 'TEN-2', name: 'Tenis Azul', price: 150000 },
    ],
  })
  await seedCatalog(h.db, storeB, { products: [{ sku: 'TEN-1', name: 'Tenis de B', price: 1 }] })
  h.db.query("UPDATE products SET is_archived = 1, is_active = 0 WHERE store_id = ? AND sku = 'TEN-1'", storeB)
})

const archived = async () => {
  const response = await h.request('/api/admin/products/archived', { store: 'tienda-a', token: tokenA })
  expect(response.status).toBe(200)
  return response.json() as Promise<any[]>
}

describe('GET /api/admin/products/archived', () => {
  it('lists only this store’s archived products, with their sizes, and restoring brings them back', async () => {
    expect(await archived()).toEqual([])

    expect((await h.request(`/api/admin/products/${ids['TEN-1']}`, { method: 'DELETE', store: 'tienda-a', token: tokenA })).status).toBe(200)
    const list = await archived()
    expect(list).toEqual([expect.objectContaining({ id: ids['TEN-1'], sku: 'TEN-1', name: 'Tenis Gris', isActive: false })])
    expect(list[0].variants.map((v: any) => [v.size, v.stock])).toEqual([['38', 2], ['39', 0]])
    expect((await (await h.request('/api/products', { store: 'tienda-a' })).json() as any[]).map((p) => p.sku)).toEqual(['TEN-2'])

    expect((await h.request(`/api/admin/products/${ids['TEN-1']}/restore`, { method: 'POST', store: 'tienda-a', token: tokenA })).status).toBe(200)
    expect(await archived()).toEqual([])
    expect((await (await h.request('/api/products', { store: 'tienda-a' })).json() as any[]).map((p) => p.sku).sort()).toEqual(['TEN-1', 'TEN-2'])
  })

  it('needs a session', async () => {
    expect((await h.request('/api/admin/products/archived', { store: 'tienda-a' })).status).toBe(401)
  })
})
