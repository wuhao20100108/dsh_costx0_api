// Focused test for the structured prompt preview: system sections classified,
// history vs current turn separated.
import { promptSegments } from '../segments.js'

const system = `You are an AI agent powered by DeepSeek Harness.

## Rules
- Always reply in Chinese.
- Never run destructive commands.

## Workflow
1. Read the task.
2. Use tools when needed.

## Tools
### read_file
{"name":"read_file","parameters":{"type":"object"}}

## Output format
Reply with plain text.

## Example
User: hi
Assistant: hello`

const segments = promptSegments({
  messages: [
    { role: 'system', content: system },
    { role: 'user', content: '第一轮问题' },
    { role: 'assistant', content: '第一轮回答' },
    { role: 'tool', content: [{ type: 'tool-result', output: '{"ok":true}' }] },
    { role: 'user', content: '第二轮问题' },
    { role: 'user', content: 'Time sampled while preparing turn 1, step 1: 2026-12-05T16:07:10+08:00[Asia/Shanghai]\nBrowser time zone for this request: Asia/Shanghai.\nElapsed since the preceding model-visible message: unavailable.' },
  ],
}, 1_000_000)

const kinds = segments.map(segment => segment.kind)
for (const expected of ['system', 'rules', 'flow', 'tools', 'format', 'example', 'user', 'assistant', 'tool-result']) {
  if (!kinds.includes(expected)) throw new Error(`missing segment kind ${expected}: ${kinds.join(',')}`)
}

const newest = segments.filter(segment => segment.newest === true)
if (newest.length !== 1) throw new Error(`expected exactly one newest segment, got ${newest.length}`)
if (!newest[0].text.includes('第二轮问题')) throw new Error('newest segment is not the current question')

const tail = kinds.slice(-4)
if (tail.join(',') !== 'user,assistant,tool-result,user') {
  throw new Error(`turn order looks wrong: ${tail.join(',')}; all: ${kinds.join(',')}`)
}

const tools = segments.find(segment => segment.kind === 'tools')
if (!tools || !tools.text.includes('read_file')) throw new Error('tool section not classified with schema text')
if (tools.newest === true) throw new Error('history sections must not be marked newest')

const labels = segments.filter(segment => segment.kind !== 'system').map(segment => segment.label)
if (labels.some(label => typeof label !== 'string' || label === '')) throw new Error('all segments need labels')

console.log('SEGMENTS OK: system sections classified, turns separated, newest marked')
