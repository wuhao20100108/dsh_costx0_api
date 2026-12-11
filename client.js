/**
 * dsh_costx0_api — browser half.
 *
 * Contributes three surfaces to the web shell:
 *   1. a first-run `settings.onboarding` step ("dsh_costx0_api 已安装") whose button
 *      jumps straight into our Settings page;
 *   2. a `settings.section` page ("dsh_costx0_api") to edit the user's name and to
 *      answer pending human requests (the inbox);
 *   3. a `conversation.view` tab ("humAn beIng") inside every open session, so a
 *      request produced by that session can be answered without leaving the chat.
 *
 * All data reads the plugin's same-origin `/api/dsh-costx0-api/*` routes; no
 * typed Remote binding is involved, so the page works on every kernel line the
 * plugin supports. Colours come from theme variables only.
 *
 * Hand-written ModuleLoader bundle: no build step, and the only dependency is
 * the `react` the shell already provides.
 */
window.__ModuleLoader__.load({
  id: 'dsh_costx0_api',
  factory: require => {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const { createElement: h, useCallback, useEffect, useRef, useState } = React

    const MODEL_SUFFIX = '_AI(humAn beIng)'
    const SECTION_ID = 'dsh-costx0-api'
    const EFFORT_NAMES = { light: '摸鱼', balanced: '认真', deep: '深思' }
    /** One-click refusal: identical copy on host and client. */
    const REFUSAL_TEXT = '抱歉，这个问题我无法协助。'

    const PURPOSE_NAMES = { turn: '对话', compaction: '上下文压缩', 'auto-review': '自动审查', 'session-title': '会话命名' }

    /** Effort banner: the browser shows the selected reasoning level as a strong cue. */
    const EFFORT_TONE = {
      light: { bg: 'color-mix(in srgb, #8a94a3 16%, transparent)', fg: '#6d7785', hint: '划水摸鱼ing……' },
      balanced: { bg: 'color-mix(in srgb, #5aa7ff 18%, transparent)', fg: '#2f7ad1', hint: 'Let me……' },
      deep: { bg: 'color-mix(in srgb, #9a7bd6 20%, transparent)', fg: '#6b4bb5', hint: '深度思考……' },
    }

    /**
     * Resolve the plugin API against the page base instead of an
     * origin-absolute path, so a reverse-proxied sub-path deployment keeps its
     * prefix. Falls back to the root path when `document.baseURI` is unusable.
     */
    const API = (() => {
      try { return new URL('api/dsh-costx0-api', document.baseURI).pathname } catch { return '/api/dsh-costx0-api' }
    })()

    async function api(path, options) {
      const { timeout = 8000, ...fetchOptions } = options ?? {}
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeout)
      try {
        const response = await fetch(`${API}${path}`, { ...fetchOptions, redirect: 'error', signal: controller.signal })
        const text = await response.text()
        let payload
        try { payload = text === '' ? {} : JSON.parse(text) } catch { payload = { error: text.slice(0, 200) } }
        if (!response.ok) throw new Error(payload?.error ?? `HTTP ${response.status}`)
        return payload
      } finally {
        clearTimeout(timer)
      }
    }

    const post = (path, body, timeout) => api(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      ...body === undefined ? {} : { body: JSON.stringify(body) },
      ...timeout === undefined ? {} : { timeout },
    })

    /**
     * Best-effort desktop notification when the inbox gains a request, so a
     * human browsing another page still notices. The inbox stays the source of
     * truth; every failure here is ignored.
     */
    function notifyPending(count) {
      try {
        if (typeof Notification === 'undefined') return
        if (Notification.permission === 'granted') {
          new Notification('dsh_costx0_api 有人在等你作答', {
            body: `当前待回答 ${count} 条`,
            tag: 'dsh-costx0-api',
          })
          return
        }
        if (Notification.permission === 'default') void Notification.requestPermission()
      } catch { /* notifications are optional */ }
    }

    const COLOR = {
      text: 'var(--dsw-alias-label-primary, #1f2329)',
      secondary: 'var(--dsw-alias-label-secondary, #6b7280)',
      border: 'var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
      card: 'var(--dsw-alias-bg-layer-1, #ffffff)',
      field: 'var(--dsw-alias-bg-layer-2, rgba(0,0,0,.03))',
      accent: 'var(--dsw-alias-state-business-primary, #3b82f6)',
    }

    const S = {
      section: { padding: '20px 24px 32px', color: COLOR.text, fontSize: 14, lineHeight: 1.6, maxWidth: 760, margin: '0 auto' },
      h1: { fontSize: 18, fontWeight: 600, margin: '0 0 4px' },
      sub: { color: COLOR.secondary, fontSize: 13, margin: '0 0 20px' },
      card: { border: `1px solid ${COLOR.border}`, borderRadius: 12, padding: '16px 18px', marginBottom: 16, background: COLOR.card },
      cardTitle: { fontSize: 14, fontWeight: 600, margin: '0 0 8px' },
      label: { display: 'block', fontSize: 13, color: COLOR.secondary, marginBottom: 6 },
      row: { display: 'flex', gap: 8, alignItems: 'center' },
      input: {
        flex: 1, minWidth: 0, font: 'inherit', fontSize: 14, color: COLOR.text, background: COLOR.field,
        border: `1px solid ${COLOR.border}`, borderRadius: 8, padding: '9px 11px', outline: 'none',
      },
      button: {
        font: 'inherit', fontSize: 13, fontWeight: 600, color: '#fff', background: COLOR.accent,
        border: '0', borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
      },
      buttonGhost: {
        font: 'inherit', fontSize: 13, fontWeight: 500, color: COLOR.secondary, background: 'transparent',
        border: `1px solid ${COLOR.border}`, borderRadius: 8, padding: '9px 16px', cursor: 'pointer',
      },
      code: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13, background: COLOR.field, padding: '2px 6px', borderRadius: 5 },
      error: { color: 'var(--dsw-alias-state-error-primary, #d03050)', fontSize: 13, margin: '8px 0 0' },
      notice: { color: 'var(--dsw-alias-state-success-primary, #18a058)', fontSize: 13, margin: '8px 0 0' },
      pre: {
        whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflowWrap: 'anywhere', margin: 0, maxHeight: 260, overflow: 'auto',
        font: 'inherit', fontSize: 13, background: COLOR.field, borderRadius: 8, padding: 12, color: COLOR.text,
      },
      meta: { color: COLOR.secondary, fontSize: 12, margin: '0 0 8px', display: 'flex', gap: 10, flexWrap: 'wrap' },
    }

    /** Neutral modal surface used by the onboarding step. */
    function Dialog({ title, children }) {
      return h('div', {
        style: {
          position: 'fixed', inset: 0, zIndex: 10000, display: 'grid', placeItems: 'center',
          background: 'rgba(15, 23, 42, .45)', padding: 24,
        },
      }, h('div', {
        role: 'dialog',
        'aria-modal': 'true',
        style: {
          width: 'min(520px, calc(100vw - 48px))', background: COLOR.card, color: COLOR.text,
          borderRadius: 14, padding: '22px 24px', boxShadow: '0 20px 60px rgba(0,0,0,.28)',
          border: `1px solid ${COLOR.border}`,
        },
      }, h('h2', { style: { fontSize: 16, fontWeight: 700, margin: '0 0 8px' } }, title), children))
    }

    /**
     * First-run step. It renders nothing until the profile read settles, then
     * completes itself when a name already exists, or shows the install dialog.
     */
    function WelcomeGate({ complete, openSection }) {
      const [state, setState] = useState({ status: 'loading', configured: false })
      const settled = useRef(false)

      useEffect(() => {
        let alive = true
        api('/profile')
          .then(payload => { if (alive) setState({ status: 'ready', configured: payload?.configured === true }) })
          .catch(() => { if (alive) setState({ status: 'ready', configured: false }) })
        return () => { alive = false }
      }, [])

      useEffect(() => {
        if (state.status !== 'ready' || !state.configured || settled.current) return
        settled.current = true
        complete?.()
      }, [state.status, state.configured, complete])

      const dismiss = useCallback(() => {
        if (settled.current) return
        settled.current = true
        complete?.()
      }, [complete])

      const go = useCallback(() => {
        settled.current = true
        complete?.()
        openSection?.(SECTION_ID)
      }, [complete, openSection])

      if (state.status !== 'ready' || state.configured) return null

      return h(Dialog, { title: 'dsh_costx0_api 已安装 🎉' }, [
        h('p', { key: 'body', style: { color: COLOR.secondary, fontSize: 13, margin: '0 0 18px' } },
          '这是 dsh_costx0_api 的最后一小步：先给自己起个名，模型选择栏里就会出现 ',
          h('span', { style: S.code }, `${'{你的名字}'}${MODEL_SUFFIX}`),
          '。之后每次调用它，都会把问题送到这台机器上，由你本人回答。'),
        h('div', { key: 'actions', style: { display: 'flex', gap: 10, justifyContent: 'flex-end' } }, [
          h('button', { key: 'later', type: 'button', style: S.buttonGhost, onClick: dismiss }, '稍后再说'),
          h('button', { key: 'go', type: 'button', style: S.button, onClick: go }, '去设置填写姓名'),
        ]),
      ])
    }

    /**
     * Shared inbox state: polls for pending requests, keeps one draft per
     * request, and submits answers or skips. Both the Settings page and the
     * Conversation view use it, so the two surfaces cannot drift apart.
     */
    function useInbox() {
      const [inbox, setInbox] = useState([])
      const [drafts, setDrafts] = useState({})
      const [sending, setSending] = useState({})
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const countRef = useRef(0)

      const loadInbox = useCallback(async () => {
        try {
          const payload = await api('/inbox')
          const items = Array.isArray(payload?.items) ? payload.items : []
          if (items.length > countRef.current) notifyPending(items.length)
          countRef.current = items.length
          setInbox(items)
        } catch { /* the poller retries */ }
      }, [])

      useEffect(() => {
        let alive = true
        const tick = () => { if (alive) void loadInbox() }
        tick()
        const timer = setInterval(tick, 1500)
        return () => { alive = false; clearInterval(timer) }
      }, [loadInbox])

      const setDraft = useCallback((id, value) => {
        setDrafts(current => ({ ...current, [id]: value }))
      }, [])

      const settle = useCallback(id => {
        setDrafts(current => { const next = { ...current }; delete next[id]; return next })
        setInbox(current => current.filter(item => item.id !== id))
      }, [])

      const sendAnswer = useCallback(async (id, text) => {
        if (String(text ?? '').trim() === '') return
        setSending(current => ({ ...current, [id]: true }))
        setError('')
        try {
          await post('/answer', { id, text })
          settle(id)
          setNotice('答案已送达。')
        } catch (cause) {
          setError(String(cause?.message ?? cause))
        } finally {
          setSending(current => ({ ...current, [id]: false }))
        }
      }, [settle])

      const submitAnswer = useCallback(async id => {
        await sendAnswer(id, drafts[id] ?? '')
      }, [drafts, sendAnswer])

      /** Dispatch a subagent: the host turns this into a real tool call. */
      const dispatchTool = useCallback(async (id, tool) => {
        setSending(current => ({ ...current, [id]: true }))
        setError('')
        try {
          await post('/answer', { id, tool })
          settle(id)
          setNotice('子代理已派发。')
        } catch (cause) {
          setError(String(cause?.message ?? cause))
        } finally {
          setSending(current => ({ ...current, [id]: false }))
        }
      }, [settle])

      /** One-click refusal with the preset copy, submitted like a normal answer. */
      const refuseAnswer = useCallback(async id => {
        await sendAnswer(id, REFUSAL_TEXT)
      }, [sendAnswer])

      /** End the pending turn without an answer (finishes as aborted). */
      const skipAnswer = useCallback(async id => {
        setSending(current => ({ ...current, [id]: true }))
        setError('')
        try {
          await post('/answer', { id, cancel: true })
          settle(id)
          setNotice('已跳过这次请求。')
        } catch (cause) {
          setError(String(cause?.message ?? cause))
        } finally {
          setSending(current => ({ ...current, [id]: false }))
        }
      }, [settle])

      return { inbox, drafts, sending, error, notice, setError, setNotice, setDraft, submitAnswer, refuseAnswer, dispatchTool, skipAnswer }
    }

    /** Colour coding for the structured request preview (one hue per source). */
    const SEGMENT_TONE = {
      system: { bar: '#7f9bb8', chip: '#54779c' },
      tools: { bar: '#9a7bd6', chip: '#6f4fb8' },
      rules: { bar: '#d28a5a', chip: '#a35f30' },
      flow: { bar: '#64b5a6', chip: '#357c6d' },
      format: { bar: '#6fa8dc', chip: '#3f78ac' },
      example: { bar: '#9aa5b1', chip: '#67727e' },
      user: { bar: '#6fbf73', chip: '#357b3a' },
      assistant: { bar: '#a0a7b4', chip: '#5f6672' },
      'tool-result': { bar: '#d4a94f', chip: '#8a6410' },
    }

    /** One coloured, collapsible request segment (system section or a message). */
    function SegmentBlock({ segment, muted, defaultOpen }) {
      const [open, setOpen] = useState(Boolean(defaultOpen))
      const tone = SEGMENT_TONE[segment.kind] ?? SEGMENT_TONE.system
      const monospace = segment.kind === 'tools' || segment.kind === 'tool-result'
      // Collapse the blank-line padding that model prompts tend to carry.
      const text = String(segment.text ?? '').replace(/^\s*\n+/, '').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '')
      const lines = text === '' ? 0 : text.split('\n').length
      return h('div', {
        style: {
          borderLeft: `4px solid ${tone.bar}`,
          borderRadius: 6,
          background: muted ? 'transparent' : 'rgba(255,255,255,.02)',
          margin: '0 0 6px',
          opacity: muted ? 0.72 : 1,
        },
      }, [
        h('button', {
          key: 'head',
          type: 'button',
          onClick: () => setOpen(current => !current),
          style: {
            display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '4px 9px',
            background: 'transparent', border: 0, cursor: 'pointer', font: 'inherit', textAlign: 'left',
            color: COLOR.text, lineHeight: 1.4,
          },
        }, [
          h('span', { key: 'chevron', style: { color: COLOR.secondary, fontSize: 11, width: 10 } }, open ? '▾' : '▸'),
          h('span', {
            key: 'chip',
            style: {
              fontSize: 11, fontWeight: 600, color: tone.chip, border: `1px solid ${tone.bar}`,
              borderRadius: 999, padding: '1px 7px', background: 'transparent', whiteSpace: 'nowrap',
            },
          }, segment.label ?? '内容'),
          h('span', { key: 'size', style: { color: COLOR.secondary, fontSize: 11, marginLeft: 'auto', whiteSpace: 'nowrap' } }, `${lines} 行 · ${String(segment.text).length} 字`),
        ]),
        open
          ? h('pre', {
              key: 'body',
              style: {
                ...S.pre, margin: 0, padding: '4px 10px 10px 12px', maxHeight: 320, borderRadius: 0,
                background: 'transparent', lineHeight: 1.65,
                fontFamily: monospace ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'inherit',
                fontSize: monospace ? 12 : 13,
                color: muted ? COLOR.secondary : COLOR.text,
              },
            }, text)
          : null,
      ])
    }

    /**
     * Structured request preview: history folded behind a toggle, the message
     * that carries the current question highlighted as "本轮新消息".
     */
    function PromptView({ item }) {
      const [showHistory, setShowHistory] = useState(false)
      const segments = Array.isArray(item.segments) && item.segments.length > 0 ? item.segments : null
      if (segments === null) {
        return h('pre', { style: S.pre }, item.prompt || '（没有文本内容）')
      }
      const history = segments.filter(segment => segment.newest !== true)
      const fresh = segments.filter(segment => segment.newest === true)
      return h('div', { style: { margin: '6px 0 2px' } }, [
        history.length > 0
          ? h('button', {
              key: 'history-toggle',
              type: 'button',
              onClick: () => setShowHistory(current => !current),
              style: {
                font: 'inherit', fontSize: 12, color: COLOR.secondary, background: 'transparent',
                border: `1px dashed ${COLOR.border}`, borderRadius: 8, padding: '4px 10px',
                cursor: 'pointer', marginBottom: 8,
              },
            }, `${showHistory ? '收起' : '展开'}历史消息（${history.length} 段）`)
          : null,
        showHistory
          ? h('div', { key: 'history' }, history.map((segment, index) => h(SegmentBlock, { key: `h${index}`, segment, muted: true, defaultOpen: false })))
          : null,
        fresh.length > 0
          ? h('div', { key: 'fresh' }, [
              h('div', {
                key: 'badge',
                style: { fontSize: 11, fontWeight: 700, color: '#3f8f45', margin: '2px 0 6px', letterSpacing: '.04em' },
              }, '本轮新消息'),
              fresh.map((segment, index) => h(SegmentBlock, { key: `n${index}`, segment, muted: false, defaultOpen: true })),
            ])
          : null,
        segments.length === 0 ? h('pre', { style: S.pre }, item.prompt || '（没有文本内容）') : null,
      ])
    }

    /** Tools of the request, folded into a single line until someone expands it. */
    function ToolsRow({ tools }) {
      const [open, setOpen] = useState(false)
      const list = Array.isArray(tools) ? tools : []
      if (list.length === 0) return null
      return h('div', { style: { margin: '4px 0 2px' } }, [
        h('button', {
          key: 'toggle',
          type: 'button',
          onClick: () => setOpen(current => !current),
          style: {
            font: 'inherit', fontSize: 12, color: COLOR.secondary, background: 'transparent',
            border: `1px dashed ${COLOR.border}`, borderRadius: 8, padding: '3px 10px', cursor: 'pointer',
          },
        }, `可用工具 ${list.length} 个 ${open ? '收起' : '展开'}`),
        open
          ? h('div', {
              key: 'body',
              style: {
                marginTop: 6, padding: '8px 10px', borderRadius: 8, background: COLOR.field,
                fontSize: 12, color: COLOR.secondary, lineHeight: 1.7, wordBreak: 'break-word',
              },
            }, list.join(' / '))
          : null,
      ])
    }

    /** Prominent banner above the request: which reasoning level the turn uses. */
    function EffortBanner({ item }) {
      const tone = EFFORT_TONE[item.effort] ?? EFFORT_TONE.balanced
      const name = item.effortName ?? EFFORT_NAMES[item.effort] ?? item.effort ?? '认真'
      return h('div', {
        style: {
          display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', margin: '0 0 10px', padding: '6px 11px',
          borderRadius: 8, background: tone.bg, border: `1px solid ${tone.fg}33`, color: tone.fg,
        },
      }, [
        h('span', { key: 'l', style: { fontSize: 11, fontWeight: 700, letterSpacing: '.06em', opacity: 0.85 } }, '本轮推理强度'),
        h('strong', { key: 'n', style: { fontSize: 14 } }, name),
        h('span', { key: 'h', style: { fontSize: 11, opacity: 0.75 } }, tone.hint),
      ])
    }

    /**
     * Normalize the tool's parameter description into renderable fields.
     * DSH tools may hand us a JSON Schema (`properties`/`required`) or a flat
     * map of field descriptors; both shapes are understood.
     */
    function fieldsOf(parameters) {
      const value = parameters ?? {}
      const properties = value.properties ?? (value.type === 'object' ? {} : value)
      const required = Array.isArray(value.required) ? value.required : []
      return Object.entries(properties)
        .filter(([key]) => key !== 'type' && key !== 'properties' && key !== 'required')
        .map(([name, field]) => {
          const spec = field !== null && typeof field === 'object' ? field : {}
          return { name, spec, required: required.includes(name) || spec.required === true }
        })
    }

    const SUBAGENT_FIELDS = {
      description: { label: '任务描述', hint: '3–5 个词，显示用' },
      prompt: { label: '初始 prompt', hint: '交给子代理的完整任务说明', textarea: true },
      name: { label: '名称', hint: '可选，小写字母/数字/连字符' },
      agent_preset: { label: '子代理预设', hint: '留空用默认预设' },
      provider: { label: '子代理模型 · provider', hint: '留空则继承当前会话模型' },
      model: { label: '子代理模型 · model', hint: '留空则继承当前会话模型' },
      reasoning_effort: { label: '子代理推理强度', hint: '留空用子代理模型默认值' },
    }

    /**
     * Dispatch form shown only when the incoming request exposes a subagent
     * tool. Collapsed by default so it cannot crowd the answer card.
     */
    function SubagentPanel({ item, busy, onDispatch }) {
      const tools = Array.isArray(item.subagentTools) ? item.subagentTools : []
      const [open, setOpen] = useState(false)
      const [toolName, setToolName] = useState(tools[0]?.name ?? '')
      const tool = tools.find(candidate => candidate.name === toolName) ?? tools[0]
      const fields = tool === undefined ? [] : fieldsOf(tool.parameters)
      const [values, setValues] = useState({})
      const setValue = (name, value) => setValues(current => ({ ...current, [name]: value }))
      const ready = (values.description ?? '').trim() !== '' && (values.prompt ?? '').trim() !== ''

      const submit = () => {
        if (busy === true || ready !== true) return
        const args = {}
        for (const field of fields) {
          const raw = values[field.name] ?? ''
          if (String(raw).trim() !== '') args[field.name] = String(raw).trim()
        }
        onDispatch(item.id, { name: tool.name, arguments: args })
      }

      return h('div', {
        style: {
          margin: '10px 0 0', padding: '8px 12px', borderRadius: 8,
          border: '1px solid #9a7bd655', background: '#9a7bd60d',
        },
      }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('button', {
            key: 'toggle', type: 'button',
            onClick: () => setOpen(current => !current),
            style: { ...S.buttonGhost, padding: '2px 9px', fontSize: 12, fontWeight: 600, color: '#7d5fc0', borderColor: '#c4b2e0' },
          }, `${open === true ? '▾' : '▸'} 子代理（${tools.length} 个工具）`),
          h('span', { key: 'h', style: { fontSize: 11, color: COLOR.secondary } },
            open === true ? '填好任务描述和初始 prompt 后派发' : '本次请求启用了子代理工具，展开可派发'),
        ]),
        open !== true ? null : h('div', { key: 'body' }, [
          tools.length > 1
            ? h('select', {
                key: 'tool', value: toolName,
                onChange: event => { setToolName(event.target.value); setValues({}) },
                style: { ...S.input, marginTop: 8, padding: '6px 10px', fontSize: 13 },
              }, tools.map(candidate => h('option', { key: candidate.name, value: candidate.name }, candidate.name)))
            : null,
          ...fields.map(field => {
            const meta = SUBAGENT_FIELDS[field.name] ?? { label: field.name, hint: field.spec.description ?? '' }
            const label = `${meta.label}${field.required ? ' *' : ''}`
            return h('label', { key: field.name, style: { display: 'block', margin: '8px 0 0', fontSize: 12 } }, [
              h('span', { key: 'l', style: { color: COLOR.secondary } }, label),
              meta.textarea === true
                ? h('textarea', {
                    key: 'i', rows: 3,
                    value: values[field.name] ?? '',
                    placeholder: meta.hint ?? '',
                    onChange: event => setValue(field.name, event.target.value),
                    style: { ...S.input, width: '100%', boxSizing: 'border-box', marginTop: 4, resize: 'vertical', fontFamily: 'inherit' },
                  })
                : h('input', {
                    key: 'i',
                    value: values[field.name] ?? '',
                    placeholder: meta.hint ?? '',
                    onChange: event => setValue(field.name, event.target.value),
                    style: { ...S.input, width: '100%', boxSizing: 'border-box', marginTop: 4 },
                  }),
            ])
          }),
          h('div', { key: 'act', style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
            h('button', {
              key: 'go', type: 'button', style: S.button,
              disabled: busy === true || ready !== true,
              onClick: submit,
            }, busy === true ? '派发中…' : '派发子代理')),
        ]),
      ])
    }

    const TOOL_LABELS = {
      command: '命令', timeout_ms: '超时（毫秒）', cwd: '工作目录', path: '路径',
      content: '内容', text: '文本', pattern: '匹配模式', patch: '补丁', old_string: '原文本',
      new_string: '新文本', description: '说明', query: '查询', prompt: '提示词',
      url: '链接', body: '请求体', method: '方法', headers: '请求头', args: '参数',
    }

    const TOOL_LONG_FIELDS = new Set(['command', 'patch', 'content', 'text', 'body', 'prompt', 'script', 'query', 'code'])

    /**
     * Generic tool-call form (plan C): pick a tool from a searchable dropdown,
     * fill the schema-driven fields, or switch to raw JSON. Subagent tools are
     * excluded here because they have their own panel above.
     */
    function ToolPanel({ item, busy, onDispatch }) {
      const tools = (Array.isArray(item.toolSchemas) ? item.toolSchemas : [])
        .filter(tool => !/^subagent/i.test(tool.name))
      const [open, setOpen] = useState(false)
      const [query, setQuery] = useState('')
      const [toolName, setToolName] = useState(tools[0]?.name ?? '')
      const [values, setValues] = useState({})
      const [advanced, setAdvanced] = useState(false)
      const [jsonText, setJsonText] = useState('')
      const [error, setError] = useState('')

      if (tools.length === 0) return null

      const tool = tools.find(candidate => candidate.name === toolName) ?? tools[0]
      const fields = fieldsOf(tool.parameters)
      const needle = query.trim().toLowerCase()
      const filtered = needle === '' ? tools : tools.filter(candidate => candidate.name.toLowerCase().includes(needle))

      const skeleton = () => {
        const shape = {}
        for (const field of fields) {
          shape[field.name] = field.spec.type === 'boolean' ? false
            : field.spec.type === 'number' || field.spec.type === 'integer' ? 0
            : field.spec.type === 'object' ? {}
            : field.spec.type === 'array' ? []
            : ''
        }
        return JSON.stringify(shape, null, 2)
      }

      const pickTool = name => {
        setToolName(name)
        setValues({})
        setError('')
        setAdvanced(false)
        setJsonText('')
      }

      const setValue = (name, value) => setValues(current => ({ ...current, [name]: value }))

      const submit = () => {
        if (busy === true) return
        setError('')
        let args = {}
        if (advanced === true) {
          try {
            args = JSON.parse(jsonText)
          } catch {
            setError('JSON 不合法，先修一下再提交')
            return
          }
          if (args === null || typeof args !== 'object' || Array.isArray(args)) {
            setError('工具参数必须是一个 JSON 对象')
            return
          }
        } else {
          for (const field of fields) {
            const raw = values[field.name]
            if (raw === undefined || raw === '') {
              if (field.required) {
                setError(`缺少必填参数：${field.name}`)
                return
              }
              continue
            }
            if (field.spec.type === 'boolean') {
              args[field.name] = raw === true
              continue
            }
            if (field.spec.type === 'number' || field.spec.type === 'integer') {
              const parsed = Number(raw)
              if (Number.isNaN(parsed)) {
                setError(`${field.name} 需要数字`)
                return
              }
              args[field.name] = parsed
              continue
            }
            if (field.spec.type === 'object' || field.spec.type === 'array') {
              try {
                args[field.name] = JSON.parse(raw)
              } catch {
                setError(`${field.name} 需要合法 JSON`)
                return
              }
              continue
            }
            args[field.name] = String(raw)
          }
        }
        onDispatch(item.id, { name: tool.name, arguments: args })
      }

      const control = field => {
        const value = values[field.name]
        const base = { ...S.input, width: '100%', boxSizing: 'border-box', marginTop: 4 }
        if (Array.isArray(field.spec.enum) && field.spec.enum.length > 0) {
          return h('select', { key: 'i', value: value ?? '', onChange: event => setValue(field.name, event.target.value), style: base },
            [h('option', { key: '', value: '' }, '（选择）'),
              ...field.spec.enum.map(option => h('option', { key: String(option), value: String(option) }, String(option)))])
        }
        if (field.spec.type === 'boolean') {
          return h('label', { key: 'i', style: { display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 12 } },
            h('input', { type: 'checkbox', checked: value === true, onChange: event => setValue(field.name, event.target.checked) }), '是')
        }
        if (field.spec.type === 'object' || field.spec.type === 'array') {
          return h('textarea', {
            key: 'i', rows: 3, value: value ?? '', placeholder: field.spec.type === 'array' ? '例如 ["a","b"]' : '例如 {"key":"value"}',
            onChange: event => setValue(field.name, event.target.value),
            style: { ...base, resize: 'vertical', fontFamily: 'ui-monospace, Menlo, monospace' },
          })
        }
        if (TOOL_LONG_FIELDS.has(field.name) || /(内容|命令|脚本|正文|代码)/u.test(field.spec.description ?? '')) {
          return h('textarea', {
            key: 'i', rows: 3, value: value ?? '', placeholder: field.spec.description ?? '',
            onChange: event => setValue(field.name, event.target.value),
            style: { ...base, resize: 'vertical', fontFamily: 'inherit' },
          })
        }
        return h('input', {
          key: 'i', value: value ?? '', placeholder: field.spec.description ?? '',
          inputMode: field.spec.type === 'number' || field.spec.type === 'integer' ? 'numeric' : undefined,
          onChange: event => setValue(field.name, event.target.value),
          style: base,
        })
      }

      return h('div', {
        style: { margin: '10px 0 0', padding: '8px 12px', borderRadius: 8, border: '1px solid #64b5a655', background: '#64b5a60a' },
      }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('button', {
            key: 'toggle', type: 'button',
            onClick: () => setOpen(current => !current),
            style: { ...S.buttonGhost, padding: '2px 9px', fontSize: 12, fontWeight: 600 },
          }, `${open === true ? '▾' : '▸'} 调用工具（${tools.length} 个可用）`),
        ]),
        open !== true ? null : h('p', { key: 'hint', style: { margin: '6px 0 0', fontSize: 11, color: COLOR.secondary } },
          '选一个工具，填好参数后提交；DSH 会真的执行它，结果作为下一张问题卡回来。'),
        open !== true ? null : h('div', { key: 'body' }, [
          h('div', { key: 'pick', style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 } }, [
            h('input', {
              key: 'q', value: query, placeholder: '搜索工具名…',
              onChange: event => setQuery(event.target.value),
              style: { ...S.input, flex: '1 1 140px', minWidth: 120 },
            }),
            h('select', {
              key: 's', value: tool.name,
              onChange: event => pickTool(event.target.value),
              style: { ...S.input, flex: '2 1 180px', minWidth: 160 },
            }, filtered.length === 0
              ? [h('option', { key: 'none', value: '' }, '没有匹配的工具')]
              : filtered.map(candidate => h('option', { key: candidate.name, value: candidate.name }, candidate.name))),
          ]),
          tool.description !== '' ? h('p', { key: 'd', style: { margin: '6px 0 0', fontSize: 11, color: COLOR.secondary } }, tool.description) : null,
          tool.schemaOmitted === true
            ? h('p', { key: 'omit', style: { margin: '6px 0 0', fontSize: 12, color: '#b4791f' } }, '这个工具的参数说明过大，已省略结构化表单，请用下面的 JSON 模式直接填写。')
            : null,
          tool.schemaOmitted !== true && fields.length === 0
            ? h('p', { key: 'nofield', style: { margin: '6px 0 0', fontSize: 12, color: COLOR.secondary } }, '这个工具没有声明参数，可直接提交，或打开高级模式手写 arguments。')
            : null,
          ...(tool.schemaOmitted === true ? [] : fields.map(field => h('label', { key: field.name, style: { display: 'block', margin: '8px 0 0', fontSize: 12 } }, [
            h('span', { key: 'l', style: { color: COLOR.secondary } }, `${TOOL_LABELS[field.name] ?? field.name}${field.required ? ' *' : ''}`),
            control(field),
          ]))),
          h('label', { key: 'adv', style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 12, color: COLOR.secondary } },
            h('input', {
              type: 'checkbox', checked: advanced === true,
              onChange: event => {
                const next = event.target.checked
                setAdvanced(next)
                setError('')
                if (next) setJsonText(jsonText === '' ? skeleton() : jsonText)
              },
            }), '高级模式：直接编辑 arguments JSON'),
          advanced === true
            ? h('textarea', {
                key: 'json', rows: 6, value: jsonText,
                onChange: event => setJsonText(event.target.value),
                style: { ...S.input, width: '100%', boxSizing: 'border-box', marginTop: 6, resize: 'vertical', fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12 },
              })
            : null,
          error !== '' ? h('p', { key: 'err', style: { margin: '6px 0 0', fontSize: 12, color: '#c0392b' } }, error) : null,
          h('div', { key: 'act', style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
            h('button', {
              key: 'go', type: 'button', style: S.button,
              disabled: busy === true || tool.name === '',
              onClick: submit,
            }, busy === true ? '提交中…' : `调用 ${tool.name}`)),
        ]),
      ])
    }

    /** Pending requests with one composer per request; shared by both surfaces. */
    function InboxList({ items, drafts, sending, empty, onDraft, onSubmit, onRefuse, onDispatch, onSkip }) {
      if (items.length === 0) {
        return h('p', { style: { margin: 0, color: COLOR.secondary, fontSize: 13 } }, empty ?? '现在没有待回答的请求。')
      }
      return items.map(item => {
        if (item.stale === true) {
          return h('div', {
            key: item.id,
            style: { border: `1px dashed ${COLOR.border}`, borderRadius: 10, padding: 12, marginBottom: 12, opacity: 0.85 },
          }, [
            h('p', { key: 'meta', style: S.meta }, [
              h('span', { key: 'stale' }, '上次运行遗留'),
              h('span', { key: 'time' }, new Date(item.createdAt).toLocaleTimeString()),
            ]),
            h(PromptView, { key: 'prompt', item }),
            h('p', { key: 'note', style: { margin: '10px 0', fontSize: 12, color: COLOR.secondary } },
              '等待这条请求的流已随上次运行中断，无法再作答。确认后可以关闭这条记录。'),
            h('div', { key: 'row', style: { display: 'flex', justifyContent: 'flex-end' } },
              h('button', {
                key: 'dismiss',
                type: 'button',
                style: S.buttonGhost,
                disabled: sending[item.id] === true,
                onClick: () => void onSkip(item.id),
              }, '关闭记录')),
          ])
        }
        return h('div', {
        key: item.id,
        style: { border: `1px solid ${COLOR.border}`, borderRadius: 10, padding: 12, marginBottom: 12 },
      }, [
        h('p', { key: 'meta', style: S.meta }, [
          h('span', { key: 'purpose' }, `来源：${item.purposeName ?? PURPOSE_NAMES[item.purpose] ?? '对话'}`),
          item.step > 0 ? h('span', { key: 'step' }, `第 ${item.step} 步`) : null,
          item.isSubagent
            ? h('span', {
                key: 'sub',
                style: {
                  padding: '0 6px', borderRadius: 4, fontSize: 11,
                  color: '#9a7bd6', background: '#9a7bd61a', border: '1px solid #9a7bd666',
                },
              }, `子代理 · ${String(item.sessionLabel ?? '').split('/').pop() || '未知'}`)
            : null,
          item.hiddenMessages > 0
            ? h('span', {
                key: 'hidden',
                style: { fontSize: 11, color: '#8a8f98' },
              }, `已省略 ${item.hiddenMessages} 条更早消息`)
            : null,
          h('span', { key: 'time' }, new Date(item.createdAt).toLocaleTimeString()),
        ]),
        Array.isArray(item.toolSchemas) && item.toolSchemas.some(tool => !/^subagent/i.test(tool.name))
          ? null
          : h(ToolsRow, { key: 'tools', tools: item.tools }),
        h(PromptView, { key: 'prompt', item }),
        Array.isArray(item.subagentTools) && item.subagentTools.length > 0
          ? h(SubagentPanel, { key: 'subagent', item, busy: sending[item.id] === true, onDispatch })
          : null,
        h(ToolPanel, { key: 'tool-calls', item, busy: sending[item.id] === true, onDispatch }),
        h('p', {
          key: 'answer-label',
          style: { margin: '14px 0 0', paddingTop: 10, borderTop: `1px solid ${COLOR.border}`, fontSize: 12, fontWeight: 600, color: COLOR.secondary },
        }, '你的回答'),
        h(EffortBanner, { key: 'effort', item }),
        h('textarea', {
          key: 'answer',
          value: drafts[item.id] ?? '',
          rows: 4,
          placeholder: '在这里作答，支持多行；Ctrl/Cmd+Enter 提交',
          onChange: event => onDraft(item.id, event.target.value),
          onKeyDown: event => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void onSubmit(item.id)
            }
          },
          style: { ...S.input, width: '100%', boxSizing: 'border-box', resize: 'vertical', margin: '8px 0 10px', fontFamily: 'inherit', lineHeight: 1.55 },
        }),
        h('div', { key: 'actions', style: { display: 'flex', gap: 8, rowGap: 8, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' } }, [
          h('button', {
            key: 'refuse',
            type: 'button',
            title: REFUSAL_TEXT,
            style: { ...S.buttonGhost, padding: '4px 12px', fontSize: 12, color: '#b4544a', borderColor: '#d9a79f' },
            disabled: sending[item.id] === true,
            onClick: () => void onRefuse(item.id),
          }, '拒答'),
          h('div', { key: 'right', style: { display: 'flex', gap: 8, alignItems: 'center' } }, [
            h('button', {
              key: 'skip',
            type: 'button',
            style: { ...S.buttonGhost, opacity: 0.75, padding: '4px 10px', fontSize: 12 },
            disabled: sending[item.id] === true,
            onClick: () => void onSkip(item.id),
          }, '跳过本条'),
          h('button', {
            key: 'submit',
            type: 'button',
            style: S.button,
            disabled: sending[item.id] === true || (drafts[item.id] ?? '').trim() === '',
            onClick: () => void onSubmit(item.id),
            }, sending[item.id] === true ? '提交中…' : '提交答案'),
          ]),
        ]),
      ])
      })
    }

    /**
     * Top strip of the Desk view: shows the current session title and lets the
     * human rename the conversation. Renaming appends a `session/title` event
     * with the `user` source, so it also pins the title and future turns stop
     * auto-regenerating it.
     */
    function RenameBar({ ctx, sessionId }) {
      const [title, setTitle] = useState('')
      const [draft, setDraft] = useState('')
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [open, setOpen] = useState(false)
      const edited = useRef(false)

      useEffect(() => {
        if (sessionId === undefined || ctx === undefined || typeof ctx.get !== 'function') return
        const sessions = ctx.get('sessions')
        const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined
        const face = binding && binding.session && binding.session.projections
          ? binding.session.projections.faceOf('title')
          : undefined
        if (face === undefined) return
        const read = () => {
          const value = face.getSnapshot()
          // The logged `title` projection's client view is the title string
          // itself (nullable before the first title event).
          const next = typeof value === 'string' ? value : value && typeof value.title === 'string' ? value.title : ''
          setTitle(next)
          if (!edited.current) setDraft(next)
        }
        read()
        return face.subscribe(read)
      }, [ctx, sessionId])

      const save = async () => {
        const next = draft.trim()
        if (next === '' || busy || sessionId === undefined) return
        const sessions = ctx && typeof ctx.get === 'function' ? ctx.get('sessions') : undefined
        if (!sessions || typeof sessions.using !== 'function') {
          setNote('会话服务还没就绪，稍后再试')
          return
        }
        if (typeof sessions.binding === 'function' && sessions.binding(sessionId) === undefined) {
          setNote('会话还没准备好，稍后再试')
          return
        }
        setBusy(true)
        setNote('')
        try {
          const result = await sessions.using(sessionId, { source: 'humAnBeIng' }, ref => ref.binding.session.rename(next))
          if (!result || result.ok !== true) {
            throw new Error(result && result.error ? result.error.message : '重命名失败')
          }
          edited.current = false
          setTitle(result.value.title)
          setDraft(result.value.title)
          setNote(`已重命名为「${result.value.title}」`)
        } catch (err) {
          setNote(String((err && err.message) || err))
        } finally {
          setBusy(false)
        }
      }

      if (!open) {
        return h('div', {
          style: { display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 10px' },
        }, [
          h('span', { key: 'l', style: { fontSize: 12, color: COLOR.secondary, flex: 'none' } }, '对话名'),
          h('span', {
            key: 't',
            style: { fontSize: 12, color: COLOR.text, flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, title === '' ? '未命名' : title),
          h('button', {
            key: 'o', type: 'button', onClick: () => { setOpen(true); setNote('') },
            style: { ...S.buttonGhost, padding: '3px 10px', fontSize: 12, flex: 'none' },
          }, '改名'),
        ])
      }

      return h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          margin: '0 0 14px', padding: '10px 12px', borderRadius: 10,
          border: `1px solid ${COLOR.border}`, background: COLOR.card,
        },
      }, [
        h('span', { key: 'l', style: { fontSize: 12, color: COLOR.secondary, flex: 'none' } }, '对话名'),
        h('input', {
          key: 'i',
          value: draft,
          placeholder: title === '' ? '给这个对话起个名字' : title,
          onChange: event => { edited.current = true; setDraft(event.target.value); setNote('') },
          onKeyDown: event => { if (event.key === 'Enter') { event.preventDefault?.(); void save() } },
          style: { ...S.input, flex: '1 1 220px', minWidth: 160, padding: '6px 10px', fontSize: 13 },
        }),
        h('button', {
          key: 'b', type: 'button', onClick: () => void save(), disabled: busy,
          style: { ...S.buttonGhost, padding: '6px 14px', opacity: busy ? 0.6 : 1 },
        }, busy ? '保存中…' : '重命名'),
        h('button', {
          key: 'c', type: 'button', disabled: busy,
          onClick: () => { setOpen(false); setDraft(title); setNote(''); edited.current = false },
          style: { ...S.buttonGhost, padding: '6px 12px', border: 'none' },
        }, '取消'),
        note === '' ? null : h('span', {
          key: 'n',
          style: {
            fontSize: 12,
            color: note.startsWith('已')
              ? 'var(--dsw-alias-state-success-primary, #18a058)'
              : 'var(--dsw-alias-state-error-primary, #d03050)',
          },
        }, note),
      ])
    }

    /** The Settings page: name editor + human request inbox. */
    function SettingsPage(props) {
      const [profile, setProfile] = useState(undefined)
      const [nameDraft, setNameDraft] = useState('')
      const [saving, setSaving] = useState(false)
      const desk = useInbox()

      useEffect(() => {
        let alive = true
        api('/profile')
          .then(payload => {
            if (!alive) return
            setProfile(payload)
            setNameDraft(payload?.userName ?? '')
            if (payload?.writeError) desk.setError(payload.writeError)
          })
          .catch(cause => { if (alive) desk.setError(String(cause?.message ?? cause)) })
        return () => { alive = false }
      }, [])

      const saveName = useCallback(async event => {
        event?.preventDefault?.()
        if (saving) return
        setSaving(true)
        desk.setError('')
        desk.setNotice('')
        try {
          const payload = await post('/profile', { userName: nameDraft })
          setProfile(current => ({ ...(current ?? {}), ...payload, configured: true }))
          desk.setNotice(`已确认。模型选择栏里现在是：${payload.modelName}`)
        } catch (cause) {
          desk.setError(String(cause?.message ?? cause))
        } finally {
          setSaving(false)
        }
      }, [nameDraft, saving, desk.setError, desk.setNotice])

      const configured = profile?.configured === true
      const previewName = configured && profile?.modelName ? profile.modelName : `（填写姓名后出现）${MODEL_SUFFIX}`

      return h('div', { style: S.section, ...props?.style }, [
        h('h1', { key: 'title', style: S.h1 }, 'dsh_costx0_api'),
        h('p', { key: 'sub', style: S.sub },
          '一个没有参数的“模型”：调用它时，问题和上下文会被送到这里，等你亲手回答后原路返回。推理等级只是给人类的提示，真正决定答案浓度的还是你。'),

        desk.error === '' ? null : h('p', { key: 'err', style: S.error }, desk.error),
        desk.notice === '' ? null : h('p', { key: 'ok', style: S.notice }, desk.notice),

        h('section', { key: 'model', style: S.card }, [
          h('h2', { key: 't', style: S.cardTitle }, '模型身份'),
          h('p', { key: 'p', style: { margin: '0 0 10px' } },
            '模型选择栏中的名字：', h('span', { style: S.code }, previewName)),
          h('h2', { key: 'e', style: S.cardTitle }, '推理等级'),
          h('p', { key: 'ep', style: { margin: 0, color: COLOR.secondary, fontSize: 13 } },
            '在选择器里可选 ', h('span', { style: S.code }, '摸鱼 / 认真 / 深思'),
            ' 三档；它只会随请求一起送进下方收件箱，作为你回答时的提示。'),
        ]),

        h('form', { key: 'name', style: S.card, onSubmit: saveName }, [
          h('h2', { key: 't', style: S.cardTitle }, '你的名字'),
          h('label', { key: 'l', style: S.label, htmlFor: 'dsh-costx0-name' }, '用于生成模型名（最多 24 个字符）'),
          h('div', { key: 'r', style: S.row }, [
            h('input', {
              key: 'i',
              id: 'dsh-costx0-name',
              type: 'text',
              value: nameDraft,
              maxLength: 24,
              placeholder: '比如：小王',
              onChange: event => setNameDraft(event.target.value),
              style: S.input,
            }),
            h('button', { key: 'b', type: 'submit', style: S.button, disabled: saving }, saving ? '保存中…' : '确认'),
          ]),
        ]),

        h('section', { key: 'inbox', style: S.card }, [
          h('h2', { key: 't', style: S.cardTitle }, `待回答（${desk.inbox.length}）`),
          h('p', { key: 'hint', style: { margin: '0 0 12px', color: COLOR.secondary, fontSize: 13 } },
            '当会话里调用 dsh_costx0_api 时，请求会出现在这里；回答会在原会话里以流式文本返回。打开任意会话后，也可以直接点顶部的 humAn beIng 标签作答。'),
          h(InboxList, {
            items: desk.inbox,
            drafts: desk.drafts,
            sending: desk.sending,
            onDraft: desk.setDraft,
            onSubmit: desk.submitAnswer,
            onRefuse: desk.refuseAnswer,
            onDispatch: desk.dispatchTool,
            onSkip: desk.skipAnswer,
          }),
        ]),
      ])
    }

    /**
     * The Conversation view tab: pending requests inline with the session, so
     * the human can answer without switching away from the chat. The view is
     * global (one queue), but it is only reachable while a session is open; the
     * Settings page stays the always-available fallback.
     */
    function DeskView({ slotsProps, ctx }) {
      const sessionId = slotsProps && slotsProps.sessionId
      const [profile, setProfile] = useState(undefined)
      const desk = useInbox()

      useEffect(() => {
        let alive = true
        api('/profile')
          .then(payload => { if (alive) setProfile(payload) })
          .catch(() => { /* the inbox poller still works */ })
        return () => { alive = false }
      }, [])

      const configured = profile?.configured === true
      const modelName = profile?.modelName || `（未填写姓名）${MODEL_SUFFIX}`
      // This view speaks for one conversation: show its own requests plus
      // subagent requests (labelled), so delegated work cannot get stuck here.
      const mine = desk.inbox.filter(item => item.isSubagent || !item.sessionId || item.sessionId === sessionId)

      return h('div', {
        'data-dsh-costx0-desk': '1',
        style: {
          height: '100%', flex: '1 1 0', minHeight: 0, overflow: 'auto', boxSizing: 'border-box',
          padding: '18px 24px 40px', color: COLOR.text, fontSize: 14, lineHeight: 1.6,
          background: 'var(--dsw-alias-bg-base, #ffffff)',
        },
      }, [
        sessionId === undefined ? null : h(RenameBar, { key: 'rename', ctx, sessionId }),
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', margin: '0 0 14px' } }, [
          h('h1', { key: 't', style: { fontSize: 17, fontWeight: 700, margin: 0 } }, 'humAn beIng'),
          h('span', { key: 'm', style: { color: COLOR.secondary, fontSize: 13 } }, modelName),
          h('span', { key: 'c', style: { color: COLOR.secondary, fontSize: 13 } }, `待回答 ${mine.length}`),
        ]),
        configured ? null : h('p', { key: 'cfg', style: { margin: '0 0 14px', color: COLOR.secondary, fontSize: 13 } },
          '还没有填写姓名：先到 设置 → dsh_costx0_api 填个名字，模型选择栏里才会出现你的专属模型。'),
        desk.error === '' ? null : h('p', { key: 'err', style: S.error }, desk.error),
        desk.notice === '' ? null : h('p', { key: 'ok', style: S.notice }, desk.notice),
        h('div', { key: 'list', style: { maxWidth: 880, margin: '0 auto' } }, h(InboxList, {
          items: mine,
          drafts: desk.drafts,
          sending: desk.sending,
          empty: configured
            ? `没有待回答的请求。把模型切到 ${modelName} 并发一句话，问题就会出现在这里。`
            : '现在没有待回答的请求。',
          onDraft: desk.setDraft,
          onSubmit: desk.submitAnswer,
          onRefuse: desk.refuseAnswer,
          onDispatch: desk.dispatchTool,
          onSkip: desk.skipAnswer,
        })),
      ])
    }

    // The composer belongs to the conversation shell, not to this view. The
    // proven pattern (as in dsh-context) is a package-owned <style> element plus
    // a guard on the conversation scroll area that contains the composer seat.
    const DESK_CSS = [
      '[data-conversation-scroll]:has([data-dsh-costx0-desk]) > [data-composer-seat]{display:none!important}',
      '[data-conversation-scroll]:has([data-dsh-costx0-desk]) > [data-width-handle]{display:none!important}',
    ].join('\n')
    const DESK_CSS_ID = 'dsh_costx0_api/desk.css'

    function injectDeskStyle() {
      if (typeof document === 'undefined' || document.head === undefined || document.head === null) {
        return () => {}
      }
      const found = document.querySelector(`style[data-plugin-css=${JSON.stringify(DESK_CSS_ID)}]`)
      if (found !== null) return () => {}
      const element = document.createElement('style')
      element.dataset.plugin = 'dsh_costx0_api'
      element.dataset.pluginCss = DESK_CSS_ID
      element.textContent = DESK_CSS
      document.head.appendChild(element)
      return () => { element.remove() }
    }

    function apply(ctx) {
      ctx.effect(() => injectDeskStyle(), 'dsh_costx0_api: hide the chat composer in the desk view')

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: SECTION_ID,
        order: 36,
        label: 'dsh_costx0_api',
      }, props => h(SettingsPage, props)))

      ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
        name: 'settings.onboarding',
        id: 'dsh-costx0-api-welcome',
        order: -40,
      }, props => h(WelcomeGate, props)))

      // The screenshot's 对话/轨迹/审批/上下文 tab row is the `conversation.view`
      // list slot; order 50 keeps us after the shipped views and before "…".
      // `inject` forwards the owner's sessionId so the rename strip can act on
      // the conversation currently in front of the human.
      ctx.slots.inject('conversation.view', () => ctx.slots.register({
        name: 'conversation.view',
        id: 'dsh-costx0-api.desk',
        order: 50,
        label: 'humAn beIng',
        inject: sessionId => ({ sessionId }),
      }, props => h(DeskView, { slotsProps: props, ctx })))
    }

    exports.apply = apply
    exports.inject = ['slots']
    exports.name = 'dsh_costx0_api'
    return module.exports
  },
})
