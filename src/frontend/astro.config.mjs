// @ts-check
import { defineConfig } from 'astro/config';

import react from '@astrojs/react';

// https://astro.build/config
export default defineConfig({
  output: 'static',
  // PR previews build with ASTRO_BASE=/pr-<N>; production leaves it unset.
  base: process.env.ASTRO_BASE || '/',
  integrations: [react()],
});
