import type { Hand, Song, SongNote } from './song'

/** Why a file could not be turned into a piece; the view has a message for each */
export type ImportProblem =
  | 'read' // the browser could not read the file at all
  | 'empty'
  | 'unknown' // neither MIDI, MusicXML nor a zip
  | 'midi' // a MIDI file that is damaged or of an unsupported kind
  | 'xml' // XML that does not parse
  | 'notScore' // well-formed XML that is not MusicXML
  | 'timewise' // MusicXML in the rare score-timewise layout
  | 'zip' // a damaged archive, or a browser that cannot unpack one
  | 'omr' // an Audiveris project file instead of its MusicXML export
  | 'noScoreInZip'
  | 'noNotes'

export class ImportError extends Error {
  readonly problem: ImportProblem
  constructor(problem: ImportProblem) {
    super(`Import failed: ${problem}`)
    this.name = 'ImportError'
    this.problem = problem
  }
}

/** XML files are usually UTF-8, but some programs write UTF-16 */
function decodeText(bytes: Uint8Array) {
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)
  return new TextDecoder(utf16 ? (bytes[0] === 0xff ? 'utf-16le' : 'utf-16be') : 'utf-8').decode(bytes)
}

/**
 * Reads a piece from a file on the player's own device: a standard MIDI file
 * (.mid) or MusicXML (.musicxml / .xml, or compressed .mxl). Nothing is uploaded.
 * Every failure comes out as an ImportError that says what went wrong.
 */
export async function importSong(file: File): Promise<Song> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch {
    throw new ImportError('read')
  }
  if (!bytes.length) throw new ImportError('empty')
  const fallbackTitle = file.name.replace(/\.[^.]+$/, '')
  const magic = String.fromCharCode(...bytes.subarray(0, 4))
  const kind = magic === 'MThd' ? 'midi' : magic.startsWith('PK') ? 'zip' : 'xml'
  let song: Omit<Song, 'id'>
  try {
    if (kind === 'midi') song = parseMidi(bytes, fallbackTitle)
    else if (kind === 'zip') song = parseMusicXml(await unzipMusicXml(bytes), fallbackTitle)
    else {
      const text = decodeText(bytes)
      if (!text.trimStart().startsWith('<')) throw new ImportError('unknown')
      song = parseMusicXml(text, fallbackTitle)
    }
  } catch (error) {
    // Anything unexpected while parsing means the file is damaged in some way
    throw error instanceof ImportError ? error : new ImportError(kind)
  }
  const clean = sanitize({ ...song, id: `file:${Date.now().toString(36)}` })
  if (!clean) throw new ImportError('noNotes')
  return clean
}

/** Lowest and highest key of a piano */
const PIANO = [21, 108]

/**
 * Makes a piece safe to play, whether it was just parsed or comes back from
 * storage: drops notes that are not playable piano notes and repairs the bar
 * list and tempo. Returns null when nothing playable is left.
 */
export function sanitize(song: Song): Song | null {
  if (!song || typeof song !== 'object' || !Array.isArray(song.notes)) return null
  const notes = song.notes.filter(
    (n) =>
      n &&
      Number.isInteger(n.midi) &&
      n.midi >= PIANO[0] &&
      n.midi <= PIANO[1] &&
      Number.isFinite(n.start) &&
      n.start >= 0 &&
      Number.isFinite(n.dur) &&
      n.dur > 0 &&
      (n.hand === 'R' || n.hand === 'L'),
  )
  if (!notes.length) return null
  const bars = (Array.isArray(song.bars) ? song.bars : [])
    .filter((b) => Number.isFinite(b) && b >= 0)
    .sort((a, b) => a - b)
    .filter((b, i, all) => b !== all[i - 1])
  const bpm = Number.isFinite(song.bpm) ? Math.min(300, Math.max(20, Math.round(song.bpm))) : 100
  return {
    ...song,
    id: String(song.id),
    title: String(song.title || 'Untitled'),
    bpm,
    bars: bars.length ? bars : [0],
    notes,
    // Page numbers only make sense while they still line up with the bars
    pages:
      Array.isArray(song.pages) && song.pages.length === bars.length && song.pages.every(Number.isInteger)
        ? song.pages
        : undefined,
  }
}

/**
 * Joins pieces end to end into one, in the order given: the pages of a score
 * exported one file each, or the movements Audiveris splits a book into.
 */
export function joinSongs(songs: Song[]): Song {
  if (songs.length === 1) return songs[0]
  const notes: SongNote[] = []
  const bars: number[] = []
  const pages: number[] = []
  let offset = 0
  let page = 0
  for (const song of songs) {
    for (const n of song.notes) notes.push({ ...n, start: round(n.start + offset) })
    for (const b of song.bars) bars.push(round(b + offset))
    // Without page marks the next piece is taken to start on the following page
    for (const p of song.pages ?? song.bars.map(() => 0)) pages.push(page + p)
    page = pages[pages.length - 1] + 1
    // The next piece starts where this one's last bar ends
    const last = song.bars[song.bars.length - 1] ?? 0
    const usual = song.bars.length > 1 ? last - song.bars[song.bars.length - 2] : 4
    const end = Math.max(last + usual, ...song.notes.map((n) => n.start + n.dur))
    offset = round(offset + last + Math.ceil((end - last) / usual - 1e-6) * usual)
  }
  return { ...songs[0], notes, bars, pages }
}

const round = (beats: number) => Math.round(beats * 1000) / 1000

/** Bar start beats from a list of time-signature changes */
function barsFrom(changes: { at: number; length: number }[], end: number) {
  const bars: number[] = []
  const sigs = changes.length && changes[0].at === 0 ? changes : [{ at: 0, length: 4 }, ...changes]
  sigs.forEach((sig, i) => {
    const until = sigs[i + 1]?.at ?? end
    for (let t = sig.at; t < until - 0.001; t += sig.length) bars.push(round(t))
  })
  return bars.length ? bars : [0]
}

// ---------------------------------------------------------------- MIDI

function parseMidi(data: Uint8Array, title: string): Omit<Song, 'id'> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const division = view.getUint16(12)
  // SMPTE-timed files count time in video frames, not beats
  if (data.length < 14 || division & 0x8000) throw new ImportError('midi')
  const trackCount = view.getUint16(10)

  type Raw = { midi: number; start: number; dur: number; part: string }
  const raw: Raw[] = []
  const sigs: { at: number; length: number }[] = []
  let bpm = 0
  let at = 8 + view.getUint32(4)

  for (let track = 0; track < trackCount && at + 8 <= data.length; track++) {
    const end = at + 8 + view.getUint32(at + 4)
    let p = at + 8
    let tick = 0
    let status = 0
    const open = new Map<string, number[]>()
    const varLen = () => {
      let v = 0
      for (;;) {
        const b = data[p++]
        v = (v << 7) | (b & 0x7f)
        if (!(b & 0x80)) return v
      }
    }
    while (p < end) {
      tick += varLen()
      const beat = tick / division
      let byte = data[p]
      if (byte & 0x80) {
        status = byte
        p++
      }
      if (status === 0xff) {
        const type = data[p++]
        const len = varLen()
        if (type === 0x51 && !bpm) bpm = 60_000_000 / ((data[p] << 16) | (data[p + 1] << 8) | data[p + 2])
        if (type === 0x58) sigs.push({ at: round(beat), length: (data[p] * 4) / 2 ** data[p + 1] })
        p += len
      } else if (status === 0xf0 || status === 0xf7) {
        p += varLen()
      } else {
        const kind = status & 0xf0
        const channel = status & 0x0f
        byte = data[p++]
        const second = kind === 0xc0 || kind === 0xd0 ? 0 : data[p++]
        const key = `${channel}:${byte}`
        const noteOn = kind === 0x90 && second > 0
        const noteOff = kind === 0x80 || (kind === 0x90 && second === 0)
        // Channel 10 is percussion, not a hand
        if (channel === 9) continue
        if (noteOn) open.set(key, [...(open.get(key) ?? []), beat])
        else if (noteOff) {
          const start = open.get(key)?.shift()
          if (start !== undefined)
            raw.push({ midi: byte, start: round(start), dur: round(Math.max(beat - start, 0.05)), part: `${track}` })
        }
      }
    }
    at = end
  }

  // Each track is a hand; a single-track file is split around middle C instead
  const parts = [...new Set(raw.map((n) => n.part))]
  const mean = (part: string) => {
    const own = raw.filter((n) => n.part === part)
    return own.reduce((sum, n) => sum + n.midi, 0) / own.length
  }
  const overall = raw.reduce((sum, n) => sum + n.midi, 0) / Math.max(1, raw.length)
  const top = [...parts].sort((a, b) => mean(b) - mean(a))[0]
  const handOf = (n: Raw): Hand =>
    parts.length === 1
      ? n.midi >= 60
        ? 'R'
        : 'L'
      : parts.length === 2
        ? n.part === top
          ? 'R'
          : 'L'
        : mean(n.part) >= overall
          ? 'R'
          : 'L'

  const notes: SongNote[] = raw.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, hand: handOf(n) }))
  const end = Math.max(0, ...notes.map((n) => n.start + n.dur))
  return { title, bpm: Math.round(bpm || 100), bars: barsFrom(sigs, end), notes }
}

// ---------------------------------------------------------------- MusicXML

const STEP_SEMIS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

function parseMusicXml(text: string, fallbackTitle: string): Omit<Song, 'id'> {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw new ImportError('xml')
  if (doc.querySelector('score-timewise')) throw new ImportError('timewise')
  const root = doc.querySelector('score-partwise')
  if (!root) throw new ImportError('notScore')
  const num = (el: Element | null | undefined) => Number(el?.textContent ?? NaN)

  let bpm = 0
  const parts = [...root.querySelectorAll(':scope > part')].map((part) => {
    const notes: (SongNote & { staff: number })[] = []
    const bars: number[] = []
    const pages: number[] = []
    let page = 0
    let firstPage = 0
    const tied = new Map<string, SongNote>()
    let divisions = 1
    let barLength = 4
    let barStart = 0
    for (const measure of part.querySelectorAll(':scope > measure')) {
      let t = barStart
      let reached = barStart
      let chordStart = barStart
      // A scanned score marks where each new page begins
      const print = measure.querySelector(':scope > print')
      const numbered = Number(print?.getAttribute('page-number'))
      if (bars.length && numbered >= 1) page = Math.max(page, numbered - 1 - firstPage)
      else if (bars.length && print?.getAttribute('new-page') === 'yes') page++
      else if (!bars.length && numbered >= 1) firstPage = numbered - 1
      bars.push(round(barStart))
      pages.push(page)
      for (const el of measure.children) {
        const tempo = el.matches('sound[tempo]') ? el : el.querySelector('sound[tempo]')
        if (tempo && !bpm) bpm = Number(tempo.getAttribute('tempo'))
        if (el.tagName === 'attributes') {
          const d = num(el.querySelector('divisions'))
          if (d > 0) divisions = d
          const beats = num(el.querySelector('time > beats'))
          const type = num(el.querySelector('time > beat-type'))
          if (beats > 0 && type > 0) barLength = (beats * 4) / type
        } else if (el.tagName === 'backup') t -= num(el.querySelector('duration')) / divisions
        else if (el.tagName === 'forward') t += num(el.querySelector('duration')) / divisions
        else if (el.tagName === 'note' && !el.querySelector('grace')) {
          const dur = (num(el.querySelector('duration')) || 0) / divisions
          const start = el.querySelector('chord') ? chordStart : t
          chordStart = start
          if (!el.querySelector('chord')) t += dur
          const pitch = el.querySelector('pitch')
          if (pitch && dur > 0) {
            const midi =
              12 * (num(pitch.querySelector('octave')) + 1) +
              STEP_SEMIS[pitch.querySelector('step')?.textContent ?? 'C'] +
              (num(pitch.querySelector('alter')) || 0)
            const staff = num(el.querySelector('staff')) || 1
            const key = `${staff}:${midi}`
            const ties = [...el.querySelectorAll('tie')].map((tie) => tie.getAttribute('type'))
            const held = tied.get(key)
            if (ties.includes('stop') && held) held.dur = round(start + dur - held.start)
            else {
              const finger = num(el.querySelector('technical > fingering'))
              const note = {
                midi,
                start: round(start),
                dur: round(dur),
                hand: 'R' as Hand,
                staff,
                ...(finger >= 1 && finger <= 5 ? { finger } : {}),
              }
              notes.push(note)
              if (ties.includes('start')) tied.set(key, note)
            }
            if (!ties.includes('start')) tied.delete(key)
          }
        }
        reached = Math.max(reached, t)
      }
      // Pickup bars are shorter than the time signature says
      barStart = measure.getAttribute('implicit') === 'yes' && reached > barStart ? reached : barStart + barLength
    }
    return { notes, bars, pages }
  })

  // A piano part has two staves; otherwise treat the first two parts as the two hands
  const piano = parts.find((p) => p.notes.some((n) => n.staff === 2))
  const used = piano ? [piano] : parts.filter((p) => p.notes.length).slice(0, 2)
  const notes = used.flatMap((p, i) =>
    p.notes.map(({ staff, ...n }): SongNote => ({ ...n, hand: (piano ? staff === 2 : i === 1) ? 'L' : 'R' })),
  )
  const text1 = (sel: string) => root.querySelector(sel)?.textContent?.trim()
  return {
    title: text1('work > work-title') || text1('movement-title') || fallbackTitle,
    by: text1('identification > creator[type="composer"]') || undefined,
    bpm: Math.round(bpm || 100),
    bars: used[0]?.bars ?? [0],
    pages: used[0]?.pages.some((p) => p > 0) ? used[0].pages : undefined,
    notes,
  }
}

/** Pulls the score out of a compressed .mxl file (a zip archive) */
async function unzipMusicXml(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let eocd = data.length - 22
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--
  if (eocd < 0 || typeof DecompressionStream === 'undefined') throw new ImportError('zip')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const decoder = new TextDecoder()
  const entries: { name: string; method: number; size: number; local: number }[] = []
  for (let i = 0; i < count; i++) {
    const nameLen = view.getUint16(p + 28, true)
    entries.push({
      name: decoder.decode(data.subarray(p + 46, p + 46 + nameLen)),
      method: view.getUint16(p + 10, true),
      size: view.getUint32(p + 20, true),
      local: view.getUint32(p + 42, true),
    })
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true)
  }
  // An Audiveris .omr project is a zip too, but holds its own format, not MusicXML
  if (entries.some((e) => e.name === 'book.xml')) throw new ImportError('omr')
  const score = entries.find((e) => !e.name.startsWith('META-INF/') && /\.(musicxml|xml)$/i.test(e.name))
  if (!score) throw new ImportError('noScoreInZip')
  const from = score.local + 30 + view.getUint16(score.local + 26, true) + view.getUint16(score.local + 28, true)
  const packed = data.slice(from, from + score.size)
  if (score.method === 0) return decodeText(packed)
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return decodeText(new Uint8Array(await new Response(stream).arrayBuffer()))
}
