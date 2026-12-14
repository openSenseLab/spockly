/**
 * The little Markdown of text cells: headings (#, ##, ###), **bold**, *italic*, lists (- …),
 * links [text](https://…) and paragraphs. Everything is escaped first, so students' text can
 * never become HTML of its own.
 */
const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const inline = (text: string) =>
  escape(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')

export function renderMarkdown(markdown: string): string {
  const html: string[] = []
  let list: string[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) html.push(`<p>${paragraph.map(inline).join('<br>')}</p>`)
    if (list.length) html.push(`<ul>${list.map((item) => `<li>${inline(item)}</li>`).join('')}</ul>`)
    paragraph = []
    list = []
  }
  for (const line of markdown.split(/\r?\n/)) {
    const heading = line.match(/^(#{1,3})\s+(.*)$/)
    const item = line.match(/^\s*[-*]\s+(.*)$/)
    if (heading) {
      flush()
      const level = heading[1].length + 1
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
    } else if (item) {
      if (paragraph.length) flush()
      list.push(item[1])
    } else if (!line.trim()) flush()
    else {
      if (list.length) flush()
      paragraph.push(line)
    }
  }
  flush()
  return html.join('\n')
}
