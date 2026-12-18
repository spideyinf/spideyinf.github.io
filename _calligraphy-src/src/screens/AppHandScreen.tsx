import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'
import { IconButton, Icons, SaveButton, TopBar } from '../components/ui'
import { loadHand, type Metrics } from '../lib/hand'
import { LETTERS } from '../lib/letters'
import { go, href } from '../lib/router'
import { theme } from '../theme'
import {
  appHand,
  currentSteps,
  exportFile,
  loadAppDraft,
  registerAppFont,
  saveAppDraft,
  toStep,
  type AppDraft,
  type AppHandId,
  type AppStep,
  type Pt,
} from '../lib/appHands'
import {
  APP_HANDS,
  DEFAULT_GLYPH_ALPHA,
  FLAGS,
  FRAME_BOTTOM,
  FRAME_PAD,
  FRAME_TOP,
  GHOST_LINE,
  LIVE_ALPHA,
  PEN_ALPHA,
  PEN_LINE,
  RAW_LINE,
  STEP_COLORS,
} from '../lib/appHands/constants'
import { penLineFor, type Pt as LinePt } from '../lib/penLine'

const TARGETS = [...LETTERS.map((l) => l.toLowerCase()), ...LETTERS]

const Stage = styled.div`
  position: relative;
  margin: 6px 10px 0;
  height: min(640px, 62vh);
  border-radius: 14px;
  background: ${({ theme }) => theme.color.note};
  box-shadow: 0 1px 2px rgb(70 50 25 / 0.15), 0 6px 14px rgb(70 50 25 / 0.08);
  overflow: hidden;
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    touch-action: none;
    cursor: crosshair;
  }
`
const Chip = styled.button<{ $on: boolean; $done: boolean }>`
  flex: none;
  width: 30px;
  height: 36px;
  border: 0;
  background: none;
  font-family: ${({ theme }) => theme.font.serif};
  font-size: 17px;
  color: ${({ theme }) => theme.color.ink};
  opacity: ${({ $on }) => ($on ? 1 : 0.55)};
  box-shadow: inset 0 -2px 0 ${({ $on, theme }) => ($on ? theme.color.vermilion : 'transparent')};
  position: relative;
  &::after {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 3px;
    width: 4px;
    height: 4px;
    margin-left: -2px;
    border-radius: 2px;
    background: ${({ $done, theme }) => ($done ? theme.color.cobalt : 'transparent')};
  }
`
const Tab = styled.a<{ $on: boolean }>`
  padding: 7px 12px;
  border-radius: 999px;
  font: 600 14px ${({ theme }) => theme.font.sans};
  text-decoration: none;
  color: ${({ $on, theme }) => ($on ? theme.color.paper : theme.color.ink)};
  background: ${({ $on, theme }) => ($on ? theme.color.cobalt : theme.color.tint)};
`
const Toggle = styled.label`
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font: 13px ${({ theme }) => theme.font.sans};
  color: ${({ theme }) => theme.color.inkSoft};
`
const Row = styled.div<{ $next?: boolean; $live?: boolean }>`
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: ${({ $live, theme }) => ($live ? 'rgb(146 64 14 / 0.1)' : theme.color.tint)};
  outline: ${({ $next, theme }) => ($next ? `2px solid ${theme.color.vermilion}` : 'none')};
  font: 13px ${({ theme }) => theme.font.sans};
  color: ${({ theme }) => theme.color.inkSoft};
  input[type='text'],
  textarea {
    width: 100%;
    box-sizing: border-box;
    margin-top: 6px;
    padding: 7px 9px;
    border: 0;
    border-radius: 8px;
    background: ${({ theme }) => theme.color.note};
    font: 14px ${({ theme }) => theme.font.sans};
    color: ${({ theme }) => theme.color.ink};
  }
  textarea {
    resize: vertical;
    min-height: 38px;
  }
`
const Badge = styled.span<{ $c: string }>`
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 10px;
  background: ${({ $c }) => $c};
  color: #fff;
  font: 700 11px ${({ theme }) => theme.font.sans};
`
const Small = styled.button`
  border: 0;
  background: none;
  padding: 2px 4px;
  font: 600 12.5px ${({ theme }) => theme.font.sans};
  color: ${({ theme }) => theme.color.vermilion};
  text-decoration: underline;
  text-underline-offset: 2px;
  &:disabled {
    opacity: 0.35;
  }
`

type Frame = { s: number; ox: number; base: number }

const color = (k: number) => STEP_COLORS[k % STEP_COLORS.length]

function arrow(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, size: number) {
  const ang = Math.atan2(a[1] - b[1], a[0] - b[0])
  ctx.beginPath()
  ctx.moveTo(a[0], a[1])
  ctx.lineTo(a[0] - size * Math.cos(ang - 0.45), a[1] - size * Math.sin(ang - 0.45))
  ctx.lineTo(a[0] - size * Math.cos(ang + 0.45), a[1] - size * Math.sin(ang + 0.45))
  ctx.fill()
}

function polyline(ctx: CanvasRenderingContext2D, pts: Pt[]) {
  ctx.beginPath()
  ctx.moveTo(pts[0][0], pts[0][1])
  for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1])
  if (pts.length === 1) ctx.lineTo(pts[0][0], pts[0][1])
  ctx.stroke()
}

type Look = { ghost: boolean; pen: number; raw: boolean; line: (raw: LinePt[]) => LinePt[] }

function drawSteps(ctx: CanvasRenderingContext2D, steps: AppStep[], f: Frame, look: Look) {
  const { ghost, pen, raw, line } = look
  const at = ([x, y]: Pt): Pt => [f.ox + x * f.s, f.base - y * f.s]
  steps.forEach((st, k) => {
    const c = color(k)
    const recorded = st.pts.map(at)
    if (!recorded.length) return
    const wide = !ghost && pen > 0
    const pts = wide && !st.dot ? line(st.pts).map(at) : recorded
    ctx.globalAlpha = ghost ? 0.55 : 1
    ctx.strokeStyle = c
    ctx.fillStyle = c
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    if (wide) {
      ctx.globalAlpha = PEN_ALPHA
      ctx.lineWidth = pen * f.s
      polyline(ctx, pts)
      ctx.globalAlpha = 1
      if (raw && recorded.length > 1) {
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = RAW_LINE
        polyline(ctx, recorded)
        ctx.strokeStyle = c
      }
    }
    ctx.lineWidth = ghost ? GHOST_LINE : PEN_LINE
    ctx.setLineDash(ghost ? [6, 5] : [])
    if (pts.length > 1) {
      if (!wide) polyline(ctx, pts)
      ctx.setLineDash([])
      arrow(ctx, pts[pts.length - 1], pts[Math.max(0, pts.length - 4)], ghost ? 9 : 12)
    }
    ctx.setLineDash([])
    const r = ghost ? 8 : 10
    ctx.beginPath()
    ctx.arc(pts[0][0], pts[0][1], r, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = `700 ${ghost ? 10 : 12}px ${theme.font.sans}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(k + 1), pts[0][0], pts[0][1] + 0.5)
    ctx.textAlign = 'start'
    ctx.textBaseline = 'alphabetic'
  })
  ctx.globalAlpha = 1
}

export function AppHandScreen({ hand, letter }: { hand: AppHandId; letter?: string }) {
  const [draft, setDraft] = useState<AppDraft>(loadAppDraft)
  const [i, setI] = useState(() => Math.max(0, TARGETS.indexOf(letter ?? '')))
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [metrics, setMetrics] = useState<Metrics | null>(null)
  const [alpha, setAlpha] = useState(DEFAULT_GLYPH_ALPHA)
  const [showCurrent, setShowCurrent] = useState(true)
  const [showRaw, setShowRaw] = useState(false)
  const [redraw, setRedraw] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef<{ raw: Pt[]; units: Pt[] } | null>(null)
  const penSeen = useRef(false)
  const frameRequest = useRef(0)

  const target = TARGETS[i]
  const pick = (n: number) => {
    setI(Math.min(TARGETS.length - 1, Math.max(0, n)))
    setRedraw(null)
  }
  const info = appHand(hand)
  const current = useMemo(() => currentSteps(hand, target), [hand, target])
  const steps = useMemo(() => draft[hand][target] ?? [], [draft, hand, target])
  const edited = Object.values(draft[hand]).filter((s) => s.length).length

  useEffect(() => saveAppDraft(draft), [draft])

  useEffect(() => {
    let on = true
    registerAppFont(hand)
      .then(() => loadHand(info.font))
      .then((m) => on && setMetrics(m))
    return () => {
      on = false
    }
  }, [hand, info.font])

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(stage.current!)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const want = `#/record/${hand}/${target}`
    if (location.hash !== want) history.replaceState(null, '', want)
  }, [hand, target])

  const frame = useMemo<Frame | null>(() => {
    if (!metrics || !size.w) return null
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.font = `100px "${metrics.font}"`
    const tm = ctx.measureText(target)
    const unit = 100 * metrics.xRatio
    let minX = -tm.actualBoundingBoxLeft / unit
    let maxX = tm.actualBoundingBoxRight / unit
    let top = Math.max(FRAME_TOP, tm.actualBoundingBoxAscent / unit)
    let bottom = Math.min(FRAME_BOTTOM, -tm.actualBoundingBoxDescent / unit)
    for (const st of current)
      for (const [x, y] of st.pts) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        top = Math.max(top, y)
        bottom = Math.min(bottom, y)
      }
    minX -= FRAME_PAD
    maxX += FRAME_PAD
    top += FRAME_PAD
    bottom -= FRAME_PAD
    const s = Math.min(size.w / (maxX - minX), size.h / (top - bottom))
    const ox = (size.w - (maxX - minX) * s) / 2 - minX * s
    const base = (size.h - (top - bottom) * s) / 2 + top * s
    return { s, ox, base }
  }, [metrics, size, target, current])

  const paint = useCallback(() => {
    const c = canvas.current
    if (!c || !frame || !metrics) return
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    if (c.width !== size.w * dpr || c.height !== size.h * dpr) {
      c.width = size.w * dpr
      c.height = size.h * dpr
    }
    const ctx = c.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.w, size.h)
    const { s, ox, base } = frame
    ctx.lineWidth = 1
    ctx.font = `11px ${theme.font.sans}`
    for (let gx = Math.ceil(-ox / s * 4) / 4; ox + gx * s < size.w; gx += 0.25) {
      const x = Math.round(ox + gx * s) + 0.5
      ctx.strokeStyle = Number.isInteger(gx) ? 'rgb(47 62 107 / 0.16)' : 'rgb(47 62 107 / 0.05)'
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, size.h)
      ctx.stroke()
    }
    for (let gy = Math.floor(base / s * 4) / 4; base - gy * s < size.h; gy -= 0.25) {
      const y = Math.round(base - gy * s) + 0.5
      const line = Number.isInteger(gy)
      ctx.strokeStyle = gy === 0 ? 'rgb(47 62 107 / 0.55)' : line ? 'rgb(47 62 107 / 0.22)' : 'rgb(47 62 107 / 0.05)'
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(size.w, y)
      ctx.stroke()
      if (line) {
        ctx.fillStyle = 'rgb(47 62 107 / 0.5)'
        ctx.fillText(String(gy), 6, y - 4)
      }
    }
    ctx.globalAlpha = alpha
    ctx.fillStyle = theme.color.ink
    ctx.font = `${s / metrics.xRatio}px "${metrics.font}"`
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(target, ox, base)
    ctx.globalAlpha = 1
    if (showCurrent) drawSteps(ctx, current, frame, { ghost: true, pen: 0, raw: false, line: penLineFor(hand) })
    drawSteps(ctx, steps, frame, { ghost: false, pen: info.pen, raw: showRaw, line: penLineFor(hand) })
    const cur = live.current
    if (cur && cur.raw.length) {
      const k = redraw ?? steps.length
      ctx.strokeStyle = color(k)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.globalAlpha = info.pen ? LIVE_ALPHA : 1
      ctx.lineWidth = info.pen ? info.pen * s : PEN_LINE
      polyline(ctx, cur.raw)
      ctx.globalAlpha = 1
    }
  }, [frame, metrics, size, alpha, target, showCurrent, showRaw, current, steps, info.pen, hand, redraw])

  useEffect(paint, [paint])

  const toUnits = (px: Pt): Pt => (frame ? [(px[0] - frame.ox) / frame.s, (frame.base - px[1]) / frame.s] : [0, 0])
  const point = (e: { clientX: number; clientY: number }, r: DOMRect): Pt => [e.clientX - r.left, e.clientY - r.top]

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'pen') penSeen.current = true
    if (e.button !== 0 || !frame || (penSeen.current && e.pointerType === 'touch')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = point(e, e.currentTarget.getBoundingClientRect())
    live.current = { raw: [p], units: [toUnits(p)] }
  }
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const cur = live.current
    if (!cur) return
    const r = e.currentTarget.getBoundingClientRect()
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? []
    for (const ev of evs.length ? evs : [e.nativeEvent]) {
      const p = point(ev, r)
      const last = cur.raw[cur.raw.length - 1]
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1) continue
      cur.raw.push(p)
      cur.units.push(toUnits(p))
    }
    if (!frameRequest.current) {
      frameRequest.current = requestAnimationFrame(() => {
        frameRequest.current = 0
        paint()
      })
    }
  }
  const onUp = () => {
    const cur = live.current
    if (!cur) return
    live.current = null
    const k = redraw ?? steps.length
    const made = toStep(cur.units, k, hand, target)
    const old = steps[k]
    const step = old ? { ...made, name: old.name, flow: old.flow, ...Object.fromEntries(FLAGS.map((f) => [f.key, old[f.key]])) } : made
    update(redraw === null ? [...steps, step] : steps.map((s, n) => (n === redraw ? step : s)))
    setRedraw(null)
  }

  const update = (next: AppStep[]) => setDraft((d) => ({ ...d, [hand]: { ...d[hand], [target]: next } }))
  const edit = (n: number, patch: Partial<AppStep>) => update(steps.map((s, k) => (k === n ? { ...s, ...patch } : s)))

  const json = () => JSON.stringify(exportFile(hand, draft))
  const download = () => {
    const blob = new Blob([json()], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${hand}-ductus.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  const copy = async () => {
    await navigator.clipboard.writeText(json())
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const nextStep = redraw ?? steps.length
  const guide = current[nextStep]

  return (
    <main className="min-h-dvh pb-14" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <TopBar>
        <IconButton label="Back to letters" onClick={() => go(href.letters)}>
          {Icons.back}
        </IconButton>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[17px]">Guide the {info.name} hand</div>
          <div className="font-sans text-[12.5px] text-ink-soft">
            {edited} letter{edited === 1 ? '' : 's'} redrawn, in the app's own font
          </div>
        </div>
      </TopBar>

      <nav className="flex flex-wrap gap-2 px-[14px] pb-2" aria-label="Hand">
        <Tab href={href.record} $on={false}>
          Your hand
        </Tab>
        {APP_HANDS.map((h) => (
          <Tab key={h.id} href={`#/record/${h.id}/${target}`} $on={h.id === hand}>
            {h.name} (app)
          </Tab>
        ))}
      </nav>

      <div className="flex overflow-x-auto px-[8px]" role="tablist" aria-label="Letters">
        {TARGETS.map((t, n) => (
          <Chip
            key={t}
            type="button"
            role="tab"
            aria-selected={n === i}
            aria-label={`${t}${draft[hand][t]?.length ? ', redrawn' : ''}`}
            $on={n === i}
            $done={!!draft[hand][t]?.length}
            onClick={() => pick(n)}
          >
            {t}
          </Chip>
        ))}
      </div>

      <p className="m-0 px-[14px] pt-2 font-sans text-[13.5px] leading-snug text-ink">
        {redraw !== null ? (
          <>
            Drawing step <b>{redraw + 1}</b> again.{' '}
          </>
        ) : guide ? (
          <>
            Next: step <b>{nextStep + 1}</b>, {guide.name}.{' '}
          </>
        ) : current.length && steps.length >= current.length ? (
          <>All {current.length} steps drawn. Add more, or go to the next letter. </>
        ) : (
          <>Write over the grey letter in writing order. </>
        )}
        <span className="text-ink-soft">{guide?.flow}</span>
      </p>

      <Stage ref={stage}>
        <canvas
          ref={canvas}
          role="img"
          aria-label={`Writing area for ${target}`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        />
      </Stage>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-[14px] pt-2">
        <Toggle>
          <input type="checkbox" checked={showCurrent} onChange={(e) => setShowCurrent(e.target.checked)} />
          Show current order (dashed)
        </Toggle>
        {info.pen > 0 && (
          <Toggle>
            <input type="checkbox" checked={showRaw} onChange={(e) => setShowRaw(e.target.checked)} />
            Show my raw line
          </Toggle>
        )}
        <Toggle>
          Letter
          <input type="range" min={0.05} max={0.8} step={0.05} value={alpha} onChange={(e) => setAlpha(+e.target.value)} />
        </Toggle>
      </div>

      <div className="flex items-center justify-between px-[10px] pt-2">
        <IconButton label="Previous letter" onClick={() => pick(i - 1)} disabled={i === 0}>
          {Icons.prev}
        </IconButton>
        <IconButton label="Undo last step" onClick={() => update(steps.slice(0, -1))} disabled={!steps.length}>
          {Icons.undo}
        </IconButton>
        <SaveButton type="button" onClick={() => pick(i + 1)}>
          Next letter
        </SaveButton>
        <IconButton label="Clear this letter" onClick={() => update([])} disabled={!steps.length}>
          {Icons.clear}
        </IconButton>
        <IconButton label="Next letter" onClick={() => pick(i + 1)} disabled={i === TARGETS.length - 1}>
          {Icons.next}
        </IconButton>
      </div>

      <section className="px-[14px] pt-4" aria-label="Steps">
        <div className="flex items-center justify-between">
          <h2 className="m-0 font-sans text-[13px] font-semibold text-ink">Your steps for {target}</h2>
          <Small type="button" onClick={() => update(current.map((s) => ({ ...s, pts: s.pts.map((p) => [...p] as Pt) })))} disabled={!current.length}>
            Start from the current steps
          </Small>
        </div>
        {!steps.length && (
          <p className="m-0 mt-2 font-sans text-[13px] text-ink-soft">
            Nothing drawn yet. Each pen lift is one step; a tap is a dot.
          </p>
        )}
        {steps.map((st, n) => (
          <Row key={n} $live={redraw === n}>
            <div className="flex items-center gap-2">
              <Badge $c={color(n)}>{n + 1}</Badge>
              <span className="flex-1">{st.dot ? 'Dot' : `${st.pts.length} points`}</span>
              <Small type="button" onClick={() => setRedraw(redraw === n ? null : n)}>
                {redraw === n ? 'Cancel' : 'Redraw'}
              </Small>
              <Small type="button" onClick={() => update(steps.filter((_, k) => k !== n))}>
                Delete
              </Small>
            </div>
            <input type="text" aria-label={`Step ${n + 1} name`} value={st.name} onChange={(e) => edit(n, { name: e.target.value })} />
            <textarea aria-label={`Step ${n + 1} teaching note`} value={st.flow} onChange={(e) => edit(n, { flow: e.target.value })} />
            {!st.dot && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                {FLAGS.map((f) => (
                  <Toggle key={f.key} title={f.hint}>
                    <input type="checkbox" checked={!!st[f.key]} onChange={(e) => edit(n, { [f.key]: e.target.checked || undefined })} />
                    {f.label}
                  </Toggle>
                ))}
              </div>
            )}
          </Row>
        ))}
      </section>

      {current.length > 0 && (
        <section className="px-[14px] pt-5" aria-label="Current steps">
          <h2 className="m-0 font-sans text-[13px] font-semibold text-ink">Current steps in the app</h2>
          {current.map((st, n) => (
            <Row key={n} $next={redraw === null && n === steps.length}>
              <div className="flex items-center gap-2">
                <Badge $c={color(n)}>{n + 1}</Badge>
                <b className="font-semibold text-ink">{st.name}</b>
                <span>{[st.dot && 'dot', ...FLAGS.filter((f) => st[f.key]).map((f) => f.label.toLowerCase())].filter(Boolean).join(', ')}</span>
              </div>
              {st.flow && <div className="mt-1">{st.flow}</div>}
            </Row>
          ))}
        </section>
      )}

      <section className="px-[14px] pt-7" aria-label="Send">
        <h2 className="m-0 text-[22px] font-extrabold tracking-[-0.02em]">Send to the app</h2>
        <p className="m-0 mt-2 font-sans text-[13px] leading-snug text-ink-soft">
          Kept on this device as you go. The file holds every {info.name} letter you redrew;{' '}
          {info.pen > 0 ? (
            <>
              the wide line is what the app draws. In the iOS repo, replace{' '}
              <code>Packages/WTLKit/Sources/Hands/Resources/Ductus/{hand}.json</code> with it.
            </>
          ) : (
            <>
              in the iOS repo run <code>node Tools/strokes/ductus-io.cjs import {hand}-ductus.json</code>, then{' '}
              <code>node Tools/strokes/export.cjs</code>.
            </>
          )}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <SaveButton type="button" onClick={download} disabled={!edited}>
            Download {hand}-ductus.json
          </SaveButton>
          <SaveButton type="button" onClick={copy} disabled={!edited}>
            {copied ? 'Copied' : 'Copy JSON'}
          </SaveButton>
        </div>
        <button
          type="button"
          className="mt-5 border-0 bg-transparent p-0 font-sans text-[13px] text-vermilion underline underline-offset-2"
          onClick={() => {
            if (!confirm(`Delete every ${info.name} letter you redrew on this device?`)) return
            setDraft((d) => ({ ...d, [hand]: {} }))
          }}
        >
          Delete my {info.name} redraws
        </button>
      </section>
    </main>
  )
}
