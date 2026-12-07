import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePlayer } from '../hooks/usePlayer'
import { useT } from '../i18n'
import { play } from '../lib/audio'
import { BUILTIN_SONGS } from '../lib/builtinSongs'
import { arrangeForGuitar, type GuitarNote } from '../lib/guitar'
import { noteName, staffSpelling, type Spelling } from '../lib/music'
import { groupByStart, prepare, songEnd, type Hand, type Song } from '../lib/song'
import { ImportError, importSong, joinSongs, sanitize, type ImportProblem } from '../lib/songImport'
import type { StaffNote } from '../lib/types'
import { GuitarStage } from './GuitarStage'
import { PianoStage } from './PianoStage'
import { ReviewView } from './ReviewView'
import { SheetImport } from './SheetImport'
import { PART_COLOR, type Instrument } from './playAlong'
import { Staff } from './Staff'
import { Card, CardTitle, PillButton, Segmented, Switch } from './ui'

const EPS = 1e-4

/** Imported pieces live in the browser's local storage under this key, shared by both instruments */
const STORE = 'note-map:pieces'
/** Where they were kept before; that data is cleared on the next visit */
const OLD_STORE = 'note-map:songs'

function loadStored(): Song[] {
  try {
    localStorage.removeItem(OLD_STORE)
    const saved: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    // Whatever is in storage, only pieces that can really be played come back
    return Array.isArray(saved) ? saved.flatMap((song) => sanitize(song as Song) ?? []) : []
  } catch {
    return []
  }
}
/** False when the browser refused: storage is full or blocked */
function saveStored(songs: Song[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(songs))
    return true
  } catch {
    return false
  }
}

type Practise = 'both' | Hand
type Rate = '0.5' | '0.75' | '1'
type MidiState = 'off' | 'on' | 'none' | 'denied'

const field = 'rounded-lg border border-rule bg-well px-2 py-1 text-[13px] text-ink'

type Props = { instrument: Instrument; spelling: Spelling; sound: boolean; showNames: boolean }

/**
 * Play along with a piece on the piano or the guitar. The piece, transport,
 * loop and wait mode are shared; each instrument brings its own stage.
 */
export function PlayAlongView({ instrument, spelling, sound, showNames }: Props) {
  const t = useT()
  const [imported, setImported] = useState<Song[]>(loadStored)
  // Each instrument has its own built-in pieces; imported files are shared by both
  const library = useMemo(() => [...BUILTIN_SONGS[instrument], ...imported], [imported, instrument])
  const [songIdBy, setSongIdBy] = useState<Record<Instrument, string>>({
    piano: BUILTIN_SONGS.piano[0].id,
    guitar: BUILTIN_SONGS.guitar[0].id,
  })
  const song = library.find((s) => s.id === songIdBy[instrument]) ?? library[0]
  const setSongId = (id: string) => setSongIdBy((all) => ({ ...all, [instrument]: id }))
  // A pianist usually wants both hands, a guitarist the tune
  const [practiseBy, setPractiseBy] = useState<Record<Instrument, Practise>>({ piano: 'both', guitar: 'R' })
  const practise = practiseBy[instrument]
  const setPractise = (value: Practise) => setPractiseBy((all) => ({ ...all, [instrument]: value }))
  // The part you aren't practising: a pianist's other hand helps, but the bass
  // staff of a piano score sounds wrong under a guitar, so there it starts muted
  const [backingBy, setBackingBy] = useState<Record<Instrument, boolean>>({ piano: true, guitar: false })
  const backing = backingBy[instrument]
  const [rate, setRate] = useState<Rate>('1')
  const [wait, setWait] = useState(false)
  const [loopOn, setLoopOn] = useState(false)
  const [loopFrom, setLoopFrom] = useState(1)
  const [loopTo, setLoopTo] = useState(4)
  const [importError, setImportError] = useState<{ file: string; problem: ImportProblem } | null>(null)
  // A piece being checked against its sheet before it is saved, with pictures of its pages
  const [review, setReview] = useState<{ song: Song; pages: string[] } | null>(null)
  const [unsaved, setUnsaved] = useState(false)
  const [wrong, setWrong] = useState<string | null>(null)
  const [midi, setMidi] = useState<MidiState>('off')

  const guitar = instrument === 'guitar'
  const piano = useMemo(() => prepare(song), [song])
  const onGuitar = useMemo(() => (guitar ? arrangeForGuitar(song, practise) : null), [guitar, song, practise])
  const notes: GuitarNote[] = onGuitar ? onGuitar.notes : piano.notes
  const positions = piano.positions
  const end = useMemo(() => songEnd(song), [song])
  const { bars } = song
  // On the guitar a note also has to be reachable; what isn't joins the accompaniment
  const isMine = useCallback(
    (n: GuitarNote) => (practise === 'both' || n.hand === practise) && (!guitar || n.string !== undefined),
    [practise, guitar],
  )
  const mine = useMemo(() => notes.filter(isMine), [notes, isMine])
  const other = useMemo(() => notes.filter((n) => !isMine(n)), [notes, isMine])
  const heard = useMemo(() => (backing ? notes : mine), [backing, notes, mine])
  const accompaniment = useMemo(() => (backing ? other : []), [backing, other])
  const groups = useMemo(() => groupByStart(mine), [mine])
  const hands = useMemo(() => (['R', 'L'] as Hand[]).filter((h) => mine.some((n) => n.hand === h)), [mine])
  const voice = guitar ? 'guitar' : 'piano'

  const loop = useMemo<[number, number] | null>(() => {
    if (!loopOn) return null
    const a = Math.min(Math.max(1, loopFrom || 1), bars.length)
    const b = Math.min(Math.max(a, loopTo || a), bars.length)
    return [bars[a - 1], bars[b] ?? end]
  }, [loopOn, loopFrom, loopTo, bars, end])

  const stageFrame = useRef<((beat: number) => void) | null>(null)
  const setStageFrame = useCallback((move: ((beat: number) => void) | null) => {
    stageFrame.current = move
  }, [])
  const fill = useRef<HTMLDivElement>(null)
  /** What depends on the position but changes only now and then */
  const [hud, setHud] = useState({ bar: 0, lit: '', spots: '' })

  const onFrame = useCallback(
    (beat: number) => {
      stageFrame.current?.(beat)
      if (fill.current) fill.current.style.width = `${(beat / end) * 100}%`
      const bar = Math.max(
        0,
        bars.findLastIndex((b) => b <= beat + EPS),
      )
      const lit = mine.flatMap((n, i) => (n.start <= beat + EPS && beat < n.start + n.dur - EPS ? [i] : [])).join()
      // Show the next hand position a little early, so the hand can get there
      const ahead = beat + (wait ? EPS : 0.5)
      const spots = onGuitar
        ? String(
            Math.max(
              0,
              onGuitar.positions.findLastIndex((p) => p.start <= ahead),
            ),
          )
        : hands
            .map((h) =>
              Math.max(
                positions.findLastIndex((p) => p.hand === h && p.start <= ahead),
                positions.findIndex((p) => p.hand === h),
              ),
            )
            .join()
      setHud((v) => (v.bar === bar && v.lit === lit && v.spots === spots ? v : { bar, lit, spots }))
    },
    [bars, end, mine, hands, positions, onGuitar, wait],
  )

  const player = usePlayer({
    groups,
    all: heard,
    other: accompaniment,
    end,
    bpm: song.bpm,
    rate: Number(rate),
    loop,
    wait,
    sound,
    voice,
    onFrame,
  })
  const { seek, stop, toggle, press } = player

  // A new piece starts from the top, with a loop that fits it
  useEffect(() => {
    stop()
    seek(0)
    setLoopFrom(1)
    setLoopTo(Math.min(4, bars.length))
  }, [song.id, bars.length, seek, stop])

  const focusGroup = groups[player.group]?.notes ?? []
  // For one render after the piece changes these indexes still belong to the old
  // piece, so anything they no longer point at is dropped
  const litNotes = (wait ? focusGroup : hud.lit ? hud.lit.split(',').map((i) => mine[Number(i)]) : []).filter(Boolean)
  const spots = onGuitar
    ? []
    : (hud.spots ? hud.spots.split(',').map((i) => positions[Number(i)]) : []).filter(
        (p, i, all) => p && all.findIndex((q) => q?.hand === p.hand) === i,
      )
  const fretSpot = onGuitar?.positions[Number(hud.spots)] ?? onGuitar?.positions[0]

  const wrongTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(wrongTimer.current), [])
  const onKey = (m: number, key: string | null) => {
    // A real keyboard makes its own sound, so only on-screen presses are played
    if (key !== null && sound) play(m, voice)
    if (press(m) !== 'wrong') return
    setWrong(key ?? String(m))
    window.clearTimeout(wrongTimer.current)
    wrongTimer.current = window.setTimeout(() => setWrong(null), 350)
  }
  const onKeyRef = useRef(onKey)
  useEffect(() => {
    onKeyRef.current = onKey
  })

  const connectMidi = async () => {
    try {
      const access = await navigator.requestMIDIAccess()
      const listen = () => {
        access.inputs.forEach((input) => {
          input.onmidimessage = (e) => {
            const [status, note, velocity] = e.data ?? []
            if ((status & 0xf0) === 0x90 && velocity > 0) onKeyRef.current(note, null)
          }
        })
        setMidi(access.inputs.size ? 'on' : 'none')
      }
      access.onstatechange = listen
      listen()
    } catch {
      setMidi('denied')
    }
  }

  const barAt = (beat: number) =>
    Math.max(
      0,
      bars.findLastIndex((b) => b <= beat + EPS),
    )

  // Space plays / pauses, ← → move one bar
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input,select,textarea,button')) return
      if (e.key === ' ') {
        e.preventDefault()
        toggle()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const here = barAt(player.pos.current)
        const back = player.pos.current - bars[here] > 0.25 ? here : here - 1
        seek(bars[Math.min(bars.length - 1, Math.max(0, e.key === 'ArrowLeft' ? back : here + 1))])
      }
    }
    // While a piece is being reviewed, the keys belong to the editor
    if (review) return
    window.addEventListener('keydown', onDown)
    return () => window.removeEventListener('keydown', onDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, seek, toggle, review])

  const onImport = async (files: File[]) => {
    if (!files.length) return
    // Several files chosen together are the pages of one piece, in name order
    const ordered = [...files].sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true }))
    let reading = ordered[0]
    try {
      const parts: Song[] = []
      for (const file of ordered) {
        reading = file
        parts.push(await importSong(file))
      }
      const added = joinSongs(parts)
      const next = [...imported, added]
      setImported(next)
      setUnsaved(!saveStored(next))
      setSongId(added.id)
      setImportError(null)
    } catch (error) {
      // The piece that was playing stays; only the message changes
      setImportError({ file: reading.name, problem: error instanceof ImportError ? error.problem : 'unknown' })
    }
  }
  const openReview = (piece: Song, pages: string[]) => {
    stop()
    setReview({ song: piece, pages })
  }
  const closeReview = () => {
    review?.pages.forEach((url) => URL.revokeObjectURL(url))
    setReview(null)
  }
  const saveReview = (checked: Song) => {
    const clean = sanitize(checked)
    if (clean) {
      const next = imported.some((s) => s.id === clean.id)
        ? imported.map((s) => (s.id === clean.id ? clean : s))
        : [...imported, clean]
      setImported(next)
      setUnsaved(!saveStored(next))
      setSongId(clean.id)
    }
    closeReview()
  }
  const remove = () => {
    const next = imported.filter((s) => s.id !== song.id)
    setImported(next)
    setUnsaved(!saveStored(next))
    setSongId(BUILTIN_SONGS[instrument][0].id)
  }

  // On the staff: what is sounding, or between notes the last thing played
  const onStaff = litNotes.length ? litNotes : focusGroup
  const staffNotes = (hand?: Hand): StaffNote[] =>
    onStaff
      .filter((n, i) => (!hand || n.hand === hand) && onStaff.findIndex((x) => x.midi === n.midi) === i)
      // Guitar music is written an octave above where it sounds
      .map((n) => ({ ...staffSpelling(n.midi + (guitar ? 12 : 0), spelling), color: PART_COLOR[n.hand], key: n.midi }))

  const handName = (h: Hand) => t(h === 'R' ? 'pa.rh' : 'pa.lh')
  const stage = {
    notes,
    isMine,
    bars,
    lit: litNotes,
    hit: player.hit,
    wait,
    wrong,
    spelling,
    showNames,
    onPress: onKey,
    frame: setStageFrame,
    pos: player.pos,
  }

  if (review)
    return (
      <ReviewView
        key={review.song.id}
        song={review.song}
        pages={review.pages}
        spelling={spelling}
        sound={sound}
        onSave={saveReview}
        onCancel={closeReview}
      />
    )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Card>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label className="flex items-center gap-2 text-[13px] text-ink-soft">
            {t('pa.song')}
            <select className={`${field} max-w-56`} value={song.id} onChange={(e) => setSongId(e.target.value)}>
              {library.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.builtin ? t('pa.demo', { title: s.title }) : s.title}
                </option>
              ))}
            </select>
          </label>
          <PillButton as="label" className="cursor-pointer">
            {t('pa.import')}
            <input
              type="file"
              accept=".mid,.midi,.musicxml,.xml,.mxl"
              multiple
              className="sr-only"
              onChange={(e) => {
                void onImport([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
          </PillButton>
          {!song.builtin && <PillButton onClick={() => openReview(song, [])}>{t('pa.edit')}</PillButton>}
          {!song.builtin && <PillButton onClick={remove}>{t('pa.remove')}</PillButton>}
          <p className="text-xs text-ink-faint">{t(unsaved ? 'pa.notSaved' : 'pa.importNote')}</p>
        </div>
        <div aria-live="polite">
          {importError && (
            <p className="mt-3 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-[13px] text-ink">
              <span className="font-medium">{t('pa.err.title', { file: importError.file })}</span>{' '}
              {t(`pa.err.${importError.problem}`)}
            </p>
          )}
        </div>

        <SheetImport onReady={openReview} />

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="flex gap-2">
            <PillButton $primary onClick={toggle}>
              {t(player.playing ? 'pa.pause' : 'pa.play')}
            </PillButton>
            <PillButton onClick={() => seek(loop ? loop[0] : 0)}>{t('pa.restart')}</PillButton>
          </div>
          <Segmented
            label={t('pa.tempo')}
            value={rate}
            onChange={setRate}
            options={[
              { value: '0.5', label: '50%' },
              { value: '0.75', label: '75%' },
              { value: '1', label: '100%' },
            ]}
          />
          <Segmented
            label={t(guitar ? 'pa.part' : 'pa.practise')}
            value={practise}
            onChange={setPractise}
            options={[
              { value: 'both', label: t(guitar ? 'pa.bothParts' : 'pa.both') },
              { value: 'R', label: t(guitar ? 'pa.melody' : 'pa.right') },
              { value: 'L', label: t(guitar ? 'pa.bass' : 'pa.left') },
            ]}
          />
          <Switch on={wait} onChange={setWait}>
            {t('pa.wait')}
          </Switch>
          {other.length > 0 && (
            <Switch on={backing} onChange={(on) => setBackingBy((all) => ({ ...all, [instrument]: on }))}>
              {t(guitar ? 'pa.backingPart' : 'pa.backingHand')}
            </Switch>
          )}
          <div className="flex items-center gap-2">
            <Switch on={loopOn} onChange={setLoopOn}>
              {t('pa.loop')}
            </Switch>
            <input
              type="number"
              aria-label={t('pa.loopFrom')}
              className={`${field} w-14`}
              min={1}
              max={bars.length}
              value={loopFrom}
              onChange={(e) => setLoopFrom(Number(e.target.value))}
            />
            <span className="text-ink-faint">–</span>
            <input
              type="number"
              aria-label={t('pa.loopTo')}
              className={`${field} w-14`}
              min={1}
              max={bars.length}
              value={loopTo}
              onChange={(e) => setLoopTo(Number(e.target.value))}
            />
          </div>
          {!guitar && 'requestMIDIAccess' in navigator && (
            <button
              className="text-xs text-ink-soft underline decoration-rule underline-offset-2 hover:text-ink"
              onClick={() => void connectMidi()}
            >
              {t(
                midi === 'on'
                  ? 'pa.midiOn'
                  : midi === 'none'
                    ? 'pa.midiNone'
                    : midi === 'denied'
                      ? 'pa.midiDenied'
                      : 'pa.midi',
              )}
            </button>
          )}
        </div>

        <div
          role="slider"
          tabIndex={0}
          aria-label={t('pa.progress')}
          aria-valuemin={1}
          aria-valuemax={bars.length}
          aria-valuenow={hud.bar + 1}
          className="relative mt-4 h-3 cursor-pointer overflow-hidden rounded-full bg-well"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            seek(bars[barAt(((e.clientX - rect.left) / rect.width) * end)])
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            e.stopPropagation()
            seek(bars[Math.min(bars.length - 1, Math.max(0, hud.bar + (e.key === 'ArrowLeft' ? -1 : 1)))])
          }}
        >
          {loop && (
            <div
              className="absolute inset-y-0 bg-hot-soft"
              style={{ left: `${(loop[0] / end) * 100}%`, width: `${((loop[1] - loop[0]) / end) * 100}%` }}
            />
          )}
          <div ref={fill} className="absolute inset-y-0 left-0 bg-hot opacity-80" />
        </div>
        <p className="mt-2 text-xs text-ink-soft">
          <span className="font-medium text-ink">{song.title}</span>
          {song.by && ` · ${song.by}`} · {t('pa.bar', { n: hud.bar + 1, total: bars.length })} ·{' '}
          {t('pa.bpm', { n: Math.round(song.bpm * Number(rate)) })}
        </p>
      </Card>

      <Card>
        {guitar ? (
          <>
            <CardTitle hint={t(wait ? 'pa.waitHintGuitar' : 'pa.tabHint')}>{t('guitar.title')}</CardTitle>
            <GuitarStage {...stage} position={fretSpot} />
          </>
        ) : (
          <>
            <CardTitle hint={t(wait ? 'pa.waitHint' : 'pa.rollHint')}>{t('piano.title')}</CardTitle>
            <PianoStage {...stage} spots={spots} />
          </>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card className="flex flex-col">
          <CardTitle>{t(guitar ? 'pa.fretTitle' : 'pa.nowTitle')}</CardTitle>
          {guitar ? (
            <div className="space-y-3 text-sm">
              {fretSpot && <p>{t('pa.fretPos', { from: fretSpot.fret, to: fretSpot.fret + 3 })}</p>}
              {onGuitar?.moved && <p className="text-ink-soft">{t('pa.moved')}</p>}
            </div>
          ) : (
            <dl className="space-y-3 text-sm">
              {spots.map((p) => (
                <div key={p.hand}>
                  <dt className="text-xs font-medium uppercase tracking-wider" style={{ color: PART_COLOR[p.hand] }}>
                    {handName(p.hand)}
                  </dt>
                  <dd className="mt-0.5">
                    {t(p.hand === 'R' ? 'pa.posR' : 'pa.posL', {
                      low: noteName(p.low, spelling),
                      high: noteName(p.high, spelling),
                    })}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {other.length > 0 && (
            <p className="mt-3 text-sm text-ink-soft">
              {t(backing ? (guitar ? 'pa.otherPart' : 'pa.otherHand') : guitar ? 'pa.mutedPart' : 'pa.mutedHand')}
            </p>
          )}
          <p className="mt-auto pt-5 text-xs text-ink-faint">{t(guitar ? 'pa.suggestedGuitar' : 'pa.suggested')}</p>
        </Card>
        <Card>
          <CardTitle hint={t('pa.staffHint')}>{t('staff.title')}</CardTitle>
          {guitar ? (
            <div className="mx-auto max-w-md">
              <Staff title={t('staff.guitar')} clef="treble" notes={staffNotes()} showNames={showNames} />
              <p className="mt-1 text-xs text-ink-faint">{t('pa.staffGuitar')}</p>
            </div>
          ) : (
            <div className="grid items-center gap-x-4 sm:grid-cols-2">
              <Staff
                title={t('staff.treble')}
                clef="treble"
                crop={[18, 132]}
                notes={staffNotes('R')}
                showNames={showNames}
              />
              <Staff
                title={t('staff.bass')}
                clef="bass"
                crop={[40, 150]}
                notes={staffNotes('L')}
                showNames={showNames}
              />
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
