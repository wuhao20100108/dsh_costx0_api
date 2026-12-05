/**
 * Offline smoke test for the browser half: evaluates client.js under a minimal
 * ModuleLoader + React stand-in and checks the two Slot registrations and that
 * both components mount without throwing. Not shipped in the bundle.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const assert = (condition, message) => { if (!condition) throw new Error(`ASSERT: ${message}`) }
const source = fs.readFileSync(path.join(import.meta.dirname, '..', 'client.js'), 'utf8')

const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: value => [typeof value === 'function' ? value() : value, () => {}],
  useEffect: () => {},
  useCallback: fn => fn,
  useRef: value => ({ current: value }),
  Fragment: Symbol('Fragment'),
}

let bundle
const styleElements = []
const window = {
  __ModuleLoader__: {
    load({ id, factory }) {
      assert(id === 'dsh_costx0_api', `bundle id ${id}`)
      bundle = factory(name => {
        if (name === 'react') return React
        throw new Error(`unexpected require(${name})`)
      })
    },
  },
}
const context = vm.createContext({
  window,
  document: {
    baseURI: 'http://127.0.0.1:59120/',
    head: { appendChild: element => { styleElements.push(element) } },
    querySelector: () => null,
    createElement: tag => ({ tag, dataset: {}, textContent: '', remove() {} }),
  },
  URL,
  URLSearchParams,
  AbortController,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  fetch: (...args) => globalThis.fetch(...args),
  console,
})
new vm.Script(source, { filename: 'client.js' }).runInContext(context)

assert(bundle !== undefined, 'ModuleLoader.load called')
const registrations = []
const disposers = []
const ctx = {
  effect(callback) { disposers.push(callback()); return () => {} },
  slots: {
    inject(name, callback) { registrations.push({ name, value: callback() }) },
    register(options, component) { return { options, component } },
  },
}
bundle.apply(ctx)
assert(registrations.length === 3, `three slot injections, got ${registrations.length}`)
assert(registrations[0].name === 'settings.section', 'section slot name')
assert(registrations[0].value.options.id === 'dsh-costx0-api', 'section id')
assert(registrations[0].value.options.order === 36, 'section order')
assert(registrations[1].name === 'settings.onboarding', 'onboarding slot name')
assert(registrations[1].value.options.id === 'dsh-costx0-api-welcome', 'onboarding id')
assert(registrations[1].value.options.order === -40, 'onboarding order')
assert(registrations[2].name === 'conversation.view', 'desk view slot name')
assert(registrations[2].value.options.id === 'dsh-costx0-api.desk', 'desk view id')
assert(registrations[2].value.options.order === 50, 'desk view order')
assert(registrations[2].value.options.label === 'humAn beIng', 'desk view label')
assert(typeof registrations[2].value.options.inject === 'function', 'desk view inject')
assert(registrations[2].value.options.inject('s1').sessionId === 's1', 'desk view injects sessionId')

// Both lazy wrappers and components must at least build a tree without throwing.
const section = registrations[0].value.component({ close() {}, style: {} })
assert(section !== undefined, 'section renders')
const pageTree = section.type({ close() {}, style: {} })
assert(pageTree !== undefined, 'settings page builds')
const gate = registrations[1].value.component({ stepId: 'x', complete() {}, openSection() {} })
assert(gate !== undefined, 'welcome gate renders')
const gateTree = gate.type({ stepId: 'x', complete() {}, openSection() {} })
assert(gateTree === null, 'welcome gate stays hidden before the profile read settles')
const desk = registrations[2].value.component({ sessionId: 's1' })
assert(desk !== undefined, 'desk view renders')
const deskTree = desk.type(desk.props)
assert(deskTree !== undefined, 'desk view builds')

if (typeof globalThis.__DSH_IMPORT_HOOKS__ === 'undefined') {
  // Also parse the file as an ES module would not work (it is a plain script);
  // vm.Script above is the authoritative syntax check.
}
console.log('CLIENT SMOKE OK: slots registered and components build')
