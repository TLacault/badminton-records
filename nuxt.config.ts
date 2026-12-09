import tailwindcss from '@tailwindcss/vite'

// Set by the Pages workflow to `/<repo>/` for a project site, `/` for a user
// site or custom domain. `app.head` is plain data that Vite never rewrites,
// so its URLs have to be joined by hand. Mirrors app/utils/asset.ts, which
// does the same for `:src` bindings at runtime.
const baseURL = process.env.NUXT_APP_BASE_URL || '/'
const withBase = (path: string) => `${baseURL.replace(/\/$/, '')}/${path.replace(/^\//, '')}`

// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['@nuxtjs/supabase'],
  css: ['~/assets/css/main.css'],
  app: {
    // Exit is shorter than enter so a click feels answered rather than
    // acknowledged-then-processed.
    pageTransition: { name: 'page', mode: 'out-in' },
    head: {
      htmlAttrs: { lang: 'en' },
      link: [
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@400;500;600;700&family=Barlow:wght@300;400;500;600;700&display=swap',
        },
        // The .ico carries the 16 and 32 for older browsers; the PNGs are what
        // anything current actually picks. The mark is white on transparent,
        // so it reads on a dark tab strip and washes out on a light one; the
        // manifest's background_color is dark for the same reason, so the
        // standalone splash does not put white on white.
        { rel: 'icon', type: 'image/x-icon', href: withBase('/favicon.ico') },
        { rel: 'icon', type: 'image/png', sizes: '32x32', href: withBase('/favicon-32x32.png') },
        { rel: 'icon', type: 'image/png', sizes: '16x16', href: withBase('/favicon-16x16.png') },
        { rel: 'apple-touch-icon', sizes: '180x180', href: withBase('/apple-touch-icon.png') },
        // Icon `src`s inside the manifest are relative to the manifest's own
        // URL, so they follow baseURL without needing withBase applied to them.
        { rel: 'manifest', href: withBase('/site.webmanifest') },
      ],
      meta: [
        { name: 'theme-color', content: '#08070a', media: '(prefers-color-scheme: dark)' },
        { name: 'theme-color', content: '#f4f3f6', media: '(prefers-color-scheme: light)' },
      ],
      noscript: [
        {
          // Scroll reveals render hidden and are unhidden by an observer. With
          // no JS that observer never runs, so the server-rendered content
          // would be present but invisible.
          innerHTML: '<style>.reveal-hidden{opacity:1!important;transform:none!important}</style>',
        },
      ],
      script: [
        {
          // Runs before the body paints, so the stored theme is on <html>
          // by first paint and there is no white flash on a dark-mode reload.
          // Nothing here is reactive — the class is Vue's source of truth on
          // mount, never the other way round, so hydration cannot mismatch.
          innerHTML: `(function(){try{var s=localStorage.getItem('ust-theme');var d=s?s==='dark':!window.matchMedia('(prefers-color-scheme: light)').matches;document.documentElement.classList.toggle('dark',d);document.documentElement.style.colorScheme=d?'dark':'light'}catch(e){document.documentElement.classList.add('dark')}})()`,
          tagPosition: 'head',
          tagPriority: 'critical',
        },
      ],
    },
  },
  runtimeConfig: {
    // Server-only: the key must never reach the client, so this sits outside
    // `public`. Named plainly rather than NUXT_-prefixed because that is how
    // it was issued and stored in .env.
    youtubeApiKey: process.env.YOUTUBE_API_KEY ?? '',
    youtubeChannelHandle: process.env.YOUTUBE_CHANNEL_HANDLE ?? 'badrec-tim',
    // OAuth as the channel owner: lists unlisted uploads (the raw matches).
    youtubeClientId: process.env.YOUTUBE_CLIENT_ID ?? '',
    youtubeClientSecret: process.env.YOUTUBE_CLIENT_SECRET ?? '',
    youtubeRefreshToken: process.env.YOUTUBE_REFRESH_TOKEN ?? '',
    // The player lookup scrapes myffbad.fr, which answers anonymously. No
    // credentials, so nothing to configure here.
  },
  vite: {
    plugins: [tailwindcss()],
  },
  // Links load their page's code as soon as they show, and again on hover or
  // focus: the next tool is usually ready before the click.
  experimental: {
    defaults: { nuxtLink: { prefetchOn: { visibility: true, interaction: true } } },
  },
  // The clip editor now lives on each match (/admin/matches/:id/clip); old links land on the list.
  routeRules: {
    '/reel': { redirect: '/admin' },
    '/clip': { redirect: '/admin' },
  },
  nitro: {
    prerender: {
      // /admin needs a signed-in admin session, which a build does not have:
      // every route under it would render the login redirect and freeze that
      // into HTML. It stays client-rendered, reached through the SPA fallback.
      ignore: ['/admin'],
    },
  },
  supabase: {
    // Route protection is handled by app/middleware/admin.ts, which guards
    // /admin/** only. The module's global redirect would force us to
    // enumerate every public route in `exclude` instead.
    redirect: false,
  },
})
