/**
 * Offline smoke test for the host half. Runs the plugin against a stubbed
 * Cordis context, a temporary DSH_HOME, and a real local HTTP server for the
 * JSON API. Not shipped in the bundle (not in package.json `files`).
 */
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'costx0-'))
process.env.DSH_HOME = tmpHome
// Fast heartbeat so the keep-alive path is observable in this test.
process.env.DSH_COSTX0_API_HEARTBEAT_MS = '60'

const mod = await import(pathToFileURL(path.join(import.meta.dirname, '..', 'index.js')).href)
const assert = (condition, message) => { if (!condition) throw new Error(`ASSERT: ${message}`) }

let adapter
let apiHandler
let replaced = 0
const ctx = {
  logger: { info() {}, warn() {}, error() {} },
  get(service) {
    if (service === 'agents') return { get: id => ({ id }) }
    if (service === 'subagents') {
      return { namesOf: agent => ({ self: agent.id === 's-main' ? 'lead' : 'lead/helper' }) }
    }
    return undefined
  },
  llm: {
    registerAdapter(providers, candidate) {
      assert(JSON.stringify(providers) === JSON.stringify(['dsh-costx0-human']), 'provider route')
      adapter = candidate
      return { replace() { replaced += 1 }, dispose() {} }
    },
  },
  inject(services, callback) {
    assert(services.includes('webServer'), 'webServer injected')
    callback({
      webServer: { register(route) { apiHandler = route.handler } },
      logger: ctx.logger,
      effect(run) { return run() },
    })
  },
}

mod.apply(ctx, {})
assert(adapter !== undefined, 'adapter registered')
assert(apiHandler !== undefined, 'API handler registered')

// 1. No name yet: the provider advertises no model.
assert((await adapter.listModels('dsh-costx0-human')).length === 0, 'hidden before name')
assert(adapter.providerInfo('dsh-costx0-human').id === 'dsh-costx0-human', 'providerInfo id')

// 2. The settings API persists the name and refreshes routes.
const server = http.createServer((req, res) => void apiHandler(req, res))
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const call = async (method, route, body) => {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

let saved = await call('POST', '/profile', { userName: '  小 王  ' })
assert(saved.status === 200 && saved.body.userName === '小 王', `name sanitized: ${JSON.stringify(saved.body)}`)
assert(saved.body.modelName === '小 王_AI(humAn beIng)', 'model name shape')
assert(replaced === 1, 'catalog refreshed after save')

const profile = await call('GET', '/profile')
assert(profile.body.configured === true, 'profile configured')

const models = await adapter.listModels('dsh-costx0-human')
assert(models.length === 1 && models[0].name === '小 王_AI(humAn beIng)', 'model advertised after save')

const resolved = await adapter.resolveModel('dsh-costx0-human', 'human')
assert(resolved.reasoning.efforts.length === 3, 'three efforts')
assert(resolved.reasoning.efforts.map(effort => effort.name).join('/') === '摸鱼/认真/深思', 'effort names')
assert(resolved.reasoning.defaultEffort === 'balanced', 'default effort')

const empty = await call('POST', '/profile', { userName: '' })
assert(empty.status === 400, 'empty name rejected')

// 3. A pending human request appears in the inbox and its answer streams back.
const options = {
  provider: 'dsh-costx0-human',
  model: 'human',
  sessionId: 's-main',
  reasoningEffort: 'deep',
  messages: [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user', content: [{ type: 'text', text: '帮我写一句欢迎语' }] },
  ],
  tools: [{ name: 'read_file', description: 'Read a file', parameters: { type: 'object' } }],
  signal: new AbortController().signal,
}

// Mirror the runtime dispatch shape exactly: `prepareCall` → `stream`.
assert(typeof adapter.prepareCall === 'function', 'adapter exposes prepareCall (runtime entry point)')
const prepared = await adapter.prepareCall('dsh-costx0-human', 'human')
assert(prepared.model?.id === 'human', 'prepareCall binds model info')
assert(prepared.model?.name === '小 王_AI(humAn beIng)', 'prepareCall model name')
assert(typeof prepared.stream === 'function', 'prepareCall returns a stream entry point')

const chunks = []
let started = false
const turn = (async () => {
  for await (const chunk of prepared.stream(options)) chunks.push(chunk)
})()
// Let the request reach the inbox.
await new Promise(resolve => setTimeout(resolve, 100))
const inbox = await call('GET', '/inbox')
assert(inbox.body.items.length === 1, 'one pending request')
const task = inbox.body.items[0]
assert(task.effort === 'deep' && task.effortName === '深思', 'effort carried into inbox')
assert(task.purpose === 'turn' && task.purposeName === '对话', 'purpose label carried into inbox')
assert(task.sessionId === 's-main', 'session id carried into inbox')
assert(task.step === 1, 'first turn is step 1')
assert(task.sessionLabel === 'lead' && task.isSubagent === false, 'root session is not a subagent')
assert(task.hiddenMessages === 0, 'short history hides no messages')
assert(task.tools.includes('read_file'), 'tools listed')
assert(task.prompt.includes('帮我写一句欢迎语'), 'prompt preview')
assert(task.prompt.includes('You are a helpful assistant.'), 'system prompt preview')

// Structured preview: system sections + turns, with the newest turn marked.
assert(Array.isArray(task.segments) && task.segments.length >= 2, 'structured segments included')
const segmentKinds = task.segments.map(segment => segment.kind)
assert(segmentKinds.includes('system'), 'system segment present')
assert(segmentKinds.includes('user'), 'user segment present')
assert(task.segments.filter(segment => segment.newest === true).length === 1, 'exactly one current-turn segment')
assert(task.segments[task.segments.length - 1].newest === true, 'newest message marked')
assert(task.segments[task.segments.length - 1].text.includes('帮我写一句欢迎语'), 'newest segment carries the question')

const answer = '欢迎语：今天也要好好写代码呀。\n第二行。'
const submitted = await call('POST', '/answer', { id: task.id, text: answer })
assert(submitted.status === 200, 'answer accepted')
await turn
started = true
assert(started, 'stream finished')

const kinds = chunks.map(chunk => chunk.type)
const firstContent = chunks.find(chunk => chunk.type === 'block-start' || chunk.type === 'text-delta')
assert(firstContent !== undefined, 'stream starts producing text content')
assert(firstContent.type === 'text-delta' || firstContent.blockType === 'text', 'text content type')
assert(kinds.includes('text-delta') && kinds.includes('block-end'), 'text deltas + block end')
assert(kinds.indexOf('usage') < kinds.indexOf('finish'), 'usage before finish')
assert(fs.existsSync(path.join(tmpHome, 'dsh_costx0_api', 'pending.json')), 'inbox snapshot persisted')

const joined = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
assert(joined === answer, 'answer reassembled from deltas')
const closed = chunks.find(chunk => chunk.type === 'block-end').block
assert(closed.type === 'text' && closed.text === answer, 'block-end carries full text')
assert(chunks.at(-1).reason.kind === 'stop', 'finish stop')
assert((await call('GET', '/inbox')).body.items.length === 0, 'inbox drained')

// 3b. Auxiliary session-title requests are answered locally, not queued.
assert(typeof adapter.prepareCall === 'function', 'prepareCall exists for title requests')
const titlePrepared = await adapter.prepareCall('dsh-costx0-human', 'human')
const titleChunks = []
for await (const chunk of titlePrepared.stream({
  provider: 'dsh-costx0-human',
  model: 'human',
  purpose: 'session-title',
  messages: [{
    role: 'user',
    content: [{
      type: 'text',
      text: 'Generate the session title from this JSON array of human messages:\n[{"seq":22,"text":"这个是问题"}]',
    }],
  }],
  signal: new AbortController().signal,
})) titleChunks.push(chunk)
assert((await call('GET', '/inbox')).body.items.length === 0, 'title request does not queue a human question')
const titleText = titleChunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
assert(titleText === '这个是问题', `title derived from the human message, got: ${titleText}`)
assert(titleChunks.at(-1).reason.kind === 'stop', 'title finish stop')
assert(titleChunks.some(chunk => chunk.type === 'usage'), 'title usage emitted')

// 3d. A subagent request carries its session path so the desk can label it.
const childOptions = {
  ...options,
  sessionId: 's-child',
  messages: [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user', content: [{ type: 'text', text: '子代理的问题' }] },
  ],
}
const childChunks = []
const childTurn = (async () => {
  for await (const chunk of adapter.stream(childOptions)) childChunks.push(chunk)
})()
await new Promise(resolve => setTimeout(resolve, 100))
const childInbox = await call('GET', '/inbox')
assert(childInbox.body.items.length === 1, 'subagent request queued')
assert(childInbox.body.items[0].sessionLabel === 'lead/helper', 'subagent path labelled')
assert(childInbox.body.items[0].isSubagent === true, 'subagent flag set')
const childAnswer = await call('POST', '/answer', { id: childInbox.body.items[0].id, text: '子代理答案' })
assert(childAnswer.status === 200, 'subagent answer accepted')
await childTurn
assert(childChunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('') === '子代理答案', 'subagent answer streams back')

// 3e. Compaction is refused up front: history must not be rewritten by a fake summary.
const compactionChunks = []
for await (const chunk of adapter.stream({ ...options, purpose: 'compaction' })) compactionChunks.push(chunk)
assert((await call('GET', '/inbox')).body.items.length === 0, 'compaction never queues a human question')
const compactionFinish = compactionChunks.at(-1)
assert(compactionFinish.type === 'finish' && compactionFinish.reason.kind === 'error', 'compaction finishes with an error')
assert(compactionFinish.reason.failure.code === 'COMPACTION_REFUSED', 'compaction failure code')

// 3f. A subagent tool in the request exposes a dispatch form; answering with
// `tool` streams a real tool call instead of text.
const subagentOptions = {
  ...options,
  messages: [
    { role: 'system', content: 'You are a helpful assistant.' },
    { role: 'user', content: [{ type: 'text', text: '帮我派个子代理' }] },
  ],
  tools: [
    { name: 'read_file', description: 'Read a file', parameters: { type: 'object' } },
    {
      name: 'bash',
      description: 'Run a shell command',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'shell command' },
          timeout_ms: { type: 'number' },
        },
        required: ['command'],
      },
    },
    {
      name: 'subagent',
      description: 'Start a subagent',
      parameters: {
        type: 'object',
        properties: {
          description: { type: 'string', description: 'short description' },
          prompt: { type: 'string', description: 'task prompt' },
          provider: { type: 'string' },
          model: { type: 'string' },
        },
        required: ['description', 'prompt'],
      },
    },
  ],
}
const dispatchChunks = []
const dispatchTurn = (async () => {
  for await (const chunk of adapter.stream(subagentOptions)) dispatchChunks.push(chunk)
})()
await new Promise(resolve => setTimeout(resolve, 100))
const dispatchInbox = await call('GET', '/inbox')
assert(dispatchInbox.body.items.length === 1, 'subagent request queued')
const dispatchItem = dispatchInbox.body.items[0]
assert(dispatchItem.subagentTools.length === 1 && dispatchItem.subagentTools[0].name === 'subagent', 'subagent tool schema exposed')
assert(Array.isArray(dispatchItem.toolSchemas) && dispatchItem.toolSchemas.some(tool => tool.name === 'bash'), 'all tool schemas exposed')
const bashTool = dispatchItem.toolSchemas.find(tool => tool.name === 'bash')
assert(bashTool.parameters.properties.command.type === 'string', 'bash schema kept')
const dispatched = await call('POST', '/answer', {
  id: dispatchItem.id,
  tool: { name: 'subagent', arguments: { description: '调研 dsh', prompt: '请调研 dsh_costx0_api', provider: 'dsh-costx0-human', model: 'human' } },
})
assert(dispatched.status === 200 && dispatched.body.tool === 'subagent', 'tool answer accepted')
await dispatchTurn
const openIndex = dispatchChunks.findIndex(chunk => chunk.type === 'block-start' && chunk.blockType === 'tool-call')
assert(openIndex >= 0, 'tool call opens')
const callDelta = dispatchChunks[openIndex + 1]
assert(callDelta.type === 'tool-call-delta' && callDelta.name === 'subagent', 'tool call delta')
const callBlock = dispatchChunks[openIndex + 2].block
assert(callBlock.type === 'tool-call' && JSON.parse(callBlock.arguments).model === 'human', 'tool call carries arguments')
assert(dispatchChunks.at(-1).reason.kind === 'tool-calls', 'finish tool-calls')
assert((await call('GET', '/inbox')).body.items.length === 0, 'dispatch turn drained')

// 3g. Answering with a non-subagent tool (bash) also streams a real tool call.
const bashChunks = []
const bashTurn = (async () => {
  for await (const chunk of adapter.stream(subagentOptions)) bashChunks.push(chunk)
})()
await new Promise(resolve => setTimeout(resolve, 100))
const bashInbox = await call('GET', '/inbox')
assert(bashInbox.body.items.length === 1, 'bash turn queued')
const bashItem = bashInbox.body.items[0]
const bashAnswer = await call('POST', '/answer', { id: bashItem.id, tool: { name: 'bash', arguments: { command: 'ls -la', timeout_ms: 5000 } } })
assert(bashAnswer.status === 200 && bashAnswer.body.tool === 'bash', 'bash tool answer accepted')
await bashTurn
const bashCall = bashChunks.find(chunk => chunk.type === 'block-end' && chunk.block?.type === 'tool-call')
assert(bashCall !== undefined && bashCall.block.name === 'bash', 'bash tool call emitted')
const bashArgs = JSON.parse(bashCall.block.arguments)
assert(bashArgs.command === 'ls -la' && bashArgs.timeout_ms === 5000, 'bash args carried')
assert(bashChunks.at(-1).reason.kind === 'tool-calls', 'bash finish tool-calls')
const disallowed = await call('POST', '/answer', { id: 'x', tool: { name: 'nope', arguments: {} } })
assert(disallowed.status === 404 || disallowed.status === 400, 'unknown tool rejected')

// 4. Aborting the caller finishes as aborted instead of hanging.
const controller = new AbortController()
const abortTurn = (async () => {
  const local = []
  try {
    for await (const chunk of adapter.stream({ ...options, messages: [{ role: 'user', content: 'hi' }], signal: controller.signal })) local.push(chunk)
  } catch (error) {
    throw new Error(`aborted stream threw: ${error?.message ?? error}`)
  }
  return local
})()
await new Promise(resolve => setTimeout(resolve, 100))
controller.abort()
const aborted = await abortTurn
assert(aborted.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'aborted'), 'aborted finish')
assert((await call('GET', '/inbox')).body.items.length === 0, 'aborted request removed from inbox')

// 4b. "Skip" from the inbox ends the pending turn as aborted.
const skipController = new AbortController()
const skipTurn = (async () => {
  const local = []
  for await (const chunk of adapter.stream({ ...options, messages: [{ role: 'user', content: 'skip me' }], signal: skipController.signal })) local.push(chunk)
  return local
})()
let pendingItem
for (let attempt = 0; attempt < 40 && pendingItem === undefined; attempt += 1) {
  const items = (await call('GET', '/inbox')).body.items
  if (items.length > 0) pendingItem = items[0]
  else await new Promise(resolve => setTimeout(resolve, 25))
}
assert(pendingItem !== undefined, 'inbox shows the pending request')
const skipped = await call('POST', '/answer', { id: pendingItem.id, cancel: true })
assert(skipped.status === 200 && skipped.body.cancelled === true, 'cancel accepted')
const skippedChunks = await skipTurn
assert(skippedChunks.some(chunk => chunk.type === 'finish' && chunk.reason.kind === 'aborted'), 'cancelled finish aborted')
assert((await call('GET', '/inbox')).body.items.length === 0, 'cancelled request removed from inbox')

// 4c. While nobody answers, empty heartbeat deltas keep the stream busy.
const heartbeatController = new AbortController()
const heartbeatChunks = []
const heartbeatTurn = (async () => {
  for await (const chunk of adapter.stream({ ...options, messages: [{ role: 'user', content: 'beat' }], signal: heartbeatController.signal })) {
    heartbeatChunks.push(chunk)
    if (heartbeatChunks.length >= 2) break
  }
})()
await Promise.race([
  heartbeatTurn,
  new Promise((_, reject) => setTimeout(() => reject(new Error('no heartbeat within 1s')), 1000)),
])
assert(heartbeatChunks.some(chunk => chunk.type === 'text-delta' && chunk.text === ''), 'empty heartbeat delta while waiting')
heartbeatController.abort()
await heartbeatTurn.catch(() => {})

// 5. Unknown routes and expired answers fail loudly.
assert((await call('GET', '/nope')).status === 404, 'unknown route')
assert((await call('POST', '/answer', { id: 'missing', text: 'x' })).status === 404, 'expired answer')

server.close()
fs.rmSync(tmpHome, { recursive: true, force: true })
console.log('SMOKE OK: all host-half assertions passed')
