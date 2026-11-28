/**
 * Offline smoke test for the settings page transport: the six routes the
 * browser half calls, exercised against a mock Bot API and a fake Host context.
 *
 *   node scripts/smoke-settings.mjs
 */
import { createServer } from 'node:http'
import { apply } from '../index.js'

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

/** Mock Bot API: getMe, getUpdates, sendMessage, pinChatMessage. */
function startServer() {
  const calls = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('utf8')
    const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(request.url ?? '')
    const json = payload => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(payload))
    if (match === null) {
      response.writeHead(404).end()
      return
    }
    const [, token, method] = match
    calls.push({ token, method, body })
    if (method === 'getMe') {
      if (token === '000:bad') {
        response.writeHead(401, { 'content-type': 'application/json' })
          .end(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }))
        return
      }
      json({ ok: true, result: { id: 777, is_bot: true, first_name: 'DSH publish', username: 'dsh_publish_bot' } })
      return
    }
    if (method === 'getUpdates') {
      json({
        ok: true,
        result: [
          { update_id: 1, message: { chat: { id: -1001234567890, type: 'supergroup', title: 'Team room', username: 'team_room' } } },
          { update_id: 2, message: { chat: { id: -1009999999999, type: 'group', title: 'News' } } },
          { update_id: 3, message: { chat: { id: 42, type: 'private', first_name: 'Ana' } } },
        ],
      })
      return
    }
    if (method === 'sendMessage' || method === 'sendPhoto' || method === 'sendDocument') {
      json({ ok: true, result: { message_id: 501, chat: { id: -1001234567890 } } })
      return
    }
    if (method === 'pinChatMessage') {
      json({ ok: true, result: true })
      return
    }
    json({ ok: false, error_code: 400, description: `unknown method ${method}` })
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve({ server, calls, port: server.address().port }))
  })
}

/** Host context stand-in with the services the settings routes touch. */
function fakeContext({ token = '123456:AAHfake-token-for-tests-000' } = {}) {
  const routes = new Map()
  const state = { token, rowConfig: { tokenRef: 'TELEGRAM_BOT_TOKEN', chatId: '-1001234567890' }, commands: [], tools: [] }
  const ctx = {
    logger: { warn() {} },
    fiber: { entry: { id: 'telegram-publish' } },
    effect(fn) {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    inject: (_names, callback) => callback(ctx),
    commands: { register: command => state.commands.push(command) },
    tools: { register: tool => state.tools.push(tool) },
    webServer: {
      register: route => {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    credentials: {
      async resolve(ref) {
        return ref === 'TELEGRAM_BOT_TOKEN' && state.token !== undefined ? { value: state.token, source: 'store' } : undefined
      },
      async describe(ref) {
        return { configured: ref === 'TELEGRAM_BOT_TOKEN' && state.token !== undefined, source: 'store', writable: true }
      },
      async set(ref, value) {
        state.token = value
        return undefined
      },
      async unset() {
        state.token = undefined
        return undefined
      },
    },
    get(name) {
      if (name === 'configEditor') {
        return {
          async edit(_entry, mutate) {
            state.rowConfig = mutate(state.rowConfig)
            return state.rowConfig
          },
        }
      }
      if (name === 'credentials') return ctx.credentials
      return undefined
    },
  }
  return { ctx, routes, state }
}

/** The authority the routes accept: loopback name plus the socket's own port. */
const FAKE_HOST = '127.0.0.1:3874'
const FAKE_PORT = 3874

/** Minimal request: an async-iterable body with a loopback socket. */
function request({ method = 'GET', body, remoteAddress = '127.0.0.1', headers = {} } = {}) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  const merged = { host: FAKE_HOST, ...headers }
  if (method !== 'GET' && merged.origin === undefined) merged.origin = `http://${FAKE_HOST}`
  return {
    method,
    headers: merged,
    socket: { remoteAddress, localPort: FAKE_PORT },
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) yield chunk
    },
  }
}

/** Response stand-in that resolves when the route ends it. */
function response() {
  let resolve
  const done = new Promise(r => { resolve = r })
  const out = { status: 0, body: undefined, headers: {} }
  return {
    out,
    done,
    writeHead(status, headers) {
      out.status = status
      out.headers = headers ?? {}
      return this
    },
    end(body) {
      out.body = typeof body === 'string' && body !== '' ? JSON.parse(body) : undefined
      resolve(out)
    },
  }
}

/** Call one route and wait for its answer. */
async function call(routes, path, { method = 'GET', body, headers } = {}) {
  const route = routes.get(path)
  if (route === undefined) throw new Error(`no route ${path}`)
  const res = response()
  route.handler(request({ method, body, headers }), res)
  await res.done
  return res.out
}

const api = await startServer()
const base = `http://127.0.0.1:${api.port}`
const { ctx, routes, state } = fakeContext()
apply(ctx, { apiBase: base, chatId: '-1001234567890', tokenRef: 'TELEGRAM_BOT_TOKEN' })

console.log('settings routes — mock Bot API')
check(routes.size === 6, 'six routes registered', String(routes.size))
check(routes.has('/api/telegram-publish/state'), 'state route')
check(routes.has('/api/telegram-publish/config'), 'config route')
check(routes.has('/api/telegram-publish/token'), 'token route')
check(routes.has('/api/telegram-publish/token/remove'), 'token remove route')
check(routes.has('/api/telegram-publish/test'), 'test route')
check(routes.has('/api/telegram-publish/discover'), 'discover route')

// 1. State carries the token status, the bot identity and the settings.
{
  const answer = await call(routes, '/api/telegram-publish/state')
  check(answer.status === 200 && answer.body.ok === true, 'state answers ok', JSON.stringify(answer.body))
  check(answer.body.token?.configured === true, 'state reports a configured token')
  check(answer.body.bot?.username === 'dsh_publish_bot', 'state reports the bot identity', JSON.stringify(answer.body.bot))
  check(answer.body.config?.chatId === '-1001234567890', 'state reports the chat', answer.body.config?.chatId)
  check(answer.body.config?.routes === '/api/telegram-publish', 'state names the route prefix')
}

// 2. Saving settings goes through the config editor.
{
  const answer = await call(routes, '/api/telegram-publish/config', {
    method: 'POST',
    body: { chatId: '-1009999999999', targets: { news: '-1009999999999' }, format: 'html', silent: true, noPreview: true, pin: false },
  })
  check(answer.status === 200 && answer.body.ok === true, 'config saved', JSON.stringify(answer.body))
  check(state.rowConfig.chatId === '-1009999999999', 'chat written to the row config', state.rowConfig.chatId)
  check(state.rowConfig.format === 'html' && state.rowConfig.silent === true, 'switches written', JSON.stringify(state.rowConfig))
  check(state.rowConfig.targets?.news === '-1009999999999', 'targets written')
  check(state.rowConfig.tokenRef === 'TELEGRAM_BOT_TOKEN', 'tokenRef preserved', state.rowConfig.tokenRef)
}

// 3. Bad values are refused with a readable message.
{
  const answer = await call(routes, '/api/telegram-publish/config', { method: 'POST', body: { chatId: 'not-a-chat' } })
  check(answer.status === 400 && /chatId/.test(answer.body.error ?? ''), 'bad chat id refused', JSON.stringify(answer.body))
  const format = await call(routes, '/api/telegram-publish/config', { method: 'POST', body: { format: 'rst' } })
  check(format.status === 400 && /format/.test(format.body.error ?? ''), 'bad format refused', JSON.stringify(format.body))
}

// 4. A token is verified with getMe before it is stored.
{
  const answer = await call(routes, '/api/telegram-publish/token', { method: 'POST', body: { value: '123456:AAHnew-token-for-tests-111' } })
  check(answer.status === 200 && answer.body.ok === true, 'token accepted', JSON.stringify(answer.body))
  check(state.token === '123456:AAHnew-token-for-tests-111', 'token stored', state.token)
  check(api.calls.some(call => call.method === 'getMe'), 'getMe was called')

  const garbage = await call(routes, '/api/telegram-publish/token', { method: 'POST', body: { value: 'hello' } })
  check(garbage.status === 400 && /токен/i.test(garbage.body.error ?? ''), 'garbage token refused', JSON.stringify(garbage.body))
}

// 5. Removing the token clears the store.
{
  const answer = await call(routes, '/api/telegram-publish/token/remove', { method: 'POST', body: {} })
  check(answer.status === 200 && answer.body.ok === true, 'token removed', JSON.stringify(answer.body))
  check(state.token === undefined, 'store is empty')
  const answer2 = await call(routes, '/api/telegram-publish/state')
  check(answer2.body.token?.configured === false, 'state notices the missing token')
  state.token = '123456:AAHfake-token-for-tests-000'
}

// 6. Discovery lists groups and channels only.
{
  const answer = await call(routes, '/api/telegram-publish/discover', { method: 'POST', body: {} })
  check(answer.status === 200, 'discover answers', JSON.stringify(answer.body))
  check(answer.body.chats?.length === 2, 'two group chats listed', JSON.stringify(answer.body.chats))
  check(answer.body.chats?.every(chat => chat.type === 'group' || chat.type === 'supergroup' || chat.type === 'channel'), 'private chats filtered out')
  check(answer.body.chats?.[0]?.title === 'Team room', 'chat titles carried', answer.body.chats?.[0]?.title)
}

// 7. The test message is published through the shared publish path.
{
  api.calls.length = 0
  const answer = await call(routes, '/api/telegram-publish/test', { method: 'POST', body: {} })
  check(answer.status === 200 && answer.body.ok === true, 'test publish accepted', JSON.stringify(answer.body))
  check(answer.body.messageId === 501, 'test publish returns the message id', String(answer.body.messageId))
  check(api.calls.some(call => call.method === 'sendMessage'), 'sendMessage was called')
}

// 8. Guards: non-loopback callers and wrong methods.
{
  const route = routes.get('/api/telegram-publish/state')
  const res = response()
  route.handler({ method: 'GET', headers: {}, socket: { remoteAddress: '10.1.2.3' }, async *[Symbol.asyncIterator]() {} }, res)
  await res.done
  check(res.out.status === 403, 'remote caller refused', String(res.out.status))

  const wrong = await call(routes, '/api/telegram-publish/config', { method: 'GET' })
  check(wrong.status === 405, 'wrong method refused', String(wrong.status))
}

// 9. Missing token is explained, not thrown as an opaque failure.
// /test is rate-limited to one call per 2 s, so wait it out before the next one.
{
  state.token = undefined
  await new Promise(r => setTimeout(r, 2100))
  const answer = await call(routes, '/api/telegram-publish/test', { method: 'POST', body: {} })
  check(answer.status === 400 && /no bot token/i.test(answer.body.error ?? ''), 'missing token explained', JSON.stringify(answer.body))
}

api.server.close()

console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (failures.length > 0) {
  console.log(`FAILED: ${failures.join('; ')}`)
  process.exitCode = 1
}
