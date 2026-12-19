/**
 * Relay for myffbad.fr and badnet.fr. Both drop connections from AWS, where
 * Vercel runs, so the app's server asks this worker instead.
 *
 * A shared key and a fixed list of upstream paths: it relays the few pages the
 * app reads, for our app only, and is never an open proxy.
 *
 *   X-Relay-Target: <full URL>   → that URL, if it starts with an allowed prefix
 *   (no target)                  → the MyFFBaD player search, with the query
 *
 * It also wakes the app every hour (wrangler.toml cron) to refresh the
 * tournament list: Vercel's free plan only runs its own crons once a day.
 */
const PLAYER_SEARCH = 'https://myffbad.fr/recherche/joueur'
const ALLOWED = [
  'https://myffbad.fr/recherche/',
  'https://badnet.fr/tournoi/public',
  'https://badnet.fr/index.php',
]

export default {
  async fetch(request, env) {
    if (!env.RELAY_KEY || request.headers.get('X-Relay-Key') !== env.RELAY_KEY) {
      return new Response('Forbidden', { status: 403 })
    }
    const target = request.headers.get('X-Relay-Target')
    let upstream
    if (target) {
      if (!ALLOWED.some(prefix => target.startsWith(prefix))) {
        return new Response('Target not allowed', { status: 403 })
      }
      upstream = new URL(target)
    }
    else {
      upstream = new URL(PLAYER_SEARCH)
      upstream.search = new URL(request.url).search
    }

    const headers = { 'User-Agent': request.headers.get('User-Agent') ?? 'badminton-records/1.0' }
    for (const name of ['Cookie', 'Content-Type', 'Accept-Language']) {
      const value = request.headers.get(name)
      if (value) headers[name] = value
    }
    const res = await fetch(upstream, {
      method: request.method,
      headers,
      body: request.method === 'POST' ? await request.text() : undefined,
      redirect: 'follow',
    })
    const out = new Headers({ 'Content-Type': res.headers.get('Content-Type') ?? 'text/html' })
    for (const cookie of res.headers.getSetCookie()) out.append('Set-Cookie', cookie)
    return new Response(res.body, { status: res.status, headers: out })
  },

  async scheduled(_event, env, ctx) {
    if (!env.APP_URL || !env.RELAY_KEY) return
    ctx.waitUntil(fetch(`${env.APP_URL}/api/cron/tournaments`, {
      headers: { 'X-Relay-Key': env.RELAY_KEY },
    }))
  },
}
