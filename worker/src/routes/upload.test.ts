import { describe, expect, it } from 'vitest'
import uploadRoutes from './upload'
import { createHarness, seedCatalog, superadminToken } from '../testing/harness'

describe('public assets route', () => {
  it('never serves temporary Telegram product draft images', async () => {
    const response = await uploadRoutes.request('/telegram-drafts/00000000-0000-0000-0000-000000000000/photo.png', {}, {
      DB: {} as D1Database,
      ASSETS: { get: async () => ({ body: new Uint8Array([1]), httpEtag: 'etag', writeHttpMetadata: () => undefined }) } as unknown as R2Bucket,
    })
    expect(response.status).toBe(404)
  })
})

describe('POST /api/upload/image', () => {
  const upload = async (file: File) => {
    const h = createHarness()
    await seedCatalog(h.db, 1, {})
    const form = new FormData()
    form.append('file', file)
    form.append('folder', 'products')
    return h.request('/api/upload/image', { method: 'POST', token: await superadminToken(), body: form })
  }

  it('explica en español cuando la foto no es una imagen válida', async () => {
    const response = await upload(new File(['hola'], 'nota.txt', { type: 'text/plain' }))
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({ error: 'Esa foto no sirve: usa una imagen JPG, PNG, WEBP o GIF.', code: 'INVALID_FILE_TYPE' })
  })

  it('explica en español cuando la foto pesa más de 5 MB', async () => {
    const response = await upload(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'grande.png', { type: 'image/png' }))
    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({ code: 'FILE_TOO_LARGE', error: expect.stringContaining('5 MB') })
  })
})
