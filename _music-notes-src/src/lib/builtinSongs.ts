import { DEMO_SONG } from './demoSong'
import type { Hand, Instrument, Song, SongNote } from './song'

/** "G#4" → MIDI note number */
function pitch(name: string) {
  const [, letter, accidental, octave] = /^([A-G])(#|b)?(\d)$/.exec(name)!
  const semis = [9, 11, 0, 2, 4, 5, 7]['ABCDEFG'.indexOf(letter)]
  return 12 * (Number(octave) + 1) + semis + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0)
}

/**
 * A line of notes written as "G4*2 B4*.5": a note name and how many beats it
 * lasts (one beat when left out). Bar lines "|" are only there for the reader.
 */
function line(text: string, hand: Hand, from = 0): SongNote[] {
  let t = from
  return text
    .split(/\s+/)
    .filter((token) => token && token !== '|')
    .map((token) => {
      const [name, len] = token.split('*')
      const note = { midi: pitch(name), start: t, dur: len ? Number(len) : 1, hand }
      t += note.dur
      return note
    })
}

/** Bar starts for a piece that opens with a pickup */
const barsAfterPickup = (pickup: number, count: number, length: number) => [
  0,
  ...Array.from({ length: count }, (_, i) => pickup + i * length),
]

/**
 * "Amazing Grace" (tune "New Britain", 1829 — public domain), in G.
 * The tune over one bass note a bar; all of it lies in first position on a guitar.
 */
const AMAZING_GRACE: Song = {
  id: 'demo:amazing-grace',
  title: 'Amazing Grace',
  by: 'Traditional',
  bpm: 84,
  bars: barsAfterPickup(1, 16, 3),
  builtin: true,
  notes: [
    ...line(
      `D4 | G4*2 B4*.5 G4*.5 | B4*2 A4 | G4*2 E4 | D4*2 D4 |
       G4*2 B4*.5 G4*.5 | B4*2 A4 | D5*3 | D5*2 B4 |
       D5*1.5 B4*.5 D5*.5 B4*.5 | G4*2 D4 | E4*1.5 G4*.5 G4*.5 E4*.5 | D4*2 D4 |
       G4*2 B4*.5 G4*.5 | B4*2 A4 | G4*3 | G4*2`,
      'R',
    ),
    ...line(
      `G2*3 | G2*3 | C3*3 | G2*3 | G2*3 | G2*3 | D3*3 | D3*3 |
       G2*3 | G2*3 | C3*3 | G2*3 | G2*3 | D3*3 | G2*3 | G2*2`,
      'L',
      1,
    ),
  ],
}

/**
 * "Greensleeves" (English traditional, 16th century — public domain), in A minor.
 * Written in 6/8, so a bar is three beats long and each beat holds two quavers.
 */
const VERSE_START = 'C5 D5*.5 E5*.75 F#5*.25 E5*.5 | D5 B4*.5 G4*.75 A4*.25 B4*.5'
const REFRAIN_START = 'G5*1.5 G5*.75 F#5*.25 E5*.5 | D5 B4*.5 G4*.75 A4*.25 B4*.5'
const HALF_CLOSE = 'C5 A4*.5 A4*.75 G#4*.25 A4*.5 | B4 G#4*.5'
const FULL_CLOSE = 'C5*.75 B4*.25 A4*.5 G#4*.75 F#4*.25 G#4*.5 | A4*3'
const GREENSLEEVES: Song = {
  id: 'demo:greensleeves',
  title: 'Greensleeves',
  by: 'Traditional',
  bpm: 104,
  bars: barsAfterPickup(0.5, 16, 3),
  builtin: true,
  notes: [
    ...line(
      `A4*.5 | ${VERSE_START} | ${HALF_CLOSE} E4 A4*.5 | ${VERSE_START} | ${FULL_CLOSE} |
       ${REFRAIN_START} | ${HALF_CLOSE} E4*1.5 | ${REFRAIN_START} | ${FULL_CLOSE}`,
      'R',
    ),
    ...line(
      `A2*3 | G2*3 | A2*3 | E2*3 | A2*3 | G2*3 | A2*1.5 E2*1.5 | A2*3 |
       C3*3 | G2*3 | A2*3 | E2*3 | C3*3 | G2*3 | A2*1.5 E2*1.5 | A2*3`,
      'L',
      0.5,
    ),
  ],
}

/**
 * Pieces that come with the app. Each instrument has its own list, and the
 * first piece in it is the one a new visitor sees.
 */
export const BUILTIN_SONGS: Record<Instrument, Song[]> = {
  piano: [DEMO_SONG],
  guitar: [AMAZING_GRACE, GREENSLEEVES, DEMO_SONG],
}
