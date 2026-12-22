function renderInlineMarkdown(text: string): JSX.Element[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).filter(Boolean).map((part, index) => {
    if (part.startsWith('`') && part.endsWith('`')) return <code key={`${part}:${index}`}>{part.slice(1, -1)}</code>
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={`${part}:${index}`}>{part.slice(2, -2)}</strong>
    return <span key={`${part}:${index}`}>{part}</span>
  })
}

export function ConversationRichText({ text }: { text: string }): JSX.Element {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: JSX.Element[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]?.trimEnd() ?? ''
    if (!line.trim()) {
      index += 1
      continue
    }

    const heading = line.match(/^#{1,3}\s+(.+)$/)
    if (heading) {
      blocks.push(<h4 key={`heading:${index}`}>{renderInlineMarkdown(heading[1])}</h4>)
      index += 1
      continue
    }

    const unordered = line.match(/^\s*[-*•]\s+(.+)$/)
    if (unordered) {
      const items: string[] = []
      while (index < lines.length) {
        const match = lines[index]?.match(/^\s*[-*•]\s+(.+)$/)
        if (!match) break
        items.push(match[1])
        index += 1
      }
      blocks.push(<ul key={`unordered:${index}`}>{items.map((item, itemIndex) => <li key={`${item}:${itemIndex}`}>{renderInlineMarkdown(item)}</li>)}</ul>)
      continue
    }

    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/)
    if (ordered) {
      const items: string[] = []
      while (index < lines.length) {
        const match = lines[index]?.match(/^\s*\d+[.)]\s+(.+)$/)
        if (!match) break
        items.push(match[1])
        index += 1
      }
      blocks.push(<ol key={`ordered:${index}`}>{items.map((item, itemIndex) => <li key={`${item}:${itemIndex}`}>{renderInlineMarkdown(item)}</li>)}</ol>)
      continue
    }

    const paragraph: string[] = []
    while (index < lines.length && lines[index]?.trim() && !/^\s*[-*•]\s+/.test(lines[index] ?? '') && !/^\s*\d+[.)]\s+/.test(lines[index] ?? '') && !/^#{1,3}\s+/.test(lines[index] ?? '')) {
      paragraph.push(lines[index] ?? '')
      index += 1
    }
    blocks.push(<p key={`paragraph:${index}`}>{renderInlineMarkdown(paragraph.join('\n'))}</p>)
  }

  return <div className="codex-conversation-rich-text">{blocks}</div>
}
