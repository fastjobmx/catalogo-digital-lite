import { describe, expect, it } from 'vitest'
import { buildVariantEdits, variantStockError } from './productForm'
import type { ProductVariantApi } from '../services/api'

const original: ProductVariantApi[] = [
  { id: 1, sku: 'RBK-38', name: '38', size: '38', color: 'Negro', priceOverride: null, stock: 20, isActive: true },
  { id: 2, sku: 'RBK-39', name: '39', size: '39', color: 'Negro', priceOverride: null, stock: 5, isActive: true },
]

describe('buildVariantEdits (Editar producto)', () => {
  it('envía el stock que el usuario cambió', () => {
    const edits = buildVariantEdits([
      { id: 1, size: '38', color: 'Negro', stock: 12 },
      { id: 2, size: '39', color: 'Negro', stock: 5 },
    ], original)
    expect(edits).toEqual([
      { id: 1, name: '38', size: '38', color: 'Negro', stock: 12 },
      { id: 2, name: '39', size: '39', color: 'Negro' },
    ])
  })

  it('manda las variantes nuevas sin id y omite las que se eliminaron', () => {
    const edits = buildVariantEdits([
      { id: 1, size: '38', color: 'Negro', stock: 20 },
      { size: '40', color: '', stock: 7 },
    ], original)
    expect(edits).toEqual([
      { id: 1, name: '38', size: '38', color: 'Negro' },
      { name: '40', size: '40', color: null, stock: 7 },
    ])
  })
})

describe('variantStockError', () => {
  it('acepta stocks enteros desde 0', () => {
    expect(variantStockError([{ size: '38', stock: 0 }, { size: '39', stock: 4 }])).toBeNull()
  })

  it('explica en español qué variante tiene el stock inválido', () => {
    expect(variantStockError([{ size: '38', stock: 1 }, { size: '39', stock: -2 }])).toBe('El stock de 39 debe ser un número entero desde 0.')
    expect(variantStockError([{ stock: 1.5 }])).toBe('El stock de la variante 1 debe ser un número entero desde 0.')
  })
})
