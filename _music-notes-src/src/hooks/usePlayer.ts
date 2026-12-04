import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { play, type Voice } from '../lib/audio'
import type { Group, SongNote } from '../lib/song'

type Options = {
  /** Notes of the hand(s) being practised, grouped by when they start */
  groups: Group[]
  /** Every note, and just the ones the app plays as accompaniment while it waits */
  all: SongNote[]
  other: SongNote[]
  end: number
  bpm: number
  /** Tempo multiplier, 1 = as written */
  rate: number
  loop: [number, number] | null
  /** Hold at each note until the player presses it */
  wait: boolean
  sound: boolean
  /** The instrument the app plays the piece with */
  voice: Voice
  /** Called with the position in beats whenever it changes */
  onFrame: (beat: number) => void
}

/** Notes are handed to the audio clock this far ahead, so timing stays even */
const LOOKAHEAD_S = 0.12
const EPS = 1e-4

/**
 * Transport for play-along. In normal mode it plays the piece in time; in
 * wait mode time stops at each note of the practised hand until it is pressed.
 */
export function usePlayer(options: Options) {
  const o = useRef(options)
  useLayoutEffect(() => {
    o.current = options
  })

  const [playing, setPlaying] = useState(false)
  /** Wait mode: the next group to press. Otherwise: the group that sounded last. */
  const [view, setView] = useState<{ group: number; hit: number[] }>({ group: 0, hit: [] })
  const pos = useRef(0)
  const group = useRef(0)
  const hit = useRef(new Set<number>())
  const next = useRef(0)
  const running = useRef(false)

  const publish = useCallback(() => {
    const snapshot = { group: group.current, hit: [...hit.current] }
    setView((v) => (v.group === snapshot.group && v.hit.join() === snapshot.hit.join() ? v : snapshot))
    o.current.onFrame(pos.current)
  }, [])

  /** Moves to a beat and re-aims every pointer at it */
  const seek = useCallback(
    (beat: number) => {
      const { groups, all, other, wait, end } = o.current
      const p = Math.min(Math.max(0, beat), end)
      pos.current = p
      hit.current.clear()
      if (wait) {
        const i = groups.findIndex((g) => g.start >= p - EPS)
        group.current = i < 0 ? groups.length : i
      } else {
        group.current = Math.max(
          0,
          groups.findLastIndex((g) => g.start <= p + EPS),
        )
      }
      const list = wait ? other : all
      const i = list.findIndex((n) => n.start >= p - EPS)
      next.current = i < 0 ? list.length : i
      publish()
    },
    [publish],
  )

  // A different piece, hand or mode: keep the place, re-aim the pointers
  const { all, groups, wait } = options
  useEffect(() => seek(pos.current), [all, groups, wait, seek])

  /** Wait mode: sounds the accompaniment up to (or including) the current beat */
  const accompany = (upTo: number, inclusive: boolean) => {
    const { other, sound, voice } = o.current
    while (next.current < other.length) {
      const n = other[next.current]
      if (inclusive ? n.start > upTo + EPS : n.start >= upTo - EPS) break
      // After a jump forward, don't dump every skipped note at once
      if (sound && n.start >= upTo - 0.3) play(n.midi, voice)
      next.current++
    }
  }

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const frame = (now: number) => {
      const { groups, all, end, bpm, rate, loop, wait, sound, voice } = o.current
      const beatsPerSecond = (bpm * rate) / 60
      const stop = loop ? loop[1] : end
      let p = pos.current + Math.min(0.1, (now - last) / 1000) * beatsPerSecond
      last = now

      if (wait) {
        const pending = groups[group.current]
        if (pending && pending.start < stop && p >= pending.start) p = pending.start
        accompany(p, false)
      } else {
        const horizon = Math.min(p + LOOKAHEAD_S * beatsPerSecond, stop)
        while (next.current < all.length && all[next.current].start < horizon) {
          const n = all[next.current++]
          if (sound) play(n.midi, voice, Math.max(0, (n.start - p) / beatsPerSecond))
        }
        while (group.current + 1 < groups.length && groups[group.current + 1].start <= p + EPS) group.current++
      }

      if (p >= stop - EPS) {
        if (loop) {
          seek(loop[0])
        } else {
          pos.current = end
          publish()
          running.current = false
          setPlaying(false)
          return
        }
      } else {
        pos.current = p
        publish()
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [playing, publish, seek])

  const run = useCallback((on: boolean) => {
    running.current = on
    setPlaying(on)
  }, [])

  const toggle = useCallback(() => {
    if (!running.current) {
      const { loop, end } = o.current
      if (loop && (pos.current < loop[0] - EPS || pos.current >= loop[1] - EPS)) seek(loop[0])
      else if (pos.current >= end - EPS) seek(0)
    }
    run(!running.current)
  }, [run, seek])

  /** A key was pressed (on screen or on a MIDI keyboard). Only wait mode judges it. */
  const press = useCallback(
    (midi: number): 'hit' | 'wrong' | 'free' => {
      const { groups, wait } = o.current
      const pending = groups[group.current]
      if (!wait || !pending) return 'free'
      if (!pending.notes.some((n) => n.midi === midi)) return 'wrong'
      hit.current.add(midi)
      if (pending.notes.every((n) => hit.current.has(n.midi))) {
        // Pressing early is fine: jump straight to the note
        pos.current = Math.max(pos.current, pending.start)
        accompany(pos.current, true)
        group.current++
        hit.current.clear()
      }
      publish()
      return 'hit'
    },
    [publish],
  )

  const stop = useCallback(() => run(false), [run])

  return { playing, toggle, stop, seek, press, pos, group: view.group, hit: view.hit }
}
