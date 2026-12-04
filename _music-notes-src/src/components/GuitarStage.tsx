import { useEffect, useMemo, useRef, type RefObject } from 'react'
import { useT } from '../i18n'
import type { GuitarNote, GuitarPosition } from '../lib/guitar'
import { GUITAR_STRINGS, type Spelling } from '../lib/music'
import type { PaintFn } from '../lib/types'
import { Fretboard } from './Fretboard'
import { DARK_TEXT, PART_COLOR, type StageFrame } from './playAlong'

/** Width of one beat in the scrolling tab, and where "now" sits from the left */
const PX_PER_BEAT = 84
const NOW_X = 76
const ROW = 26
const TOP = 22
const LANE_HEIGHT = TOP + ROW * (GUITAR_STRINGS.length - 1) + 24

type Props = {
  notes: GuitarNote[]
  isMine: (n: GuitarNote) => boolean
  bars: number[]
  /** The notes to show on the neck: sounding now, or waiting to be played */
  lit: GuitarNote[]
  /** Pitches already played of the group being waited for */
  hit: number[]
  wait: boolean
  /** The fretboard cell that was just pressed by mistake, as "string:fret" */
  wrong: string | null
  /** Where the fretting hand is right now */
  position: GuitarPosition | undefined
  spelling: Spelling
  showNames: boolean
  onPress: (midi: number, key: string) => void
  frame: StageFrame
  pos: RefObject<number>
}

/** Tablature that scrolls towards a "now" line, over a fretboard showing where to press */
export function GuitarStage(props: Props) {
  const { notes, isMine, bars, lit, hit, wait, wrong, position, spelling, showNames, onPress, frame, pos } = props
  const t = useT()
  const lane = useRef<HTMLDivElement>(null)

  // The transport moves the tab directly, without re-rendering
  useEffect(() => {
    const move = (beat: number) => {
      if (lane.current) lane.current.style.transform = `translateX(${-beat * PX_PER_BEAT}px)`
    }
    frame(move)
    move(pos.current)
    return () => frame(null)
  }, [frame, pos])

  const tabNotes = useMemo(
    () =>
      notes.map((n, i) =>
        n.string === undefined || !isMine(n) ? null : (
          <div
            key={i}
            className="absolute flex items-center rounded-md pl-[5px] text-[13px] font-bold leading-none"
            style={{
              left: n.start * PX_PER_BEAT,
              top: TOP + n.string * ROW - 10,
              width: Math.max(20, n.dur * PX_PER_BEAT - 4),
              height: 20,
              background: PART_COLOR[n.hand],
              color: DARK_TEXT,
            }}
          >
            {n.fret}
          </div>
        ),
      ),
    [notes, isMine],
  )

  const litAt = new Map(lit.filter((n) => n.string !== undefined).map((n) => [`${n.string}:${n.fret}`, n]))
  const paint: PaintFn = (midi, at) => {
    if (!at) return undefined
    const key = `${at.string}:${at.fret}`
    if (key === wrong) return { fill: 'var(--bad)', strong: true }
    const n = litAt.get(key)
    if (!n) return undefined
    return {
      fill: wait && hit.includes(midi) ? 'var(--good)' : PART_COLOR[n.hand],
      strong: true,
      // On the neck the dot names the finger; the tab above names the fret
      label: n.finger ? String(n.finger) : '○',
    }
  }

  return (
    <div>
      <div
        className="relative overflow-hidden rounded-xl bg-well"
        style={{ height: LANE_HEIGHT }}
        role="img"
        aria-label={t('pa.tabAria')}
      >
        {GUITAR_STRINGS.map((s, i) => (
          <div key={s.number} className="absolute inset-x-0 border-t border-rule" style={{ top: TOP + i * ROW }} />
        ))}
        <div className="absolute inset-y-0" style={{ left: NOW_X }}>
          <div ref={lane} className="absolute left-0 top-0 h-full w-0 will-change-transform">
            {bars.map((b, i) => (
              <div
                key={b}
                className="absolute bottom-0 top-0 border-l border-rule pl-1 text-[10px] leading-none text-ink-faint"
                style={{ left: b * PX_PER_BEAT - 3 }}
              >
                {i + 1}
              </div>
            ))}
            {tabNotes}
          </div>
        </div>
        {/* What has passed the "now" line fades behind the string names */}
        <div className="absolute inset-y-0 left-0 bg-well/85" style={{ width: NOW_X - 2 }}>
          {GUITAR_STRINGS.map((s, i) => (
            <span
              key={s.number}
              className="absolute left-2 text-[11px] font-semibold leading-none text-ink-soft"
              style={{ top: TOP + i * ROW - 5 }}
            >
              {s.label}
              <span className="ml-0.5 text-[9px] font-normal text-ink-faint">{s.number}</span>
            </span>
          ))}
        </div>
        <div className="absolute inset-y-0 w-[3px] bg-hot" style={{ left: NOW_X - 2 }} />
      </div>
      <div className="mt-3">
        <Fretboard
          paint={paint}
          zone={position ? [position.fret, position.fret + 3] : undefined}
          spelling={spelling}
          showLabels={showNames}
          onPress={(midi, string, fret) => onPress(midi, `${string}:${fret}`)}
        />
      </div>
    </div>
  )
}
