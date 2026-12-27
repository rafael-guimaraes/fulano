import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HOME = os.homedir()
const SAFE = new Set('ls cat head tail wc pwd echo date du df stat which uname sw_vers whoami uptime basename dirname sort uniq cut tr grep find diff mkdir touch cd sleep true mdfind mdls open git'.split(' '))
const DESTRUCTIVE = new Map(Object.entries({
  rm: 'Apaga arquivos', rmdir: 'Apaga pastas', unlink: 'Apaga arquivos', shred: 'Apaga arquivos', truncate: 'Esvazia arquivos',
  sudo: 'Usa permissão de administrador', su: 'Usa permissão de administrador', doas: 'Usa permissão de administrador',
  dd: 'Grava direto em disco', diskutil: 'Altera discos', tmutil: 'Altera backups',
  kill: 'Encerra programas', killall: 'Encerra programas', pkill: 'Encerra programas',
  shutdown: 'Desliga o Mac', reboot: 'Reinicia o Mac', halt: 'Desliga o Mac',
  chown: 'Altera donos de arquivos', chmod: 'Altera permissões de arquivos', launchctl: 'Altera serviços do sistema', csrutil: 'Altera a segurança do sistema',
  security: 'Acessa as senhas do Mac', crontab: 'Altera tarefas agendadas',
}))
const DESTRUCTIVE_TEXT = [
  [/\bfind\b[\s\S]*\s-(delete|exec|execdir|ok|okdir)\b/, 'Pode apagar ou alterar vários arquivos'],
  [/\bgit\b[\s\S]*\b(push|reset|clean|restore|checkout|rebase|branch\s+-D|stash\s+(drop|clear))\b/, 'Altera ou descarta trabalho no Git'],
  [/\b(curl|wget)\b[\s\S]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/, 'Executa código baixado da internet'],
  [/\b(drop\s+(table|database|schema)|truncate\s+table|delete\s+from)\b/i, 'Apaga dados do banco'],
  [/\b(shutil\.rmtree|os\.(remove|unlink|rmdir)|rmSync|unlinkSync|rimraf)\b/, 'Apaga arquivos'],
  [/\b(docker|podman)\b[\s\S]*\b(rm|rmi|prune|down\s+(-v|--volumes))\b/, 'Remove containers ou volumes'],
  [/\b(terraform|kubectl|helm)\b[\s\S]*\b(apply|destroy|delete|uninstall)\b/, 'Altera infraestrutura'],
  [/\bmigrate(:(fresh|refresh|reset|rollback))?\b/, 'Altera o banco de dados'],
  [/\bempty\s+(the\s+)?trash\b/i, 'Esvazia o Lixo'],
]
const SENSITIVE = /(^|[/=:])(\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.netrc|\.npmrc|\.pgpass|\.git-credentials|\.config|\.claude[^/]*|\.codex|\.env[^/]*|\.[a-z]*_history|Keychains|Cookies|Login Data|id_(rsa|ed25519|ecdsa)[^/]*|[^/]*\.(pem|key|p12|keychain-db))(\/|$)/i
const HIDDEN_GLOB = /(^|\/)[^/]*[*?[\]{}][^/]*/

const safe = { level: 'safe', reason: '' }
const review = reason => ({ level: 'review', reason })
const destructive = reason => ({ level: 'destructive', reason })

export function parseShell(command) {
  const segments = [[]]
  let token = null
  let quote = ''
  const push = () => { if (token !== null) { segments.at(-1).push(token); token = null } }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]
    if (quote === "'") {
      if (c === "'") quote = ''
      else token += c
    } else if (c === '`' || c === '$') {
      return null
    } else if (quote === '"') {
      if (c === '"') quote = ''
      else if (c === '\\') token += command[++i] ?? ''
      else token += c
    } else if (c === "'" || c === '"') { quote = c; token ??= '' }
    else if (c === '\\') token = (token ?? '') + (command[++i] ?? '')
    else if (/[()<]/.test(c)) return null
    else if (c === '>') {
      const redirect = command.slice(i).match(/^>{1,2}\s*(&[12]|\/dev\/null)(?=\s|$|[;|&])/)
      if (!redirect) return null
      if (/^[012]$/.test(token ?? '')) token = null
      push()
      i += redirect[0].length - 1
    } else if (/[;|&\n]/.test(c)) { push(); segments.push([]) }
    else if (/\s/.test(c)) push()
    else token = (token ?? '') + c
  }
  if (quote) return null
  push()
  return segments.filter(segment => segment.length)
}

const expand = (cwd, target) => path.resolve(cwd, target.replace(/^~(?=\/|$)/, HOME))
const inside = (folder, target) => target === folder || target.startsWith(folder.endsWith('/') ? folder : `${folder}/`)

function openIsSafe(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-a') { if (/terminal|iterm|script|automator|\//i.test(args[++i] ?? '/')) return false }
    else if (!/^https?:\/\//.test(args[i])) return false
  }
  return args.length > 0
}

function assessCommand(command, cwd) {
  if (typeof command !== 'string') return review('Comando inválido')
  for (const word of command.match(/[\w./-]+/g) || []) {
    const reason = DESTRUCTIVE.get(path.basename(word))
    if (reason) return destructive(reason)
  }
  for (const [pattern, reason] of DESTRUCTIVE_TEXT) if (pattern.test(command)) return destructive(reason)
  const segments = parseShell(command)
  if (!segments) return review('Comando composto, confira antes')
  for (const [program, ...args] of segments) {
    if (!SAFE.has(program)) return review(`Executa ${program}`)
    if (args.some(arg => SENSITIVE.test(arg) || (HIDDEN_GLOB.test(arg) && /(^|\/)\./.test(arg)))) return review('Pode ler dados sensíveis')
    if (program === 'open' && !openIsSafe(args)) return review('Abre um arquivo ou app')
    if (program === 'git' && (!['status', 'log', 'diff', 'show'].includes(args[0]) || args.some(arg => arg.startsWith('--output')))) return review('Altera o repositório Git')
    if (program === 'find' && args.some(arg => /^-(f?print0?f?|fls|files0-from)$/.test(arg) && arg.startsWith('-f'))) return review('Grava em arquivo')
    if (program === 'sort' && args.some(arg => /^(-[a-zA-Z]*o|--output|--compress)/.test(arg))) return review('Grava em arquivo')
    if (program === 'uniq' && args.filter(arg => !arg.startsWith('-')).length > 1) return review('Grava em arquivo')
    if (program === 'grep' && args.some(arg => /^(-[a-zA-Z]*[rR]|--(dereference-)?recursive|--directories)/.test(arg))) {
      const targets = [cwd, ...args.filter(arg => !arg.startsWith('-')).map(arg => expand(cwd, arg))]
      if (targets.some(target => inside(target, HOME))) return review('Lê a pasta pessoal inteira')
    }
  }
  return safe
}

async function realTarget(target) {
  let current = target
  const missing = []
  while (true) {
    try { return path.join(await fs.realpath(current), ...missing) } catch {
      if (path.dirname(current) === current) return target
      missing.unshift(path.basename(current))
      current = path.dirname(current)
    }
  }
}

export async function assess(name, args, cwd) {
  if (name === 'run_command') return assessCommand(args.command, cwd)
  if (name === 'browser') {
    return args.action === 'open' && String(args.url).length > 400 ? review('Endereço muito longo') : safe
  }
  const target = await realTarget(expand(cwd, String(args.path || '.')))
  if (SENSITIVE.test(target)) return review('Arquivo com dados sensíveis')
  if (name === 'list_files' || name === 'read_file') return safe
  if (name === 'search_files') return inside(target, HOME) ? review('Lê a pasta pessoal inteira') : safe
  const base = await realTarget(cwd)
  if (!inside(base, target)) return review('Fora da pasta de trabalho')
  if (path.relative(base, target).split('/').some(part => part.startsWith('.')) || inside(path.join(HOME, 'Library'), target)) return review('Arquivo de configuração')
  if (['write_file', 'create_document'].includes(name) && await fs.stat(target).then(() => true, () => false)) return destructive('Substitui um arquivo que já existe')
  return safe
}
