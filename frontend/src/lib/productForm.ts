import type { ProductVariantApi, ProductVariantEdit } from '../services/api'

/** A variant row of the panel's product form. `id` is set for rows that already exist on the server. */
export type ProductFormVariant = {
  id?: number
  sku?: string
  name?: string
  size?: string
  color?: string
  priceOverride?: number
  stock: number
}

/** Returns a Spanish message when a stock typed in the form cannot be saved, or null when all are valid. */
export function variantStockError(variants: ProductFormVariant[]): string | null {
  const bad = variants.findIndex((variant) => !Number.isInteger(variant.stock) || variant.stock < 0)
  if (bad === -1) return null
  const label = variants[bad]!.size?.trim() || `la variante ${bad + 1}`
  return `El stock de ${label} debe ser un número entero desde 0.`
}

/**
 * Turns the variant rows of "Editar producto" into what PUT /api/admin/products/:id saves.
 * Existing rows send their id; their stock only when the user changed it, so saving a name or a
 * photo never overwrites stock that an order reserved while the form was open. Rows without id
 * are new variants; rows the user removed are simply left out (the server hides them).
 */
export function buildVariantEdits(rows: ProductFormVariant[], original: ProductVariantApi[]): ProductVariantEdit[] {
  const originalStock = new Map(original.map((variant) => [variant.id, variant.stock]))
  return rows.map((row) => {
    const fields = { name: row.name || row.size || '', size: row.size || null, color: row.color || null }
    if (row.id !== undefined) {
      return originalStock.get(row.id) === row.stock ? { id: row.id, ...fields } : { id: row.id, ...fields, stock: row.stock }
    }
    return { ...fields, stock: row.stock, ...(row.sku ? { sku: row.sku } : {}), ...(row.priceOverride !== undefined ? { priceOverride: row.priceOverride } : {}) }
  })
}
