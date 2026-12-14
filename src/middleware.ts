import NextAuth from 'next-auth'
import { authConfig } from './auth.config'

const { auth } = NextAuth(authConfig)

export default auth

export const config = {
  // Node, not the edge: the launch countdown reads its time from the database (server/services/launchSettings.ts)
  runtime: 'nodejs',
  // Skip Next internals and static files from /public (logo, favicon, fonts, the captions' person-finding model, the pro
  // edit graphics renderer the editor runs live: /scenes/, scripts/sync-scenes.mjs)
  matcher: ['/((?!_next/static|_next/image|favicon.ico|scenes/|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|ttf|woff2?|tflite)$).*)'],
}
