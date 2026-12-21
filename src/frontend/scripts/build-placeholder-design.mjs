// Renders the placeholder chest graphic used by the homepage hero.
// Usage: node scripts/build-placeholder-design.mjs [out.png]
// Swap the output for real artwork by passing a different `designUrl` to <ShirtHero>.
import sharp from 'sharp';

const out = process.argv[2] ?? 'public/designs/placeholder-hero.png';
const SIZE = 1024;
const INK = '#F4F1EA'; // off-white print ink
const ACCENT = '#E69F00'; // safety orange

// Deterministic "worn print" speckles punched out of the ink.
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const speckles = Array.from({ length: 900 }, () => {
  const r = rand() < 0.9 ? 1 + rand() * 2.5 : 4 + rand() * 6;
  return `<circle cx="${(rand() * SIZE).toFixed(1)}" cy="${(rand() * SIZE).toFixed(1)}" r="${r.toFixed(1)}" fill="#000"/>`;
}).join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <mask id="wear">
      <rect width="100%" height="100%" fill="#fff"/>
      ${speckles}
    </mask>
  </defs>
  <g mask="url(#wear)" font-family="Impact, 'Arial Black', 'Helvetica Neue', sans-serif" text-anchor="middle">
    <!-- top banner -->
    <rect x="182" y="110" width="660" height="76" fill="${ACCENT}"/>
    <text x="512" y="167" font-size="50" letter-spacing="8" fill="#111">EST. 2026 · SK8 DEPT</text>

    <!-- main wordmark with offset drop -->
    <g transform="translate(512 450) skewX(-10)">
      <text x="14" y="14" font-size="300" letter-spacing="-4" fill="${ACCENT}">TEESH</text>
      <text x="0" y="0" font-size="300" letter-spacing="-4" fill="${INK}">TEESH</text>
    </g>

    <!-- stripe bar -->
    <g transform="translate(512 500)">
      <rect x="-330" y="0" width="660" height="22" fill="${INK}"/>
      <rect x="-330" y="36" width="660" height="10" fill="${INK}"/>
    </g>

    <!-- second line -->
    <g transform="translate(512 770) skewX(-10)">
      <text x="0" y="0" font-size="210" letter-spacing="24" fill="none" stroke="${INK}" stroke-width="9">ART</text>
    </g>

    <!-- lightning bolts -->
    <path d="M170 800 l50 -100 h-34 l42 -84 h60 l-38 70 h38 l-92 146 z" fill="${ACCENT}"/>
    <path d="M854 800 l-50 -100 h34 l-42 -84 h-60 l38 70 h-38 l92 146 z" fill="${ACCENT}"/>

    <!-- placeholder tag -->
    <text x="512" y="900" font-size="44" letter-spacing="14" fill="${INK}" opacity="0.75">PLACEHOLDER</text>
  </g>
</svg>`;

await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true, quality: 90 }).toFile(out);
console.log(`wrote ${out}`);
