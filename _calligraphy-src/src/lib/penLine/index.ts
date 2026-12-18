import { businessLine } from './business'
import type { Pt } from './curve'

export type { Pt } from './curve'
export { lineLength, resample } from './curve'

export function penLineFor(_hand: string): (raw: Pt[]) => Pt[] {
  return businessLine
}
