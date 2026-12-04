import type { Hand } from '../lib/song'

export type { Instrument } from '../lib/song'

/** One colour per part: the right hand or melody, and the left hand or bass */
export const PART_COLOR: Record<Hand, string> = { R: 'var(--hot)', L: 'var(--role-5)' }
export const DARK_TEXT = '#1f1b16'

/**
 * A stage hands over its "move to this beat" function (and null when it goes
 * away), so the transport can scroll it on every animation frame without
 * re-rendering anything.
 */
export type StageFrame = (move: ((beat: number) => void) | null) => void
