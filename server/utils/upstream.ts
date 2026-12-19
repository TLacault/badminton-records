/**
 * Fetches a page of myffbad.fr or badnet.fr, through the Cloudflare relay when
 * one is configured (production: both sites drop AWS traffic, where Vercel
 * runs) and directly otherwise (local dev).
 *
 * The relay only forwards to a fixed list of paths (relay/worker.js), so it is
 * never an open proxy. Cookies travel both ways because Badnet keeps the event
 * a page is about in its PHP session.
 */
export interface UpstreamResponse {
  status: number
  text: string
  /** `name=value` pairs from Set-Cookie, attributes dropped. */
  cookies: string[]
}

export async function upstream(
  url: string,
  init: { method?: 'GET' | 'POST', body?: URLSearchParams, cookie?: string } = {},
): Promise<UpstreamResponse> {
  const relay = process.env.MYFFBAD_RELAY_URL
  const headers: Record<string, string> = {
    'User-Agent': 'Mozilla/5.0 (compatible; badminton-records/1.0)',
    'Accept-Language': 'fr-FR,fr;q=0.9',
  }
  if (init.cookie) headers.Cookie = init.cookie
  if (init.body) headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
  if (relay) {
    headers['X-Relay-Key'] = process.env.MYFFBAD_RELAY_KEY ?? ''
    headers['X-Relay-Target'] = url
  }
  const res = await fetch(relay || url, {
    method: init.method ?? 'GET',
    headers,
    body: init.body,
    signal: AbortSignal.timeout(20_000),
  })
  return {
    status: res.status,
    text: await res.text(),
    cookies: res.headers.getSetCookie().map(c => c.split(';')[0]!.trim()),
  }
}
