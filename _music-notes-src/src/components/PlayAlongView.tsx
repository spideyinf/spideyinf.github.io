import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePlayer } from '../hooks/usePlayer'
import { useT } from '../i18n'
import { play } from '../lib/audio'
import { DEMO_SONG } from '../lib/demoSong'
import { isBlack, noteName, staffSpelling, type Spelling } from '../lib/music'
import { groupByStart, prepare, songEnd, type Hand, type Song, type SongNote } from '../lib/song'
import { ImportError, importSong, sanitize, type ImportProblem } from '../lib/songImport'
import type { StaffNote } from '../lib/types'
import { Staff } from './Staff'
import { Card, CardTitle, PillButton, Segmented, Switch } from './ui'

/** Height of one beat in the falling-notes view, and of the view itself */
const PX_PER_BEAT = 64
const ROLL_HEIGHT = 280
const MIN_WHITE_WIDTH = 20
const HAND_COLOR: Record<Hand, string> = { R: 'var(--hot)', L: 'var(--role-5)' }
const DARK_TEXT = '#1f1b16'
const EPS = 1e-4

const STORE = 'note-map:songs'
function loadStored(): Song[] {
  try {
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

/** How many note groups the "coming up" list shows */
const LIST_ROWS = 8

type Practise = 'both' | Hand
type Rate = '0.5' | '0.75' | '1'
type MidiState = 'off' | 'on' | 'none' | 'denied'

const field = 'rounded-lg border border-rule bg-well px-2 py-1 text-[13px] text-ink'

type Props = { spelling: Spelling; sound: boolean; showNames: boolean }

export function PlayAlongView({ spelling, sound, showNames }: Props) {
  const t = useT()
  const [imported, setImported] = useState<Song[]>(loadStored)
  const [songId, setSongId] = useState(DEMO_SONG.id)
  const song = imported.find((s) => s.id === songId) ?? DEMO_SONG
  const [practise, setPractise] = useState<Practise>('both')
  const [rate, setRate] = useState<Rate>('1')
  const [wait, setWait] = useState(false)
  const [loopOn, setLoopOn] = useState(false)
  const [loopFrom, setLoopFrom] = useState(1)
  const [loopTo, setLoopTo] = useState(4)
  const [importError, setImportError] = useState<{ file: string; problem: ImportProblem } | null>(null)
  const [unsaved, setUnsaved] = useState(false)
  const [wrong, setWrong] = useState<number | null>(null)
  const [midi, setMidi] = useState<MidiState>('off')

  const { notes, positions } = useMemo(() => prepare(song), [song])
  const end = useMemo(() => songEnd(song), [song])
  const { bars } = song
  const isMine = useCallback((n: SongNote) => practise === 'both' || n.hand === practise, [practise])
  const mine = useMemo(() => notes.filter(isMine), [notes, isMine])
  const other = useMemo(() => notes.filter((n) => !isMine(n)), [notes, isMine])
  const groups = useMemo(() => groupByStart(mine), [mine])
  const hands = useMemo(() => (['R', 'L'] as Hand[]).filter((h) => mine.some((n) => n.hand === h)), [mine])

  const loop = useMemo<[number, number] | null>(() => {
    if (!loopOn) return null
    const a = Math.min(Math.max(1, loopFrom || 1), bars.length)
    const b = Math.min(Math.max(a, loopTo || a), bars.length)
    return [bars[a - 1], bars[b] ?? end]
  }, [loopOn, loopFrom, loopTo, bars, end])

  // The keyboard covers whole octaves around the piece, at least three of them
  const keys = useMemo(() => {
    const pitches = notes.map((n) => n.midi)
    let lo = Math.floor(Math.min(...pitches) / 12) * 12
    let hi = Math.floor(Math.max(...pitches) / 12) * 12 + 11
    while (hi - lo < 35) {
      if (hi < 107) hi += 12
      else lo -= 12
    }
    const whites: number[] = []
    for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m)
    const unit = 100 / whites.length
    const box = new Map<number, { left: number; width: number }>()
    let seen = 0
    for (let m = lo; m <= hi; m++) {
      if (isBlack(m)) box.set(m, { left: (seen - 0.3) * unit, width: unit * 0.6 })
      else box.set(m, { left: seen++ * unit, width: unit })
    }
    return { lo, hi, whites, box }
  }, [notes])

  const roll = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  /** What depends on the position but changes only now and then */
  const [hud, setHud] = useState({ bar: 0, lit: '', spots: '' })

  const onFrame = useCallback(
    (beat: number) => {
      if (roll.current) roll.current.style.transform = `translateY(${beat * PX_PER_BEAT}px)`
      if (fill.current) fill.current.style.width = `${(beat / end) * 100}%`
      const bar = Math.max(
        0,
        bars.findLastIndex((b) => b <= beat + EPS),
      )
      const lit = mine.flatMap((n, i) => (n.start <= beat + EPS && beat < n.start + n.dur - EPS ? [i] : [])).join()
      // Show the next hand position a little early, so the hand can get there
      const ahead = beat + (wait ? EPS : 0.5)
      const spots = hands
        .map((h) =>
          Math.max(
            positions.findLastIndex((p) => p.hand === h && p.start <= ahead),
            positions.findIndex((p) => p.hand === h),
          ),
        )
        .join()
      setHud((v) => (v.bar === bar && v.lit === lit && v.spots === spots ? v : { bar, lit, spots }))
    },
    [bars, end, mine, hands, positions, wait],
  )

  const player = usePlayer({
    groups,
    all: notes,
    other,
    end,
    bpm: song.bpm,
    rate: Number(rate),
    loop,
    wait,
    sound,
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
  const litByKey = new Map(litNotes.map((n) => [n.midi, n]))
  const spots = (hud.spots ? hud.spots.split(',').map((i) => positions[Number(i)]) : []).filter(
    (p, i, all) => p && all.findIndex((q) => q?.hand === p.hand) === i,
  )

  // Keep the hands in view when the keyboard is wider than the screen
  useEffect(() => {
    const el = scroller.current
    if (!el || !spots.length || el.scrollWidth <= el.clientWidth) return
    const lo = keys.box.get(Math.min(...spots.map((p) => p.low)))!
    const hi = keys.box.get(Math.max(...spots.map((p) => p.high)))!
    const centre = ((lo.left + hi.left + hi.width) / 200) * el.scrollWidth
    el.scrollTo({ left: Math.max(0, centre - el.clientWidth / 2), behavior: 'smooth' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hud.spots, keys])

  const wrongTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(wrongTimer.current), [])
  const onKey = (m: number, onScreen: boolean) => {
    // A real keyboard makes its own sound
    if (onScreen && sound) play(m, 'piano')
    if (press(m) !== 'wrong') return
    setWrong(m)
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
            if ((status & 0xf0) === 0x90 && velocity > 0) onKeyRef.current(note, false)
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
    window.addEventListener('keydown', onDown)
    return () => window.removeEventListener('keydown', onDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bars, seek, toggle])

  const onImport = async (file: File | undefined) => {
    if (!file) return
    try {
      const added = await importSong(file)
      const next = [...imported, added]
      setImported(next)
      setUnsaved(!saveStored(next))
      setSongId(added.id)
      setImportError(null)
    } catch (error) {
      // The piece that was playing stays; only the message changes
      setImportError({ file: file.name, problem: error instanceof ImportError ? error.problem : 'unknown' })
    }
  }
  const remove = () => {
    const next = imported.filter((s) => s.id !== song.id)
    setImported(next)
    setUnsaved(!saveStored(next))
    setSongId(DEMO_SONG.id)
  }

  const fallingNotes = useMemo(
    () =>
      notes.map((n, i) => {
        const { left, width } = keys.box.get(n.midi)!
        const own = isMine(n)
        const inset = isBlack(n.midi) ? 0 : width * 0.14
        return (
          <div
            key={i}
            className="absolute flex flex-col items-center justify-end gap-px overflow-hidden rounded-[5px] pb-0.5 text-[10px] font-bold leading-none"
            style={{
              left: `${left + inset}%`,
              width: `${width - inset * 2}%`,
              bottom: n.start * PX_PER_BEAT,
              height: Math.max(10, n.dur * PX_PER_BEAT - 3),
              background: HAND_COLOR[n.hand],
              color: DARK_TEXT,
              opacity: own ? 1 : 0.28,
            }}
          >
            {own && n.dur * PX_PER_BEAT >= 26 && (
              <span className="text-[8px] font-medium">{noteName(n.midi, spelling, false)}</span>
            )}
            {own && n.finger}
          </div>
        )
      }),
    [notes, keys, isMine, spelling],
  )

  // On the staff: what is sounding, or between notes the last thing played
  const onStaff = litNotes.length ? litNotes : focusGroup
  const staffNotes = (hand: Hand): StaffNote[] =>
    onStaff
      .filter((n, i) => n.hand === hand && onStaff.findIndex((x) => x.midi === n.midi) === i)
      .map((n) => ({ ...staffSpelling(n.midi, spelling), color: HAND_COLOR[hand], key: n.midi }))

  const keyPaint = (m: number) => {
    const n = litByKey.get(m)
    if (m === wrong) return { fill: 'var(--bad)', note: undefined }
    if (!n) return null
    return { fill: wait && player.hit.includes(m) ? 'var(--good)' : HAND_COLOR[n.hand], note: n }
  }

  const keyButton = (m: number) => {
    const black = isBlack(m)
    const paint = keyPaint(m)
    const { left, width } = keys.box.get(m)!
    const name = noteName(m, spelling, !black && m % 12 === 0)
    return (
      <button
        key={m}
        aria-label={noteName(m, spelling)}
        onPointerDown={(e) => {
          e.preventDefault()
          onKey(m, true)
        }}
        className={`absolute top-0 flex flex-col items-center justify-end gap-0.5 pb-1.5 text-[9px] font-medium leading-none transition-colors duration-100 ${
          black ? 'z-10 h-[62%] rounded-b-[4px]' : 'h-full rounded-b-md'
        }`}
        style={{
          left: `${left}%`,
          width: `${width}%`,
          background: paint?.fill ?? (black ? 'var(--black-key)' : 'var(--white-key)'),
          color: paint ? DARK_TEXT : black ? '#9ca3af' : '#6b7280',
          boxShadow: black
            ? 'inset 0 -4px 0 rgba(0,0,0,.35)'
            : 'inset -1px 0 0 rgba(0,0,0,.18), inset 0 -5px 0 rgba(0,0,0,.08)',
        }}
      >
        {paint?.note?.finger && (
          <span className="rounded-full bg-white/60 px-1 py-0.5 text-[11px] font-bold">{paint.note.finger}</span>
        )}
        {(paint || showNames || (!black && m % 12 === 0)) && <span>{name}</span>}
      </button>
    )
  }

  const allKeys: number[] = []
  for (let m = keys.lo; m <= keys.hi; m++) allKeys.push(m)
  const handName = (h: Hand) => t(h === 'R' ? 'pa.rh' : 'pa.lh')

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Card>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <label className="flex items-center gap-2 text-[13px] text-ink-soft">
            {t('pa.song')}
            <select className={`${field} max-w-56`} value={song.id} onChange={(e) => setSongId(e.target.value)}>
              <option value={DEMO_SONG.id}>{t('pa.demo', { title: DEMO_SONG.title })}</option>
              {imported.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </label>
          <PillButton as="label" className="cursor-pointer">
            {t('pa.import')}
            <input
              type="file"
              accept=".mid,.midi,.musicxml,.xml,.mxl"
              className="sr-only"
              onChange={(e) => {
                void onImport(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </PillButton>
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
            label={t('pa.practise')}
            value={practise}
            onChange={setPractise}
            options={[
              { value: 'both', label: t('pa.both') },
              { value: 'R', label: t('pa.right') },
              { value: 'L', label: t('pa.left') },
            ]}
          />
          <Switch on={wait} onChange={setWait}>
            {t('pa.wait')}
          </Switch>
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
          {'requestMIDIAccess' in navigator && (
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
        <CardTitle hint={t(wait ? 'pa.waitHint' : 'pa.rollHint')}>{t('pa.rollTitle')}</CardTitle>
        <div ref={scroller} className="overflow-x-auto pb-1 [scrollbar-width:thin]">
          <div style={{ minWidth: keys.whites.length * MIN_WHITE_WIDTH }}>
            <div className="relative overflow-hidden rounded-t-xl bg-well" style={{ height: ROLL_HEIGHT }} aria-hidden>
              <div ref={roll} className="absolute inset-x-0 bottom-0 h-0 will-change-transform">
                {bars.map((b, i) => (
                  <div
                    key={b}
                    className="absolute inset-x-0 border-t border-rule pl-1 text-[10px] leading-none text-ink-faint"
                    style={{ bottom: b * PX_PER_BEAT - 11, height: 11 }}
                  >
                    {i + 1}
                  </div>
                ))}
                {fallingNotes}
              </div>
            </div>
            <div
              className="relative h-28 touch-manipulation select-none border-t-4 border-hot"
              role="group"
              aria-label={t('pa.keyboard')}
            >
              {allKeys.map(keyButton)}
            </div>
            <div className="relative h-7">
              {spots.map((p) => {
                const lo = keys.box.get(p.low)!
                const hi = keys.box.get(p.high)!
                return (
                  <div
                    key={p.hand}
                    className="absolute top-1.5 overflow-hidden whitespace-nowrap border-t-[3px] pt-0.5 text-center text-[10px] font-semibold transition-all duration-300"
                    style={{
                      left: `${lo.left}%`,
                      width: `${hi.left + hi.width - lo.left}%`,
                      borderColor: HAND_COLOR[p.hand],
                      color: HAND_COLOR[p.hand],
                    }}
                  >
                    {handName(p.hand)}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardTitle hint={t('pa.listHint')}>{t('pa.listTitle')}</CardTitle>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[26rem] border-collapse text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wider text-ink-faint">
                <th className="w-24 py-1.5 pr-3 font-medium">{t('pa.listWhen')}</th>
                {(['L', 'R'] as Hand[])
                  .filter((h) => hands.includes(h))
                  .map((h) => (
                    <th key={h} className="py-1.5 pr-3 font-medium" style={{ color: HAND_COLOR[h] }}>
                      {handName(h)}
                    </th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {groups.slice(player.group, player.group + LIST_ROWS).map((g, row) => {
                const bar = barAt(g.start)
                const beat = Math.round((g.start - bars[bar] + 1) * 100) / 100
                return (
                  <tr key={g.start} className={`border-t border-rule ${row === 0 ? 'bg-well' : ''}`}>
                    <td className="py-1.5 pl-2 pr-3 tabular-nums text-ink-soft">
                      {bar + 1} · {beat}
                    </td>
                    {(['L', 'R'] as Hand[])
                      .filter((h) => hands.includes(h))
                      .map((h) => (
                        <td key={h} className="py-1.5 pr-3">
                          <span className="flex flex-wrap gap-1.5">
                            {g.notes
                              .filter((n) => n.hand === h)
                              .map((n) => (
                                <span
                                  key={n.midi}
                                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[13px] font-semibold"
                                  style={{ background: HAND_COLOR[h], color: DARK_TEXT, opacity: row === 0 ? 1 : 0.75 }}
                                >
                                  {noteName(n.midi, spelling)}
                                  {n.finger && (
                                    <span className="rounded-full bg-white/60 px-1 text-[11px] font-bold">
                                      {n.finger}
                                    </span>
                                  )}
                                </span>
                              ))}
                          </span>
                        </td>
                      ))}
                  </tr>
                )
              })}
              {player.group >= groups.length && (
                <tr className="border-t border-rule">
                  <td colSpan={3} className="py-2 pl-2 text-ink-soft">
                    {t('pa.listEnd')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Card className="flex flex-col">
          <CardTitle>{t('pa.nowTitle')}</CardTitle>
          <dl className="space-y-3 text-sm">
            {spots.map((p) => (
              <div key={p.hand}>
                <dt className="text-xs font-medium uppercase tracking-wider" style={{ color: HAND_COLOR[p.hand] }}>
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
          {other.length > 0 && <p className="mt-3 text-sm text-ink-soft">{t('pa.otherHand')}</p>}
          <p className="mt-auto pt-5 text-xs text-ink-faint">{t('pa.suggested')}</p>
        </Card>
        <Card>
          <CardTitle hint={t('pa.staffHint')}>{t('staff.title')}</CardTitle>
          <div className="grid items-center gap-x-4 sm:grid-cols-2">
            <Staff
              title={t('staff.treble')}
              clef="treble"
              crop={[18, 132]}
              notes={staffNotes('R')}
              showNames={showNames}
            />
            <Staff title={t('staff.bass')} clef="bass" crop={[40, 150]} notes={staffNotes('L')} showNames={showNames} />
          </div>
        </Card>
      </div>
    </div>
  )
}
