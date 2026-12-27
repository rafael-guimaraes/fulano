const escapeHtml = text =>
  text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function inline(text) {
  const slots = []
  const keep = html => `\u0000${slots.push(html) - 1}\u0000`
  let result = escapeHtml(text.replaceAll('\u0000', ''))
    .replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => keep(`<a href="${url}" target="_blank" rel="noreferrer">${label}</a>`))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  while (/\u0000\d+\u0000/.test(result)) result = result.replace(/\u0000(\d+)\u0000/g, (_, index) => slots[index])
  return result
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
const isBlockStart = line => /^(```|#{1,6}\s|\s*[-*+]\s|\s*\d+[.)]\s|>|\|)/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)

export function renderMarkdown(source) {
  const lines = source.split('\n')
  const html = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    if (line.trimStart().startsWith('```')) {
      const language = line.trim().slice(3).trim()
      const code = []
      i++
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) code.push(lines[i++])
      i++
      html.push(`<div class="code"><div class="code-head"><span>${escapeHtml(language)}</span><button type="button" data-copy>Copiar</button></div><pre><code>${escapeHtml(code.join('\n'))}</code></pre></div>`)
      continue
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = Math.min(heading[1].length + 1, 5)
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
      i++
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { html.push('<hr>'); i++; continue }
    if (line.startsWith('|') && /^\|?[\s:|-]+$/.test(lines[i + 1] || '') && lines[i + 1].includes('-')) {
      const head = cells(line)
      const rows = []
      i += 2
      while (i < lines.length && lines[i].startsWith('|')) rows.push(cells(lines[i++]))
      html.push(`<div class="table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (line.startsWith('>')) {
      const quote = []
      while (i < lines.length && lines[i].startsWith('>')) quote.push(lines[i++].replace(/^>\s?/, ''))
      html.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`)
      continue
    }
    const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
    if (item) {
      const tag = /\d/.test(item[2]) ? 'ol' : 'ul'
      const start = tag === 'ol' ? ` start="${parseInt(item[2], 10)}"` : ''
      const items = []
      while (i < lines.length) {
        const next = lines[i].match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/)
        if (!next) break
        const depth = Math.min(Math.floor(next[1].length / 2), 4)
        if (!depth && (/\d/.test(next[2]) ? 'ol' : 'ul') !== tag) break
        items.push(`<li class="depth-${depth}">${inline(next[3])}</li>`)
        i++
      }
      html.push(`<${tag}${start}>${items.join('')}</${tag}>`)
      continue
    }
    const paragraph = [lines[i++]]
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) paragraph.push(lines[i++])
    html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`)
  }
  return html.join('')
}
