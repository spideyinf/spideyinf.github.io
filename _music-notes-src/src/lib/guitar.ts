import { FRETS, GUITAR_STRINGS } from './music'
import { groupByStart, type Hand, type Song, type SongNote } from './song'

/**
 * A note placed on the guitar. `string` counts from 0 (string 1, high E).
 * `finger` is the fretting finger, 1 = index … 4 = little finger, 0 = open string.
 * Notes without a string can't be reached and are left to the accompaniment.
 */
export type GuitarNote = SongNote & { string?: number; fret?: number }

/** From `start` on, the index finger sits at `fret` and the hand covers four frets */
export type GuitarPosition = { start: number; fret: number }

export type GuitarArrangement = {
  notes: GuitarNote[]
  positions: GuitarPosition[]
  /** True when a part was moved by whole octaves to sit on the guitar */
  moved: boolean
}

const LOW = GUITAR_STRINGS[GUITAR_STRINGS.length - 1].midi
const HIGH = GUITAR_STRINGS[0].midi + FRETS
/** Frets the hand covers beyond the index finger without stretching */
const REACH = 3
/** A chord wider than this is not considered at all */
const MAX_STRETCH = 5
const MAX_CANDIDATES = 30
const fold = (midi: number, low: number, high: number) => {
  let m = midi
  while (m < low) m += 12
  while (m > high) m -= 12
  return m
}

/** The lowest fret a pitch can be played at, on any string */
function lowestFret(midi: number) {
  const frets = GUITAR_STRINGS.map((s) => midi - s.midi).filter((f) => f >= 0 && f <= FRETS)
  return frets.length ? Math.min(...frets) : null
}

/**
 * How many octaves to move a part: first keep as many notes on the fretboard
 * as possible, then bring it down towards the nut, where it is easiest to
 * play. Moving costs a little too, so a part that already lies low stays put.
 */
function bestShift(pitches: number[]) {
  let best = 0
  let bestScore = -Infinity
  for (const shift of [0, -12, 12, -24, 24]) {
    const frets = pitches.flatMap((p) => lowestFret(p + shift) ?? [])
    const average = frets.reduce((sum, f) => sum + f, 0) / Math.max(1, frets.length)
    const score = frets.length * 1000 - average - (Math.abs(shift) / 12) * 1.5
    if (score > bestScore) {
      bestScore = score
      best = shift
    }
  }
  return best
}

/** One way to play a group of notes: a string for each, and where the hand is */
type Candidate = { strings: number[]; frets: number[]; hand: number; cost: number }

/** Every sensible fingering of some notes sounding together, cheapest first */
function candidatesFor(pitches: number[]): Candidate[] {
  const shapes: { strings: number[]; frets: number[] }[] = []
  const strings: number[] = []
  const place = (i: number) => {
    if (i === pitches.length) {
      shapes.push({ strings: [...strings], frets: strings.map((s, k) => pitches[k] - GUITAR_STRINGS[s].midi) })
      return
    }
    for (let s = 0; s < GUITAR_STRINGS.length; s++) {
      const fret = pitches[i] - GUITAR_STRINGS[s].midi
      if (fret < 0 || fret > FRETS || strings.includes(s)) continue
      strings.push(s)
      place(i + 1)
      strings.pop()
    }
  }
  place(0)

  const out: Candidate[] = []
  for (const shape of shapes) {
    const fretted = shape.frets.filter((f) => f > 0)
    const weight = shape.frets.reduce((sum, f) => sum + f * 0.12, 0)
    if (!fretted.length) {
      // Open strings only: the hand can be anywhere, so it stays where it was
      for (let hand = 1; hand <= FRETS - REACH; hand++) out.push({ ...shape, hand, cost: 0 })
      continue
    }
    const lowest = Math.min(...fretted)
    const highest = Math.max(...fretted)
    if (highest - lowest > MAX_STRETCH) continue
    const stretch = Math.max(0, highest - lowest - REACH)
    const from = stretch ? lowest : Math.max(1, highest - REACH)
    for (let hand = from; hand <= lowest; hand++)
      out.push({ ...shape, hand, cost: weight + stretch * 6 + (hand - 1) * 0.05 })
  }
  return out.sort((a, b) => a.cost - b.cost).slice(0, MAX_CANDIDATES)
}

/** Moving the hand costs something in itself, and more the further it goes */
const moveCost = (from: number, to: number) => (from === to ? 0 : 2 + Math.abs(from - to) * 0.6)

/**
 * Arranges a piece for a guitar in standard tuning. The practised part gets a
 * string, fret and finger for every note, chosen so the fretting hand moves
 * as little as possible and stays low on the neck; the rest is accompaniment.
 */
export function arrangeForGuitar(song: Song, practise: 'both' | Hand): GuitarArrangement {
  const own = (n: SongNote) => practise === 'both' || n.hand === practise
  // Each hand of a piano score moves by its own octaves, which keeps the harmony
  // and lets a high melody come down next to its bass
  const shift = {
    R: bestShift(song.notes.filter((n) => n.hand === 'R').map((n) => n.midi)),
    L: bestShift(song.notes.filter((n) => n.hand === 'L').map((n) => n.midi)),
  }
  const notes: GuitarNote[] = song.notes
    .map((n) => ({
      ...n,
      // Piano fingering in the file means nothing on a guitar
      finger: undefined,
      midi: own(n) ? fold(n.midi + shift[n.hand], LOW, HIGH) : fold(n.midi + shift[n.hand], 28, 96),
    }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi)

  // Each group keeps as many of its notes as one hand can hold, highest first
  const groups = groupByStart(notes.filter(own)).map((g) => {
    let playable: GuitarNote[] = [...new Map(g.notes.map((n) => [n.midi, n])).values()].sort((a, b) => b.midi - a.midi)
    let candidates = candidatesFor(playable.map((n) => n.midi))
    while (!candidates.length && playable.length > 1) {
      playable = playable.slice(0, -1)
      candidates = candidatesFor(playable.map((n) => n.midi))
    }
    return { start: g.start, playable, candidates }
  })

  // Cheapest path through the candidates of every group
  const totals: number[][] = []
  const cameFrom: number[][] = []
  groups.forEach((g, i) => {
    totals.push(
      g.candidates.map((c, k) => {
        if (i === 0) return c.cost
        let best = Infinity
        groups[i - 1].candidates.forEach((prev, j) => {
          const total = totals[i - 1][j] + moveCost(prev.hand, c.hand)
          if (total < best) {
            best = total
            ;(cameFrom[i] ??= [])[k] = j
          }
        })
        return best + c.cost
      }),
    )
  })

  const positions: GuitarPosition[] = []
  let pick = totals.length ? totals[totals.length - 1].indexOf(Math.min(...totals[totals.length - 1])) : -1
  for (let i = groups.length - 1; i >= 0; i--) {
    const { playable, candidates, start } = groups[i]
    const chosen = candidates[pick]
    if (chosen) {
      playable.forEach((n, k) => {
        n.string = chosen.strings[k]
        n.fret = chosen.frets[k]
        n.finger = n.fret === 0 ? 0 : Math.min(4, Math.max(1, n.fret - chosen.hand + 1))
      })
      if (positions[0]?.fret === chosen.hand) positions[0].start = start
      else positions.unshift({ start, fret: chosen.hand })
    }
    pick = cameFrom[i]?.[pick] ?? 0
  }
  return { notes, positions, moved: song.notes.some((n) => shift[n.hand] !== 0) }
}
