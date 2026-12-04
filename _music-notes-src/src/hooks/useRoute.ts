import { useCallback, useEffect, useState } from 'react'
import type { Instrument } from '../components/playAlong'

export type LearnMode = 'explore' | 'chords' | 'quiz'
/** The app has two areas, each with its own pages */
export type Route = { area: 'learn'; mode: LearnMode } | { area: 'play'; instrument: Instrument }

const LEARN_SLUG: Record<LearnMode, string> = { explore: 'notes', chords: 'chords', quiz: 'quiz' }

/** The address of a page, kept in the URL hash so it survives a reload and can be shared */
export const routeHref = (route: Route) =>
  route.area === 'learn' ? `#/learn/${LEARN_SLUG[route.mode]}` : `#/play/${route.instrument}`

function parse(hash: string): Route {
  const [area, page] = hash.replace(/^#\/?/, '').split('/')
  if (area === 'play') return { area, instrument: page === 'guitar' ? 'guitar' : 'piano' }
  const mode = (Object.keys(LEARN_SLUG) as LearnMode[]).find((m) => LEARN_SLUG[m] === page)
  return { area: 'learn', mode: mode ?? 'explore' }
}

export function useRoute(): [Route, (route: Route) => void] {
  const [route, setRoute] = useState(() => parse(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parse(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  const go = useCallback((next: Route) => {
    window.location.hash = routeHref(next)
  }, [])
  return [route, go]
}
