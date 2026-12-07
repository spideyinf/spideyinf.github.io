import { useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { play } from '../lib/audio'
import { noteName, type Spelling } from '../lib/music'
import { songEnd, type Hand, type Song, type SongNote } from '../lib/song'
import { DARK_TEXT, PART_COLOR } from './playAlong'
import { Card, CardTitle, PillButton } from './ui'

/** Notes move and stretch in steps of a sixteenth note */
const STEP = 0.25
const ROW = 18
const LABELS = 44
const PIANO = [21, 108]

/** A note being edited keeps an id, so the selection survives every change */
type Draft = SongNote & { id: number }

type Props = {
  song: Song
  /** Pictures of the original pages; empty when there are none */
  pages: string[]
  spelling: Spelling
  sound: boolean
  onSave: (song: Song) => void
  onCancel: () => void
}

const field = 'rounded-lg border border-rule bg-well px-2 py-1 text-[13px] text-ink'
const tool =
  'rounded-lg border border-rule bg-well px-2.5 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink-faint disabled:opacity-40'

/**
 * Check a converted score against its original: the page on one side, the
 * notes of one bar at a time on the other, where a wrong note can be deleted,
 * moved, stretched or handed to the other hand before the piece is saved.
 */
export function ReviewView({ song, pages, spelling, sound, onSave, onCancel }: Props) {
  const t = useT()
  const [notes, setNotes] = useState<Draft[]>(() => song.notes.map((n, id) => ({ ...n, id })))
  const [history, setHistory] = useState<Draft[][]>([])
  const nextId = useRef(song.notes.length)
  const [title, setTitle] = useState(song.title)
  const [bpm, setBpm] = useState(song.bpm)
  const [bar, setBar] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const [page, setPage] = useState(song.pages?.[0] ?? 0)
  const [zoom, setZoom] = useState(100)
  const grid = useRef<HTMLDivElement>(null)

  const { bars } = song
  const end = useMemo(() => songEnd(song), [song])
  const from = bars[bar]
  const to = bars[bar + 1] ?? Math.max(end, from + 1)
  const length = to - from
  const inBar = notes.filter((n) => n.start >= from - 1e-6 && n.start < to - 1e-6)
  const chosen = notes.find((n) => n.id === selected)

  // The rows cover the bar's notes with a little room around them
  const pitches = inBar.map((n) => n.midi)
  let low = pitches.length ? Math.min(...pitches) - 3 : 57
  let high = pitches.length ? Math.max(...pitches) + 3 : 72
  while (high - low < 14) {
    if (high < PIANO[1]) high++
    if (high - low < 14 && low > PIANO[0]) low--
  }
  low = Math.max(PIANO[0], low)
  high = Math.min(PIANO[1], high)
  const rows: number[] = []
  for (let m = high; m >= low; m--) rows.push(m)

  const goToBar = (next: number) => {
    const b = Math.min(bars.length - 1, Math.max(0, next))
    setBar(b)
    setSelected(null)
    // Turn to the page that bar is on, when the score says which
    const onPage = song.pages?.[b]
    if (onPage !== undefined && onPage < pages.length) setPage(onPage)
  }

  /** Every edit goes through here, so it can be undone */
  const change = (next: Draft[]) => {
    setHistory((h) => [...h.slice(-49), notes])
    setNotes(next)
  }
  const undo = () => {
    const last = history[history.length - 1]
    if (!last) return
    setNotes(last)
    setHistory((h) => h.slice(0, -1))
  }
  const edit = (patch: (n: Draft) => Partial<SongNote>) => {
    if (!chosen) return
    change(notes.map((n) => (n.id === chosen.id ? { ...n, ...patch(n) } : n)))
  }
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
  const actions = {
    pitch: (by: number) => edit((n) => ({ midi: clamp(n.midi + by, PIANO[0], PIANO[1]) })),
    // A note stays inside its bar, so it never slips out of view
    shift: (by: number) => edit((n) => ({ start: clamp(n.start + by, from, to - STEP) })),
    stretch: (by: number) => edit((n) => ({ dur: Math.max(STEP, n.dur + by) })),
    hand: () => edit((n) => ({ hand: n.hand === 'R' ? 'L' : 'R' })),
    remove: () => {
      if (!chosen) return
      change(notes.filter((n) => n.id !== chosen.id))
      setSelected(null)
    },
    add: () => {
      const id = nextId.current++
      const midi = pitches.length ? pitches.slice().sort((a, b) => a - b)[Math.floor(pitches.length / 2)] : 60
      change([...notes, { id, midi, start: from, dur: Math.min(1, length), hand: 'R' as Hand }])
      setSelected(id)
    },
    clear: () => {
      change(notes.filter((n) => !inBar.includes(n)))
      setSelected(null)
    },
  }

  const listen = () => {
    if (!sound) return
    const beat = 60 / (bpm || 100)
    for (const n of inBar) play(n.midi, 'piano', (n.start - from) * beat)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, () => void> = {
      Delete: actions.remove,
      Backspace: actions.remove,
      ArrowUp: () => actions.pitch(e.shiftKey ? 12 : 1),
      ArrowDown: () => actions.pitch(e.shiftKey ? -12 : -1),
      ArrowLeft: () => (e.shiftKey ? actions.stretch(-STEP) : actions.shift(-STEP)),
      ArrowRight: () => (e.shiftKey ? actions.stretch(STEP) : actions.shift(STEP)),
      h: actions.hand,
    }
    const action = keys[e.key]
    // Typing in a field or dragging the bar slider keeps its own keys
    if (!action || !chosen || (e.target as HTMLElement).closest('input')) return
    e.preventDefault()
    e.stopPropagation()
    action()
  }

  const save = () =>
    onSave({
      ...song,
      title: title.trim() || song.title,
      bpm: clamp(Math.round(bpm) || song.bpm, 20, 300),
      notes: notes
        .map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, hand: n.hand, finger: n.finger }))
        .sort((a, b) => a.start - b.start || a.midi - b.midi),
    })

  const beats: number[] = []
  for (let b = 0; b < length - 1e-6; b++) beats.push(b)

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Card>
        <CardTitle hint={t('rv.hint')}>{t('rv.title')}</CardTitle>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <label className="flex items-center gap-2 text-[13px] text-ink-soft">
            {t('rv.name')}
            <input className={`${field} w-56`} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-[13px] text-ink-soft">
            {t('rv.tempo')}
            <input
              type="number"
              className={`${field} w-20`}
              min={20}
              max={300}
              value={bpm}
              onChange={(e) => setBpm(Number(e.target.value))}
            />
          </label>
          <span className="text-xs text-ink-faint">{t('rv.counts', { notes: notes.length, bars: bars.length })}</span>
          <div className="ml-auto flex gap-2">
            <PillButton onClick={onCancel}>{t('rv.cancel')}</PillButton>
            <PillButton $primary onClick={save}>
              {t('rv.save')}
            </PillButton>
          </div>
        </div>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardTitle hint={pages.length ? t('rv.pageOf', { n: page + 1, total: pages.length }) : undefined}>
            {t('rv.sheet')}
          </CardTitle>
          {pages.length ? (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <button className={tool} onClick={() => setPage(page - 1)} disabled={page === 0}>
                  ◀ {t('rv.prevPage')}
                </button>
                <button className={tool} onClick={() => setPage(page + 1)} disabled={page >= pages.length - 1}>
                  {t('rv.nextPage')} ▶
                </button>
                <button className={tool} onClick={() => setZoom(Math.max(50, zoom - 25))} aria-label={t('rv.zoomOut')}>
                  −
                </button>
                <span className="w-12 text-center text-xs tabular-nums text-ink-soft">{zoom}%</span>
                <button className={tool} onClick={() => setZoom(Math.min(300, zoom + 25))} aria-label={t('rv.zoomIn')}>
                  +
                </button>
              </div>
              <div className="max-h-[70vh] overflow-auto rounded-xl border border-rule bg-white">
                <img
                  src={pages[page]}
                  alt={t('rv.pageAlt', { n: page + 1 })}
                  className="block max-w-none"
                  style={{ width: `${zoom}%` }}
                />
              </div>
            </>
          ) : (
            <p className="text-sm text-ink-soft">{t('rv.noSheet')}</p>
          )}
        </Card>

        <Card onKeyDown={onKeyDown}>
          <CardTitle hint={t('rv.barOf', { n: bar + 1, total: bars.length })}>{t('rv.notes')}</CardTitle>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button className={tool} onClick={() => goToBar(bar - 1)} disabled={bar === 0}>
              ◀ {t('rv.prevBar')}
            </button>
            <button className={tool} onClick={() => goToBar(bar + 1)} disabled={bar >= bars.length - 1}>
              {t('rv.nextBar')} ▶
            </button>
            <input
              type="range"
              aria-label={t('rv.barSlider')}
              className="min-w-24 flex-1 accent-[var(--hot)]"
              min={1}
              max={bars.length}
              value={bar + 1}
              onChange={(e) => goToBar(Number(e.target.value) - 1)}
            />
            <button className={tool} onClick={listen} disabled={!sound || !inBar.length}>
              ♪ {t('rv.listen')}
            </button>
          </div>

          <div
            ref={grid}
            tabIndex={0}
            role="group"
            aria-label={t('rv.gridAria', { n: bar + 1 })}
            className="relative overflow-hidden rounded-xl border border-rule bg-well outline-none focus-visible:border-hot"
            style={{ height: rows.length * ROW }}
          >
            {rows.map((m, i) => (
              <div
                key={m}
                className={`absolute inset-x-0 border-b border-rule/50 ${m % 12 === 0 ? 'bg-card/60' : ''}`}
                style={{ top: i * ROW, height: ROW }}
              >
                <span className="absolute left-1.5 top-0.5 text-[10px] leading-none text-ink-faint">
                  {noteName(m, spelling)}
                </span>
              </div>
            ))}
            <div className="absolute inset-y-0 right-0" style={{ left: LABELS }}>
              {beats.map((b) => (
                <div
                  key={b}
                  className="absolute inset-y-0 border-l border-rule pl-1 text-[9px] leading-none text-ink-faint"
                  style={{ left: `${(b / length) * 100}%` }}
                >
                  {b + 1}
                </div>
              ))}
              {inBar.map((n) => (
                <button
                  key={n.id}
                  aria-label={`${noteName(n.midi, spelling)}, ${t(n.hand === 'R' ? 'pa.rh' : 'pa.lh')}`}
                  aria-pressed={n.id === selected}
                  onClick={() => {
                    setSelected(n.id)
                    grid.current?.focus()
                    if (sound) play(n.midi, 'piano')
                  }}
                  className={`absolute overflow-hidden rounded-[4px] px-1 text-left text-[10px] font-bold leading-none ${
                    n.id === selected ? 'z-10 outline outline-2 outline-offset-1 outline-white' : ''
                  }`}
                  style={{
                    left: `${((n.start - from) / length) * 100}%`,
                    width: `max(14px, calc(${(Math.min(n.dur, to - n.start) / length) * 100}% - 2px))`,
                    top: (high - n.midi) * ROW + 1,
                    height: ROW - 2,
                    background: PART_COLOR[n.hand],
                    color: DARK_TEXT,
                  }}
                >
                  {noteName(n.midi, spelling, false)}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button className={tool} onClick={actions.remove} disabled={!chosen}>
              ✕ {t('rv.delete')}
            </button>
            <button className={tool} onClick={() => actions.pitch(1)} disabled={!chosen} aria-label={t('rv.higher')}>
              ▲
            </button>
            <button className={tool} onClick={() => actions.pitch(-1)} disabled={!chosen} aria-label={t('rv.lower')}>
              ▼
            </button>
            <button className={tool} onClick={() => actions.pitch(12)} disabled={!chosen}>
              {t('rv.octaveUp')}
            </button>
            <button className={tool} onClick={() => actions.pitch(-12)} disabled={!chosen}>
              {t('rv.octaveDown')}
            </button>
            <button
              className={tool}
              onClick={() => actions.shift(-STEP)}
              disabled={!chosen}
              aria-label={t('rv.earlier')}
            >
              ◀
            </button>
            <button className={tool} onClick={() => actions.shift(STEP)} disabled={!chosen} aria-label={t('rv.later')}>
              ▶
            </button>
            <button className={tool} onClick={() => actions.stretch(-STEP)} disabled={!chosen}>
              {t('rv.shorter')}
            </button>
            <button className={tool} onClick={() => actions.stretch(STEP)} disabled={!chosen}>
              {t('rv.longer')}
            </button>
            <button className={tool} onClick={actions.hand} disabled={!chosen}>
              {t(chosen?.hand === 'L' ? 'rv.toRight' : 'rv.toLeft')}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button className={tool} onClick={actions.add}>
              + {t('rv.add')}
            </button>
            <button className={tool} onClick={actions.clear} disabled={!inBar.length}>
              {t('rv.clearBar')}
            </button>
            <button className={tool} onClick={undo} disabled={!history.length}>
              ↶ {t('rv.undo')}
            </button>
          </div>
          <p className="mt-3 text-xs text-ink-faint">
            {chosen
              ? t('rv.selected', {
                  note: noteName(chosen.midi, spelling),
                  beat: Math.round((chosen.start - from + 1) * 100) / 100,
                  length: chosen.dur,
                })
              : t('rv.keys')}
          </p>
        </Card>
      </div>
    </div>
  )
}
