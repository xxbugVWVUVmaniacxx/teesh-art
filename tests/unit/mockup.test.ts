import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { productImage } from '../../src/frontend/src/lib/mockup';

describe('productImage', () => {
  it('falls back to images[0] without designImage', () => {
    expect(
      productImage({ productId: 'test-tee-001', images: ['https://placehold.co/600x600'] }),
    ).toEqual({ src: 'https://placehold.co/600x600' });
  });

  it('uses the generated mockup with srcset when designImage is set', () => {
    const img = productImage({
      productId: 'test-tee-101',
      designImage: 'designs/stay-loud-type.svg',
      images: ['https://placehold.co/600x600'],
    });
    expect(img.src).toBe('/mockups/test-tee-101-1200.webp');
    expect(img.srcset).toBe('/mockups/test-tee-101-600.webp 600w, /mockups/test-tee-101-1200.webp 1200w');
  });
});

describe('design manifest', () => {
  const dir = path.resolve(__dirname, '../../src/frontend/src');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'designs/manifest.json'), 'utf8'));

  it('points every entry at an existing design with a hex color', () => {
    for (const [id, entry] of Object.entries<{ designImage: string; shirtColor: string }>(manifest)) {
      expect(fs.existsSync(path.join(dir, entry.designImage)), id).toBe(true);
      expect(entry.shirtColor).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });
});
