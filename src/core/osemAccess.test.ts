import { describe, expect, it } from 'vitest'

import { reachable } from './osemAccess'

describe('reachable', () => {
  it('asks openSenseMap through the proxy, and nothing else', () => {
    const at = (url: string, through = '/osem-api') => reachable(url, through, 'http://localhost:5173')
    expect(at('https://api.opensensemap.org/boxes?bbox=1%2C2')).toBe('http://localhost:5173/osem-api/boxes?bbox=1%2C2')
    expect(at('https://api.opensensemap.org/boxes', 'https://proxy.example/osem/')).toBe('https://proxy.example/osem/boxes')
    expect(at('https://example.org/boxes')).toBe('https://example.org/boxes')
    expect(at('https://api.opensensemap.org/boxes', '')).toBe('https://api.opensensemap.org/boxes')
  })
})
