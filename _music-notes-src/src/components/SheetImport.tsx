import { useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import {
  checkConverter,
  ConvertError,
  convertSheet,
  DEFAULT_CONVERTER,
  loadConverter,
  pageImages,
  saveConverter,
  type ConverterSettings,
  type ConverterStatus,
  type ConvertProblem,
} from '../lib/converter'
import type { Song } from '../lib/song'
import { ImportError, importSong, joinSongs, type ImportProblem } from '../lib/songImport'
import { PillButton, Switch } from './ui'

const SOURCE = 'https://github.com/spideyinf/spideyinf.github.io/tree/master/_music-notes-src/converter'
const field = 'rounded-lg border border-rule bg-well px-2 py-1 text-[13px] text-ink'

type Failure = { file: string; log: string } & ({ convert: ConvertProblem } | { read: ImportProblem })

type Props = {
  /** A score was converted: its notes, and pictures of its pages for checking */
  onReady: (song: Song, pages: string[]) => void
}

/**
 * Import a score from its paper form: a PDF or picture goes to the converter
 * (Audiveris), and what comes back is opened for review before it is saved.
 */
export function SheetImport({ onReady }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [settings, setSettings] = useState<ConverterSettings>(loadConverter)
  const [status, setStatus] = useState<ConverterStatus | 'checking'>('checking')
  const [working, setWorking] = useState<{ file: string; seconds: number } | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const abort = useRef<AbortController | null>(null)

  const check = (using: ConverterSettings) => {
    setStatus('checking')
    void checkConverter(using).then(setStatus)
  }
  const update = (patch: Partial<ConverterSettings>) => {
    const next = { ...settings, ...patch }
    setSettings(next)
    saveConverter(next)
  }

  // Look for the converter whenever the panel opens
  useEffect(() => {
    if (open) check(settings)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // While Audiveris works, count the seconds so the wait has a shape
  const busy = working !== null
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => setWorking((w) => w && { ...w, seconds: w.seconds + 1 }), 1000)
    return () => window.clearInterval(timer)
  }, [busy])
  useEffect(() => () => abort.current?.abort(), [])

  const convert = async (file: File | undefined) => {
    if (!file) return
    setFailure(null)
    setWorking({ file: file.name, seconds: 0 })
    abort.current = new AbortController()
    try {
      const results = await convertSheet(file, settings, abort.current.signal)
      const parts = await Promise.all(results.map(importSong))
      const song = { ...joinSongs(parts), title: file.name.replace(/\.[^.]+$/, '') }
      onReady(song, await pageImages(file))
      setOpen(false)
    } catch (error) {
      if (error instanceof ConvertError) {
        if (error.problem !== 'cancelled') setFailure({ file: file.name, convert: error.problem, log: error.log })
        if (error.problem === 'offline' || error.problem === 'noAudiveris') check(settings)
      } else {
        setFailure({ file: file.name, read: error instanceof ImportError ? error.problem : 'unknown', log: '' })
      }
    } finally {
      setWorking(null)
    }
  }

  const dot = status === 'ready' ? 'var(--good)' : status === 'checking' ? 'var(--ink-faint)' : 'var(--bad)'

  return (
    <div className="mt-3">
      <PillButton onClick={() => setOpen(!open)} aria-expanded={open}>
        {t('sh.button')}
      </PillButton>
      {open && (
        <div className="mt-3 rounded-xl border border-rule bg-well p-4">
          <p className="max-w-3xl text-sm text-ink-soft">{t('sh.about')}</p>

          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
            <span className="inline-block size-2.5 rounded-full" style={{ background: dot }} />
            <span>{t(`sh.status.${status}`, { url: settings.url })}</span>
            <button
              className="text-xs text-ink-soft underline decoration-rule underline-offset-2 hover:text-ink"
              onClick={() => check(settings)}
            >
              {t('sh.recheck')}
            </button>
          </p>

          {status !== 'ready' && status !== 'checking' && (
            <ol className="mt-3 max-w-3xl list-decimal space-y-1 pl-5 text-[13px] text-ink-soft">
              <li>{t('sh.step1')}</li>
              <li>
                {t('sh.step2')}{' '}
                <a
                  className="underline underline-offset-2 hover:text-ink"
                  href={SOURCE}
                  target="_blank"
                  rel="noreferrer"
                >
                  converter/server.mjs
                </a>
              </li>
              <li>
                {t('sh.step3')} <code className="rounded bg-card px-1.5 py-0.5 text-ink">node server.mjs</code>
              </li>
              <li>{t('sh.step4')}</li>
            </ol>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
            <PillButton as="label" $primary className={busy ? 'pointer-events-none opacity-50' : 'cursor-pointer'}>
              {t('sh.choose')}
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  void convert(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </PillButton>
            <Switch on={settings.ignoreLyrics} onChange={(on) => update({ ignoreLyrics: on })}>
              {t('sh.ignoreLyrics')}
            </Switch>
          </div>

          {working && (
            <p className="mt-3 flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
              <span>{t('sh.working', { file: working.file, seconds: working.seconds })}</span>
              <button className="text-xs underline underline-offset-2" onClick={() => abort.current?.abort()}>
                {t('sh.cancel')}
              </button>
            </p>
          )}

          {failure && (
            <div className="mt-3 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-[13px] text-ink" role="alert">
              <span className="font-medium">{t('pa.err.title', { file: failure.file })}</span>{' '}
              {'convert' in failure ? t(`sh.err.${failure.convert}`) : t(`pa.err.${failure.read}`)}
              {failure.log && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-ink-soft">{t('sh.log')}</summary>
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[11px] text-ink-soft">
                    {failure.log}
                  </pre>
                </details>
              )}
            </div>
          )}

          <details className="mt-4">
            <summary className="cursor-pointer text-xs text-ink-soft">{t('sh.settings')}</summary>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-2 text-[13px] text-ink-soft">
                {t('sh.address')}
                <input
                  className={`${field} w-64`}
                  value={settings.url}
                  placeholder={DEFAULT_CONVERTER.url}
                  onChange={(e) => update({ url: e.target.value })}
                  onBlur={() => check(settings)}
                />
              </label>
              <label className="flex items-center gap-2 text-[13px] text-ink-soft">
                {t('sh.token')}
                <input
                  type="password"
                  className={`${field} w-40`}
                  value={settings.token}
                  onChange={(e) => update({ token: e.target.value })}
                  onBlur={() => check(settings)}
                />
              </label>
            </div>
            <p className="mt-2 max-w-3xl text-xs text-ink-faint">{t('sh.settingsNote')}</p>
          </details>
        </div>
      )}
    </div>
  )
}
