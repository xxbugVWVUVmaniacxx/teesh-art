// '' in production (base '/'), '/pr-<N>' in PR previews (ASTRO_BASE, see astro.config.mjs).
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Prefixes a root-relative path, such as '/cart', with the site's base path. */
export function withBase(path: string): string {
  return `${BASE}${path}`;
}
