/**
 * Offline smoke test for the settings page (client half).
 *
 * The browser bundle is a lazy-CJS factory, so this test loads it exactly the
 * way the module loader does — a fake `window.__ModuleLoader__`, a `require`
 * that returns a tiny React-compatible shim — and then renders the settings
 * section by hand: mount, flush the effects, drive the inputs, click the
 * buttons and assert the requests the page sends.
 *
 *   node scripts/smoke-client.mjs
 */
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const failures = []
let checks = 0
function check(ok, label, detail) {
  checks += 1
  if (ok) console.log(`  ok   ${label}`)
  else {
    failures.push(label)
    console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  }
}

/** Minimal React shim: elements as plain objects, hooks backed by the render context. */
function createShim() {
  let dispatcher = null
  return {
    api: {
      createElement: (type, props, ...children) => ({
        type,
        props: props ?? {},
        children: children.flat(Infinity).filter(child => child !== false && child !== null && child !== undefined),
      }),
      useState: initial => dispatcher.useState(initial),
      useEffect: (fn, deps) => dispatcher.useEffect(fn, deps),
      useCallback: (fn, deps) => dispatcher.useCallback(fn, deps),
      useMemo: (fn, deps) => dispatcher.useMemo(fn, deps),
    },
    setDispatcher(next) {
      dispatcher = next
    },
  }
}

/** Load the client bundle and return its exports plus the registered slot. */
async function loadBundle() {
  const code = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const shim = createShim()
  let registration
  let activeFetch = () => Promise.reject(new Error('fetch is not stubbed'))
  const sandbox = {
    window: { __ModuleLoader__: { load: definition => { registration = definition } } },
    fetch: (...args) => activeFetch(...args),
    setTimeout,
    clearTimeout,
    console,
  }
  sandbox.globalThis = sandbox
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  if (registration === undefined) throw new Error('the bundle registered no module')
  const exports = registration.factory(name => {
    if (name !== 'react') throw new Error(`unexpected require(${name})`)
    return shim.api
  })
  let slot
  const ctx = {
    effect: fn => {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    locale: { bind: () => key => key, register: () => () => {} },
    slots: {
      inject: (_owner, callback) => callback(),
      register: (declaration, component) => {
        slot = { declaration, component }
        return () => {}
      },
    },
  }
  exports.apply(ctx)
  if (slot === undefined) throw new Error('the settings section was not registered')
  return { exports, slot, shim, registration, setFetch: fn => { activeFetch = fn } }
}

/** A hook-backed instance of one component, rendered by hand. */
function mount(component, props, shim) {
  const states = []
  const callbacks = []
  const memos = []
  const effects = []
  let cursor = 0
  let dirty = false

  const dispatcher = {
    useState(initial) {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], next => {
        states[index] = typeof next === 'function' ? next(states[index]) : next
        dirty = true
      }]
    },
    useCallback(fn) {
      const index = cursor++
      if (!(index in callbacks)) callbacks[index] = fn
      return callbacks[index]
    },
    useMemo(fn) {
      const index = cursor++
      if (!(index in memos)) memos[index] = fn()
      return memos[index]
    },
    useEffect(fn) {
      cursor += 1
      effects.push(fn)
    },
  }

  /** Render nested function components the way a real renderer would. */
  const expand = node => {
    if (Array.isArray(node)) return node.map(expand)
    if (node === null || typeof node !== 'object') return node
    if (typeof node.type === 'function') {
      return expand(node.type({ ...node.props, children: node.children.length > 0 ? node.children : undefined }))
    }
    return { ...node, children: (node.children ?? []).map(expand) }
  }

  const render = () => {
    cursor = 0
    effects.length = 0
    shim.setDispatcher(dispatcher)
    const tree = expand(component(props))
    for (const effect of effects) {
      const disposer = effect()
      if (typeof disposer === 'function') disposers.push(disposer)
    }
    return tree
  }
  const disposers = []

  const flush = async (rounds = 6) => {
    let tree = render()
    for (let round = 0; round < rounds; round += 1) {
      await new Promise(resolve => setImmediate(resolve))
      if (!dirty) break
      dirty = false
      tree = render()
    }
    return tree
  }

  return { render, flush, unmount: () => { for (const dispose of disposers) dispose() } }
}

/** Every element in a tree. */
function elements(tree, out = []) {
  if (tree === null || tree === undefined || typeof tree !== 'object') return out
  if (Array.isArray(tree)) {
    for (const node of tree) elements(node, out)
    return out
  }
  if (tree.type !== undefined) out.push(tree)
  for (const child of tree.children ?? []) elements(child, out)
  return out
}

/** Visible text of a tree. */
function text(tree) {
  if (tree === null || tree === undefined) return ''
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (Array.isArray(tree)) return tree.map(text).join(' ')
  if (typeof tree === 'object') return (tree.children ?? []).map(text).join(' ')
  return ''
}

/** First element matching a predicate. */
function find(tree, predicate) {
  return elements(tree).find(predicate)
}

/** Every element matching a predicate. */
function where(tree, predicate) {
  return elements(tree).filter(predicate)
}

/** Response stand-in for the stubbed fetch. */
function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  }
}

/** A stubbed fetch with scripted answers and a request log. */
function stubFetch(routes) {
  const log = []
  const fetch = async (path, init = {}) => {
    const method = init.method ?? 'GET'
    const body = init.body === undefined ? undefined : JSON.parse(init.body)
    log.push({ path, method, body })
    const handler = routes[`${method} ${path}`]
    if (handler === undefined) return response({ ok: false, error: `no stub for ${method} ${path}` }, 404)
    try {
      return response(await handler(body))
    } catch (error) {
      return response({ ok: false, error: String(error?.message ?? error) }, 400)
    }
  }
  return { fetch, log }
}

const STATE = {
  ok: true,
  token: { configured: true, source: 'store', writable: true },
  bot: { id: 777, username: 'dsh_publish_bot', name: 'DSH publish' },
  config: {
    chatId: '-1001234567890',
    targets: { news: '-1009999999999' },
    format: 'markdown',
    silent: false,
    noPreview: false,
    pin: false,
    tokenRef: 'TELEGRAM_BOT_TOKEN',
    apiBase: 'https://api.telegram.org',
    routes: '/api/telegram-publish',
    tool: 'telegram_publish',
    command: 'tg',
  },
}

const bundle = await loadBundle()
check(bundle.registration.id === 'dsh-telegram-publish', 'bundle registers the package id', bundle.registration.id)
check(Array.isArray(bundle.exports.inject) && bundle.exports.inject.includes('slots'), 'client injects slots', JSON.stringify(bundle.exports.inject))
check(bundle.slot.declaration.name === 'settings.section', 'settings section registered', bundle.slot.declaration.name)
check(typeof bundle.slot.declaration.label === 'function', 'section exposes a label')

console.log('settings page — client half')

// 1. The loading state renders before the first answer arrives.
{
  const { fetch } = stubFetch({ 'GET /api/telegram-publish/state': () => STATE })
  bundle.setFetch(fetch)
  const instance = mount(bundle.slot.component, {}, bundle.shim)
  const tree = instance.render()
  check(/Загружаю настройки/.test(text(tree)), 'shows the loading line', text(tree).slice(0, 120))
  await instance.flush()
}

// 2. The ready state shows the token badge, the bot, the chat and the targets.
{
  const { fetch } = stubFetch({ 'GET /api/telegram-publish/state': () => STATE })
  bundle.setFetch(fetch)
  const instance = mount(bundle.slot.component, {}, bundle.shim)
  const tree = await instance.flush()
  const markup = text(tree)
  check(/Токен сохранён/.test(markup), 'token badge reports the saved token', markup.slice(0, 160))
  check(/@dsh_publish_bot/.test(markup), 'bot username is shown', markup.slice(0, 200))
  const chat = find(tree, node => node.props?.id === 'tg-chat')
  check(chat?.props.value === '-1001234567890', 'chat input carries the saved chat', chat?.props.value)
  const targets = find(tree, node => node.props?.id === 'tg-targets')
  check(targets?.props.value === 'news = -1009999999999', 'targets textarea carries the saved targets', targets?.props.value)
  const format = find(tree, node => node.props?.id === 'tg-format')
  check(format?.props.value === 'markdown', 'format select carries the saved format', format?.props.value)
  const switches = where(tree, node => node.props?.role === 'switch')
  check(switches.length === 3, 'three delivery switches', String(switches.length))
  check(switches.every(node => node.props['aria-checked'] === false), 'switches start unchecked')
  check(/telegram_publish/.test(markup) === false, 'page copy does not leak the tool name')
  instance.unmount()
}

// 3. Saving the bot token posts to /token and clears the field.
{
  const { fetch, log } = stubFetch({
    'GET /api/telegram-publish/state': () => STATE,
    'POST /api/telegram-publish/token': () => ({ ok: true, bot: { username: 'dsh_publish_bot' }, token: { configured: true } }),
  })
  bundle.setFetch(fetch)
  const instance = mount(bundle.slot.component, {}, bundle.shim)
  let tree = await instance.flush()
  const token = find(tree, node => node.props?.id === 'tg-token')
  check(token?.props.type === 'password', 'token field is masked')
  token.props.onChange({ target: { value: '123456:AAHnew-token-for-tests-111' } })
  tree = await instance.flush()
  const save = find(tree, node => node.type === 'button' && /Сохранить токен/.test(text(node)))
  check(save !== undefined, 'save token button exists')
  save.props.onClick()
  tree = await instance.flush()
  const posted = log.find(entry => entry.path.endsWith('/token'))
  check(posted?.method === 'POST', 'token saved through POST /token', JSON.stringify(posted?.body))
  check(posted?.body?.value === '123456:AAHnew-token-for-tests-111', 'the typed token is sent')
  check(log.filter(entry => entry.path.endsWith('/state')).length >= 2, 'the page reloads the state after saving')
  instance.unmount()
}

// 4. Saving settings posts the parsed config, including the targets textarea.
{
  const { fetch, log } = stubFetch({
    'GET /api/telegram-publish/state': () => STATE,
    'POST /api/telegram-publish/config': body => ({ ok: true, config: { ...STATE.config, ...body } }),
    'POST /api/telegram-publish/test': () => ({ ok: true, text: 'Published to -1001234567890 (message 501)' }),
  })
  bundle.setFetch(fetch)
  const instance = mount(bundle.slot.component, {}, bundle.shim)
  let tree = await instance.flush()
  const chat = find(tree, node => node.props?.id === 'tg-chat')
  chat.props.onChange({ target: { value: '-1009999999999' } })
  const targets = find(tree, node => node.props?.id === 'tg-targets')
  targets.props.onChange({ target: { value: 'news = -1009999999999\ndev = @dev_channel' } })
  tree = await instance.flush()
  const saveButton = where(tree, node => node.type === 'button').find(node => /Сохранить настройки/.test(text(node)))
  check(saveButton !== undefined, 'save settings button exists')
  saveButton.props.onClick()
  tree = await instance.flush()
  const posted = log.find(entry => entry.path.endsWith('/config'))
  check(posted?.method === 'POST', 'settings saved through POST /config', JSON.stringify(posted?.body))
  check(posted?.body?.chatId === '-1009999999999', 'new chat id sent', posted?.body?.chatId)
  check(posted?.body?.targets?.dev === '@dev_channel', 'targets parsed from the textarea', JSON.stringify(posted?.body?.targets))
  check(posted?.body?.format === 'markdown', 'format sent')

  const test = find(tree, node => node.type === 'button' && /тестовое сообщение/.test(text(node)))
  test.props.onClick()
  tree = await instance.flush()
  check(log.some(entry => entry.path.endsWith('/test')), 'test message requested')
  instance.unmount()
}

// 5. A failing state read is reported instead of rendering a dead page.
{
  const { fetch } = stubFetch({})
  bundle.setFetch(fetch)
  const instance = mount(bundle.slot.component, {}, bundle.shim)
  const tree = await instance.flush()
  check(/Не удалось прочитать настройки/.test(text(tree)), 'load failure is reported', text(tree).slice(0, 160))
  check(/Перезагрузите DSH/.test(text(tree)), 'the page explains the missing service')
  instance.unmount()
}

// 6. Invalid input is refused before it reaches the Host.
{
  const { fetch, log } = stubFetch({
    'GET /api/telegram-publish/state': () => STATE,
    'POST /api/telegram-publish/config': () => ({ ok: true }),
  })
  bundle.setFetch(fetch)
  const instance = mount(bundle.slot.component, {}, bundle.shim)
  let tree = await instance.flush()
  const chat = find(tree, node => node.props?.id === 'tg-chat')
  chat.props.onChange({ target: { value: 'not a chat' } })
  tree = await instance.flush()
  const saveButton = where(tree, node => node.type === 'button').find(node => /Сохранить настройки/.test(text(node)))
  saveButton.props.onClick()
  tree = await instance.flush()
  check(!log.some(entry => entry.path.endsWith('/config')), 'invalid chat never reaches the Host')
  check(/Похоже на ошибку в id чата/.test(text(tree)), 'the page explains the invalid chat id')
  instance.unmount()
}

console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (failures.length > 0) {
  console.log(`FAILED: ${failures.join('; ')}`)
  process.exitCode = 1
}
