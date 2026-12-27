import http from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDocument, documentReader } from './documents.mjs'
import { assess } from './risk.mjs'
import { deleteSkill, listSkills, saveSkill } from './skills.mjs'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const OLLAMA_HOST = '127.0.0.1:11435'
const OLLAMA = process.env.FULANO_OLLAMA || `http://${OLLAMA_HOST}`
const OLLAMA_PROGRAMS = ['/Applications/Ollama.app/Contents/Resources/ollama', '/opt/homebrew/bin/ollama', '/usr/local/bin/ollama']
const OLLAMA_ENV = {
  OLLAMA_HOST, OLLAMA_KV_CACHE_TYPE: 'q8_0', OLLAMA_FLASH_ATTENTION: '1', OLLAMA_MAX_LOADED_MODELS: '1', OLLAMA_NUM_PARALLEL: '1', OLLAMA_NOPRUNE: '1',
  LLAMA_ARG_CACHE_RAM: '1024',
}
const DATA = process.env.FULANO_DATA || path.join(os.homedir(), 'Library/Application Support/Fulano')
const CHATS = path.join(DATA, 'chats')
const TOKEN = process.env.FULANO_TOKEN || randomBytes(32).toString('hex')
const PLAYWRIGHT = path.join(ROOT, 'node_modules/@playwright/cli/playwright-cli.js')
const SESSION = 'fulano'
const OUTPUTS = path.join(DATA, 'outputs')
const RECORDING = process.env.FULANO_RECORDING || path.join(DATA, 'recording.wav')
const WHISPER_MODEL = path.join(os.homedir(), 'Library/Application Support/Fulano/models/whisper.bin')
const WHISPER = ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli']
const OPENABLE = /\.(docx|pdf|xlsx|pptx)$/i
const USER_SKILLS = path.join(DATA, 'skills')
const MAX_CAPTURE = 1_000_000
const COMMAND_TIMEOUT = 120000

const childEnv = { ...process.env }
delete childEnv.FULANO_TOKEN
delete childEnv.FULANO_DATA
delete childEnv.FULANO_RECORDING

const STATIC = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/markdown.js': ['markdown.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
}

let port = 0
let browserUsed = false
const usedModels = new Set()

await fs.mkdir(CHATS, { recursive: true })
await fs.rm(OUTPUTS, { recursive: true, force: true })
await fs.mkdir(OUTPUTS, { recursive: true })

async function clip(text, limit) {
  if (text.length <= limit) return text
  const file = path.join(OUTPUTS, `${randomBytes(4).toString('hex')}.txt`)
  await fs.writeFile(file, text, { mode: 0o600 })
  const head = Math.floor(limit * 0.7)
  return `${text.slice(0, head)}\n\n[${text.length - limit} characters omitted. Full output: ${file}. Use search_files or read_file with start_line on it]\n\n${text.slice(head - limit)}`
}

const compactSnapshot = text => text
  .replace(/^\s*- \/url:.*\n/gm, '')
  .replace(/ \[cursor=pointer\]/g, '')
  .replace(/^\s*- (generic|img|separator)( \[ref=\w+\])?:?\s*\n/gm, '')

const resolvePath = (cwd, target) => {
  if (typeof target !== 'string' || !target) throw new Error('path is required')
  return path.resolve(cwd, target.replace(/^~(?=\/|$)/, os.homedir()))
}

function run(command, args, { cwd, signal, timeout = COMMAND_TIMEOUT }) {
  return new Promise(resolve => {
    const child = spawn(command, args, { cwd, env: childEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    let note = ''
    const collect = chunk => { if (output.length < MAX_CAPTURE) output += chunk }
    const kill = reason => {
      note = reason
      try { process.kill(-child.pid, 'SIGKILL') } catch {}
    }
    const onAbort = () => kill('stopped by the user')
    const timer = setTimeout(() => kill(`timed out after ${timeout / 1000}s`), timeout)
    const finish = code => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolve({ ok: code === 0 && !note, code, output: note ? `${output}\n[${note}]` : output })
    }
    child.stdout.setEncoding('utf8').on('data', collect)
    child.stderr.setEncoding('utf8').on('data', collect)
    child.on('error', error => { output += error.message; finish(-1) })
    child.on('exit', code => setTimeout(() => finish(code), 50))
    signal.addEventListener('abort', onAbort)
  })
}

const playwright = (args, signal) =>
  run(process.execPath, [PLAYWRIGHT, `-s=${SESSION}`, ...args], { cwd: DATA, signal, timeout: 60000 })

const requireRef = ref => {
  if (!/^[a-z0-9]+$/i.test(ref || '')) throw new Error('ref is required, for example e12. Use action snapshot to list refs')
  return ref
}

async function browser(args, signal) {
  const { action } = args
  if (action === 'open') {
    const url = new URL(/^[a-z]+:/i.test(args.url) ? args.url : `https://${args.url}`)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('only http and https URLs are allowed')
    let result = await playwright(['goto', url.href], signal)
    if (!result.ok && !signal.aborted && /not open/i.test(result.output)) {
      browserUsed = true
      result = await playwright(['open', url.href, '--browser=chrome', '--headed'], signal)
    }
    if (!result.ok) return result
  } else if (action === 'click') {
    const result = await playwright(['click', requireRef(args.ref)], signal)
    if (!result.ok) return result
  } else if (action === 'fill') {
    const flags = args.submit ? ['--submit'] : []
    const result = await playwright(['fill', ...flags, '--', requireRef(args.ref), String(args.text ?? '')], signal)
    if (!result.ok) return result
  } else if (action === 'press') {
    if (!/^[\w+]+$/.test(args.key || '')) throw new Error('key is required, for example Enter')
    const result = await playwright(['press', args.key], signal)
    if (!result.ok) return result
  } else if (action === 'back') {
    const result = await playwright(['go-back'], signal)
    if (!result.ok) return result
  } else if (action === 'read') {
    const result = await playwright(['eval', 'document.body.innerText', '--format=string'], signal)
    return { ...result, output: result.output.split('### Ran Playwright code')[0] }
  } else if (action === 'find') {
    if (!args.text) throw new Error('text is required')
    const result = await playwright(['find', '--max-results=15', '--', String(args.text)], signal)
    return { ...result, output: compactSnapshot(result.output) }
  } else if (action === 'close') {
    return playwright(['close'], signal)
  } else if (action !== 'snapshot') {
    throw new Error(`unknown action ${action}`)
  }
  const result = await playwright(['snapshot'], signal)
  return { ...result, output: compactSnapshot(result.output) }
}

const tools = {
  async run_command({ command }, cwd, signal) {
    if (typeof command !== 'string' || !command.trim()) throw new Error('command is required')
    const result = await run('/bin/zsh', ['-lc', command], { cwd, signal })
    return { ok: result.ok, output: `${result.output}\n[exit code ${result.code}]`.trim() }
  },
  async list_files({ path: target }, cwd) {
    const entries = await fs.readdir(resolvePath(cwd, target || '.'), { withFileTypes: true })
    return { ok: true, output: entries.map(e => (e.isDirectory() ? `${e.name}/` : e.name)).sort().join('\n') || '[empty folder]' }
  },
  async read_file({ path: target, start_line }, cwd, signal) {
    const file = resolvePath(cwd, target)
    const stat = await fs.stat(file)
    if (!stat.isFile()) throw new Error('not a regular file')
    const reader = documentReader(file)
    if (stat.size > (reader ? 60_000_000 : 5_000_000)) throw new Error('file is too large to read')
    const lines = (reader ? await reader(file, signal) : await fs.readFile(file, 'utf8')).replace(/\n$/, '').split('\n')
    const start = Math.max(1, Math.floor(Number(start_line) || 1))
    const body = lines.slice(start - 1).join('\n')
    return { ok: true, output: `[${lines.length} lines, from line ${start}]\n${body}` }
  },
  async search_files({ text, path: target }, cwd, signal) {
    if (!text) throw new Error('text is required')
    const skipped = ['node_modules', '.git', 'dist', 'build', 'vendor', '.next'].map(name => `--exclude-dir=${name}`)
    const result = await run('/usr/bin/grep', ['-rnIiF', '-m', '20', ...skipped, '-e', String(text), '--', resolvePath(cwd, target || '.')], { cwd, signal, timeout: 30000 })
    if (result.code === 1 && !result.output) return { ok: true, output: '[no matches]' }
    return { ok: result.code === 0 || Boolean(result.output), output: result.output.split('\n').slice(0, 80).map(line => line.slice(0, 300)).join('\n') }
  },
  async write_file({ path: target, content }, cwd) {
    const file = resolvePath(cwd, target)
    if (typeof content !== 'string') throw new Error('content is required')
    if (documentReader(file)) throw new Error('use create_document for this format')
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, content)
    return { ok: true, output: `wrote ${content.length} characters to ${file}` }
  },
  async create_document({ path: target, content }, cwd, signal) {
    const file = resolvePath(cwd, target)
    await createDocument(file, content, signal)
    return { ok: true, output: `created ${file}`, file }
  },
  async edit_file({ path: target, old_text, new_text }, cwd) {
    const file = resolvePath(cwd, target)
    if (documentReader(file)) throw new Error('this format cannot be edited in place. Read it and use create_document with the full new content')
    const source = await fs.readFile(file, 'utf8')
    if (!old_text) throw new Error('old_text is required')
    const matches = source.split(old_text).length - 1
    if (matches !== 1) throw new Error(`old_text must match exactly once, found ${matches}`)
    await fs.writeFile(file, source.replace(old_text, () => String(new_text ?? '')))
    return { ok: true, output: `edited ${file}` }
  },
  browser: (args, _cwd, signal) => browser(args, signal),
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 50_000_000) throw new Error('body too large')
    chunks.push(chunk)
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}
}

const json = (res, status, value) => {
  if (res.destroyed) return
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(value))
}

async function saveJson(file, value) {
  const temporary = `${file}.${randomBytes(4).toString('hex')}.tmp`
  await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 })
  await fs.rename(temporary, file)
}

const loadJson = async (file, fallback) => {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) } catch { return fallback }
}

const ollamaReady = () => fetch(`${OLLAMA}/api/version`, { signal: AbortSignal.timeout(2000) }).then(r => r.ok, () => false)

const findProgram = async candidates => {
  for (const candidate of candidates) if (await fs.access(candidate).then(() => true, () => false)) return candidate
  return null
}

let ollama = null
let ollamaStart = null
const ensureOllama = () => (ollamaStart ||= startOllama().finally(() => { ollamaStart = null }))

async function startOllama() {
  if (await ollamaReady()) return true
  if (process.env.FULANO_OLLAMA) return false
  const program = await findProgram(OLLAMA_PROGRAMS)
  if (!program) return false
  const log = await fs.open(path.join(DATA, 'ollama.log'), 'w', 0o600)
  const child = spawn(program, ['serve'], { env: { ...childEnv, ...OLLAMA_ENV }, stdio: ['ignore', log.fd, log.fd] })
  child.on('error', () => {})
  child.on('exit', () => { if (ollama === child) ollama = null })
  ollama = child
  await log.close()
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await ollamaReady()) return true
    if (ollama !== child) return false
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  return false
}

const setModel = (body, signal) => new Promise((resolve, reject) => {
  const upstream = http.request(`${OLLAMA}/api/generate`, { method: 'POST', signal }, async response => {
    const result = await readBody(response).catch(() => ({}))
    response.statusCode === 200 ? resolve() : reject(new Error(result.error || `Ollama ${response.statusCode}`))
  })
  upstream.on('error', reject)
  upstream.end(JSON.stringify({ ...body, stream: false }))
})

async function transcribe(signal) {
  const program = await findProgram(WHISPER)
  if (!program || !(await findProgram([WHISPER_MODEL]))) throw new Error('speech_missing')
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(program, ['-m', WHISPER_MODEL, '-f', RECORDING, '-l', 'pt', '-nt', '-np', '-sns', '-bo', '1', '-bs', '1'], { env: childEnv, signal, timeout: 90000, stdio: ['ignore', 'pipe', 'ignore'] })
      let output = ''
      child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
      child.on('error', reject)
      child.on('close', code => (code === 0 ? resolve(output) : reject(new Error('speech_failed'))))
    })
    return result.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ').replace(/\s+/g, ' ').trim()
  } finally {
    await fs.rm(RECORDING, { force: true })
  }
}

async function chat(req, res, signal) {
  const body = await readBody(req)
  usedModels.add(body.model)
  await ensureOllama()
  await new Promise(resolve => {
    const upstream = http.request(`${OLLAMA}/api/chat`, { method: 'POST', signal }, async response => {
      if (response.statusCode !== 200) {
        const failure = await readBody(response).catch(() => ({}))
        json(res, 502, { error: failure.error || `Ollama ${response.statusCode}` })
        return resolve()
      }
      res.writeHead(200, { 'content-type': 'application/x-ndjson' })
      try {
        for await (const chunk of response) res.write(chunk)
      } catch (error) {
        if (!signal.aborted) res.write(`\n${JSON.stringify({ error: error.message })}\n`)
      }
      res.end()
      resolve()
    })
    upstream.on('error', () => {
      if (!signal.aborted && !res.headersSent) json(res, 502, { error: 'ollama_unreachable' })
      resolve()
    })
    upstream.end(JSON.stringify({ ...body, stream: true, keep_alive: '10m' }))
  })
}

async function api(req, res, url) {
  const controller = new AbortController()
  res.on('close', () => { if (!res.writableEnded) controller.abort() })
  const route = `${req.method} ${url.pathname}`

  if (route === 'POST /api/chat') return chat(req, res, controller.signal)

  if (route === 'GET /api/status') {
    const running = await fetch(`${OLLAMA}/api/ps`, { signal: AbortSignal.timeout(3000) }).then(r => r.json(), () => ({}))
    return json(res, 200, (running.models || []).map(({ name, size }) => ({ name, size })))
  }
  if (route === 'POST /api/power') {
    const { on, model, num_ctx } = await readBody(req)
    if (on) await ensureOllama()
    try {
      if (on) {
        usedModels.add(model)
        await setModel({ model, keep_alive: '10m', options: { num_ctx } }, controller.signal)
      } else {
        await setModel({ model, keep_alive: 0 }, controller.signal)
        usedModels.delete(model)
      }
      return json(res, 200, {})
    } catch (error) {
      return json(res, 502, { error: error.message })
    }
  }

  if (route === 'GET /api/models') {
    if (!(await ensureOllama())) return json(res, 502, { error: 'ollama_unreachable' })
    try {
      const { models } = await (await fetch(`${OLLAMA}/api/tags`)).json()
      return json(res, 200, models.map(model => model.name))
    } catch {
      return json(res, 502, { error: 'ollama_unreachable' })
    }
  }

  if (route === 'POST /api/assess') {
    const { name, args, cwd } = await readBody(req)
    return json(res, 200, await assess(name, args || {}, resolvePath(os.homedir(), cwd || os.homedir())))
  }

  if (route === 'POST /api/tool') {
    const { name, args, cwd, limit } = await readBody(req)
    try {
      if (!Object.hasOwn(tools, name)) throw new Error(`unknown tool ${name}`)
      const folder = resolvePath(os.homedir(), cwd || os.homedir())
      const result = await tools[name](args || {}, folder, controller.signal)
      return json(res, 200, { ok: result.ok, file: result.file, output: await clip(result.output.trim(), Math.max(2000, Number(limit) || 12000)) })
    } catch (error) {
      let output = `Error: ${error.message}`
      if (error.code === 'ENOENT') {
        const folder = resolvePath(os.homedir(), cwd || os.homedir())
        const names = await fs.readdir(folder).catch(() => [])
        output += `\nFiles in the working folder: ${names.filter(name => !name.startsWith('.')).slice(0, 40).join(', ')}`
      }
      return json(res, 200, { ok: false, output })
    }
  }

  if (route === 'POST /api/transcribe') {
    try {
      return json(res, 200, { text: await transcribe(controller.signal) })
    } catch (error) {
      return json(res, 502, { error: error.message })
    }
  }

  if (route === 'POST /api/open') {
    const { path: target } = await readBody(req)
    const file = resolvePath(os.homedir(), target)
    if (!OPENABLE.test(file)) return json(res, 400, { error: 'unsupported file' })
    const result = await run('/usr/bin/open', [file], { cwd: DATA, signal: controller.signal, timeout: 10000 })
    return json(res, result.ok ? 200 : 404, result.ok ? {} : { error: 'file_missing' })
  }

  if (route === 'GET /api/skills') return json(res, 200, await listSkills(USER_SKILLS))
  const skill = url.pathname.match(/^\/api\/skills\/([a-z0-9-]{1,60})$/)
  if (skill && req.method === 'PUT') {
    await saveSkill(USER_SKILLS, skill[1], await readBody(req))
    return json(res, 200, {})
  }
  if (skill && req.method === 'DELETE') {
    await deleteSkill(USER_SKILLS, skill[1])
    return json(res, 200, {})
  }

  if (route === 'GET /api/settings') {
    return json(res, 200, { home: os.homedir(), settings: await loadJson(path.join(DATA, 'settings.json'), {}) })
  }
  if (route === 'PUT /api/settings') {
    await saveJson(path.join(DATA, 'settings.json'), await readBody(req))
    return json(res, 200, {})
  }

  if (route === 'GET /api/chats') {
    const files = (await fs.readdir(CHATS)).filter(file => file.endsWith('.json'))
    const chats = await Promise.all(files.map(file => loadJson(path.join(CHATS, file), null)))
    return json(res, 200, chats.filter(Boolean)
      .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt))
  }

  const match = url.pathname.match(/^\/api\/chats\/([0-9a-f-]{36})$/)
  if (match) {
    const file = path.join(CHATS, `${match[1]}.json`)
    if (req.method === 'GET') {
      const value = await loadJson(file, null)
      return json(res, value ? 200 : 404, value || {})
    }
    if (req.method === 'PUT') {
      await saveJson(file, await readBody(req))
      return json(res, 200, {})
    }
    if (req.method === 'DELETE') {
      await fs.rm(file, { force: true })
      return json(res, 200, {})
    }
  }
  json(res, 404, { error: 'not found' })
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.headers.host !== `127.0.0.1:${port}`) return json(res, 403, { error: 'forbidden' })
    const url = new URL(req.url, `http://127.0.0.1:${port}`)
    if (url.pathname.startsWith('/api/')) {
      if (req.headers['x-token'] !== TOKEN) return json(res, 403, { error: 'forbidden' })
      return await api(req, res, url)
    }
    const asset = STATIC[url.pathname]
    if (!asset || req.method !== 'GET') return json(res, 404, { error: 'not found' })
    res.writeHead(200, {
      'content-type': `${asset[1]}; charset=utf-8`,
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    res.end(await fs.readFile(path.join(ROOT, 'web', asset[0])))
  } catch (error) {
    if (!res.headersSent) json(res, 500, { error: error.message })
    else res.end()
  }
})

let closing = false
async function shutdown() {
  if (closing) return
  closing = true
  setTimeout(() => { ollama?.kill('SIGKILL'); process.exit(0) }, 5000)
  if (browserUsed) {
    try { execFileSync(process.execPath, [PLAYWRIGHT, `-s=${SESSION}`, 'close'], { cwd: DATA, env: childEnv, timeout: 3000, stdio: 'ignore' }) } catch {}
  }
  await Promise.allSettled([...usedModels].map(model =>
    fetch(`${OLLAMA}/api/generate`, { method: 'POST', body: JSON.stringify({ model, keep_alive: 0 }), signal: AbortSignal.timeout(3000) })))
  ollama?.kill()
  process.exit(0)
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
if (process.env.FULANO_TOKEN) process.stdin.on('end', shutdown).on('error', shutdown).resume()

server.listen(Number(process.env.PORT) || 0, '127.0.0.1', () => {
  port = server.address().port
  console.log(JSON.stringify({ port }))
})
