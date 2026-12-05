/**
 * dsh_costx0_api — host half.
 *
 * Registers a fake "model" provider whose generations are answered by the human
 * sitting at this machine. The adapter implements the harness' structural
 * `LlmAdapter` contract by hand (no DSH imports): `providerInfo`, `listModels`,
 * `resolveModel`, `stream`.
 *
 * Browser half (./client.js) contributes:
 *   - a first-run `settings.onboarding` step that jumps into our Settings page;
 *   - a `settings.section` page to edit the user's name and answer pending
 *     requests (the "inbox").
 *
 * Provider/model naming: the model advertises itself as
 * `<userName>_AI(humAn beIng)`; with no name configured the provider advertises
 * zero models, so it stays out of the model selector until the user confirms a
 * name.
 *
 * Persistence: plain JSON under `$DSH_HOME` (or `~/.dsh`), same resolution the
 * harness home-paths helper uses.
 *
 * @module dsh_costx0_api
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { promptSegments, stripRuntimeScaffold, summarizePrompt, textOfContent } from './segments.js'

export const name = 'dsh_costx0_api'
export const inject = ['llm']

/** Stable provider route; the catalog groups by it. */
const PROVIDER = 'dsh-costx0-human'
/** Stable model id; the display name is dynamic. */
const MODEL_ID = 'human'
const MODEL_SUFFIX = '_AI(humAn beIng)'
const API_PREFIX = '/api/dsh-costx0-api'
const DATA_DIR = 'dsh_costx0_api'
const MAX_NAME_LENGTH = 24
const MAX_PROMPT_CHARS = 12_000
const REFUSAL_TEXT = '抱歉，这个问题我选择拒绝回答。'

/** While the human thinks, emit an empty delta this often to keep the
 * harness stream watchdog from timing the turn out. */
const HEARTBEAT_MS = Number(process.env.DSH_COSTX0_API_HEARTBEAT_MS ?? '') > 0
  ? Number(process.env.DSH_COSTX0_API_HEARTBEAT_MS)
  : 20_000

/**
 * Reasoning levels exposed to the composer. Each id is sent back on the request
 * as `reasoningEffort`; the answer UI only records it, the human decides what
 * it means for them.
 */
const EFFORTS = [
  { id: 'light', name: '摸鱼', description: '意思一下，能一句说完就一句' },
  { id: 'balanced', name: '认真', description: '正常作答，该展开就展开' },
  { id: 'deep', name: '深思', description: '多掰扯几层，允许写长一点' },
]
const DEFAULT_EFFORT = 'balanced'

/** Same resolution as the harness home-paths helper: `$DSH_HOME` else `~/.dsh`. */
function resolveDshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return path.join(os.homedir(), '.dsh')
}

/** `<name>_AI(humAn beIng)`, with a neutral fallback before a name is set. */
function displayModelName(userName) {
  return userName === '' ? 'dsh_costx0_api' : `${userName}${MODEL_SUFFIX}`
}

/** Strip control characters and collapse whitespace in a user-entered name. */
function sanitizeName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
}

/** Plugin-owned durable state: only the display name for now. */
class SettingsStore {
  constructor() {
    this.file = path.join(resolveDshHome(), DATA_DIR, 'settings.json')
    this.dir = path.dirname(this.file)
    this.value = { userName: '', updatedAt: null }
    this.lastError = ''
    this.load()
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.value = {
          userName: typeof parsed.userName === 'string' ? sanitizeName(parsed.userName) : '',
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
        }
      }
    } catch {
      // Absent on a fresh install is normal; a broken file just keeps defaults.
      // The next save rewrites the file atomically.
      this.lastError = ''
    }
  }

  setUserName(raw) {
    const userName = sanitizeName(raw)
    if (userName === '') throw Object.assign(new Error('请先填写你的名字'), { status: 400 })
    this.value = { userName, updatedAt: new Date().toISOString() }
    this.save()
    return this.value
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const tmp = `${this.file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, `${JSON.stringify(this.value, null, 2)}\n`, { mode: 0o600 })
      fs.renameSync(tmp, this.file)
      this.lastError = ''
    } catch (error) {
      this.lastError = String(error?.message ?? error)
      throw Object.assign(new Error(`名字已生效，但写入本地文件失败：${this.lastError}`), { status: 500 })
    }
  }
}

/** Flatten one message's content to plain text (string or part array). */
/** Tool names the caller offered, so the human knows a JSON call is expected. */
function toolNamesOf(options) {
  if (!Array.isArray(options.tools)) return []
  return options.tools
    .map(tool => tool?.name ?? tool?.function?.name)
    .filter(toolName => typeof toolName === 'string' && toolName !== '')
}

/**
 * Subagent tools carry a schema the desk can render as a dispatch form:
 * description / prompt / name / optional provider / model / reasoning effort.
 */
/**
 * Every tool the request exposes, so the desk can offer a generic tool-call
 * form. Parameters travel as JSON Schema (or a flat field map) and are large,
 * so keep only schemas whose serialized form stays under a sane size.
 */
function toolSchemasOf(options) {
  if (!Array.isArray(options.tools)) return []
  return options.tools
    .filter(tool => typeof tool?.name === 'string' && tool.name !== '')
    .map(tool => {
      const parameters = tool.parameters ?? {}
      let serialized = ''
      try {
        serialized = JSON.stringify(parameters)
      } catch {
        serialized = ''
      }
      const usable = serialized !== '' && serialized.length <= 20_000
      return {
        name: tool.name,
        description: typeof tool.description === 'string' ? tool.description : '',
        parameters: usable ? parameters : {},
        schemaOmitted: !usable,
      }
    })
}

function subagentToolsOf(options) {
  if (!Array.isArray(options.tools)) return []
  return options.tools
    .filter(tool => typeof tool?.name === 'string' && /^subagent/i.test(tool.name))
    .map(tool => ({ name: tool.name, parameters: tool.parameters ?? {} }))
}

function effortOf(options) {
  const requested = options.reasoningEffort ?? options.effort
  return EFFORTS.some(effort => effort.id === requested) ? requested : DEFAULT_EFFORT
}

function purposeLabel(purpose) {
  switch (purpose) {
    case 'turn':
    case undefined:
      return '对话'
    case 'compaction':
      return '上下文压缩'
    case 'auto-review':
      return '自动审查'
    case 'session-title':
      return '会话命名'
    default:
      return String(purpose)
  }
}

function effortLabel(id) {
  return EFFORTS.find(effort => effort.id === id)?.name ?? id
}

function sleep(ms) {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}

/** Rough token estimate: the human lane has no tokenizer worth pretending to have. */
function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text ?? '').length / 4))
}

/** Split an answer into typewriter-sized deltas. */
function splitAnswer(text, size = 26) {
  const pieces = []
  const value = String(text ?? '')
  for (let index = 0; index < value.length; index += size) pieces.push(value.slice(index, index + size))
  return pieces
}

/**
 * The adapter. Structural: the harness wraps plain objects, no base class import
 * is required.
 */
function createAdapter({ store, pending, persistQueue, logger }) {
  // Per-session turn counter, so the inbox can say which step of the
  // conversation a request belongs to (step 1 is the first user message).
  const sessionSteps = new Map()
  function stepFor(sessionId, purpose) {
    if (!sessionId) return 0
    if (purpose === 'turn') {
      const next = (sessionSteps.get(sessionId) ?? 0) + 1
      sessionSteps.set(sessionId, next)
      return next
    }
    return sessionSteps.get(sessionId) ?? 0
  }

  return {
    providerInfo(provider) {
      return { id: provider, name: 'dsh_costx0_api' }
    },

    /** The human lane has no transient remote faults; do not auto-retry turns. */
    providerRetryPolicy() {
      return {
        mode: 'normal',
        maxRetries: 0,
        retryableCodes: ['TRANSPORT'],
        initialDelayMs: 500,
        maxDelayMs: 2000,
        jitterRatio: 0.1,
      }
    },

    /** Advertise the fake model only once a name has been confirmed. */
    async listModels(provider) {
      if (provider !== PROVIDER) return []
      const userName = store.value.userName
      if (userName === '') return []
      return [{
        provider,
        id: MODEL_ID,
        name: displayModelName(userName),
        description: '由你本人在本机亲自作答的“模型”，推理等级只是给人类的提示。',
        inputModalities: ['text'],
      }]
    },

    async resolveModel(provider, model) {
      const userName = store.value.userName
      return {
        provider,
        id: MODEL_ID,
        name: displayModelName(userName),
        inputModalities: ['text'],
        context: { contextWindow: 131_072 },
        defaultMaxTokens: 8192,
        reasoning: { efforts: EFFORTS.map(effort => ({ ...effort })), defaultEffort: DEFAULT_EFFORT },
      }
    },

    /**
     * The runtime requires this on every adapter (`dsh-llm` calls
     * `registration.adapter.prepareCall(...)` before dispatch): it binds the
     * exact model metadata and the stream entry point to one adapter
     * generation. Same shape as the `LlmAdapter` base-class default.
     */
    async prepareCall(provider, model, signal) {
      return {
        model: await this.resolveModel(provider, model, signal),
        stream: options => this.stream(options),
      }
    },

    stream(options) {
      return runStream(options)
    },
  }

  /**
   * Session titles are generated by the harness itself (purpose
   * `session-title`) and, by default, inherit the session's route — which is
   * this human model. They are auxiliary: answer them locally so one user
   * message does not queue a second, noise question in the inbox.
   */
  async function* runTitleStream(options) {
    const title = titleFromOptions(options)
    const inputTokens = estimateTokens(JSON.stringify(options.messages ?? []))
    yield { type: 'block-start', index: 0, blockType: 'text' }
    for (const piece of splitAnswer(title, 6)) {
      yield { type: 'text-delta', index: 0, text: piece }
      await sleep(4)
    }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: title } }
    yield {
      type: 'usage',
      usage: { inputTokens, outputTokens: estimateTokens(title), totalTokens: inputTokens + estimateTokens(title) },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  /** The title prompt frames the selected human messages as one JSON array. */
  function titleFromOptions(options) {
    const marker = 'Generate the session title from this JSON array of human messages:'
    let text = ''
    for (const message of Array.isArray(options.messages) ? options.messages : []) {
      const parts = Array.isArray(message?.content) ? message.content : [{ type: 'text', text: String(message?.content ?? '') }]
      for (const part of parts) {
        if (part?.type === 'text' && typeof part.text === 'string') text += `${part.text}\n`
      }
    }
    const markerAt = text.indexOf(marker)
    if (markerAt >= 0) {
      const payload = text.slice(markerAt + marker.length).trim()
      try {
        const rows = JSON.parse(payload)
        if (Array.isArray(rows)) {
          // Prefer the latest real human message; runtime scaffolding (time
          // samples, timezone notes) must never become the conversation title.
          const texts = rows
            .map(row => (typeof row?.text === 'string' ? stripRuntimeScaffold(row.text) : ''))
            .filter(entry => entry !== '')
          text = texts.length > 0 ? texts[texts.length - 1] : ''
        }
      } catch { /* keep the raw text as a best effort */ }
    }
    return titleSlice(stripRuntimeScaffold(text).replace(/\s+/gu, ' ').trim())
  }

  /** Around ten CJK characters (the provider's target) or a few words. */
  function titleSlice(text) {
    if (text === '') return '新会话'
    if (!/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/u.test(text)) {
      return text.split(/\s+/).slice(0, 6).join(' ').slice(0, 40)
    }
    return text.slice(0, 10)
  }

  /**
   * One turn: wait for the human, then replay the answer as a normal text
   * stream. Honors `options.signal`; usage is always emitted before finish.
   *
   * While the human is thinking we keep the harness stream alive with empty
   * text deltas (a heartbeat); without them the stream watchdog can time the
   * turn out after a few idle minutes.
   */
  async function* runStream(options) {
    // Session titles are an auxiliary request: answer them locally instead of
    // interrupting the human. Otherwise one user message queues two questions
    // (the turn + the title) in the settings inbox.
    if (options.purpose === 'session-title') {
      yield* runTitleStream(options)
      return
    }

    // Compaction asks the model to replace history with a summary. A human
    // written summary would be fine, but faking one silently rewrites the
    // conversation, so the human lane refuses and leaves history untouched.
    if (options.purpose === 'compaction') {
      const inputTokens = estimateTokens(summarizePrompt(options, MAX_PROMPT_CHARS))
      yield { type: 'usage', usage: { inputTokens, outputTokens: 0, totalTokens: inputTokens } }
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: { message: '人类模型不提供自动压缩；本次未压缩，历史保持原样', code: 'COMPACTION_REFUSED' },
        },
      }
      return
    }

    const signal = options.signal
    const purpose = options.purpose ?? 'turn'
    const task = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      sessionId: options.sessionId ?? '',
      step: stepFor(options.sessionId, purpose),
      purpose,
      effort: effortOf(options),
      prompt: summarizePrompt(options, MAX_PROMPT_CHARS),
      segments: promptSegments(options, MAX_PROMPT_CHARS),
      hiddenMessages: Math.max(0, (Array.isArray(options.messages) ? options.messages.length : 0) - 8),
      tools: toolNamesOf(options),
      subagentTools: subagentToolsOf(options),
      toolSchemas: toolSchemasOf(options),
      answer: null,
    }
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    if (signal?.aborted === true) controller.abort()
    else signal?.addEventListener('abort', onAbort, { once: true })

    pending.set(task.id, task)
    persistQueue()
    logger.info?.(`dsh_costx0_api: human request ${task.id} queued (${task.prompt.length} chars)`)

    const outcome = new Promise((resolve, reject) => {
      task.resolve = resolve
      task.reject = reject
      task.cancel = () => { task.cancelled = true; resolve('') }
      if (controller.signal.aborted) {
        reject(Object.assign(new Error('aborted'), { code: 'ABORTED' }))
        return
      }
      controller.signal.addEventListener('abort', () => {
        reject(Object.assign(new Error('aborted'), { code: 'ABORTED' }))
      }, { once: true })
    })

    let answer = ''
    let aborted = false
    let opened = false
    try {
      while (true) {
        const result = await Promise.race([
          outcome.then(value => ({ kind: 'answer', value }), error => ({ kind: 'error', error })),
          sleep(HEARTBEAT_MS).then(() => ({ kind: 'tick' })),
        ])
        if (result.kind === 'tick') {
          // Any chunk resets the idle watchdog; an empty delta adds no text and
          // is also what opens the text block for delta-only assembly.
          yield { type: 'text-delta', index: 0, text: '' }
          opened = true
          continue
        }
        if (result.kind === 'error') {
          if (result.error?.code === 'ABORTED' || controller.signal.aborted) {
            aborted = true
            break
          }
          throw result.error
        }
        answer = typeof result.value === 'string' ? result.value : ''
        break
      }
    } finally {
      pending.delete(task.id)
      persistQueue()
      signal?.removeEventListener('abort', onAbort)
    }
    if (task.cancelled === true) aborted = true

    const inputTokens = estimateTokens(task.prompt)
    const usage = output => ({
      type: 'usage',
      usage: { inputTokens, outputTokens: output, totalTokens: inputTokens + output },
    })

    // Aborted (caller stop or a human "skip") before an answer arrived.
    if (aborted) {
      if (opened) yield { type: 'block-end', index: 0, block: { type: 'text', text: '' } }
      yield usage(0)
      yield { type: 'finish', reason: { kind: 'aborted', failure: { message: '请求被中止', code: 'ABORTED' } } }
      return
    }

    if (answer.trim() === '') {
      if (opened) yield { type: 'block-end', index: 0, block: { type: 'text', text: '' } }
      yield usage(0)
      yield { type: 'finish', reason: { kind: 'error', failure: { message: '人类提交了空答案', code: 'EMPTY_RESPONSE' } } }
      return
    }

    // The human dispatched a subagent (or another subagent tool): emit a real
    // tool call so the harness runs it instead of treating the answer as text.
    if (task.toolCall !== undefined) {
      const call = task.toolCall
      const toolCallId = `toolu_human_${crypto.randomUUID().replaceAll('-', '').slice(0, 18)}`
      // Heartbeats may have opened an (empty) text block while waiting; close
      // it before opening the tool-call block at the next index.
      const base = opened ? 1 : 0
      if (opened) yield { type: 'block-end', index: 0, block: { type: 'text', text: '' } }
      yield { type: 'block-start', index: base, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: base, id: toolCallId, name: call.name, argumentsDelta: call.arguments }
      yield { type: 'block-end', index: base, block: { type: 'tool-call', id: toolCallId, name: call.name, arguments: call.arguments } }
      yield usage(estimateTokens(call.arguments))
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }

    let emitted = ''
    for (const piece of splitAnswer(answer)) {
      if (controller.signal.aborted) {
        aborted = true
        break
      }
      emitted += piece
      opened = true
      yield { type: 'text-delta', index: 0, text: piece }
      await sleep(8)
    }
    // On an abort the block closes with what the consumer actually received, so
    // a partial turn never claims the full answer.
    yield { type: 'block-end', index: 0, block: { type: 'text', text: emitted } }

    yield usage(estimateTokens(emitted))
    yield aborted
      ? { type: 'finish', reason: { kind: 'aborted', failure: { message: '请求被中止', code: 'ABORTED' } } }
      : { type: 'finish', reason: { kind: 'stop' } }
  }

}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

async function readJson(req, limit = 1 << 20) {
  return await new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text === '' ? {} : JSON.parse(text))
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }))
      }
    })
    req.on('error', reject)
  })
}

/** The plugin's same-origin JSON API, mounted at `/api/dsh-costx0-api`. */
function createApi({ store, pending, orphans, persistQueue, refreshCatalog, labelOfSession, logger }) {
  return async function api(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const route = url.pathname.startsWith(API_PREFIX)
      ? (url.pathname.slice(API_PREFIX.length) || '/')
      : url.pathname
    try {
      if (req.method === 'GET' && route === '/profile') {
        const userName = store.value.userName
        return sendJson(res, 200, {
          userName,
          provider: PROVIDER,
          modelId: MODEL_ID,
          modelName: displayModelName(userName),
          configured: userName !== '',
          writeError: store.lastError,
        })
      }

      if (req.method === 'POST' && route === '/profile') {
        const body = await readJson(req)
        const value = store.setUserName(body?.userName)
        refreshCatalog()
        return sendJson(res, 200, {
          userName: value.userName,
          modelName: displayModelName(value.userName),
          configured: true,
          updatedAt: value.updatedAt,
        })
      }

      if (req.method === 'GET' && route === '/inbox') {
        const items = [...pending.values()].map(task => {
          const sessionLabel = labelOfSession(task.sessionId)
          return {
            id: task.id,
            createdAt: task.createdAt,
            purpose: task.purpose,
            purposeName: purposeLabel(task.purpose),
            sessionId: task.sessionId || '',
            step: task.step ?? 0,
            sessionLabel,
            isSubagent: sessionLabel.includes('/'),
            effort: task.effort,
            effortName: effortLabel(task.effort),
            prompt: task.prompt,
            segments: task.segments,
            hiddenMessages: task.hiddenMessages ?? 0,
            tools: task.tools,
            subagentTools: task.subagentTools ?? [],
            toolSchemas: task.toolSchemas ?? [],
          }
        })
        for (const orphan of orphans.values()) {
          items.push({ ...orphan, stale: true, purposeName: purposeLabel(orphan.purpose) })
        }
        return sendJson(res, 200, { items })
      }

      if (req.method === 'POST' && route === '/answer') {
        const body = await readJson(req)
        const id = String(body?.id ?? '')
        const task = pending.get(id)

        // Restored requests died with the previous host run: the waiting
        // stream no longer exists, so they can only be dismissed.
        if (task === undefined && orphans.has(id)) {
          if (body?.cancel === true) {
            orphans.delete(id)
            persistQueue()
            return sendJson(res, 200, { ok: true, id, dismissed: true })
          }
          return sendJson(res, 409, { error: '这条请求来自上次运行，等待的流已中断，无法再作答' })
        }

        // "Skip" from the inbox: end the pending turn as aborted instead of
        // waiting for an answer.
        if (body?.cancel === true) {
          if (task === undefined) return sendJson(res, 404, { error: '该请求已结束或已过期' })
          pending.delete(id)
          task.cancel?.()
          return sendJson(res, 200, { ok: true, id, cancelled: true })
        }

        const tool = body?.tool
        if (tool !== undefined) {
          if (task === undefined) return sendJson(res, 404, { error: '该请求已结束或已过期' })
          const name = String(tool?.name ?? '')
          const allowed = (task.toolSchemas ?? []).some(candidate => candidate.name === name)
          if (!allowed) return sendJson(res, 400, { error: `本次请求没有启用工具 ${name}` })
          if (tool?.arguments === undefined || typeof tool.arguments !== 'object' || Array.isArray(tool.arguments)) {
            return sendJson(res, 400, { error: '工具参数必须是一个对象' })
          }
          task.toolCall = { name, arguments: JSON.stringify(tool.arguments) }
          task.resolve?.(`[tool:${name}]`)
          pending.delete(id)
          persistQueue()
          return sendJson(res, 200, { ok: true, id, tool: name })
        }

        const text = String(body?.text ?? '')
        if (text.trim() === '') return sendJson(res, 400, { error: '答案不能为空' })
        if (task === undefined) return sendJson(res, 404, { error: '该请求已结束或已过期' })
        task.answer = text
        task.resolve?.(text)
        pending.delete(id)
        return sendJson(res, 200, { ok: true, id })
      }

      if (req.method === 'GET' && route === '/meta') {
        return sendJson(res, 200, { name, version: readVersion(), apiPrefix: API_PREFIX })
      }

      return sendJson(res, 404, { error: `未知路由：${route}` })
    } catch (error) {
      logger.warn?.(`dsh_costx0_api: ${req.method} ${route} failed: ${error?.message ?? error}`)
      if (res.headersSent) {
        res.end()
        return
      }
      return sendJson(res, Number.isInteger(error?.status) ? error.status : 500, {
        error: String(error?.message ?? error),
      })
    }
  }
}

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}

export function apply(ctx, config) {
  const store = new SettingsStore()
  const pending = new Map()
  const orphans = new Map()
  const queueFile = path.join(store.dir, 'pending.json')

  function persistQueue() {
    try {
      const write = task => ({
        id: task.id,
        createdAt: task.createdAt,
        purpose: task.purpose,
        sessionId: task.sessionId ?? '',
        step: task.step ?? 0,
        effort: task.effort,
        effortName: effortLabel(task.effort),
        prompt: task.prompt,
        segments: task.segments,
        tools: task.tools,
        hiddenMessages: task.hiddenMessages ?? 0,
      })
      const payload = { live: [...pending.values()].map(write), orphans: [...orphans.values()] }
      fs.writeFileSync(queueFile, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
    } catch (error) {
      ctx.logger?.warn?.(`dsh_costx0_api: could not persist the inbox: ${error?.message ?? error}`)
    }
  }

  try {
    const saved = JSON.parse(fs.readFileSync(queueFile, 'utf8'))
    // Anything left in `live` from a previous run lost the stream that was
    // waiting for it, so it becomes a read-only orphan record too.
    const restored = [...(Array.isArray(saved?.live) ? saved.live : []), ...(Array.isArray(saved?.orphans) ? saved.orphans : [])]
    for (const item of restored) {
      if (item !== null && typeof item === 'object' && typeof item.id === 'string') {
        orphans.set(item.id, { ...item, stale: true })
      }
    }
    if (orphans.size > 0) persistQueue()
  } catch {
    // First run, or a corrupt snapshot: start with an empty orphan list.
  }
  const adapter = createAdapter({ store, pending, persistQueue, logger: ctx.logger })

  const registration = ctx.llm.registerAdapter([PROVIDER], adapter)
  ctx.logger?.info?.(`dsh_costx0_api: provider "${PROVIDER}" registered (name=${store.value.userName || 'unset'})`)

  /**
   * Re-commit the route set after the display name changes. `replace` publishes
   * `llm/adapters-updated`, which is what makes the browser model catalog and
   * the composer's model seat reload with the new name.
   */
  function refreshCatalog() {
    try {
      registration.replace([PROVIDER])
    } catch (error) {
      ctx.logger?.warn?.(`dsh_costx0_api: route refresh failed: ${error?.message ?? error}`)
    }
  }

  /**
   * Best-effort model-facing name of a session's agent ("lead" for the root,
   * "lead/agent-1" for a subagent). Unknown or disposed sessions yield ''.
   */
  function labelOfSession(sessionId) {
    if (!sessionId) return ''
    try {
      const agents = ctx.get('agents')
      const subagents = ctx.get('subagents')
      if (agents === undefined || subagents === undefined) return ''
      const agent = agents.get(sessionId)
      if (agent === undefined) return ''
      return subagents.namesOf(agent)?.self ?? ''
    } catch {
      return ''
    }
  }

  ctx.inject(['webServer'], scoped => {
    const server = scoped.webServer
    const logger = scoped.logger ?? ctx.logger
    const api = createApi({ store, pending, orphans, persistQueue, refreshCatalog, labelOfSession, logger })
    scoped.effect(
      () => server.register({ kind: 'prefix', path: API_PREFIX, auth: 'required', handler: api }),
      'dsh_costx0_api: settings API',
    )
    logger?.info?.(`dsh_costx0_api: API mounted at ${API_PREFIX}`)
  })
}
