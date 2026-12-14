/** Where openSenseMap answers. Students' Python shows this address. */
export const OSEM_API = 'https://api.opensensemap.org'

/**
 * Where the app really asks. Since its new version (December 2026)
 * openSenseMap doesn't allow other websites to read its answers (no CORS
 * header), so the browser needs a way through the app's own server: while
 * developing, Vite's proxy (vite.config.ts); on a server, the path or address
 * given as VITE_OSEM_PROXY when building. Without one it is asked directly.
 */
const proxy: string = import.meta.env.VITE_OSEM_PROXY ?? (import.meta.env.DEV ? '/osem-api' : '')

/** The address to really ask: openSenseMap's go through the proxy, all others stay. */
export const reachable = (url: string, through = proxy, origin = globalThis.location?.origin) =>
  through && url.startsWith(`${OSEM_API}/`) ? new URL(through.replace(/\/$/, '') + url.slice(OSEM_API.length), origin).href : url
