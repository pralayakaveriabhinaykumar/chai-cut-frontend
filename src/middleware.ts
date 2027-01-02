import NextAuth from 'next-auth'
import { authConfig } from './auth.config'

const { auth } = NextAuth(authConfig)

export default auth

export const config = {
  // Node, not the edge: the launch countdown reads its time from the database (server/services/launchSettings.ts)
  runtime: 'nodejs',
  // Skip Next internals and static files from /public (logo, favicon, fonts, the captions' person-finding model, the pro
  // edit graphics renderer the editor runs live: /scenes/, scripts/sync-scenes.mjs), and the local test page's files
  // (api/dev/ready-templates/, up to 500 MB, there only on a dev server; its routes ask for the sign-in themselves):
  // a request that passes here is kept in memory, and cut short at next.config.ts's limit
  matcher: ['/((?!_next/static|_next/image|favicon.ico|scenes/|api/dev/ready-templates/|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|ttf|woff2?|tflite)$).*)'],
}
