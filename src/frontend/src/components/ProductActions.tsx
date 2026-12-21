import { useState } from 'react';
import SizeSelector from './SizeSelector';
import AddToCart from './AddToCart';
import { SIZE_DEFAULT_PREFERENCE } from '../lib/sizes';

interface Props {
  productId: string;
  name: string;
  priceCents: number;
  image: string;
  sizes: Record<string, { available: boolean }>;
}

function getDefaultSize(sizes: Record<string, { available: boolean }>): string | null {
  for (const size of SIZE_DEFAULT_PREFERENCE) {
    if (sizes[size]?.available) return size;
  }
  return null;
}

export default function ProductActions({ productId, name, priceCents, image, sizes }: Props) {
  const [selectedSize, setSelectedSize] = useState<string | null>(() => getDefaultSize(sizes));

  return (
    <div className="product-actions">
      <SizeSelector
        sizes={sizes}
        selectedSize={selectedSize}
        onSizeChange={setSelectedSize}
      />
      <AddToCart
        productId={productId}
        name={name}
        priceCents={priceCents}
        image={image}
        selectedSize={selectedSize}
        disabled={selectedSize === null}
      />
      {selectedSize === null && (
        <p className="status-note status-note--warn" role="status">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" strokeWidth="2.5" />
          </svg>
          Sold out in every size
        </p>
      )}
    </div>
  );
}
