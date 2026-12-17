import { APP_DRAFT_KEY, APP_HANDS, DOT_TRAVEL, FLAGS, SAMPLE_GAP } from './constants'
import snapshot from './ductus.json'

export type AppHandId = (typeof APP_HANDS)[number]['id']
export type Pt = [number, number]
export type FlagKey = (typeof FLAGS)[number]['key']

export type AppStep = { name: string; flow: string; dot: boolean; pts: Pt[] } & Partial<Record<FlagKey, boolean>>

export type AppDraft = Record<AppHandId, Record<string, AppStep[]>>

const CURRENT = (snapshot as unknown as { hands: Record<AppHandId, Record<string, AppStep[]>> }).hands

export const isAppHand = (id: string | undefined): id is AppHandId => APP_HANDS.some((h) => h.id === id)

export const appHand = (id: AppHandId) => APP_HANDS.find((h) => h.id === id)!

export const currentSteps = (hand: AppHandId, ch: string): AppStep[] => CURRENT[hand]?.[ch] ?? []

const registered = new Map<string, Promise<void>>()

export function registerAppFont(hand: AppHandId) {
  const { font, url } = appHand(hand)
  let hit = registered.get(font)
  if (!hit) {
    const face = new FontFace(font, `url(${url})`)
    hit = face.load().then((f) => {
      document.fonts.add(f)
    })
    registered.set(font, hit)
  }
  return hit
}

export function loadAppDraft(): AppDraft {
  try {
    const raw = localStorage.getItem(APP_DRAFT_KEY)
    const d = raw ? (JSON.parse(raw) as Partial<AppDraft>) : {}
    return { business: d.business ?? {}, copperplate: d.copperplate ?? {} }
  } catch {
    return { business: {}, copperplate: {} }
  }
}

export function saveAppDraft(d: AppDraft) {
  try {
    localStorage.setItem(APP_DRAFT_KEY, JSON.stringify(d))
  } catch {
    return
  }
}

const round = (v: number) => Math.round(v * 100) / 100

export function toStep(units: Pt[], index: number, hand: AppHandId, ch: string): AppStep {
  const was = currentSteps(hand, ch)[index]
  const base = { name: was?.name ?? `Step ${index + 1}`, flow: was?.flow ?? '' }
  const flags = Object.fromEntries(FLAGS.filter((f) => was?.[f.key]).map((f) => [f.key, true]))
  let travel = 0
  for (let i = 1; i < units.length; i++) travel += Math.hypot(units[i][0] - units[i - 1][0], units[i][1] - units[i - 1][1])
  if (travel < DOT_TRAVEL) {
    const cx = units.reduce((s, p) => s + p[0], 0) / units.length
    const cy = units.reduce((s, p) => s + p[1], 0) / units.length
    return { ...base, dot: true, pts: [[round(cx), round(cy)]] }
  }
  const pts: Pt[] = [units[0]]
  let acc = 0
  for (let i = 1; i < units.length; i++) {
    acc += Math.hypot(units[i][0] - units[i - 1][0], units[i][1] - units[i - 1][1])
    if (acc >= SAMPLE_GAP || i === units.length - 1) {
      pts.push(units[i])
      acc = 0
    }
  }
  return { ...base, ...flags, dot: false, pts: pts.map(([x, y]) => [round(x), round(y)]) }
}

export function exportFile(hand: AppHandId, draft: AppDraft) {
  const letters = Object.fromEntries(Object.entries(draft[hand]).filter(([, s]) => s.length))
  return { format: 1, hand, letters }
}
