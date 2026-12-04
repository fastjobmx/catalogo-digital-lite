import { describe, expect, it } from 'vitest'
import { linkLeavesPage } from './unsavedChanges'

const here = { origin: 'https://app.test', pathname: '/admin/appearance', search: '' }
const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false }
const link = (href: string, attrs: { target?: string; download?: boolean } = {}) => ({
  href, target: attrs.target, hasAttribute: (name: string) => name === 'download' && Boolean(attrs.download),
})

describe('linkLeavesPage (aviso de Apariencia sin guardar)', () => {
  it('pregunta al ir a otra sección del panel o a otro sitio', () => {
    expect(linkLeavesPage(link('/admin/products'), click, here)).toBe(true)
    expect(linkLeavesPage(link('https://otra.test/'), click, here)).toBe(true)
  })

  it('no pregunta en enlaces de la misma página, pestañas nuevas ni descargas', () => {
    expect(linkLeavesPage(link('/admin/appearance#colores'), click, here)).toBe(false)
    expect(linkLeavesPage(link('/', { target: '_blank' }), click, here)).toBe(false)
    expect(linkLeavesPage(link('/tema.json', { download: true }), click, here)).toBe(false)
    expect(linkLeavesPage(link('/admin/products'), { ...click, ctrlKey: true }, here)).toBe(false)
  })
})
