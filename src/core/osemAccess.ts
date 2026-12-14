/** Where openSenseMap answers. Students' Python shows this address. */
export const OSEM_API = 'https://api.opensensemap.org'

/**
 * Where the app really asks: openSenseMap itself, which lets other websites
 * read its answers (CORS). Should it stop doing so (as for some days after
 * its new version in December 2026), give a way through the app's own server
 * as VITE_OSEM_PROXY: "/osem-api" for Vite's proxy (vite.config.ts) while
 * developing, or the path or address of one on the server when building.
 */
const proxy: string = import.meta.env.VITE_OSEM_PROXY ?? ''

/** The address to really ask: openSenseMap's go through the proxy, all others stay. */
export const reachable = (url: string, through = proxy, origin = globalThis.location?.origin) =>
  through && url.startsWith(`${OSEM_API}/`) ? new URL(through.replace(/\/$/, '') + url.slice(OSEM_API.length), origin).href : url
