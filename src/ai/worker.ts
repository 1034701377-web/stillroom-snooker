import { chooseTurn } from './search.ts'
import type { TurnRequest } from './types.ts'

self.onmessage = (event: MessageEvent<TurnRequest>) => {
  self.postMessage(chooseTurn(event.data))
}
