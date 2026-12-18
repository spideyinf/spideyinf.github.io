export type Pt = [number, number]

export const same = (a: Pt | undefined, b: Pt | undefined) => !!a && !!b && a[0] === b[0] && a[1] === b[1]

export const dedupe = (pts: Pt[]) => pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]))

export function lineLength(pts: Pt[]) {
  let total = 0
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return total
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

export function average(pts: Pt[], radius: number): Pt[] {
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

export type Fit = { count: number; tension: number; endWeight: number; steps: number }

export function fit(samples: Pt[], along: number[], { count, tension, endWeight, steps }: Fit): Pt[] | null {
  const span = along[along.length - 1]
  if (samples.length <= 3 || !span) return null
  const knots = clampedKnots(count)
  const a = Array.from({ length: count }, () => new Array<number>(count).fill(0))
  const bx = new Array<number>(count).fill(0)
  const by = new Array<number>(count).fill(0)
  samples.forEach((p, n) => {
    const row = weights(along[n] / span, knots, count)
    const w = n === 0 || n === samples.length - 1 ? endWeight : 1
    for (const [r, vr] of row) {
      if (!vr) continue
      bx[r] += w * vr * p[0]
      by[r] += w * vr * p[1]
      for (const [c, vc] of row) if (vc) a[r][c] += w * vr * vc
    }
  })
  const lambda = (tension * samples.length) / count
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
  if (!cx || !cy) return null
  const total = Math.max(2, steps)
  const line: Pt[] = []
  for (let s = 0; s <= total; s++) {
    let x = 0
    let y = 0
    for (const [j, v] of weights(s / total, knots, count)) {
      x += v * cx[j]
      y += v * cy[j]
    }
    line.push([x, y])
  }
  line[0] = samples[0]
  line[line.length - 1] = samples[samples.length - 1]
  return line
}
