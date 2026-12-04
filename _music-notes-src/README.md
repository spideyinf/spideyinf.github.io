# Note map

Interactive comparison of notes on the piano, the staff and the guitar fretboard.
Live at https://spideyinf.github.io/music-notes/

```bash
npm install
npm run dev     # local dev server
npm run build   # writes the production build to ../music-notes
```

Stack: React 19 + TypeScript, styled-components, Tailwind CSS v4, Vite. Sound is synthesized with the Web Audio API (Karplus–Strong for guitar).

Play along mode reads MIDI (`.mid`) and MusicXML (`.musicxml`, `.xml`, `.mxl`) files in the browser and keeps them in `localStorage`; nothing is uploaded. Piano hand positions and fingering are worked out in `src/lib/song.ts`, guitar strings, frets and fingers in `src/lib/guitar.ts`.

Pages live in the URL hash (`#/learn/notes`, `#/learn/chords`, `#/learn/quiz`, `#/play/piano`, `#/play/guitar`); see `src/hooks/useRoute.ts`.
