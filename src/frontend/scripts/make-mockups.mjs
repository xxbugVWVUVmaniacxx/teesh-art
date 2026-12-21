/**
 * Build-time shirt mockups (runs as `prebuild`).
 *
 * For every entry in src/designs/manifest.json this composites the flat design
 * art onto a procedurally generated front-view tee in the given color and writes
 * public/mockups/<productId>-1200.webp and -600.webp.
 *
 * The blank shirt is generated here (see public/mockups/LICENSE.md): a silhouette
 * mask plus a shading map (folds, seams, weave). The same shading map drives
 *   1. the shirt color (multiply for shadows, screen-ish lift for highlights),
 *   2. a displacement pass that bends the print along fold gradients,
 *   3. the print's own shading, so the ink picks up folds and fabric texture.
 *
 * Usage: node scripts/make-mockups.mjs [productId ...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const srcDir = path.join(root, 'src');
const outDir = path.join(root, 'public', 'mockups');

const SIZE = 1200;
const FOLD_CONTRAST = 1.2; // how strongly the shading map modulates the fabric
const WIDTHS = [1200, 600];
// Print area on the chest, in 1200px space. Designs use a 600x700 viewBox.
const PRINT = { x: 380, y: 285, w: 440, h: 513 };

// ---------- deterministic noise ----------
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function noiseField(seed, blur) {
  const rand = mulberry32(seed);
  const raw = Buffer.alloc(SIZE * SIZE);
  for (let i = 0; i < raw.length; i++) raw[i] = Math.floor(rand() * 256);
  let img = sharp(raw, { raw: { width: SIZE, height: SIZE, channels: 1 } });
  if (blur > 0) img = img.blur(blur);
  const out = await img.toColourspace('b-w').raw().toBuffer();
  // normalise to roughly [-1, 1] around the mean
  let sum = 0;
  for (let i = 0; i < out.length; i++) sum += out[i];
  const mean = sum / out.length;
  let varSum = 0;
  for (let i = 0; i < out.length; i++) varSum += (out[i] - mean) ** 2;
  const sd = Math.sqrt(varSum / out.length) || 1;
  const f = new Float32Array(out.length);
  for (let i = 0; i < out.length; i++) f[i] = (out[i] - mean) / sd; // unit variance
  return f;
}

// ---------- shirt geometry ----------
const SHIRT_PATH =
  'M470,128 C520,112 680,112 730,128 ' + // back neck
  'C800,150 880,170 935,195 ' + // right shoulder
  'C1000,240 1075,340 1108,410 ' + // right sleeve top edge
  'L1008,508 C985,482 940,452 903,438 ' + // right cuff + armpit
  'C908,640 912,900 916,1092 ' + // right side seam
  'C760,1104 440,1104 284,1092 ' + // hem
  'C288,900 292,640 297,438 ' + // left side seam
  'C260,452 215,482 192,508 ' + // left armpit
  'L92,410 C125,340 200,240 265,195 ' + // left cuff + sleeve top
  'C320,170 400,150 470,128 Z';

const FRONT_NECK = 'M470,128 C505,250 695,250 730,128';

function maskSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
    <rect width="${SIZE}" height="${SIZE}" fill="#000"/>
    <path d="${SHIRT_PATH}" fill="#fff"/></svg>`;
}

function shadeSvg() {
  // 128 gray == neutral. Darker == shadow, lighter == highlight.
  const fold = (d, w, op, blur, color = "#000") =>
    `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="${op}" stroke-width="${w}" stroke-linecap="round" filter="url(#b${blur})"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <filter id="b6" filterUnits="userSpaceOnUse" x="0" y="0" width="${SIZE}" height="${SIZE}"><feGaussianBlur stdDeviation="6"/></filter>
    <filter id="b14" filterUnits="userSpaceOnUse" x="0" y="0" width="${SIZE}" height="${SIZE}"><feGaussianBlur stdDeviation="14"/></filter>
    <filter id="b26" filterUnits="userSpaceOnUse" x="0" y="0" width="${SIZE}" height="${SIZE}"><feGaussianBlur stdDeviation="26"/></filter>
    <filter id="b44" filterUnits="userSpaceOnUse" x="0" y="0" width="${SIZE}" height="${SIZE}"><feGaussianBlur stdDeviation="44"/></filter>
    <clipPath id="shirt"><path d="${SHIRT_PATH}"/></clipPath>
    <linearGradient id="side" x1="284" x2="916" y1="0" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#000" stop-opacity=".34"/><stop offset=".16" stop-color="#000" stop-opacity=".05"/>
      <stop offset=".5" stop-color="#fff" stop-opacity=".06"/>
      <stop offset=".84" stop-color="#000" stop-opacity=".05"/><stop offset="1" stop-color="#000" stop-opacity=".34"/>
    </linearGradient>
    <linearGradient id="down" x1="0" x2="0" y1="120" y2="1100" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff" stop-opacity=".07"/><stop offset=".6" stop-color="#000" stop-opacity="0"/>
      <stop offset="1" stop-color="#000" stop-opacity=".18"/>
    </linearGradient>
    <linearGradient id="sleeveL" x1="297" x2="100" y1="0" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#000" stop-opacity=".0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/>
    </linearGradient>
    <linearGradient id="sleeveR" x1="903" x2="1100" y1="0" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#000" stop-opacity=".0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/>
    </linearGradient>
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="#808080"/>
  <g clip-path="url(#shirt)">
    <rect width="${SIZE}" height="${SIZE}" fill="url(#side)"/>
    <rect width="${SIZE}" height="${SIZE}" fill="url(#down)"/>
    <rect width="${SIZE}" height="${SIZE}" fill="url(#sleeveL)"/>
    <rect width="${SIZE}" height="${SIZE}" fill="url(#sleeveR)"/>
    <!-- armpit pulls: diagonal creases running from the underarm into the torso -->
    ${fold('M300,445 C360,520 400,640 372,790', 46, 0.34, 26)}
    ${fold('M900,445 C840,520 800,640 828,790', 46, 0.34, 26)}
    ${fold('M300,455 C345,520 372,600 358,700', 12, 0.30, 6)}
    ${fold('M900,455 C855,520 828,600 842,700', 12, 0.30, 6)}
    <!-- broad drape folds across chest and belly -->
    ${fold('M470,330 C520,480 500,640 540,780', 60, 0.17, 44)}
    ${fold('M735,360 C690,520 720,660 676,830', 70, 0.20, 44)}
    ${fold('M430,560 C500,610 640,620 790,570', 50, 0.15, 26)}
    ${fold('M560,320 C590,450 575,560 600,700', 54, 0.22, 44, '#fff')}
    ${fold('M420,420 C440,540 430,680 455,840', 44, 0.20, 26, '#fff')}
    ${fold('M790,430 C770,560 790,690 770,860', 40, 0.16, 26, '#fff')}
    <!-- hem: gathered vertical wrinkles and a soft shadow line -->
    ${fold('M340,1000 C350,1040 345,1070 352,1096', 26, 0.22, 14)}
    ${fold('M470,1010 C462,1050 478,1075 470,1100', 30, 0.18, 14)}
    ${fold('M640,1020 C650,1060 636,1080 644,1104', 30, 0.20, 14)}
    ${fold('M790,1010 C800,1050 786,1075 792,1100', 28, 0.20, 14)}
    ${fold('M860,990 C866,1030 860,1070 868,1096', 24, 0.18, 14)}
    ${fold('M300,1070 C500,1085 700,1085 900,1070', 22, 0.30, 14)}
    <!-- sleeve folds -->
    ${fold('M250,260 C210,320 190,380 170,440', 30, 0.22, 14)}
    ${fold('M950,260 C990,320 1010,380 1030,440', 30, 0.22, 14)}
    ${fold('M215,350 C190,400 170,430 150,470', 16, 0.18, 6, '#fff')}
    ${fold('M985,350 C1010,400 1030,430 1050,470', 16, 0.18, 6, '#fff')}
    <!-- shoulder highlight -->
    ${fold('M480,150 C400,175 330,200 280,240', 36, 0.18, 14, '#fff')}
    ${fold('M720,150 C800,175 870,200 920,240', 36, 0.18, 14, '#fff')}
    <!-- sleeve hem seams and armscye seams -->
    <path d="M100,424 L200,522" stroke="#000" stroke-opacity=".30" stroke-width="3" fill="none"/>
    <path d="M1100,424 L1000,522" stroke="#000" stroke-opacity=".30" stroke-width="3" fill="none"/>
    <path d="M265,195 C290,300 296,380 297,438" stroke="#000" stroke-opacity=".26" stroke-width="3" fill="none"/>
    <path d="M935,195 C910,300 904,380 903,438" stroke="#000" stroke-opacity=".26" stroke-width="3" fill="none"/>
    <path d="M290,1060 L910,1060" stroke="#000" stroke-opacity=".25" stroke-width="2.5" fill="none"/>
    <!-- inner back of collar (darker) then rib band on the front neckline -->
    <path d="${FRONT_NECK} C680,140 520,140 470,128Z" fill="#000" fill-opacity=".55"/>
    <path d="M470,128 C520,112 680,112 730,128" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="10" filter="url(#b6)"/>
    <path d="${FRONT_NECK}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="40" transform="translate(0,6)" filter="url(#b14)"/>
    <path d="${FRONT_NECK}" fill="none" stroke="#fff" stroke-opacity=".30" stroke-width="30" transform="translate(0,-2)"/>
    <path d="${FRONT_NECK}" fill="none" stroke="#000" stroke-opacity=".30" stroke-width="2.5" transform="translate(0,15)"/>
    <path d="${FRONT_NECK}" fill="none" stroke="#000" stroke-opacity=".30" stroke-width="2.5" transform="translate(0,-14)"/>
  </g>
</svg>`;
}

// ---------- helpers ----------
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function isHeather(rgb) {
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  return max - min < 0.08 && l > 0.45 && l < 0.82;
}

// f is a light multiplier around 1.0. <1 darkens (multiply), >1 lifts toward white (screen-like).
function lit(c, f) {
  if (f <= 1) return c * f;
  return c + (255 - c) * (f - 1) * 0.85;
}

async function renderGray(svg) {
  return sharp(Buffer.from(svg)).resize(SIZE, SIZE).greyscale().raw().toBuffer();
}

function bilinear(src, w, h, x, y, ch) {
  if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return null;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
  const fx = x - x0, fy = y - y0;
  const o = (xx, yy, c) => src[(yy * w + xx) * 4 + c];
  return (o(x0, y0, ch) * (1 - fx) + o(x1, y0, ch) * fx) * (1 - fy) +
         (o(x0, y1, ch) * (1 - fx) + o(x1, y1, ch) * fx) * fy;
}

// ---------- main ----------
async function loadDesign(designImage) {
  let input;
  if (/^https?:\/\//.test(designImage)) {
    const res = await fetch(designImage);
    if (!res.ok) throw new Error(`design fetch failed: ${designImage}`);
    input = Buffer.from(await res.arrayBuffer());
  } else {
    input = fs.readFileSync(path.join(srcDir, designImage));
  }
  // librsvg renders <text> with whatever fonts the build machine has, so CI and
  // local output would differ. Designs must ship text outlined to paths.
  if (/\.svg$/i.test(designImage) && /<text\b/.test(input.toString('utf8'))) {
    throw new Error(`${designImage} contains <text>; outline text to paths before committing`);
  }
  // Render at 2x print size for crisp edges before the displacement resample.
  const { data, info } = await sharp(input, { density: 144 })
    .resize(PRINT.w * 2, PRINT.h * 2, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(srcDir, 'designs', 'manifest.json'), 'utf8'));
  const only = process.argv.slice(2);
  const ids = Object.keys(manifest).filter((id) => only.length === 0 || only.includes(id));
  fs.mkdirSync(outDir, { recursive: true });

  const [maskG, shadeG] = await Promise.all([renderGray(maskSvg()), renderGray(shadeSvg())]);
  const fine = await noiseField(7, 0.9);   // weave
  const mid = await noiseField(11, 5);     // cloth mottling
  const speck = await noiseField(23, 0.6); // heather flecks

  // Smoothed shade -> gradient field for the displacement pass.
  const smooth = await sharp(shadeG, { raw: { width: SIZE, height: SIZE, channels: 1 } })
    .blur(4).toColourspace('b-w').raw().toBuffer();

  // Soft drop shadow + studio backdrop (shared by all colors).
  const shadowBuf = await sharp(maskG, { raw: { width: SIZE, height: SIZE, channels: 1 } })
    .blur(22).toColourspace('b-w').raw().toBuffer();

  for (const id of ids) {
    const { designImage, shirtColor } = manifest[id];
    const base = hexToRgb(shirtColor);
    const heather = isHeather(base);
    const design = await loadDesign(designImage);

    const out = Buffer.alloc(SIZE * SIZE * 3);
    const DISP = 1400; // displacement strength (px per unit of shade gradient)

    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const i = y * SIZE + x;
        const o = i * 3;

        // backdrop
        const dx0 = (x - 600) / 700, dy0 = (y - 560) / 700;
        const bg = 244 - 26 * Math.min(1, Math.hypot(dx0, dy0));
        const sh = shadowBuf[(Math.min(SIZE - 1, y - 14 < 0 ? 0 : y - 14)) * SIZE + x] / 255;
        let r = bg * (1 - 0.30 * sh), g = r, b = r;

        const m = maskG[i] / 255;
        if (m > 0) {
          // light multiplier from shade + weave + mottling
          let f = 1 + (shadeG[i] / 128 - 1) * FOLD_CONTRAST + fine[i] * 0.016 + mid[i] * 0.008;
          if (heather) f += speck[i] * 0.022 + fine[i] * 0.01;
          let sr = lit(base[0], f), sg = lit(base[1], f), sb = lit(base[2], f);

          // --- print: displace sample position by the shade gradient (follows folds)
          const gx = (smooth[y * SIZE + Math.min(SIZE - 1, x + 2)] - smooth[y * SIZE + Math.max(0, x - 2)]) / 4;
          const gy = (smooth[Math.min(SIZE - 1, y + 2) * SIZE + x] - smooth[Math.max(0, y - 2) * SIZE + x]) / 4;
          const px = (x - PRINT.x - gx * DISP / 255 * -1) / PRINT.w * design.w;
          const py = (y - PRINT.y - gy * DISP / 255 * -1) / PRINT.h * design.h;
          const a = bilinear(design.data, design.w, design.h, px, py, 3);
          if (a !== null && a > 0) {
            const dr = bilinear(design.data, design.w, design.h, px, py, 0);
            const dg = bilinear(design.data, design.w, design.h, px, py, 1);
            const db = bilinear(design.data, design.w, design.h, px, py, 2);
            // ink takes the same light as the fabric, a touch less contrast, and
            // lets a little weave show through (fiber tooth).
            const fi = 1 + (f - 1) * 0.92 + fine[i] * 0.03;
            const alpha = (a / 255) * (0.93 + 0.05 * mid[i]) * (1 - 0.06 * Math.max(0, fine[i]));
            const A = Math.min(1, Math.max(0, alpha));
            sr = sr * (1 - A) + lit(dr, fi) * A;
            sg = sg * (1 - A) + lit(dg, fi) * A;
            sb = sb * (1 - A) + lit(db, fi) * A;
          }
          r = r * (1 - m) + sr * m; g = g * (1 - m) + sg * m; b = b * (1 - m) + sb * m;
        }
        out[o] = r < 0 ? 0 : r > 255 ? 255 : r;
        out[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
        out[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      }
    }

    for (const w of WIDTHS) {
      let img = sharp(out, { raw: { width: SIZE, height: SIZE, channels: 3 } });
      if (w !== SIZE) img = img.resize(w, w, { kernel: 'lanczos3' });
      await img.webp({ quality: 84 }).toFile(path.join(outDir, `${id}-${w}.webp`));
    }
    console.log(`mockup: ${id} (${shirtColor}${heather ? ', heather' : ''}) -> public/mockups/${id}-{1200,600}.webp`);
  }
}

main().catch((err) => {
  console.error('make-mockups failed:', err);
  process.exit(1);
});
