# Mockup assets

Files named `<productId>-<width>.webp` in this folder are generated at build time by
`src/frontend/scripts/make-mockups.mjs` (the `prebuild` npm step). They are git-ignored.

## Base shirt

Source: generated procedurally by `make-mockups.mjs` (SVG silhouette plus a synthetic shading
map and seeded noise, rendered with `sharp`). No third-party photo or render is used.

License: original work for this repository, no third-party license or attribution required.
It carries the same license as the rest of the repo and is free for commercial use.

If the generated shirt is later replaced with a photo, record the photo's source URL, author and
license here (it must permit commercial use).

## Designs

Designs in `src/frontend/src/designs/` are placeholders created for this repo and are marked
"PLACEHOLDER". Replace them with real artwork before launch.

Design text is outlined to paths (no `<text>` elements) so mockups render identically on any
build machine; `make-mockups.mjs` rejects SVG designs that still contain `<text>`. The outlines
come from Anton and Space Grotesk (SIL Open Font License 1.1, commercial use allowed).
