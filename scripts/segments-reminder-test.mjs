import { promptSegments, stripRuntimeScaffold, summarizePrompt } from '../segments.js'
const options = {
  messages: [
    { role: 'system', content: 'You are a helpful agent.\\n\\n## Tools\\n### read_file\\nReads a file.\\n\\n## Rules\\n- Never lie.' },
    { role: 'user', content: '首轮问题' },
    { role: 'assistant', content: '回答' },
    { role: 'user', content: 'Time sampled while preparing turn 9, step 1: 2026-12-05T16:28:45+08:00[Asia/Shanghai]\\nBrowser time zone for this request: Asia/Shanghai.\\nElapsed since the preceding model-visible message: 9m 49s.' },
    { role: 'user', content: '<system-reminder>\\nA skill is a reusable set of task-specific instructions.\\n</system-reminder>' },
  ],
}
const segments = promptSegments(options)
const newest = segments.filter(s => s.newest === true)
if (newest.length !== 1) throw new Error('newest count ' + newest.length)
if (newest[0].kind !== 'user' || newest[0].text !== '首轮问题') throw new Error('newest wrong: ' + JSON.stringify(newest[0]))
if (segments.some(s => s.text.includes('system-reminder') || s.text.includes('Time sampled'))) throw new Error('scaffolding leaked')
if (stripRuntimeScaffold('<system-reminder>x</system-reminder>') !== '') throw new Error('reminder not stripped')
console.log('SEGMENTS OK: system reminder and runtime metadata are filtered; newest is the real user message')
