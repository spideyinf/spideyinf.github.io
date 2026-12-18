import {
  CORNER_ANGLE,
  CORNER_REACH,
  SMALL_AVERAGE_RADIUS,
  SMALL_SAMPLE,
  SPLINE_END_WEIGHT,
  SPLINE_KNOT_GAP,
  SPLINE_SAMPLE,
  SPLINE_SHORTEST,
  SPLINE_SMALLEST,
  SPLINE_TENSION,
  SPLINE_TURN_SMOOTHING,
  SPLINE_TURN_WEIGHT,
} from './copperplateConstants'
import { average, dedupe, fit, lineLength, resample, same, type Pt } from './curve'

export function isSmall(pts: Pt[]) {
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
  return extent < SPLINE_SMALLEST || lineLength(pts) < SPLINE_SHORTEST
}

export function pieces(pts: Pt[]): Pt[][] {
  if (pts.length <= 4) return [pts]
  const along = [0]
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const limit = Math.cos((CORNER_ANGLE * Math.PI) / 180)
  const turn = pts.map(() => 1)
  let j = 0
  let k = 0
  for (let i = 0; i < pts.length; i++) {
    while (j + 1 < i && along[i] - along[j + 1] >= CORNER_REACH) j++
    while (k < pts.length - 1 && along[k] - along[i] < CORNER_REACH) k++
    if (along[i] - along[j] < CORNER_REACH || along[k] - along[i] < CORNER_REACH) continue
    const ax = pts[i][0] - pts[j][0]
    const ay = pts[i][1] - pts[j][1]
    const bx = pts[k][0] - pts[i][0]
    const by = pts[k][1] - pts[i][1]
    turn[i] = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by))
  }
  const cuts: number[] = []
  for (let i = 0; i < pts.length; ) {
    if (turn[i] >= limit) {
      i++
      continue
    }
    let end = i
    while (end + 1 < pts.length && turn[end + 1] < limit) end++
    let sharpest = i
    for (let n = i; n <= end; n++) if (turn[n] < turn[sharpest]) sharpest = n
    cuts.push(sharpest)
    i = end + 1
  }
  const total = along[along.length - 1]
  const out: Pt[][] = []
  let start = 0
  for (const cut of cuts) {
    if (along[cut] - along[start] < CORNER_REACH || total - along[cut] < CORNER_REACH) continue
    out.push(pts.slice(start, cut + 1))
    start = cut
  }
  out.push(pts.slice(start))
  return out
}

export function effort(samples: Pt[]): number[] {
  const n = samples.length
  const calm = samples.map((_, i): Pt => {
    const r = Math.min(SPLINE_TURN_SMOOTHING, i, n - 1 - i)
    let x = 0
    let y = 0
    for (let k = -r; k <= r; k++) {
      x += samples[i + k][0]
      y += samples[i + k][1]
    }
    return [x / (2 * r + 1), y / (2 * r + 1)]
  })
  const heading = calm.map((_, i) => {
    const a = calm[Math.max(0, i - 1)]
    const b = calm[Math.min(n - 1, i + 1)]
    return Math.atan2(b[1] - a[1], b[0] - a[0])
  })
  const out = [0]
  for (let i = 1; i < n; i++) {
    let turn = heading[i] - heading[i - 1]
    while (turn > Math.PI) turn -= 2 * Math.PI
    while (turn < -Math.PI) turn += 2 * Math.PI
    const step = Math.hypot(samples[i][0] - samples[i - 1][0], samples[i][1] - samples[i - 1][1])
    out.push(out[i - 1] + step + SPLINE_TURN_WEIGHT * Math.abs(turn))
  }
  return out
}

function curve(piece: Pt[]): Pt[] {
  const samples = resample(piece, SPLINE_SAMPLE)
  if (samples.length <= 3 || !lineLength(samples)) return piece
  const along = effort(samples)
  const span = along[along.length - 1]
  const count = Math.max(4, Math.round(span / SPLINE_KNOT_GAP) + 3)
  const steps = Math.ceil(span / SPLINE_SAMPLE)
  return fit(samples, along, { count, tension: SPLINE_TENSION, endWeight: SPLINE_END_WEIGHT, steps }) ?? samples
}

export function copperplateLine(raw: Pt[]): Pt[] {
  const pts = dedupe(raw)
  if (pts.length <= 2) return pts
  if (isSmall(pts)) return average(resample(pts, SMALL_SAMPLE), SMALL_AVERAGE_RADIUS)
  const out: Pt[] = []
  for (const piece of pieces(pts)) {
    const fitted = curve(piece)
    out.push(...(same(fitted[0], out[out.length - 1]) ? fitted.slice(1) : fitted))
  }
  return out
}
