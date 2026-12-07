#!/usr/bin/env node
/**
 * Note map converter: a tiny web service that turns a picture of sheet music
 * (PDF, PNG, JPG) into MusicXML by running Audiveris, so the Note map page can
 * import a score straight from its paper form.
 *
 * It has no dependencies beyond Node 18+ and an installed Audiveris.
 *
 *   node server.mjs
 *
 * Settings, all optional, come from the environment:
 *
 *   PORT             port to listen on                     (8765)
 *   HOST             address to listen on                  (127.0.0.1; use 0.0.0.0 on a server)
 *   AUDIVERIS_BIN    full path of the Audiveris program    (looked up in the usual places)
 *   ALLOWED_ORIGINS  comma-separated sites allowed to call (the Note map site and local dev)
 *   TOKEN            if set, callers must send it as "Authorization: Bearer <token>"
 *   TIMEOUT_MINUTES  give up on one conversion after this  (15)
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'

const PORT = Number(process.env.PORT ?? 8765)
const HOST = process.env.HOST ?? '127.0.0.1'
const TOKEN = process.env.TOKEN ?? ''
const TIMEOUT_MS = Number(process.env.TIMEOUT_MINUTES ?? 15) * 60_000
const MAX_BYTES = 60 * 1024 * 1024
const ALLOWED_ORIGINS = (
  process.env.ALLOWED_ORIGINS ?? 'https://spideyinf.github.io,http://localhost:5173,http://127.0.0.1:5173'
)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean)

/** Input types Audiveris reads */
const INPUT_TYPES = ['.pdf', '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp']
/** What it writes: compressed or plain MusicXML */
const OUTPUT_TYPES = ['.mxl', '.musicxml', '.xml']

/** Where the installers put the program on each system */
const USUAL_PLACES = [
  '/Applications/Audiveris.app/Contents/MacOS/Audiveris',
  'C:\\Program Files\\Audiveris\\Audiveris.exe',
  '/opt/audiveris/bin/Audiveris',
  '/usr/bin/audiveris',
  '/usr/local/bin/audiveris',
]

function findAudiveris() {
  const chosen = process.env.AUDIVERIS_BIN
  if (chosen) return existsSync(chosen) ? chosen : null
  return USUAL_PLACES.find((place) => existsSync(place)) ?? null
}

/** A failure with a short code the web page has a message for */
class Problem extends Error {
  constructor(status, code, message, log = '') {
    super(message)
    this.status = status
    this.code = code
    this.log = log
  }
}

function corsHeaders(req) {
  const origin = req.headers.origin
  const headers = { Vary: 'Origin' }
  if (origin && (ALLOWED_ORIGINS.includes('*') || ALLOWED_ORIGINS.includes(origin))) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
    headers['Access-Control-Allow-Headers'] = 'Content-Type, Authorization'
    // Lets an https page reach a service on this computer (Chrome's private-network check)
    headers['Access-Control-Allow-Private-Network'] = 'true'
    headers['Access-Control-Max-Age'] = '600'
  }
  return headers
}

function send(req, res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(req) })
  res.end(JSON.stringify(body))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BYTES) {
        reject(new Problem(413, 'tooLarge', 'The file is larger than 60 MB.'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** Every file below a folder */
async function filesUnder(folder) {
  const found = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) found.push(...(await filesUnder(path)))
    else found.push(path)
  }
  return found
}

/** Runs Audiveris without its window and resolves with everything it printed */
function runAudiveris(bin, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let log = ''
    const keep = (chunk) => {
      log = (log + chunk).slice(-20_000)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Problem(504, 'timeout', 'Audiveris took too long and was stopped.', log))
    }, TIMEOUT_MS)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new Problem(500, 'noAudiveris', `Audiveris could not be started: ${error.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, log })
    })
  })
}

/** Audiveris is heavy, so one score at a time */
let busy = false

async function convert(req, url) {
  const bin = findAudiveris()
  if (!bin) throw new Problem(500, 'noAudiveris', 'Audiveris was not found. Install it or set AUDIVERIS_BIN.')
  const name = (url.searchParams.get('name') ?? 'score.pdf').replace(/[^\p{L}\p{N}._ -]/gu, '_')
  const type = extname(name).toLowerCase()
  if (!INPUT_TYPES.includes(type))
    throw new Problem(415, 'unsupported', `Audiveris cannot read ${type || 'this'} files.`)
  if (busy) throw new Problem(429, 'busy', 'Another score is being converted. Try again in a moment.')

  busy = true
  const work = await mkdtemp(join(tmpdir(), 'note-map-'))
  try {
    const input = join(work, `score${type}`)
    await writeFile(input, await readBody(req))
    const args = ['-batch', '-export', '-output', join(work, 'out')]
    // Sung text is the usual source of phantom notes; this asks Audiveris not to look for lyrics
    if (url.searchParams.get('lyrics') === '0')
      args.push('-constant', 'org.audiveris.omr.sheet.ProcessingSwitches.lyrics=false')
    args.push('--', input)

    console.log(`Converting ${name} …`)
    const started = Date.now()
    const { code, log } = await runAudiveris(bin, args)
    const outputs = (await filesUnder(work))
      .filter((path) => path !== input && OUTPUT_TYPES.includes(extname(path).toLowerCase()))
      // Several movements come out as name.mvt1.mxl, name.mvt2.mxl …: keep their order
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    console.log(`  finished in ${Math.round((Date.now() - started) / 1000)} s: ${outputs.length} file(s), exit ${code}`)
    if (!outputs.length)
      throw new Problem(422, 'failed', 'Audiveris finished without producing any MusicXML.', log.slice(-4000))

    const stem = name.slice(0, name.length - type.length)
    return {
      files: await Promise.all(
        outputs.map(async (path, i) => ({
          name: `${stem}${outputs.length > 1 ? `-${i + 1}` : ''}${extname(path).toLowerCase()}`,
          data: (await readFile(path)).toString('base64'),
        })),
      ),
      seconds: Math.round((Date.now() - started) / 1000),
    }
  } finally {
    busy = false
    await rm(work, { recursive: true, force: true })
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(req))
      res.end()
      return
    }
    if (TOKEN && req.headers.authorization !== `Bearer ${TOKEN}`)
      throw new Problem(401, 'unauthorized', 'A valid access token is required.')
    if (req.method === 'GET' && url.pathname === '/health') {
      send(req, res, 200, { ok: true, service: 'note-map-converter', audiveris: Boolean(findAudiveris()) })
    } else if (req.method === 'POST' && url.pathname === '/convert') {
      send(req, res, 200, await convert(req, url))
    } else {
      throw new Problem(404, 'notFound', 'Unknown address.')
    }
  } catch (error) {
    const problem = error instanceof Problem ? error : new Problem(500, 'failed', String(error?.message ?? error))
    if (!(error instanceof Problem)) console.error(error)
    send(req, res, problem.status, { error: problem.code, message: problem.message, log: problem.log })
  }
})

server.listen(PORT, HOST, () => {
  const bin = findAudiveris()
  console.log(`Note map converter is listening on http://${HOST}:${PORT}`)
  console.log(bin ? `Using Audiveris at ${bin}` : 'Audiveris was NOT found: install it or set AUDIVERIS_BIN.')
  console.log(`Allowed sites: ${ALLOWED_ORIGINS.join(', ')}`)
})
