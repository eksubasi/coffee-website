/**
 * Wishlist (KAN-63). Backend contract (backend/wishlist, KAN-62), customers only:
 *   GET    /api/wishlist           [{product: {id, name, model, price, image, in_stock}, created_at}]  (newest first)
 *   POST   /api/wishlist           {product_id}  201 added, 200 already saved
 *   DELETE /api/wishlist/<id>      204; 404 if it was not on the list
 */
import { api } from '@/lib/api'
import { imageUrl } from '@/lib/catalog'

export interface WishlistProduct {
  id: number
  name: string
  model: string
  price: number
  imageUrl?: string
  inStock: boolean
}

export interface WishlistItem {
  product: WishlistProduct
  createdAt: string
}

type Raw = Record<string, unknown>

export function normaliseWishlistItem(raw: Raw): WishlistItem {
  const p = (raw.product ?? {}) as Raw
  return {
    createdAt: String(raw.created_at ?? ''),
    product: {
      id: Number(p.id),
      name: String(p.name ?? ''),
      model: String(p.model ?? ''),
      price: Number(p.price),
      imageUrl: imageUrl(p.image),
      inStock: Boolean(p.in_stock),
    },
  }
}

export async function getWishlist(): Promise<WishlistItem[]> {
  return (await api<Raw[]>('/api/wishlist')).map(normaliseWishlistItem)
}

export async function addToWishlist(productId: number): Promise<void> {
  await api('/api/wishlist', { method: 'POST', json: { product_id: productId } })
}

export async function removeFromWishlist(productId: number): Promise<void> {
  await api(`/api/wishlist/${productId}`, { method: 'DELETE' })
}
