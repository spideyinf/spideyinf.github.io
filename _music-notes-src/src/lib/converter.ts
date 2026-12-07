/**
 * Talks to the Note map converter (see `converter/server.mjs`): a small service
 * that runs Audiveris on a picture of sheet music and hands back MusicXML.
 * It usually runs on the player's own computer, and can be moved to a server.
 */

export type ConverterSettings = {
  /** Where the converter listens */
  url: string
  /** Only needed for a converter that was started with a TOKEN */
  token: string
  /** Ask Audiveris not to look for sung text, the usual source of phantom notes */
  ignoreLyrics: boolean
}

export const DEFAULT_CONVERTER: ConverterSettings = { url: 'http://localhost:8765', token: '', ignoreLyrics: false }

const STORE = 'note-map:converter'

export function loadConverter(): ConverterSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<ConverterSettings>
    return {
      url: typeof saved.url === 'string' && saved.url ? saved.url : DEFAULT_CONVERTER.url,
      token: typeof saved.token === 'string' ? saved.token : '',
      ignoreLyrics: saved.ignoreLyrics === true,
    }
  } catch {
    return DEFAULT_CONVERTER
  }
}

export function saveConverter(settings: ConverterSettings) {
  try {
    localStorage.setItem(STORE, JSON.stringify(settings))
  } catch {
    // Not saved: the defaults come back next visit
  }
}

/** Why a conversion did not happen; the view has a message for each */
export type ConvertProblem =
  | 'offline' // nothing answers at the converter's address
  | 'unauthorized'
  | 'noAudiveris' // the converter runs, but can't find Audiveris
  | 'unsupported'
  | 'tooLarge'
  | 'busy'
  | 'timeout'
  | 'failed' // Audiveris ran and produced nothing
  | 'cancelled'

const PROBLEMS: ConvertProblem[] = [
  'unauthorized',
  'noAudiveris',
  'unsupported',
  'tooLarge',
  'busy',
  'timeout',
  'failed',
]

export class ConvertError extends Error {
  readonly problem: ConvertProblem
  /** The last lines Audiveris printed, when it got that far */
  readonly log: string
  constructor(problem: ConvertProblem, log = '') {
    super(`Conversion failed: ${problem}`)
    this.name = 'ConvertError'
    this.problem = problem
    this.log = log
  }
}

const endpoint = (settings: ConverterSettings, path: string) => settings.url.trim().replace(/\/+$/, '') + path
const headers = (settings: ConverterSettings): Record<string, string> =>
  settings.token ? { Authorization: `Bearer ${settings.token}` } : {}

export type ConverterStatus = 'ready' | 'offline' | 'unauthorized' | 'noAudiveris'

/** Is a converter there, and can it find Audiveris? */
export async function checkConverter(settings: ConverterSettings): Promise<ConverterStatus> {
  try {
    const response = await fetch(endpoint(settings, '/health'), {
      headers: headers(settings),
      signal: AbortSignal.timeout(4000),
    })
    if (response.status === 401) return 'unauthorized'
    const body = (await response.json()) as { ok?: boolean; audiveris?: boolean }
    if (!response.ok || !body.ok) return 'offline'
    return body.audiveris ? 'ready' : 'noAudiveris'
  } catch {
    return 'offline'
  }
}

/** Sends a PDF or image to the converter and returns the MusicXML files it made */
export async function convertSheet(file: File, settings: ConverterSettings, signal: AbortSignal): Promise<File[]> {
  const query = new URLSearchParams({ name: file.name })
  if (settings.ignoreLyrics) query.set('lyrics', '0')
  let response: Response
  try {
    response = await fetch(endpoint(settings, `/convert?${query}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', ...headers(settings) },
      body: file,
      signal,
    })
  } catch {
    throw new ConvertError(signal.aborted ? 'cancelled' : 'offline')
  }
  let body: { files?: { name: string; data: string }[]; error?: string; log?: string }
  try {
    body = await response.json()
  } catch {
    throw new ConvertError('failed')
  }
  if (!response.ok || !body.files?.length) {
    const problem = PROBLEMS.find((p) => p === body.error) ?? 'failed'
    throw new ConvertError(problem, body.log ?? '')
  }
  return body.files.map((f) => new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name))
}

/** Longest side of a rendered page, in pixels: enough to read small print when zoomed */
const PAGE_PIXELS = 1800
const MAX_PAGES = 40

/**
 * Pictures of the pages of a score, to show beside the converted notes.
 * Returns object URLs; an empty list means the pages could not be drawn.
 */
export async function pageImages(file: File): Promise<string[]> {
  try {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return [URL.createObjectURL(file)]
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise
    const urls: string[] = []
    for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i++) {
      const page = await doc.getPage(i)
      const size = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: PAGE_PIXELS / Math.max(size.width, size.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(viewport.width)
      canvas.height = Math.round(viewport.height)
      await page.render({ canvas, viewport }).promise
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
      if (blob) urls.push(URL.createObjectURL(blob))
    }
    return urls
  } catch {
    return []
  }
}
