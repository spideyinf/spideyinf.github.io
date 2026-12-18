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
} from './constants'

export type Pt = [number, number]

const same = (a: Pt | undefined, b: Pt | undefined) => !!a && !!b && a[0] === b[0] && a[1] === b[1]

const dedupe = (pts: Pt[]) => pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]))

export function lineLength(pts: Pt[]) {
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return total
}

export function isSmall(pts: Pt[]) {
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
  return extent < SPLINE_SMALLEST || lineLength(pts) < SPLINE_SHORTEST
}

export function resample(pts: Pt[], spacing: number): Pt[] {
  if (pts.length < 2) return pts
  const out: Pt[] = [pts[0]]
  let carried = 0
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]]
    const span = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (!span) continue
    let at = spacing - carried
    while (at <= span) {
      const u = at / span
      out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u])
      at += spacing
    }
    carried = span - (at - spacing)
  }
  if (!same(out[out.length - 1], pts[pts.length - 1])) out.push(pts[pts.length - 1])
  return out
}

function average(pts: Pt[], radius: number): Pt[] {
  const n = pts.length
  return pts.map((_, i) => {
    const r = Math.min(radius, i, n - 1 - i)
    let x = 0
    let y = 0
    let total = 0
    for (let k = -r; k <= r; k++) {
      const w = r + 1 - Math.abs(k)
      x += pts[i + k][0] * w
      y += pts[i + k][1] * w
      total += w
    }
    return [x / total, y / total] as Pt
  })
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

function clampedKnots(count: number) {
  const inner = count - 4
  return [0, 0, 0, 0, ...Array.from({ length: inner }, (_, i) => (i + 1) / (inner + 1)), 1, 1, 1, 1]
}

function weights(t: number, knots: number[], count: number): [number, number][] {
  let span = 3
  while (span < count - 1 && t >= knots[span + 1]) span++
  const n = [1, 0, 0, 0]
  const left = [0, 0, 0, 0]
  const right = [0, 0, 0, 0]
  for (let d = 1; d <= 3; d++) {
    left[d] = t - knots[span + 1 - d]
    right[d] = knots[span + d] - t
    let saved = 0
    for (let r = 0; r < d; r++) {
      const denom = right[r + 1] + left[d - r]
      const temp = denom ? n[r] / denom : 0
      n[r] = saved + right[r + 1] * temp
      saved = left[d - r] * temp
    }
    n[d] = saved
  }
  return [0, 1, 2, 3].map((q) => [span - 3 + q, n[q]])
}

function solve(matrix: number[][], rhs: number[]): number[] | null {
  const a = matrix.map((row) => [...row])
  const b = [...rhs]
  const n = b.length
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r
    if (Math.abs(a[pivot][col]) < 1e-12) return null
    ;[a[col], a[pivot]] = [a[pivot], a[col]]
    ;[b[col], b[pivot]] = [b[pivot], b[col]]
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / a[col][col]
      if (!f) continue
      for (let c = col; c < n; c++) a[r][c] -= f * a[col][c]
      b[r] -= f * b[col]
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r]
    for (let c = r + 1; c < n; c++) s -= a[r][c] * x[c]
    x[r] = s / a[r][r]
  }
  return x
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
  const knots = clampedKnots(count)
  const a = Array.from({ length: count }, () => new Array<number>(count).fill(0))
  const bx = new Array<number>(count).fill(0)
  const by = new Array<number>(count).fill(0)
  samples.forEach((p, n) => {
    const row = weights(along[n] / span, knots, count)
    const w = n === 0 || n === samples.length - 1 ? SPLINE_END_WEIGHT : 1
    for (const [r, vr] of row) {
      if (!vr) continue
      bx[r] += w * vr * p[0]
      by[r] += w * vr * p[1]
      for (const [c, vc] of row) if (vc) a[r][c] += w * vr * vc
    }
  })
  const lambda = (SPLINE_TENSION * samples.length) / count
  for (let j = 1; j < count - 1; j++) {
    const d: [number, number][] = [
      [j - 1, 1],
      [j, -2],
      [j + 1, 1],
    ]
    for (const [r, vr] of d) for (const [c, vc] of d) a[r][c] += lambda * vr * vc
  }
  const cx = solve(a, bx)
  const cy = solve(a, by)
  if (!cx || !cy) return samples
  const steps = Math.max(2, Math.ceil(span / SPLINE_SAMPLE))
  const line: Pt[] = []
  for (let s = 0; s <= steps; s++) {
    let x = 0
    let y = 0
    for (const [j, v] of weights(s / steps, knots, count)) {
      x += v * cx[j]
      y += v * cy[j]
    }
    line.push([x, y])
  }
  line[0] = samples[0]
  line[line.length - 1] = samples[samples.length - 1]
  return line
}

export function penLine(raw: Pt[]): Pt[] {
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
