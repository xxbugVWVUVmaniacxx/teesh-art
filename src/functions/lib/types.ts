export interface Product {
  productId: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  images: string[];
  /** Flat design art (path under src/frontend/src or URL). When set, the storefront uses a generated shirt mockup. */
  designImage?: string;
  /** Shirt color as hex, e.g. #111111. */
  shirtColor?: string;
  sizes: Record<string, { available: boolean }>;
  status: 'active' | 'draft' | 'archived';
  createdAt: string;
  updatedAt: string;
}
