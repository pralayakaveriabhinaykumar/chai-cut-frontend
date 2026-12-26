/**
 * Spec 015 device engine: the Web Worker. Loaded only when a file is picked (engine.ts makes it), so
 * nothing runs on the page's own thread and nothing is downloaded for people who never upload.
 * One request in, one answer out (engineCore.ts).
 */
import { handleEngineRequest, type EngineRequest } from './engineCore'

const scope = self as unknown as {
  onmessage: ((e: { data: EngineRequest }) => void) | null
  postMessage(message: unknown): void
}
scope.onmessage = e => { void handleEngineRequest(e.data).then(reply => scope.postMessage(reply)) }
