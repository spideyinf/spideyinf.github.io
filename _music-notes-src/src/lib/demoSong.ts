import type { Song, SongNote } from './song'

/**
 * "Ode to Joy" (Beethoven, 1824 — public domain) in an easy arrangement:
 * melody in the right hand, root–fifth–octave broken chords in the left.
 */
const A = 'E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5'
const END_OPEN = 'E5*1.5 D5*.5 D5*2'
const END_CLOSED = 'D5*1.5 C5*.5 C5*2'
const B = 'D5 D5 E5 C5 D5 E5*.5 F5*.5 E5 C5 D5 E5*.5 F5*.5 E5 D5 C5 D5 G4*2'
const MELODY = [A, END_OPEN, A, END_CLOSED, B, A, END_CLOSED].join(' ')

/** One chord per half bar */
const CHORDS = 'C C G G C C C G  C C G G C C G C  G C G C G G C G  C C G G C C G C'.split(/\s+/)
const ROOT: Record<string, number> = { C: 48, G: 43 }

const pitch = (name: string) => 12 * (Number(name[1]) + 1) + [9, 11, 0, 2, 4, 5, 7]['ABCDEFG'.indexOf(name[0])]

function build(): Song {
  const notes: SongNote[] = []
  let t = 0
  for (const token of MELODY.split(' ')) {
    const [name, len] = token.split('*')
    const dur = len ? Number(len) : 1
    notes.push({ midi: pitch(name), start: t, dur, hand: 'R' })
    t += dur
  }
  CHORDS.forEach((chord, i) => {
    const start = i * 2
    const root = ROOT[chord]
    if (i === CHORDS.length - 1) {
      // The last chord is held, all three notes together
      for (const up of [0, 7, 12]) notes.push({ midi: root + up, start, dur: 2, hand: 'L' })
      return
    }
    notes.push({ midi: root, start, dur: 0.5, hand: 'L' })
    notes.push({ midi: root + 7, start: start + 0.5, dur: 0.5, hand: 'L' })
    notes.push({ midi: root + 12, start: start + 1, dur: 1, hand: 'L' })
  })
  return {
    id: 'demo:ode-to-joy',
    title: 'Ode to Joy',
    by: 'Ludwig van Beethoven',
    bpm: 96,
    bars: Array.from({ length: 16 }, (_, i) => i * 4),
    notes,
    builtin: true,
  }
}

export const DEMO_SONG = build()
