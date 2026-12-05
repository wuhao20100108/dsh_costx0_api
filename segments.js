/**
 * Structured prompt preview for the human answer desk: the system prompt is
 * split into classified sections, conversation turns become segments, and the
 * newest message is flagged so history and the current question are visually
 * separated.
 */

export function textOfContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const pieces = []
  for (const part of content) {
    if (part === null || typeof part !== 'object') continue
    if (part.type === 'text' && typeof part.text === 'string') pieces.push(part.text)
    else if (part.type === 'tool-result' && typeof part.output === 'string') pieces.push(part.output)
  }
  return pieces.join('\n')
}

/**
 * Build the human-readable prompt preview for one request. The real request
 * carries the whole system prompt and tool list; we show the recent turns so a
 * person can still tell what is being asked without reading 60K characters.
 */
export function summarizePrompt(options, maxPromptChars = 24_000) {
  const messages = Array.isArray(options.messages) ? options.messages : []
  const lines = []
  for (const message of messages.slice(-8)) {
    const text = textOfContent(message?.content).trim()
    if (text === '') continue
    lines.push(`【${message.role ?? 'user'}】${text}`)
  }
  const joined = lines.join('\n\n').trim()
  return joined.length > maxPromptChars ? `${joined.slice(0, maxPromptChars)}\n…（已截断）` : joined
}

/** Human-readable labels for the structured prompt segments. */
const SEGMENT_LABELS = {
  system: '系统指令',
  tools: '工具定义',
  rules: '规则约束',
  flow: '工作流程',
  format: '输出格式',
  example: '示例',
  user: '用户消息',
  assistant: '助手消息',
  'tool-result': '工具结果',
}

/** Rough section classifier for markdown headings inside the system prompt. */
function classifyHeading(heading) {
  const text = String(heading).toLowerCase()
  if (/tool|工具|函数|function|schema|参数/.test(text)) return 'tools'
  if (/must|never|rule|规则|约束|禁止|不要|必须|规范/.test(text)) return 'rules'
  if (/workflow|flow|工作流|流程|step|步骤|loop|循环/.test(text)) return 'flow'
  if (/format|输出|格式|response|reply|回答|要求/.test(text)) return 'format'
  if (/example|示例|例子|样例/.test(text)) return 'example'
  return 'system'
}

/** Split the system prompt at markdown headings so sessions can be read. */
function splitSystemSections(text) {
  const sections = [{ kind: 'system', text: '' }]
  for (const line of text.split('\n')) {
    const heading = /^#{1,4}\s+(.+?)\s*$/.exec(line)
    if (heading !== null) {
      const parent = sections[sections.length - 1]?.kind ?? 'system'
      const kind = classifyHeading(heading[1])
      // Unclassified sub-headings inherit the enclosing section (tool bodies
      // live under `### name` headings and would otherwise become 系统指令).
      sections.push({ kind: kind === 'system' && parent !== 'system' ? parent : kind, text: '' })
      continue
    }
    const last = sections[sections.length - 1]
    last.text += `${last.text === '' ? '' : '\n'}${line}`
  }
  return sections.filter(section => section.text.trim() !== '')
}

/** Runtime metadata the harness appends as user-role messages; not content. */
const RUNTIME_SCAFFOLD_PREFIXES = [
  'Time sampled while preparing',
  'Browser time zone for this request',
  'Elapsed since the preceding model-visible message',
  'Elapsed since the preceding user message',
]

/** Harness-injected <system-reminder> blocks (skill catalogs, guidance). */
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/giu

/** Remove per-turn runtime scaffolding lines (time samples, timezone notes). */
export function stripRuntimeScaffold(text) {
  const withoutReminders = String(text ?? '').replace(SYSTEM_REMINDER, '')
  const lines = withoutReminders.split('\n')
  const kept = lines.filter(line => {
    const trimmed = line.trim()
    return !RUNTIME_SCAFFOLD_PREFIXES.some(prefix => trimmed.startsWith(prefix))
  })
  return kept.join('\n').trim()
}

/**
 * Structured preview of one request: system prompt split into sections, then
 * the conversation turns. `newest` marks the message that carries the current
 * question so the desk can separate it from history.
 */
export function promptSegments(options, maxPromptChars = 24_000) {
  const messages = Array.isArray(options.messages) ? options.messages : []
  const segments = []
  let budget = maxPromptChars
  const take = text => {
    if (budget <= 0) return ''
    const slice = text.length > budget ? text.slice(0, budget) : text
    budget -= slice.length
    return slice
  }
  const cleaned = messages.map(message => stripRuntimeScaffold(textOfContent(message?.content).trim()))
  // The newest real message carries the question; runtime scaffolding and
  // harness reminders never do. Prefer the latest user message, falling back
  // to the latest non-empty message (e.g. a tool result in an agent loop).
  let lastReal = -1
  for (let index = cleaned.length - 1; index >= 0; index -= 1) {
    if (cleaned[index] !== '' && messages[index]?.role === 'user') { lastReal = index; break }
  }
  if (lastReal < 0) {
    for (let index = cleaned.length - 1; index >= 0; index -= 1) {
      if (cleaned[index] !== '') { lastReal = index; break }
    }
  }
  messages.forEach((message, index) => {
    const role = message?.role ?? 'user'
    const text = cleaned[index]
    if (text === '') return
    const newest = index === lastReal
    if (role === 'system') {
      for (const section of splitSystemSections(text)) {
        const chunk = take(section.text.trim())
        if (chunk !== '') segments.push({ kind: section.kind, label: SEGMENT_LABELS[section.kind], text: chunk, newest })
      }
      return
    }
    const kind = role === 'assistant' ? 'assistant' : role === 'tool' || role === 'tool-result' ? 'tool-result' : 'user'
    segments.push({ kind, label: SEGMENT_LABELS[kind], text: take(text), newest })
  })
  return segments
}
