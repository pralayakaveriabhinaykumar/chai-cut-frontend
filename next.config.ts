import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  devIndicators: false,
  // The code version a browser tab runs (Railway's commit at build time), sent with a crash report
  // (lib/reportClientError.ts): a tab left open from before an update shows an older one
  env: { NEXT_PUBLIC_APP_VERSION: (process.env.RAILWAY_GIT_COMMIT_SHA ?? 'local').slice(0, 12) },
  // A release with several website copies: old and new run side by side for a moment. With the version on every request, a
  // tab from the old one that meets the new one reloads the page instead of breaking on files that are gone
  ...(process.env.RAILWAY_GIT_COMMIT_SHA ? { deploymentId: process.env.RAILWAY_GIT_COMMIT_SHA.slice(0, 12) } : {}),
  // React's compiler, only for components marked 'use memo' (the editor): it keeps the parts of the
  // editor that didn't change, so a drag no longer rebuilds the whole editor on every mouse move
  // (measured 2026-10-26: half the main-thread work per drag, the same saves)
  reactCompiler: { compilationMode: 'annotation' },
  // Let phones/laptops on the same Wi-Fi open the dev server (http://192.168.x.x:3000).
  // Next blocks dev scripts for non-localhost origins otherwise, so nothing is interactive.
  allowedDevOrigins: ['192.168.*.*', '10.*.*.*'],
  // The mascot picture (the loader's panda) is kept by the browser for a week, so the loader shows it at once
  async headers() {
    return [
      { source: '/mascot/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=2592000' }] },
      // The pro edit's graphics renderer and its fonts: the editor runs the renderer in a sandboxed frame (its own,
      // empty origin: an icon's markup can never reach the editor or the account), so the fonts it loads are
      // cross-origin reads and need saying so; a day in the browser's cache (scripts/sync-scenes.mjs changes them)
      ...['/scenes/:path*', '/caption-fonts/:path*'].map(source => ({ source, headers: [
        { key: 'Access-Control-Allow-Origin', value: '*' },
        { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
      ] })),
      // Every page: no other site may show ours inside a frame (clickjacking), HTTPS only, files
      // read as the type they say they are, and no camera or location; the microphone only for our own
      // pages (the editor's Record voice, 2026-11-25), never for a site shown inside ours
      { source: '/:path*', headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
      ] },
    ]
  },
  experimental: {
    // The most of a request the site takes. The middleware keeps a copy of it in memory BEFORE anyone is asked to sign
    // in, so it is kept small (it was 2 GB until 2 Jan 2027: a few requests from anyone could fill the memory). The
    // biggest real one is a photo put on a clip: 25 MB and its form. Videos, songs for Pro edit and reference reels go
    // straight to storage, never through here. Over the limit Next hands on only the first 32 MB, so each route that
    // takes a file also refuses by its own, smaller limit (server/formUnder.ts). server/bodyLimit.test.ts holds both.
    middlewareClientMaxBodySize: 32 * 1024 * 1024,
    // Next.js's upgrade agent keeps this app on security releases (next upgrade --agent=security, 2026-11-22)
    agentUpgrade: 'security',
  },
}

export default nextConfig
