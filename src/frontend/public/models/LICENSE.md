# 3D model licenses

## tshirt.glb

- **Source:** "T-shirt" — https://poly.pizza/m/bdOMzzh-fSl
- **Author:** Poly by Google
- **License:** Creative Commons Attribution 3.0 (CC-BY 3.0) — https://creativecommons.org/licenses/by/3.0/
- **Attribution (required):** "T-shirt" by Poly by Google, via Poly Pizza, licensed under CC-BY 3.0.
- **Changes made:** merged the source's colored pattern meshes into one surface, dropped the
  original materials, centered/rescaled, welded vertices, recomputed smooth normals, and applied
  meshopt compression + quantization. The chest print is a runtime decal, not part of the file.
  Rebuild with `node scripts/build-shirt-model.mjs <source.glb>`.

A CC0 alternative was evaluated ("T-Shirt and Hanger" by plaggy, OpenGameArt) but rejected: it is a
flat Second Life sculpt map with the hanger fused in, which does not hold up at a three-quarter angle.
