export type Hand = 'R' | 'L'
export type Instrument = 'piano' | 'guitar'

/** One note of a piece. Times are in beats (quarter notes) from the start. */
export type SongNote = {
  midi: number
  start: number
  dur: number
  hand: Hand
  /** 1 = thumb … 5 = little finger. Suggested when the file doesn't give one. */
  finger?: number
}

export type Song = {
  id: string
  title: string
  by?: string
  bpm: number
  /** Start beat of every bar, so bar numbers follow time-signature changes */
  bars: number[]
  notes: SongNote[]
  builtin?: boolean
  /** Which instrument's library an imported piece belongs to (piano when missing) */
  instrument?: Instrument
}

/** A stretch of music one hand can play without moving along the keyboard */
export type Position = { hand: Hand; start: number; low: number; high: number }

/** Notes that start together */
export type Group = { start: number; notes: SongNote[] }

export const songEnd = (song: Song) =>
  Math.max(song.bars[song.bars.length - 1] ?? 0, ...song.notes.map((n) => n.start + n.dur))

export function groupByStart(notes: SongNote[]): Group[] {
  const groups: Group[] = []
  for (const n of notes) {
    const last = groups[groups.length - 1]
    if (last && Math.abs(last.start - n.start) < 0.02) last.notes.push(n)
    else groups.push({ start: n.start, notes: [n] })
  }
  return groups
}

/** The widest reach of one hand position (an octave) and how many keys it may use */
const MAX_SPAN = 12
const MAX_KEYS = 5
/** Up to a fifth the hand is relaxed; beyond that the fingers spread out */
const RELAXED_SPAN = 7
/** How far (in notes) a move may slide while looking for its most natural spot */
const SLIDE = 24

/** The keys a run of groups needs, and whether one hand position can cover them */
function reach(groups: Group[], from: number, to: number) {
  const keys = new Set<number>()
  for (let i = from; i < to; i++) for (const n of groups[i].notes) keys.add(n.midi)
  const low = Math.min(...keys)
  const high = Math.max(...keys)
  return { low, high, count: keys.size, fits: high - low <= MAX_SPAN && keys.size <= MAX_KEYS }
}

/**
 * Splits one hand's notes into hand positions. First it finds the fewest
 * moves that can play everything; then each move slides to where the hand
 * travels least, chord shapes stay whole and there is time to get there, so
 * moves land between chords or phrases rather than in the middle of one.
 */
function splitIntoPositions(groups: Group[]): [number, number][] {
  const n = groups.length
  const best = new Array<number>(n + 1).fill(Infinity)
  const from = new Array<number>(n + 1).fill(0)
  best[0] = 0
  for (let i = 1; i <= n; i++) {
    let lo = Infinity
    let hi = -Infinity
    const keys = new Set<number>()
    for (let j = i - 1; j >= 0; j--) {
      for (const note of groups[j].notes) {
        lo = Math.min(lo, note.midi)
        hi = Math.max(hi, note.midi)
        keys.add(note.midi)
      }
      // A single chord too wide for these rules still has to be played somehow
      if ((hi - lo > MAX_SPAN || keys.size > MAX_KEYS) && j < i - 1) break
      if (best[j] + 1 < best[i]) {
        best[i] = best[j] + 1
        from[i] = j
      }
    }
  }
  const cuts = [n]
  while (cuts[0] > 0) cuts.unshift(from[cuts[0]])

  for (let k = 1; k < cuts.length - 1; k++) {
    const start = cuts[k - 1]
    const end = cuts[k + 1]
    let lowest = Infinity
    for (let cut = Math.max(start + 1, cuts[k] - SLIDE); cut <= Math.min(end - 1, cuts[k] + SLIDE); cut++) {
      const before = reach(groups, start, cut)
      const after = reach(groups, cut, end)
      if (!before.fits || !after.fits) continue
      const travel = Math.abs(before.low - after.low) + Math.abs(before.high - after.high)
      // Equal travel: keep chord shapes whole, then move where there is most time to
      const time = Math.min(4, groups[cut].start - groups[cut - 1].start)
      const cost = travel * 100 + (before.count + after.count) * 10 - time
      if (cost < lowest) {
        lowest = cost
        cuts[k] = cut
      }
    }
  }
  return cuts.slice(1).map((cut, k) => [cuts[k], cut])
}

/** Finger for each key of one position, counted outward from the thumb */
function fingersFor(keys: number[], hand: Hand) {
  const lo = keys[0]
  const hi = keys[keys.length - 1]
  const wide = hi - lo > RELAXED_SPAN
  const guess = (d: number): number =>
    wide
      ? d === 0
        ? 1
        : d <= 5
          ? 2
          : d <= 8
            ? 3
            : d <= 10
              ? 4
              : 5
      : d === 0
        ? 1
        : d <= 2
          ? 2
          : d <= 4
            ? 3
            : d <= 6
              ? 4
              : 5
  // Thumb side first: the lowest key for the right hand, the highest for the left
  const order = hand === 'R' ? keys : [...keys].reverse()
  const fingers = order.map((k) => guess(hand === 'R' ? k - lo : hi - k))
  for (let i = 1; i < fingers.length; i++) fingers[i] = Math.max(fingers[i], fingers[i - 1] + 1)
  const last = fingers.length - 1
  if (fingers[last] > 5) {
    fingers[last] = 5
    for (let i = last - 1; i >= 0; i--) fingers[i] = Math.min(fingers[i], fingers[i + 1] - 1)
  }
  return new Map(order.map((k, i) => [k, Math.max(1, fingers[i])]))
}

/**
 * Sorts a song's notes, works out each hand's positions and fills in a finger
 * for every note that doesn't already have one.
 */
export function prepare(song: Song): { notes: SongNote[]; positions: Position[] } {
  const notes = song.notes.map((n) => ({ ...n })).sort((a, b) => a.start - b.start || a.midi - b.midi)
  const positions: Position[] = []
  for (const hand of ['R', 'L'] as Hand[]) {
    const groups = groupByStart(notes.filter((n) => n.hand === hand))
    for (const [a, b] of splitIntoPositions(groups)) {
      const inside = groups.slice(a, b).flatMap((g) => g.notes)
      const keys = [...new Set(inside.map((n) => n.midi))].sort((x, y) => x - y)
      const fingers = fingersFor(keys, hand)
      for (const n of inside) n.finger ??= fingers.get(n.midi)
      positions.push({ hand, start: groups[a].start, low: keys[0], high: keys[keys.length - 1] })
    }
  }
  return { notes, positions }
}
