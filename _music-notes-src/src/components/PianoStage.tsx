import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { useT } from '../i18n'
import { isBlack, noteName, type Spelling } from '../lib/music'
import type { Position, SongNote } from '../lib/song'
import { DARK_TEXT, PART_COLOR, type StageFrame } from './playAlong'

/** Height of one beat in the falling-notes view, and of the view itself */
const PX_PER_BEAT = 64
const ROLL_HEIGHT = 280
const MIN_WHITE_WIDTH = 20

type Props = {
  notes: SongNote[]
  isMine: (n: SongNote) => boolean
  bars: number[]
  /** The notes to show on the keys: sounding now, or waiting to be pressed */
  lit: SongNote[]
  /** Keys already pressed of the group being waited for */
  hit: number[]
  wait: boolean
  /** The key that was just pressed by mistake */
  wrong: string | null
  /** Where each practised hand is right now */
  spots: Position[]
  spelling: Spelling
  showNames: boolean
  onPress: (midi: number, key: string) => void
  frame: StageFrame
  pos: RefObject<number>
}

/** Falling notes over a piano keyboard, with a zone under the keys for each hand */
export function PianoStage(props: Props) {
  const { notes, isMine, bars, lit, hit, wait, wrong, spots, spelling, showNames, onPress, frame, pos } = props
  const t = useT()
  const roll = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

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
    const all: number[] = []
    const box = new Map<number, { left: number; width: number }>()
    for (let m = lo; m <= hi; m++) {
      all.push(m)
      if (!isBlack(m)) whites.push(m)
    }
    const unit = 100 / whites.length
    let seen = 0
    for (const m of all) {
      if (isBlack(m)) box.set(m, { left: (seen - 0.3) * unit, width: unit * 0.6 })
      else box.set(m, { left: seen++ * unit, width: unit })
    }
    return { all, whites, box }
  }, [notes])

  // The transport moves the roll directly, without re-rendering
  useEffect(() => {
    const move = (beat: number) => {
      if (roll.current) roll.current.style.transform = `translateY(${beat * PX_PER_BEAT}px)`
    }
    frame(move)
    move(pos.current)
    return () => frame(null)
  }, [frame, pos])

  // Keep the hands in view when the keyboard is wider than the screen
  const spotKey = spots.map((p) => `${p.low}-${p.high}`).join()
  useEffect(() => {
    const el = scroller.current
    const lo = keys.box.get(Math.min(...spots.map((p) => p.low)))
    const hi = keys.box.get(Math.max(...spots.map((p) => p.high)))
    if (!el || !lo || !hi || el.scrollWidth <= el.clientWidth) return
    const centre = ((lo.left + hi.left + hi.width) / 200) * el.scrollWidth
    el.scrollTo({ left: Math.max(0, centre - el.clientWidth / 2), behavior: 'smooth' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotKey, keys])

  const fallingNotes = useMemo(
    () =>
      notes.map((n, i) => {
        const at = keys.box.get(n.midi)
        if (!at) return null
        const own = isMine(n)
        const inset = isBlack(n.midi) ? 0 : at.width * 0.14
        return (
          <div
            key={i}
            className="absolute flex flex-col items-center justify-end gap-px overflow-hidden rounded-[5px] pb-0.5 text-[10px] font-bold leading-none"
            style={{
              left: `${at.left + inset}%`,
              width: `${at.width - inset * 2}%`,
              bottom: n.start * PX_PER_BEAT,
              height: Math.max(10, n.dur * PX_PER_BEAT - 3),
              background: PART_COLOR[n.hand],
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

  const litByKey = new Map(lit.map((n) => [n.midi, n]))
  const keyButton = (m: number) => {
    const black = isBlack(m)
    const note = litByKey.get(m)
    const fill =
      String(m) === wrong
        ? 'var(--bad)'
        : note
          ? wait && hit.includes(m)
            ? 'var(--good)'
            : PART_COLOR[note.hand]
          : null
    const { left, width } = keys.box.get(m)!
    return (
      <button
        key={m}
        aria-label={noteName(m, spelling)}
        onPointerDown={(e) => {
          e.preventDefault()
          onPress(m, String(m))
        }}
        className={`absolute top-0 flex flex-col items-center justify-end gap-0.5 pb-1.5 text-[9px] font-medium leading-none transition-colors duration-100 ${
          black ? 'z-10 h-[62%] rounded-b-[4px]' : 'h-full rounded-b-md'
        }`}
        style={{
          left: `${left}%`,
          width: `${width}%`,
          background: fill ?? (black ? 'var(--black-key)' : 'var(--white-key)'),
          color: fill ? DARK_TEXT : black ? '#9ca3af' : '#6b7280',
          boxShadow: black
            ? 'inset 0 -4px 0 rgba(0,0,0,.35)'
            : 'inset -1px 0 0 rgba(0,0,0,.18), inset 0 -5px 0 rgba(0,0,0,.08)',
        }}
      >
        {note?.finger && String(m) !== wrong && (
          <span className="rounded-full bg-white/60 px-1 py-0.5 text-[11px] font-bold">{note.finger}</span>
        )}
        {(fill || showNames || (!black && m % 12 === 0)) && (
          <span>{noteName(m, spelling, !black && m % 12 === 0)}</span>
        )}
      </button>
    )
  }

  return (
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
          {keys.all.map(keyButton)}
        </div>
        <div className="relative h-7">
          {spots.map((p) => {
            const lo = keys.box.get(p.low)
            const hi = keys.box.get(p.high)
            if (!lo || !hi) return null
            return (
              <div
                key={p.hand}
                className="absolute top-1.5 overflow-hidden whitespace-nowrap border-t-[3px] pt-0.5 text-center text-[10px] font-semibold transition-all duration-300"
                style={{
                  left: `${lo.left}%`,
                  width: `${hi.left + hi.width - lo.left}%`,
                  borderColor: PART_COLOR[p.hand],
                  color: PART_COLOR[p.hand],
                }}
              >
                {t(p.hand === 'R' ? 'pa.rh' : 'pa.lh')}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
