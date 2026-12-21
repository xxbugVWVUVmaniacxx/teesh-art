import type { Product } from './types';
import { withBase } from './url';

/** Widths emitted by scripts/make-mockups.mjs. Keep in sync with WIDTHS there. */
export const MOCKUP_WIDTHS = [600, 1200] as const;

export interface ProductImage {
  src: string;
  srcset?: string;
}

/**
 * Image attributes for a product. Products with a `designImage` use the generated
 * shirt mockup (with srcset); everything else keeps using `images[0]`.
 */
export function productImage(product: Pick<Product, 'productId' | 'designImage' | 'images'>): ProductImage {
  if (!product.designImage) {
    return { src: product.images[0] };
  }
  const url = (w: number) => withBase(`/mockups/${product.productId}-${w}.webp`);
  return {
    src: url(1200),
    srcset: MOCKUP_WIDTHS.map((w) => `${url(w)} ${w}w`).join(', '),
  };
}
