/**
 * Offline smoke test: runs the Host half against a mock Bot API.
 *
 * The plugin talks to the URL named by the row's `apiBase`, so this test can
 * point it at 127.0.0.1 and assert the wire traffic without a bot token:
 * text publishing, named targets, markup fallback, media upload, pinning,
 * Bot API errors, the unconfigured cases and the /tg command.
 *
 *   node scripts/smoke.mjs
 */
import { createServer } from 'node:http'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const failures = []
let checks = 0
function check(ok, label, detail) {
  checks += 1
  if (ok) {
    console.log(`  ok   ${label}`)
  } else {
    failures.push(label)
    console.log(`  FAIL ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  }
}

/** Mock Bot API: records every call and answers like Telegram does. */
function startServer() {
  const calls = []
  let nextId = 100
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(request.url ?? '')
    if (match === null) {
      response.writeHead(404).end()
      return
    }
    const [, token, method] = match
    const text = body.toString('utf8')
    let decoded = text
    try {
      decoded = decodeURIComponent(text.replace(/\+/g, ' '))
    } catch {
      // Multipart bodies are not urlencoded: keep the raw text.
    }
    calls.push({ token, method, contentType: request.headers['content-type'] ?? '', text, size: body.length })
    const isForm = (request.headers['content-type'] ?? '').includes('multipart/form-data')
    const fields = isForm ? text : new URLSearchParams(text)
    const field = name => (isForm ? (/name="[^"]*"/.test(text) ? text : text) : fields.get(name))

    const json = (status, payload) => {
      response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(payload))
    }

    if (decoded.includes('chat not found')) {
      json(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' })
      return
    }
    if (decoded.includes('BADMARKUP') && /parse_mode/.test(text)) {
      json(400, { ok: false, error_code: 400, description: "Bad Request: can't parse entities: Unsupported start tag at byte offset 3" })
      return
    }
    if (method === 'pinChatMessage') {
      json(200, { ok: true, result: true })
      return
    }
    if (method === 'sendMessage' || method === 'sendPhoto' || method === 'sendDocument') {
      const chatId = isForm ? (/name="chat_id"\s*\r?\n\r?\n([^\r\n]+)/.exec(text)?.[1] ?? '-100') : (fields.get('chat_id') ?? '-100')
      nextId += 1
      json(200, { ok: true, result: { message_id: nextId, chat: { id: Number(chatId) } } })
      return
    }
    json(400, { ok: false, error_code: 400, description: `Bad Request: unknown method ${method}` })
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, calls, port })
    })
  })
}

/** A Host context stand-in: only the services this plugin touches. */
function fakeContext(options = {}) {
  const token = 'token' in options ? options.token : 'TEST:TOKEN'
  const directory = options.directory ?? process.cwd()
  const captured = { tool: undefined, command: undefined, warnings: [] }
  const ctx = {
    logger: { warn: message => captured.warnings.push(String(message)) },
    // Cordis hands the injected callback the same context with the service added.
    inject: (_names, callback) => callback(ctx),
    commands: { register: command => { captured.command = command } },
    tools: { register: definition => { captured.tool = definition } },
    workingDirectory: { get: () => directory },
    credentials: {
      resolve: async ref => (ref === 'TELEGRAM_BOT_TOKEN' && typeof token === 'string' && token !== '' ? { value: token, source: 'store' } : undefined),
      describe: async ref => ({ configured: ref === 'TELEGRAM_BOT_TOKEN' && typeof token === 'string' && token !== '', source: 'store' }),
    },
    // Cordis resolves services through the registry; a plugin must not read the
    // property directly, so the fake mirrors that contract.
    get(name) {
      return name === 'credentials' ? ctx.credentials : undefined
    },
  }
  return { ctx, captured }
}

const base = await startServer()
const { port } = base

async function scenario(config, options) {
  const { ctx, captured } = fakeContext(options)
  apply(ctx, { apiBase: `http://127.0.0.1:${port}`, ...config })
  if (captured.tool === undefined) throw new Error('tool was not registered')
  return { ctx, captured, tool: captured.tool, command: captured.command }
}

console.log('telegram_publish — mock Bot API')

// 1. Plain text into the default chat.
{
  base.calls.length = 0
  const { tool } = await scenario({ chatId: '-1001234567890' })
  const result = await tool.execute({ text: 'Привет из DSH' }, {})
  check(result.ok === true, 'publishes text', JSON.stringify(result))
  check(base.calls[0]?.method === 'sendMessage', 'calls sendMessage')
  check(base.calls[0]?.text.includes('%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82') || base.calls[0]?.text.includes('Привет'), 'sends the text')
  check(base.calls[0]?.text.includes('%2D1001234567890') || base.calls[0]?.text.includes('-1001234567890'), 'sends chat_id')
  check(base.calls[0]?.text.includes('parse_mode=markdown'), 'applies the configured format')
  check(result.messageId === 101, 'returns the message id', result.messageId)
  check(result.url === 'https://t.me/c/1234567890/101', 'builds a t.me link', result.url)
}

// 2. Named target overrides the default chat.
{
  base.calls.length = 0
  const { tool } = await scenario({ chatId: '-1001234567890', targets: { news: '-1009999999999' } })
  const result = await tool.execute({ text: 'в новости', target: 'news' }, {})
  check(result.ok === true && result.chatId === '-1009999999999', 'target selects another chat', JSON.stringify(result))
}

// 3. Explicit chatId wins over target and configuration.
{
  base.calls.length = 0
  const { tool } = await scenario({ chatId: '-1001234567890', targets: { news: '-1009999999999' } })
  const result = await tool.execute({ text: 'туда', target: 'news', chatId: '@my_channel' }, {})
  check(result.chatId === '@my_channel', 'explicit chatId wins', result.chatId)
  check(result.url === 'https://t.me/my_channel/103', 'builds a t.me link for a @channel name', String(result.url))
}

// 4. Broken markup falls back to plain text instead of failing the publish.
{
  base.calls.length = 0
  const { tool } = await scenario({ chatId: '-1001234567890' })
  const result = await tool.execute({ text: 'BADMARKUP <b>не закрыт' }, {})
  check(result.ok === true, 'retries as plain text', JSON.stringify(result))
  check(base.calls.length === 2, 'two attempts were made', String(base.calls.length))
  check(!base.calls[1]?.text.includes('parse_mode'), 'the retry has no parse_mode')
}

// 5. Bot API error surfaces as a failed result with Telegram's description.
{
  const { tool } = await scenario({ chatId: '-1001234567890' })
  const result = await tool.execute({ text: 'chat not found' }, {})
  check(result.ok === false, 'reports failure')
  check(/chat not found/.test(result.text), 'keeps the API description', result.text)
}

// 6. Document upload with a caption, plus a pin.
{
  const directory = await mkdtemp(join(tmpdir(), 'tg-publish-'))
  await writeFile(join(directory, 'report.txt'), 'hello')
  base.calls.length = 0
  const { tool } = await scenario({ chatId: '-1001234567890', pin: true }, { directory })
  const result = await tool.execute({ text: 'отчёт', document: 'report.txt' }, {})
  check(result.ok === true, 'publishes a document', JSON.stringify(result))
  const send = base.calls.find(call => call.method === 'sendDocument')
  check(send !== undefined, 'calls sendDocument')
  check(send?.contentType.includes('multipart/form-data') === true, 'uploads multipart')
  check(send?.text.includes('report.txt') === true, 'names the file')
  check(base.calls.some(call => call.method === 'pinChatMessage'), 'pins when configured')
  await rm(directory, { recursive: true, force: true })
}

// 7. Limits and impossible requests.
{
  const { tool } = await scenario({ chatId: '-1001234567890' })
  const tooLong = await tool.execute({ text: 'x'.repeat(4097) }, {})
  check(tooLong.ok === false && /4096/.test(tooLong.text), 'refuses text over the limit', tooLong.text)
  const both = await tool.execute({ text: 'x', photo: 'a.png', document: 'b.pdf' }, {})
  check(both.ok === false && /either photo or document/.test(both.text), 'refuses photo and document together', both.text)
  const missing = await tool.execute({ document: 'nope.bin', text: 'x' }, {})
  check(missing.ok === false && /not found/.test(missing.text), 'reports a missing file', missing.text)
  const empty = await tool.execute({}, {})
  check(empty.ok === false && /nothing to publish/.test(empty.text), 'refuses an empty publish', empty.text)
}

// 8. Unconfigured destination and missing token.
{
  const { tool } = await scenario({})
  const result = await tool.execute({ text: 'куда?' }, {})
  check(result.ok === false && /no chat destination/.test(result.text), 'explains the missing destination', result.text)

  const { tool: uncredentialed } = await scenario({ chatId: '-1001234567890' }, { token: undefined })
  const missingToken = await uncredentialed.execute({ text: 'x' }, {})
  check(missingToken.ok === false && /no bot token/.test(missingToken.text), 'explains the missing token', missingToken.text)
}

// 9. /tg: status without arguments, publish with text.
{
  base.calls.length = 0
  const { command } = await scenario({ chatId: '-1001234567890', targets: { news: '-1009999999999' } })
  const status = await command.handler({ rawInput: '   ' })
  check(status.kind === 'success', '/tg reports success for status', JSON.stringify(status))
  check(/настроен/.test(status.text) && /news/.test(status.text), '/tg status shows the token and targets', status.text)
  const published = await command.handler({ rawInput: 'привет из /tg' })
  check(published.kind === 'success' && /Опубликовано/.test(published.text), '/tg publishes text', published.text)
  check(base.calls.some(call => call.method === 'sendMessage'), '/tg used sendMessage')
}

// 10. Stored tool definition is model-shaped.
{
  const { tool } = await scenario({ chatId: '-1001234567890' })
  check(tool.name === 'telegram_publish', 'tool name')
  check(typeof tool.description === 'string' && tool.description.length > 40, 'tool description')
  const properties = Object.keys(tool.parameters?.properties ?? {})
  check(properties.includes('text') && properties.includes('chatId') && properties.includes('photo') && properties.includes('document'), 'tool parameters', properties.join(','))
  check(typeof tool.execute === 'function', 'tool has execute')
  check(typeof tool.output?.render === 'function', 'tool declares output render')
}

base.server.close()

console.log(`\n${checks - failures.length}/${checks} checks passed`)
if (failures.length > 0) {
  console.log(`FAILED: ${failures.join('; ')}`)
  process.exitCode = 1
}
