import { businessLine } from './business'
import { copperplateLine } from './copperplate'
import type { Pt } from './curve'

export type { Pt } from './curve'
export { lineLength, resample } from './curve'

export function penLineFor(hand: string): (raw: Pt[]) => Pt[] {
  return hand === 'copperplate' ? copperplateLine : businessLine
}
