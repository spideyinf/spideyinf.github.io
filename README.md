# spideyinf.github.io
## Projects

#### [Writing to Learn](https://spideyinf.github.io/calligraphy/) - A daily handwriting companion for real pen and paper. October 2026
  - Six hands to learn (Italic, Modern print, Modern monoline, Vietnamese school hand, Business cursive, Copperplate). Each tutorial traces the font's real letter stroke by stroke, and any character or SVG can be traced in the Trace studio.
  - The app shows the model; you write it on paper with your own pen, mark it written, and photograph the page: the camera finds your handwriting (PaddleOCR, on the phone) and reads it. Mobile-first design with a liquid-glass tab bar, modern type, and real paper where the paper is. The greatest achievement (top pages, feed base) and daily reminders, native when wrapped as an app.
  - Installable and offline; saved pages become share cards. Paper scans from [Subtle Patterns](https://github.com/subtlepatterns/SubtlePatterns) (CC BY-SA 3.0).
  - React + TypeScript, styled-components and Tailwind CSS, built with Vite. Source in [`_calligraphy-src`](https://github.com/spideyinf/spideyinf.github.io/tree/master/_calligraphy-src); run `npm run build` there to rebuild `calligraphy/`.

#### [Note map](https://spideyinf.github.io/music-notes/) - Piano, staff and guitar note explorer. October 2026
  - See any note or chord on the piano, the grand staff, guitar sheet music and the fretboard at once, hear it, and quiz yourself (read, name or ear).
  - English and Vietnamese UI (react-intl).
  - Chords mode: build 9 basic chord types step by step (root → 3rd → 5th → 7th), with inversions, guitar shapes and per-instrument rules.
  - Play along (its own section, separate from the note-learning pages): follow a piece on the piano (falling notes over a keyboard, suggested fingering and hand positions) or the guitar (scrolling tab over a fretboard, suggested strings, frets and fingers). Tempo, bar loop and a wait-for-me mode. Public-domain pieces are built in, and you can import your own MIDI or MusicXML files; they stay in the browser (local storage key `note-map:pieces`) and are shared by both instruments. A score can also be imported from a PDF or picture: a small local service (`_music-notes-src/converter`) runs Audiveris on it, and a review screen shows the page beside the converted notes so mistakes can be fixed before saving.
  - React + TypeScript, styled-components and Tailwind CSS, built with Vite. Source in [`_music-notes-src`](https://github.com/spideyinf/spideyinf.github.io/tree/master/_music-notes-src); run `npm run build` there to rebuild `music-notes/`.

## June 2017 - November 2017 Techmaster front-end exercises and projects
This hub is for static web front-end exercises and projects at [Techmaster.vn](https://techmaster.vn/)

#### [Basic Calculator](https://spideyinf.github.io/06-15-Calculator-jQuery/index.html) 15th June 2017
  - Calculator using jQuery.
#### [Demo Kanban board](https://spideyinf.github.io/06-26-Kanban-board/index.html) 26th June 2017
  - Basic jQuery, jQueryUI, Local storage...
#### [Hearthstone Memory card](https://spideyinf.github.io/06-29-Memory-card/index.html) 29th June 2017
  - Javascript and jQuery featuring Bootstrap...
#### [Project: Art without frame](https://spideyinf.github.io/08-06-Project-1-Art-without-frame/home.html) - Demo site for selling and purchasing Artworks. 1st July - 15th August 2017
  - Designed with Sketchapp - [Mockup](https://github.com/spideyinf/spideyinf.github.io/raw/master/08-06-Project-1-Art-without-frame/sketch-design/17-08-Mockup.pdf)
  - Using Sass with basic BEM syntax and workflow with Bower, Gulp including Uglify, Browser-sync...
#### [Fram.io](https://spideyinf.github.io/11-15-Fram.io/links.html) - Demo backend UI of a social SPA 15th Nov 2017
  - Designed with Sketchapp - [Mockup files](https://github.com/spideyinf/spideyinf.github.io/blob/master/11-15-Fram.io/fram-io-design.pdf)
  - Using Sass with BEM, Pugjs template...
