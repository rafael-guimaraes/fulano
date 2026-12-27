import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { marked } from 'marked'
import { renderMarkdown } from './web/markdown.js'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const INK = '171614'
const ACCENT = '9C4A3A'
const RULE = 'D9D4C8'
const HELPER = path.join(import.meta.dirname, 'fulano-tools')

const execute = (command, args, { signal, timeout = 60000 } = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { signal, timeout, killSignal: 'SIGKILL' })
  const output = []
  let failure = ''
  child.stdout.on('data', chunk => output.push(chunk))
  child.stderr.on('data', chunk => { failure = (failure + chunk).slice(-2000) })
  child.on('error', reject)
  child.on('close', code => (code === 0 ? resolve(Buffer.concat(output).toString('utf8')) : reject(new Error(failure.trim() || `${path.basename(command)} exited with ${code}`))))
})

const decode = text => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

const plain = tokens => (tokens || []).map(token => (token.type === 'br' ? '\n' : token.tokens ? plain(token.tokens) : decode(token.text ?? token.raw ?? ''))).join('')

async function writeDocx(content) {
  const { AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, HeadingLevel, LevelFormat, Packer, PageNumber, Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, WidthType } = await import('docx')
  const LEVELS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6]
  let lists = 0

  const runs = (tokens, style = {}) => (tokens || []).flatMap(token => {
    if (token.type === 'strong') return runs(token.tokens, { ...style, bold: true })
    if (token.type === 'em') return runs(token.tokens, { ...style, italics: true })
    if (token.type === 'del') return runs(token.tokens, { ...style, strike: true })
    if (token.type === 'codespan') return new TextRun({ ...style, text: decode(token.text), font: 'Menlo', size: 19 })
    if (token.type === 'br') return new TextRun({ break: 1 })
    if (token.type === 'link') {
      const children = runs(token.tokens, { ...style, color: ACCENT, underline: {} })
      return /^(https?:|mailto:)/.test(token.href) ? new ExternalHyperlink({ link: token.href, children }) : children
    }
    if (token.tokens) return runs(token.tokens, style)
    return new TextRun({ ...style, text: decode(token.text ?? token.raw ?? '') })
  })

  const list = (token, level, instance) => token.items.flatMap(item => item.tokens.flatMap(child => {
    if (child.type === 'list') return list(child, level + 1, instance)
    if (child.type !== 'text' && child.type !== 'paragraph') return blocks([child])
    return new Paragraph({ children: runs(child.tokens || [child]), numbering: { reference: token.ordered ? 'numbers' : 'bullets', level: Math.min(level, 4), instance }, spacing: { after: 60 } })
  }))

  const table = token => {
    const width = Math.floor(9026 / token.header.length)
    const border = { style: BorderStyle.SINGLE, size: 4, color: RULE }
    const cell = (value, header) => new TableCell({
      width: { size: width, type: WidthType.DXA },
      margins: { top: 80, bottom: 80, left: 120, right: 120 },
      shading: header ? { type: ShadingType.CLEAR, fill: 'F6E7E1' } : undefined,
      borders: { top: border, bottom: border, left: border, right: border },
      children: [new Paragraph({ children: runs(value.tokens, header ? { bold: true } : {}), spacing: { after: 0 } })],
    })
    return new Table({
      width: { size: width * token.header.length, type: WidthType.DXA },
      columnWidths: token.header.map(() => width),
      rows: [
        new TableRow({ tableHeader: true, children: token.header.map(value => cell(value, true)) }),
        ...token.rows.map(row => new TableRow({ cantSplit: true, children: row.map(value => cell(value, false)) })),
      ],
    })
  }

  const blocks = tokens => tokens.flatMap(token => {
    if (token.type === 'heading') return new Paragraph({ heading: LEVELS[token.depth - 1], keepNext: true, children: runs(token.tokens) })
    if (token.type === 'paragraph' || token.type === 'text') return new Paragraph({ children: runs(token.tokens || [token]) })
    if (token.type === 'list') return list(token, 0, ++lists)
    if (token.type === 'table') return [table(token), new Paragraph({ children: [] })]
    if (token.type === 'code') return token.text.split('\n').map(line => new Paragraph({ children: [new TextRun({ text: line, font: 'Menlo', size: 18 })], shading: { type: ShadingType.CLEAR, fill: 'F6F4EF' }, spacing: { after: 0 } }))
    if (token.type === 'blockquote') return token.tokens.flatMap(child => new Paragraph({ children: runs(child.tokens || [child], { italics: true }), indent: { left: 500 }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: ACCENT, space: 12 } } }))
    if (token.type === 'hr') return new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: RULE } } })
    if (token.type === 'html') return new Paragraph({ children: [new TextRun(token.text)] })
    return []
  })

  const heading = (size, before) => ({ run: { font: 'Georgia', size, bold: true, color: INK }, paragraph: { spacing: { before, after: 120 } } })
  const levels = (format, text) => Array.from({ length: 5 }, (_, level) => ({
    level, format, text: text(level), alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 500 * (level + 1), hanging: 300 } } },
  }))
  const document = new Document({
    styles: { default: {
      document: { run: { font: 'Calibri', size: 22, color: INK }, paragraph: { spacing: { after: 140, line: 288 } } },
      heading1: heading(38, 0), heading2: heading(28, 320), heading3: heading(24, 240), heading4: heading(22, 200),
    } },
    numbering: { config: [
      { reference: 'bullets', levels: levels(LevelFormat.BULLET, () => '•') },
      { reference: 'numbers', levels: levels(LevelFormat.DECIMAL, level => `%${level + 1}.`) },
    ] },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, right: 1440, bottom: 1300, left: 1440 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: '8A8577' })] })] }) },
      children: blocks(marked.lexer(content)),
    }],
  })
  return Packer.toBuffer(document)
}

const PRINT_STYLE = `
@page { size: A4; margin: 22mm 20mm; }
body { font: 11pt/1.55 "Helvetica Neue", Arial, sans-serif; color: #${INK}; margin: 0; overflow-wrap: anywhere; }
h2, h3, h4, h5 { font-family: Georgia, serif; line-height: 1.25; break-after: avoid; margin: 20pt 0 6pt; }
h2 { font-size: 22pt; } h3 { font-size: 15pt; } h4 { font-size: 12.5pt; } h5 { font-size: 11pt; }
body > :first-child { margin-top: 0; }
p, ul, ol, blockquote { margin: 0 0 8pt; } ul, ol { padding-left: 18pt; } li { margin: 2pt 0; }
.depth-1 { margin-left: 18pt; } .depth-2 { margin-left: 36pt; }
table { width: 100%; border-collapse: collapse; margin: 6pt 0 12pt; font-size: 10pt; }
th, td { text-align: left; vertical-align: top; padding: 5pt 7pt; border: .6pt solid #${RULE}; }
th { background: #f6e7e1; } tr { break-inside: avoid; }
code, pre { font-family: Menlo, monospace; font-size: 9pt; }
pre { background: #f6f4ef; padding: 8pt; white-space: pre-wrap; } .code-head { display: none; }
blockquote { border-left: 2pt solid #${ACCENT}; padding-left: 10pt; font-style: italic; }
a { color: #${ACCENT}; } hr { border: 0; border-top: .6pt solid #${RULE}; }`

async function writePdf(content, signal) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'fulano-pdf-'))
  try {
    const page = path.join(folder, 'page.html')
    const target = path.join(folder, 'page.pdf')
    await fs.writeFile(page, `<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><meta http-equiv="content-security-policy" content="default-src 'none'; style-src 'unsafe-inline'"><title> </title><style>${PRINT_STYLE}</style><body>${renderMarkdown(content)}</body></html>`)
    await execute(CHROME, ['--headless', '--disable-gpu', '--no-first-run', `--user-data-dir=${path.join(folder, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${target}`, pathToFileURL(page).href], { signal, timeout: 40000 })
    return await fs.readFile(target)
  } finally {
    await fs.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

function parseCsv(source) {
  const first = source.split('\n')[0]
  const delimiter = ['\t', ';', ','].find(mark => first.includes(mark)) || ','
  const rows = [[]]
  let value = ''
  let quoted = false
  const push = () => { rows.at(-1).push(value.trim()); value = '' }
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { value += '"'; i++ }
      else if (c === '"') quoted = false
      else value += c
    } else if (c === '"' && !value.trim()) { quoted = true; value = '' }
    else if (c === delimiter) push()
    else if (c === '\n') { push(); rows.push([]) }
    else if (c !== '\r') value += c
  }
  push()
  const filled = rows.filter(row => row.some(Boolean))
  const width = filled[0]?.length || 0
  for (const [index, row] of filled.entries()) {
    for (let i = 0; delimiter === ',' && row.length > width && i < row.length - 1; i++) {
      if (/^(R\$\s*)?-?\d[\d.]*$/.test(row[i]) && /^\d{2}$/.test(row[i + 1])) row.splice(i, 2, `${row[i]},${row[i + 1]}`)
    }
    while (row.length > width && !row.at(-1)) row.pop()
    if (row.length > width) throw new Error(`row ${index + 1} has ${row.length} cells but the header has ${width}: ${row.join(' | ')}. Put quotes around text with commas and use a dot for decimals`)
  }
  return filled
}

const NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/
function cellValue(raw) {
  const value = raw.replace(/^R\$\s*(?=-?\d)/, '')
  if (/^=/.test(value)) return { formula: value.slice(1) }
  if (NUMBER.test(value)) return Number(value)
  if (/^-?\d{1,3}(\.\d{3})*,\d+$|^-?\d+,\d+$/.test(value)) return Number(value.replace(/\./g, '').replace(',', '.'))
  const date = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (date) return new Date(Date.UTC(+date[1], date[2] - 1, +date[3]))
  return value
}

async function writeXlsx(content) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  workbook.calcProperties.fullCalcOnLoad = true
  const sections = content.replace(/^```\w*\n?|\n?```\s*$/g, '').trim().split(/^#+[ \t]+(.+)$/m)
  const sheets = []
  if (sections[0].trim()) sheets.push(['Planilha', sections[0]])
  for (let i = 1; i < sections.length; i += 2) sheets.push([sections[i], sections[i + 1]])
  const names = new Set()
  for (const [title, body] of sheets) {
    const rows = parseCsv(body.trim())
    if (!rows.length) continue
    const base = title.replace(/[*?:\\/[\]']/g, ' ').trim().slice(0, 27) || 'Planilha'
    let name = base
    for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} ${n}`
    names.add(name.toLowerCase())
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    for (const row of rows) sheet.addRow(row.map(cellValue))
    const columns = Math.max(...rows.map(row => row.length))
    for (let index = 1; index <= columns; index++) {
      sheet.getColumn(index).width = Math.min(50, Math.max(11, ...rows.map(row => (/^=/.test(row[index - 1] || '') ? 12 : (row[index - 1] || '').length + 3))))
      const header = sheet.getRow(1).getCell(index)
      header.font = { bold: true, color: { argb: `FF${INK}` } }
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF6E7E1' } }
      header.border = { bottom: { style: 'thin', color: { argb: `FF${ACCENT}` } } }
    }
    sheet.eachRow(row => row.eachCell(cell => {
      if (cell.value instanceof Date) cell.numFmt = 'dd/mm/yyyy'
      cell.alignment = { vertical: 'top', wrapText: true }
    }))
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length, column: columns } }
  }
  if (!workbook.worksheets.length) throw new Error('content has no rows. Send CSV with a header line')
  return Buffer.from(await workbook.xlsx.writeBuffer())
}

async function writePptx(content) {
  const { default: PptxGenJS } = await import('pptxgenjs')
  const deck = new PptxGenJS()
  deck.layout = 'LAYOUT_WIDE'
  const slides = []
  for (const token of marked.lexer(content)) {
    if (token.type === 'heading' && token.depth <= 2) slides.push({ title: plain(token.tokens), cover: token.depth === 1 && !slides.length, blocks: [] })
    else if (!['space', 'hr'].includes(token.type)) {
      if (!slides.length) slides.push({ title: '', blocks: [] })
      slides.at(-1).blocks.push(token)
    }
  }
  if (!slides.length) throw new Error('content has no slides. Start each slide with ## Title')

  const lines = (tokens, level = 0) => tokens.flatMap(token => {
    if (token.type === 'list') return token.items.flatMap(item => [
      { text: plain(item.tokens.filter(child => child.type !== 'list')), level, bullet: true },
      ...lines(item.tokens.filter(child => child.type === 'list'), level + 1),
    ])
    return [{ text: token.tokens ? plain(token.tokens) : decode(token.text || ''), level, bullet: false, bold: token.type === 'heading' }]
  }).filter(line => line.text.trim())

  for (const { title, cover, blocks } of slides) {
    const slide = deck.addSlide()
    const body = lines(blocks.filter(block => block.type !== 'table'))
    if (cover) {
      slide.background = { color: '171614' }
      slide.addText(title, { x: 0.9, y: 2.1, w: 11.5, h: 1.8, fontFace: 'Georgia', fontSize: 44, bold: true, color: 'F4F2EC', valign: 'bottom', fit: 'shrink' })
      if (body.length) slide.addText(body.map(line => line.text).join('\n'), { x: 0.9, y: 4.1, w: 11.5, h: 1.6, fontFace: 'Calibri', fontSize: 20, color: 'EDC3B8', valign: 'top', fit: 'shrink' })
      continue
    }
    slide.background = { color: 'FFFFFF' }
    if (title) slide.addText(title, { x: 0.7, y: 0.45, w: 11.9, h: 0.9, fontFace: 'Georgia', fontSize: 30, bold: true, color: INK, valign: 'middle', fit: 'shrink' })
    const table = blocks.find(block => block.type === 'table')
    const height = table && body.length ? 2.2 : 5.3
    if (body.length) {
      const size = body.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.text.length / 85)), 0) > (table ? 5 : 10) ? 15 : 20
      slide.addText(body.map(line => ({ text: line.text, options: { breakLine: true, bold: line.bold, indentLevel: line.level, bullet: line.bullet ? { indent: 18 } : false } })), { x: 0.7, y: 1.55, w: 11.9, h: height, fontFace: 'Calibri', fontSize: size, color: INK, valign: 'top', paraSpaceAfter: 9, fit: 'shrink' })
    }
    if (table) {
      const cell = (value, header) => ({ text: plain(value.tokens), options: header ? { bold: true, fill: { color: 'F6E7E1' } } : {} })
      slide.addTable([table.header.map(value => cell(value, true)), ...table.rows.map(row => row.map(value => cell(value, false)))], {
        x: 0.7, y: body.length ? 3.95 : 1.55, w: 11.9, fontFace: 'Calibri', fontSize: 15, color: INK, border: { type: 'solid', pt: 0.75, color: RULE }, margin: 0.08,
      })
    }
  }
  return deck.write({ outputType: 'nodebuffer' })
}

const WRITERS = { '.docx': writeDocx, '.pdf': writePdf, '.xlsx': writeXlsx, '.pptx': writePptx }

export async function createDocument(file, content, signal) {
  const writer = WRITERS[path.extname(file).toLowerCase()]
  if (!writer) throw new Error('path must end in .docx, .pdf, .xlsx or .pptx')
  if (typeof content !== 'string' || !content.trim()) throw new Error('content is required')
  const data = await writer(content, signal)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, data)
}

async function readXlsx(file) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(file)
  const show = value => {
    if (value == null) return ''
    if (value instanceof Date) return value.toISOString().slice(0, 10)
    if (typeof value === 'object') {
      if (value.formula || value.sharedFormula) return `${show(value.result)} (=${value.formula || value.sharedFormula})`.trim()
      return value.richText?.map(part => part.text).join('') ?? value.text ?? value.error ?? ''
    }
    return String(value)
  }
  return workbook.worksheets.map(sheet => {
    const rows = []
    sheet.eachRow(row => rows.push(row.values.slice(1).map(value => {
      const text = show(value)
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
    }).join(',')))
    return `# ${sheet.name}\n${rows.join('\n')}`
  }).join('\n\n')
}

async function readPptx(file, signal) {
  const listing = await execute('/usr/bin/unzip', ['-Z1', file], { signal })
  const slides = listing.split('\n').filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0])
  const texts = []
  for (const [index, name] of slides.entries()) {
    const xml = await execute('/usr/bin/unzip', ['-p', file, name], { signal })
    const paragraphs = xml.split('</a:p>').map(part => [...part.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(match => decode(match[1])).join('')).filter(Boolean)
    texts.push(`## Slide ${index + 1}\n${paragraphs.join('\n')}`)
  }
  return texts.join('\n\n')
}

const READERS = {
  '.pdf': async (file, signal) => {
    const text = await execute(HELPER, ['pdf', file], { signal })
    if (!text.trim()) throw new Error('this PDF has no readable text')
    return text
  },
  '.xlsx': readXlsx,
  '.pptx': readPptx,
}
for (const extension of ['.docx', '.doc', '.rtf', '.odt']) READERS[extension] = (file, signal) => execute('/usr/bin/textutil', ['-convert', 'txt', '-stdout', file], { signal })

export const documentReader = file => READERS[path.extname(file).toLowerCase()]
