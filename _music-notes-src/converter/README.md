# Note map converter

A small service that turns a PDF or picture of sheet music into MusicXML by running
[Audiveris](https://github.com/Audiveris/audiveris), so Note map's Play along can import a
score from its paper form ("Import a PDF or picture of a sheet…").

It is one file, `server.mjs`, with no dependencies beyond Node.js.

## Run it on your computer

1. Install Audiveris and Node.js 18 or newer.
2. From this folder run `node server.mjs` (or `npm run converter` from `_music-notes-src`).
3. Leave it running and open Note map in Chrome, Edge or Firefox. If the browser asks
   whether the site may reach your local network, allow it. Safari blocks pages from
   calling a service on your own computer, so it will report the converter as missing.

The converter looks for Audiveris where the installers put it:

- macOS: `/Applications/Audiveris.app/Contents/MacOS/Audiveris`
- Windows: `C:\Program Files\Audiveris\Audiveris.exe`
- Linux: `/opt/audiveris/bin/Audiveris`

If yours is somewhere else, set `AUDIVERIS_BIN` to its full path.

## Settings

All are optional environment variables.

| Variable          | Meaning                                              | Default                              |
| ----------------- | ---------------------------------------------------- | ------------------------------------ |
| `PORT`            | Port to listen on                                    | `8765`                               |
| `HOST`            | Address to listen on                                 | `127.0.0.1` (this computer only)     |
| `AUDIVERIS_BIN`   | Full path of the Audiveris program                   | looked up in the places above        |
| `ALLOWED_ORIGINS` | Comma-separated sites allowed to call the converter  | the Note map site and local dev      |
| `TOKEN`           | If set, callers must send it as a bearer token       | none                                 |
| `TIMEOUT_MINUTES` | Stop a conversion that runs longer than this         | `15`                                 |

## What it does

- `GET /health` reports whether the service is up and can find Audiveris.
- `POST /convert?name=<file name>` takes the file as the request body, runs
  `Audiveris -batch -export -output <temp folder> -- <file>`, and returns every MusicXML
  file Audiveris wrote, in order. Adding `&lyrics=0` asks Audiveris not to look for lyrics.
- Uploaded files and results live in a temporary folder that is deleted after each request.
- One score is converted at a time.

## Moving it to a server later

Run the same script on a machine that has Audiveris, with `HOST=0.0.0.0`, a `TOKEN`, and
`ALLOWED_ORIGINS` set to the site's address. Put it behind HTTPS (a page served over HTTPS
may only call a remote service over HTTPS). Then enter that address and token under
"Converter settings" in Note map.

## Status

The service has been tested end to end with a stand-in for Audiveris. The exact Audiveris
command line and the lyrics switch (`org.audiveris.omr.sheet.ProcessingSwitches.lyrics`)
follow the Audiveris handbook but have not yet been run against a real installation.
