import type { Hand, Song, SongNote } from './song'

/**
 * Reads a piece from a file on the player's own device: a standard MIDI file
 * (.mid) or MusicXML (.musicxml / .xml, or compressed .mxl). Nothing is uploaded.
 */
export async function importSong(file: File): Promise<Song> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const fallbackTitle = file.name.replace(/\.[^.]+$/, '')
  const magic = String.fromCharCode(...bytes.subarray(0, 4))
  let song: Omit<Song, 'id'>
  if (magic === 'MThd') song = parseMidi(bytes, fallbackTitle)
  else if (magic.startsWith('PK')) song = parseMusicXml(await unzipMusicXml(bytes), fallbackTitle)
  else song = parseMusicXml(new TextDecoder().decode(bytes), fallbackTitle)
  if (!song.notes.length) throw new Error('No notes found')
  return { ...song, id: `file:${Date.now().toString(36)}` }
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
  if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported')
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
  const root = doc.querySelector('score-partwise')
  if (doc.querySelector('parsererror') || !root) throw new Error('Not a MusicXML score')
  const num = (el: Element | null | undefined) => Number(el?.textContent ?? NaN)

  let bpm = 0
  const parts = [...root.querySelectorAll(':scope > part')].map((part) => {
    const notes: (SongNote & { staff: number })[] = []
    const bars: number[] = []
    const tied = new Map<string, SongNote>()
    let divisions = 1
    let barLength = 4
    let barStart = 0
    for (const measure of part.querySelectorAll(':scope > measure')) {
      let t = barStart
      let reached = barStart
      let chordStart = barStart
      bars.push(round(barStart))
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
    return { notes, bars }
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
    notes,
  }
}

/** Pulls the score out of a compressed .mxl file (a zip archive) */
async function unzipMusicXml(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let eocd = data.length - 22
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--
  if (eocd < 0) throw new Error('Not a zip archive')
  const count = view.getUint16(eocd + 10, true)
  let p = view.getUint32(eocd + 16, true)
  const decoder = new TextDecoder()
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(p + 10, true)
    const size = view.getUint32(p + 20, true)
    const nameLen = view.getUint16(p + 28, true)
    const skip = view.getUint16(p + 30, true) + view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const name = decoder.decode(data.subarray(p + 46, p + 46 + nameLen))
    p += 46 + nameLen + skip
    if (name.startsWith('META-INF/') || !/\.(musicxml|xml)$/i.test(name)) continue
    const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const packed = data.slice(from, from + size)
    if (method === 0) return decoder.decode(packed)
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    return new Response(stream).text()
  }
  throw new Error('No score inside the .mxl file')
}
