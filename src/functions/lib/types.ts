export interface Product {
  productId: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  images: string[];
  sizes: Record<string, { available: boolean }>;
  status: 'active' | 'draft' | 'archived';
  createdAt: string;
  updatedAt: string;
  /** Printful catalog variant IDs per size (e.g. { S: 4011, M: 4012, ... }). Optional until mapped. */
  printfulVariantIds?: Record<string, number>;
  /** Publicly-fetchable print file URL for this design. Optional until real artwork exists. */
  printFileUrl?: string;
}
