import { useMemo } from 'react'

// Правила клиента пишут в Obsidian. Здесь ровно то, что в них встречается: заголовки, абзацы, списки, таблицы, код, цитаты.
// HTML из файла не выполняется — он показывается текстом.
function inline(text) {
  const parts = []
  let rest = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  const pattern = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|<(https?:\/\/[^>\s]+)>/
  for (let match; (match = pattern.exec(rest)); rest = rest.slice(match.index + match[0].length)) {
    const [, code, bold, label, address, bare] = match
    const href = address ?? bare
    parts.push(rest.slice(0, match.index),
      code ? <code key={parts.length}>{code}</code> : bold ? <strong key={parts.length}>{inline(bold)}</strong> :
      /^https:\/\//.test(href) ? <a key={parts.length} href={href} target="_blank" rel="noreferrer">{label ?? bare}</a> : <span key={parts.length}>{label ?? bare}</span>)
  }
  return [...parts, rest]
}
const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
const item = /^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/

export function blocksOf(text) {
  const lines = text.replaceAll('\r\n', '\n').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n')
  const blocks = []
  for (let at = 0; at < lines.length;) {
    const line = lines[at]
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line)
    if (!line.trim() || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { at++; continue }
    if (/^\s*```/.test(line)) {
      const code = []
      for (at++; at < lines.length && !/^\s*```/.test(lines[at]); at++) code.push(lines[at])
      at++
      blocks.push({ kind: 'code', text: code.join('\n') })
    } else if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] })
      at++
    } else if (line.includes('|') && /^\s*\|?\s*:?-{2,}[-|:\s]*$/.test(lines[at + 1] ?? '')) {
      const rows = []
      for (at += 2; at < lines.length && lines[at].includes('|'); at++) rows.push(cells(lines[at]))
      blocks.push({ kind: 'table', head: cells(line), rows })
    } else if (item.test(line)) {
      const items = []
      for (; at < lines.length && lines[at].trim() && !/^#{1,6}\s/.test(lines[at]); at++) {
        const found = item.exec(lines[at])
        if (found) items.push({ depth: Math.min(3, Math.floor(found[1].replaceAll('\t', '  ').length / 2)), done: found[2], text: found[3] })
        else items.at(-1).text += ' ' + lines[at].trim()
      }
      blocks.push({ kind: 'list', ordered: /^\s*\d/.test(line), items })
    } else {
      const quote = /^\s*>/.test(line)
      const text = []
      for (; at < lines.length && lines[at].trim() && !/^#{1,6}\s|^\s*```/.test(lines[at]) && !item.test(lines[at]) && /^\s*>/.test(lines[at]) === quote; at++) text.push(lines[at].replace(/^\s*>\s?/, '').trim())
      blocks.push({ kind: quote ? 'quote' : 'text', text: text.join(' ') })
    }
  }
  return blocks
}

export function Markdown({ text }) {
  const blocks = useMemo(() => blocksOf(text), [text])
  return <div className="markdown">{blocks.map((block, index) => {
    if (block.kind === 'heading') { const Tag = 'h' + Math.min(6, block.level + 2); return <Tag key={index}>{inline(block.text)}</Tag> }
    if (block.kind === 'code') return <pre key={index}>{block.text}</pre>
    if (block.kind === 'quote') return <blockquote key={index}>{inline(block.text)}</blockquote>
    if (block.kind === 'table') return <div className="markdown-table" key={index} tabIndex={0} role="region" aria-label="Таблица"><table>
      <thead><tr>{block.head.map((cell, column) => <th key={column}>{inline(cell)}</th>)}</tr></thead>
      <tbody>{block.rows.map((row, line) => <tr key={line}>{block.head.map((_, column) => <td key={column}>{inline(row[column] ?? '')}</td>)}</tr>)}</tbody></table></div>
    if (block.kind === 'list') { const Tag = block.ordered ? 'ol' : 'ul'; return <Tag key={index}>{block.items.map((entry, line) =>
      <li key={line} style={entry.depth ? { marginLeft: entry.depth * 18 } : undefined}>{entry.done !== undefined && <span aria-label={entry.done.trim() ? 'сделано' : 'не сделано'}>{entry.done.trim() ? '☑ ' : '☐ '}</span>}{inline(entry.text)}</li>)}</Tag> }
    return <p key={index}>{inline(block.text)}</p>
  })}</div>
}
