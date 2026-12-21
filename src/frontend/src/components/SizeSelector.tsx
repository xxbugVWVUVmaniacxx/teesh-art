import { useId } from 'react';
import { SIZE_DISPLAY_ORDER } from '../lib/sizes';

interface Props {
  sizes: Record<string, { available: boolean }>;
  selectedSize: string | null;
  onSizeChange: (size: string) => void;
}

export default function SizeSelector({ sizes, selectedSize, onSizeChange }: Props) {
  const labelId = useId();
  const anyUnavailable = SIZE_DISPLAY_ORDER.some((size) => !(sizes[size]?.available ?? false));

  return (
    <div className="size-field" role="group" aria-labelledby={labelId}>
      <div className="size-legend">
        <span id={labelId}>Size{selectedSize ? `: ${selectedSize}` : ''}</span>
        {anyUnavailable && (
          <span className="size-legend-key" aria-hidden="true">
            <span className="size-legend-swatch" /> Sold out
          </span>
        )}
      </div>
      <div className="size-selector">
        {SIZE_DISPLAY_ORDER.map((size) => {
          const available = sizes[size]?.available ?? false;
          const selected = size === selectedSize;

          let className = 'size-pill';
          if (!available) {
            className += ' size-pill--unavailable';
          } else if (selected) {
            className += ' size-pill--selected';
          }

          return (
            <button
              key={size}
              type="button"
              className={className}
              onClick={() => available && onSizeChange(size)}
              aria-disabled={!available}
              aria-pressed={selected}
              aria-label={`Size ${size}${!available ? ' (unavailable)' : ''}`}
              title={!available ? `${size} is sold out` : undefined}
            >
              {size}
            </button>
          );
        })}
      </div>
    </div>
  );
}
