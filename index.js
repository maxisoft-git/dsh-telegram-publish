/**
 * dsh-telegram-publish — Host half.
 *
 * Publishes into one Telegram chat through the Bot API:
 *
 *   - the `telegram_publish` model tool — text, photo or document, optionally
 *     into a forum topic, with a named target or an explicit chat id;
 *   - `/tg <text>` for a human, which publishes without a model turn;
 *   - the settings page (client.js) over the routes below, so the bot token,
 *     the destination chat and the delivery switches never need a file edit.
 *
 *   GET  /api/telegram-publish/state    -> token status, bot identity, settings
 *   POST /api/telegram-publish/config   -> save chat/targets/format/switches
 *   POST /api/telegram-publish/token    -> validate and store the bot token
 *   POST /api/telegram-publish/token/remove -> forget the stored token
 *   POST /api/telegram-publish/test     -> publish one test message
 *   POST /api/telegram-publish/discover -> chats the bot can see in getUpdates
 *
 * The token lives in the credential store under `tokenRef`, never in the row
 * configuration; the settings page writes configuration through the config
 * editor, so the profile patch stays the source of truth.
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, resolve } from 'node:path'

/** Stable Loader row id. */
export const name = 'telegram-publish'

/** The slash command needs the command registry; the tool and routes mount lazily. */
export const inject = ['commands']

/** Bot API root; the token is appended per request. A row may point it elsewhere. */
const API_DEFAULT = 'https://api.telegram.org'

/** Route prefix shared with the settings page. */
const ROUTE_PREFIX = '/api/telegram-publish'

/** Credential reference used when the row config names none. */
const DEFAULT_TOKEN_REF = 'TELEGRAM_BOT_TOKEN'

/** Formatting used when neither the row config nor the call names one. */
const DEFAULT_FORMAT = 'markdown'

/** Telegram caps one text message at this many characters. */
const TEXT_LIMIT = 4096

/** Telegram caps a media caption at this many characters. */
const CAPTION_LIMIT = 1024

/** Bot API upload limits: a photo is small, a document is not. */
const PHOTO_LIMIT = 10 * 1024 * 1024
const DOCUMENT_LIMIT = 50 * 1024 * 1024

/** A publish never hangs a turn longer than this. */
const REQUEST_TIMEOUT_MS = 30_000

/** How long the settings page may reuse one getMe answer. */
const BOT_CACHE_MS = 60_000

/** Largest settings request body; the page sends a few short fields. */
const MAX_BODY_BYTES = 64 * 1024

/** Largest Bot API answer kept in memory; a longer one is refused, not buffered. */
const MAX_RESPONSE_BYTES = 1024 * 1024

/** Minimum gap between two calls of a rate-limited settings route. */
const RATE_LIMIT_MS = 2_000

/** Shapes accepted from the settings page. */
const BOT_TOKEN = /^\d+:[A-Za-z0-9_-]{20,}$/
const CHAT_ID = /^-?\d+$/
const CHANNEL_NAME = /^@[A-Za-z][A-Za-z0-9_]{4,31}$/
const TARGET_NAME = /^[A-Za-z0-9_-]{1,32}$/

/** How an API failure is reported back to the caller. */
class TelegramError extends Error {
  constructor(message, status, retryAfter) {
    super(message)
    this.name = 'TelegramError'
    this.status = status
    this.retryAfter = retryAfter
  }
}

/**
 * Mask the bot token in any text that may leave the plugin: the tool result,
 * the HTTP body, the logger. `bot<token>` appears in a request URL, so a fetch
 * or URL parse error quotes the secret verbatim.
 * @param value - Text, error or anything else that ends up in an error surface.
 * @param token - The token in play, when the caller has it.
 * @returns The same text with the token and every token-shaped run masked.
 */
function redactSecrets(value, token) {
  let text = String(value ?? '')
  if (typeof token === 'string' && token !== '' && text.includes(token)) {
    text = text.split(token).join('<redacted>')
  }
  // `…/bot123:AA…/getMe` — mask the path segment even when the value is unknown.
  text = text.replace(/\bbot\d{3,}:[A-Za-z0-9_-]{10,}\b/g, 'bot<redacted>')
  // A bare token in Telegram's answer or in a proxy message.
  return text.replace(/\b\d{3,}:[A-Za-z0-9_-]{15,}\b/g, '<redacted>')
}

/** The message of any thrown value, with secrets masked. */
function errorMessage(error, token) {
  return redactSecrets(error instanceof TelegramError ? error.message : String(error?.message ?? error), token)
}

/** Loopback host names accepted in `Host`, `Origin` and `apiBase`. */
function isLoopbackHost(value) {
  const host = String(value ?? '').toLowerCase()
  if (host === 'localhost' || host === '::1' || host === '[::1]') return true
  return isIPv4Loopback(host)
}

/**
 * Why this `apiBase` is not usable, or undefined when it is.
 * HTTPS is mandatory except for a loopback endpoint (a local Bot API server or
 * the mock used by the tests), so a row cannot quietly send the token in clear
 * text to a remote host.
 * @param base - Normalised `apiBase` string.
 * @returns A readable reason, or undefined.
 */
function apiBaseProblem(base) {
  let url
  try {
    url = new URL(base)
  } catch {
    return 'apiBase is not a valid URL'
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHost(url.hostname))) {
    return 'apiBase must use https: unless it points at loopback (for example http://127.0.0.1:8081)'
  }
  if (url.username !== '' || url.password !== '') return 'apiBase must not embed credentials'
  if (url.search !== '' || url.hash !== '') return 'apiBase must not carry a query or a fragment'
  return undefined
}

/** MIME types worth declaring; anything else is sent as a binary stream. */
const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

/** Same-origin AbortSignal that also honours the caller's cancellation. */
function timeoutSignal(signal) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  if (signal === undefined || signal === null) return timeout
  try {
    return AbortSignal.any([signal, timeout])
  } catch {
    return timeout
  }
}

/** Render a chat id the way the Bot API accepts it. */
function chatIdOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  return undefined
}

/** Accept only formats the Bot API understands. */
function formatOf(value) {
  return value === 'plain' || value === 'markdown' || value === 'html' ? value : undefined
}

/** Normalise the row configuration once, at activation. */
function readConfig(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  const targets = {}
  if (raw.targets !== null && typeof raw.targets === 'object') {
    for (const [key, value] of Object.entries(raw.targets)) {
      const chat = chatIdOf(value)
      if (chat !== undefined) targets[key] = chat
    }
  }
  return {
    tokenRef: typeof raw.tokenRef === 'string' && raw.tokenRef.trim() !== '' ? raw.tokenRef.trim() : DEFAULT_TOKEN_REF,
    apiBase: typeof raw.apiBase === 'string' && raw.apiBase.trim() !== '' ? raw.apiBase.trim().replace(/\/+$/, '') : API_DEFAULT,
    chatId: chatIdOf(raw.chatId),
    targets,
    format: formatOf(raw.format) ?? DEFAULT_FORMAT,
    silent: raw.silent === true,
    noPreview: raw.noPreview === true,
    pin: raw.pin === true,
    allowOutsideWorkspace: raw.allowOutsideWorkspace === true,
  }
}

/** The settings shape the page reads back and edits. */
function describeSettings(settings) {
  return {
    chatId: settings.chatId ?? '',
    targets: settings.targets,
    format: settings.format,
    silent: settings.silent,
    noPreview: settings.noPreview,
    pin: settings.pin,
    tokenRef: settings.tokenRef,
    apiBase: settings.apiBase,
    routes: ROUTE_PREFIX,
    tool: 'telegram_publish',
    command: 'tg',
  }
}

/** The session directory, falling back to the process directory. */
function sessionDirectory(ctx, agent) {
  try {
    const service = ctx.workingDirectory ?? ctx.get?.('workingDirectory')
    if (service !== undefined && typeof service.get === 'function') {
      const directory = service.get(agent?.session)
      if (typeof directory === 'string' && directory !== '') return directory
    }
  } catch {
    // Service absent or the session has no directory: fall back below.
  }
  const header = agent?.session?.header?.cwd
  if (typeof header === 'string' && header !== '') return header
  return process.cwd()
}

/**
 * True when `child` is the directory itself or lives inside it.
 * @param parent - Absolute directory path.
 * @param child - Absolute path to test.
 */
function isInside(parent, child) {
  const step = relative(parent, child)
  return step === '' || (!step.startsWith('..') && !isAbsolute(step))
}

/** `realpath`, or undefined when the path does not exist yet. */
async function realPathOrUndefined(path) {
  try {
    return await realpath(path)
  } catch {
    return undefined
  }
}

/**
 * Resolve one tool-supplied file path and confine it to the session directory.
 *
 * The path is resolved against the session directory, symlinks are followed
 * before the containment test (so a link inside the workspace cannot point at
 * `~/.ssh`), and a dotfile basename is refused either way — dotfiles are
 * settings and secrets, not publish material.
 * @param directory - Session directory used as the containment root.
 * @param value - `photo` or `document` argument.
 * @param allowOutside - Row switch `allowOutsideWorkspace`.
 * @param label - `photo` or `document`, for the message.
 * @returns The resolved absolute path, ready to stat and read.
 */
async function resolveUploadPath(directory, value, allowOutside, label) {
  if (typeof value !== 'string' || value.trim() === '') throw new TelegramError(`empty ${label} path`)
  const candidate = isAbsolute(value) ? value : resolve(directory, value)
  const name = basename(candidate)
  if (name.startsWith('.')) throw new TelegramError(`${label} must not be a dotfile: ${name}`)

  const target = await realPathOrUndefined(candidate)
  if (target === undefined) throw new TelegramError(`${label} not found: ${value}`)

  if (!allowOutside) {
    const root = await realPathOrUndefined(directory) ?? resolve(directory)
    if (!isInside(root, target)) {
      throw new TelegramError(
        `${label} must stay inside the session directory (${root}); pass a relative path, ` +
        'or set allowOutsideWorkspace: true on the telegram-publish row to allow any readable file',
      )
    }
  }
  return target
}

/**
 * Credential service, resolved without touching an undeclared property: a
 * Cordis context throws when a plugin reads a service it did not inject, so the
 * registry lookup is the only safe form here.
 */
function credentialsOf(ctx) {
  try {
    return ctx.get?.('credentials')
  } catch {
    return undefined
  }
}

/** Read the credential behind a reference; the store already layers the environment. */
async function credentialValue(ctx, ref) {
  const credentials = credentialsOf(ctx)
  if (credentials !== undefined && typeof credentials.resolve === 'function') {
    try {
      const hit = await credentials.resolve(ref)
      if (hit !== undefined && hit !== null && typeof hit.value === 'string' && hit.value !== '') {
        return { value: hit.value, source: hit.source ?? 'store' }
      }
    } catch {
      // An absent provider must not hide the environment fallback below.
    }
  }
  const fromEnvironment = process.env[ref]
  if (typeof fromEnvironment === 'string' && fromEnvironment !== '') {
    return { value: fromEnvironment, source: 'environment' }
  }
  return undefined
}

/**
 * Read at most `limit` bytes of a response body.
 *
 * The answer is parsed as JSON below, so a broken or hostile endpoint must not
 * be able to make the plugin buffer an unbounded body: the reader stops at the
 * cap and the caller refuses the answer.
 * @param response - The fetch Response.
 * @param limit - Byte cap.
 * @returns `{ text, truncated }` — the bytes read and whether more were there.
 */
async function readCappedBody(response, limit) {
  if (response.body === null || response.body === undefined) return { text: '', truncated: false }
  const reader = response.body.getReader()
  const chunks = []
  let total = 0
  let truncated = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done === true) break
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength)
      if (total + chunk.length > limit) {
        chunks.push(chunk.subarray(0, limit - total))
        truncated = true
        break
      }
      chunks.push(chunk)
      total += chunk.length
    }
  } finally {
    if (truncated) {
      try {
        await reader.cancel()
      } catch {
        // The peer may already have closed the stream.
      }
    }
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated }
}

/** Bot API call; returns `result` or throws a TelegramError with its description. */
async function callApi(api, method, body, signal) {
  const problem = apiBaseProblem(api.base)
  if (problem !== undefined) throw new TelegramError(problem)

  let response
  try {
    response = await fetch(`${api.base}/bot${api.token}/${method}`, {
      method: 'POST',
      body,
      // A redirect must not replay this body — and with it the token — elsewhere.
      redirect: 'error',
      signal: timeoutSignal(signal),
    })
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new TelegramError(`Bot API did not answer within ${REQUEST_TIMEOUT_MS / 1000}s`)
    if (error?.name === 'AbortError') throw error
    throw new TelegramError(`Bot API request failed: ${redactSecrets(String(error?.message ?? error), api.token)}`)
  }

  const { text, truncated } = await readCappedBody(response, MAX_RESPONSE_BYTES)
  if (truncated) throw new TelegramError(`Bot API answer is larger than ${MAX_RESPONSE_BYTES} bytes; refused`)

  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    payload = undefined
  }

  if (response.ok && payload?.ok === true) return payload.result

  const description = typeof payload?.description === 'string' && payload.description !== ''
    ? payload.description
    : text.slice(0, 300) || `HTTP ${response.status}`
  const retryAfter = payload?.parameters?.retry_after
  const suffix = typeof retryAfter === 'number' ? ` (retry after ${retryAfter}s)` : ''
  throw new TelegramError(`${redactSecrets(description, api.token)}${suffix}`, response.status, retryAfter)
}

/** Telegram parse errors are recoverable: the same text usually sends as plain. */
function isParseFailure(error) {
  if (!(error instanceof TelegramError)) return false
  const message = String(error.message)
  return /can't parse entities|can't find end of|unsupported start tag|unclosed|Unsupported URL protocol|can't parse/i.test(message)
}

/** Text of one message, retried as plain text when the markup is malformed. */
async function sendText(api, body, format, signal) {
  const attempt = async (mode) => {
    const payload = new URLSearchParams(body)
    if (mode !== 'plain') payload.set('parse_mode', mode)
    return callApi(api, 'sendMessage', payload, signal)
  }
  if (format === 'plain') return attempt('plain')
  try {
    return await attempt(format)
  } catch (error) {
    if (!isParseFailure(error)) throw error
    return attempt('plain')
  }
}

/** Photo or document upload; the caption obeys the media limit, not the text limit. */
async function sendMedia(api, { method, field, path, mime, caption, format, ...fields }, signal) {
  const buffer = await readFile(path)
  const name = basename(path)
  const build = (mode) => {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null && value !== false) form.set(key, String(value))
    }
    if (caption !== undefined && caption !== '') form.set('caption', caption)
    if (mode !== 'plain') form.set('parse_mode', mode)
    form.set(field, new Blob([buffer], { type: mime }), name)
    return form
  }
  const attempt = mode => callApi(api, method, build(mode), signal)
  if (format === 'plain' || caption === undefined || caption === '') return attempt('plain')
  try {
    return await attempt(format)
  } catch (error) {
    if (!isParseFailure(error)) throw error
    return attempt('plain')
  }
}

/** A t.me link for the published message when the chat id makes one possible. */
function messageUrl(chatId, messageId) {
  if (typeof messageId !== 'number') return undefined
  if (typeof chatId === 'string' && chatId.startsWith('@')) return `https://t.me/${chatId.slice(1)}/${messageId}`
  if (typeof chatId === 'string' && chatId.startsWith('-100')) {
    const internal = chatId.slice(4)
    if (/^\d+$/.test(internal)) return `https://t.me/c/${internal}/${messageId}`
  }
  return undefined
}

/** Apply the pin switch after a successful publish; a pin failure is not a publish failure. */
async function pinMessage(api, chatId, messageId, silent, signal) {
  const body = new URLSearchParams({ chat_id: chatId, message_id: String(messageId) })
  if (silent) body.set('disable_notification', 'true')
  try {
    await callApi(api, 'pinChatMessage', body, signal)
    return true
  } catch (error) {
    return redactSecrets(String(error?.message ?? error), api.token)
  }
}

/** Validate the text against the limit that applies to this publish. */
function checkText(text, limit, what) {
  if (typeof text !== 'string') throw new TelegramError('text must be a string')
  const length = Array.from(text).length
  if (length > limit) {
    throw new TelegramError(`${what} is ${length} characters; Telegram allows ${limit} — split it into several messages`)
  }
}

/** Length and size checks that must happen before any bytes are uploaded. */
async function checkMedia(path, limit, label) {
  let info
  try {
    info = await stat(path)
  } catch {
    throw new TelegramError(`${label} not found: ${path}`)
  }
  if (!info.isFile()) throw new TelegramError(`${label} is not a file: ${path}`)
  if (info.size === 0) throw new TelegramError(`${label} is empty: ${path}`)
  if (info.size > limit) {
    throw new TelegramError(`${label} is ${(info.size / 1024 / 1024).toFixed(1)} MB; Telegram allows ${Math.round(limit / 1024 / 1024)} MB`)
  }
  return info.size
}

/**
 * Publish one message. Shared by the model tool, `/tg` and the settings page.
 * @param ctx - Host context used for the session directory and credentials.
 * @param settings - Normalised row configuration.
 * @param args - Publish arguments: text, chatId, target, topicId, photo,
 *   document, format, silent, noPreview, replyTo, pin.
 * @param exec - Optional `{ agent, signal }` supplied by a tool call.
 * @returns `{ ok: true, text, chatId, messageId, url }`.
 */
async function publishMessage(ctx, settings, args, exec) {
  const signal = exec?.signal
  const directory = sessionDirectory(ctx, exec?.agent)

  const credential = await credentialValue(ctx, settings.tokenRef)
  if (credential === undefined) {
    throw new TelegramError(
      `no bot token: store one under the credential reference ${settings.tokenRef} (open Settings → Публикация в Telegram, or add ${settings.tokenRef} to ~/.dsh/.credentials.yaml)`,
    )
  }

  const api = { base: settings.apiBase, token: credential.value }

  const chatId = chatIdOf(args?.chatId)
    ?? (typeof args?.target === 'string' ? settings.targets[args.target] : undefined)
    ?? settings.chatId
  if (chatId === undefined) {
    const names = Object.keys(settings.targets)
    throw new TelegramError(
      `no chat destination: pass chatId, or configure chatId${names.length > 0 ? ` or one of the targets (${names.join(', ')})` : ' or targets'} on the plugin settings page`,
    )
  }

  const format = formatOf(args?.format) ?? settings.format
  const silently = args?.silent === true || (args?.silent === undefined && settings.silent)
  const previewOff = args?.noPreview === true || (args?.noPreview === undefined && settings.noPreview)
  const shouldPin = args?.pin === true || (args?.pin === undefined && settings.pin)
  const hasPhoto = typeof args?.photo === 'string' && args.photo.trim() !== ''
  const hasDocument = typeof args?.document === 'string' && args.document.trim() !== ''
  if (hasPhoto && hasDocument) throw new TelegramError('pass either photo or document, not both')
  const caption = typeof args?.text === 'string' && args.text !== '' ? args.text : undefined
  if (caption === undefined && !hasPhoto && !hasDocument) throw new TelegramError('nothing to publish: pass text, photo or document')

  const common = {
    chat_id: chatId,
    message_thread_id: typeof args?.topicId === 'number' ? args.topicId : undefined,
    disable_notification: silently ? 'true' : undefined,
    reply_parameters: typeof args?.replyTo === 'number' ? JSON.stringify({ message_id: args.replyTo }) : undefined,
  }

  let message
  let note = ''
  if (hasPhoto || hasDocument) {
    if (caption !== undefined) checkText(caption, CAPTION_LIMIT, 'caption')
    const label = hasPhoto ? 'photo' : 'document'
    const path = await resolveUploadPath(
      directory,
      hasPhoto ? args.photo : args.document,
      settings.allowOutsideWorkspace,
      label,
    )
    const size = await checkMedia(path, hasPhoto ? PHOTO_LIMIT : DOCUMENT_LIMIT, label)
    const mime = MIME[extname(path).toLowerCase()] ?? 'application/octet-stream'
    const fields = { ...common }
    delete fields.reply_parameters
    message = await sendMedia(api, {
      method: hasPhoto ? 'sendPhoto' : 'sendDocument',
      field: hasPhoto ? 'photo' : 'document',
      path,
      mime,
      caption,
      format,
      ...fields,
    }, signal)
    note = `${label} ${(size / 1024).toFixed(0)} KB `
  } else {
    checkText(caption, TEXT_LIMIT, 'text')
    const body = { ...common }
    if (previewOff) body.link_preview_options = JSON.stringify({ is_disabled: true })
    for (const key of Object.keys(body)) if (body[key] === undefined) delete body[key]
    message = await sendText(api, { ...body, text: caption }, format, signal)
  }

  if (message?.message_id === undefined) throw new TelegramError('Bot API accepted the request but returned no message id')
  let pinNote = ''
  if (shouldPin) {
    const pinned = await pinMessage(api, chatId, message.message_id, silently, signal)
    pinNote = pinned === true ? ', pinned' : ` (pin failed: ${pinned})`
  }
  const url = messageUrl(chatId, message.message_id)
  return {
    text: `Published ${note}to ${chatId}${url === undefined ? '' : ` — ${url}`} (message ${message.message_id})${pinNote}`,
    ok: true,
    chatId,
    messageId: message.message_id,
    url,
  }
}

/**
 * The model-facing tool: publish text, a photo or a document into a Telegram chat.
 * @param ctx - Host context used for the session directory and credentials.
 * @param settings - Normalised row configuration.
 * @returns a registry-ready tool definition.
 */
export function createPublishTool(ctx, settings) {
  return {
    name: 'telegram_publish',
    description:
      'Publish a message into a Telegram group, supergroup or channel through the bot configured for this profile. ' +
      'Send text, or upload one local photo or document with an optional caption. ' +
      'Omit chatId to publish into the configured default chat; use target to pick a named destination. ' +
      'Returns the message id and a t.me link when the chat id allows one.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: {
          type: 'string',
          description: 'Message text, or the caption when a photo or document is uploaded. Up to 4096 characters alone, 1024 with media',
        },
        chatId: {
          type: 'string',
          description: 'Numeric chat id (-100… for a supergroup) or @channelusername. Defaults to the configured chat',
        },
        target: {
          type: 'string',
          description: 'Name of a destination declared in the plugin configuration targets map; ignored when chatId is given',
        },
        topicId: {
          type: 'integer',
          description: 'Forum topic id (message_thread_id) inside the chat. Defaults to General/root',
        },
        photo: {
          type: 'string',
          description: 'Path to a JPEG/PNG/WebP image. It is resolved against the session directory and must stay inside it; a dotfile name is refused, and the row switch allowOutsideWorkspace: true lifts the directory rule. Sent as a photo with the text as caption. At most 10 MB',
        },
        document: {
          type: 'string',
          description: 'Path to any file. It is resolved against the session directory and must stay inside it; a dotfile name is refused, and the row switch allowOutsideWorkspace: true lifts the directory rule. Sent as a document with the text as caption. At most 50 MB. Use this for GIFs, PDFs, archives and non-image files',
        },
        format: {
          type: 'string',
          enum: ['plain', 'markdown', 'html'],
          description: 'Text markup. Defaults to the configured format (markdown), and falls back to plain text when Telegram rejects the markup',
        },
        silent: {
          type: 'boolean',
          description: 'Send without a notification sound',
        },
        noPreview: {
          type: 'boolean',
          description: 'Disable the link preview for this message',
        },
        replyTo: {
          type: 'integer',
          description: 'Reply to this message id in the same chat',
        },
        pin: {
          type: 'boolean',
          description: 'Pin the published message in the chat after sending. Requires the bot to be an administrator',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string' },
          ok: { type: 'boolean' },
          chatId: { type: 'string' },
          messageId: { type: 'integer' },
          url: { type: 'string' },
        },
        required: ['text'],
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      try {
        return await publishMessage(ctx, settings, args ?? {}, exec)
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        const message = error instanceof TelegramError ? error.message : String(error?.message ?? error)
        return { text: `telegram_publish: ${message}`, ok: false }
      }
    },
  }
}

/** Human-facing status line for `/tg` without arguments. */
async function statusText(ctx, settings) {
  let tokenLine = `токен ${settings.tokenRef}: не найден — открой Settings → Публикация в Telegram`
  const credentials = credentialsOf(ctx)
  if (credentials !== undefined && typeof credentials.describe === 'function') {
    try {
      const info = await credentials.describe(settings.tokenRef)
      if (info?.configured === true) tokenLine = `токен ${settings.tokenRef}: настроен (${info.source ?? 'store'})`
    } catch {
      // Keep the neutral line: describe is a nicety, not a requirement.
    }
  }
  const names = Object.keys(settings.targets)
  const destination = settings.chatId === undefined ? 'не задан' : settings.chatId
  return [
    `Telegram publish: ${tokenLine}`,
    `чат по умолчанию: ${destination}`,
    names.length === 0 ? 'именованные цели: нет' : `именованные цели: ${names.map(key => `${key} → ${settings.targets[key]}`).join(', ')}`,
    `формат: ${settings.format}`,
    'публикация: /tg <текст> или tool telegram_publish; настройки — Settings → Публикация в Telegram',
  ].join('\n')
}

// ---------------------------------------------------------------------------
// Settings page transport
// ---------------------------------------------------------------------------

/** Last getMe answer, so the page does not ask Telegram on every repaint. */
let botCache

/** Answer one JSON response. */
function sendJson(response, status, payload) {
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  response.end(body)
}

/** Read a small JSON request body. */
async function readJsonBody(request) {
  const chunks = []
  let total = 0
  for await (const chunk of request) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  if (total === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw new Error('request body is not valid JSON')
  }
}

/** IPv4 127/8 predicate. */
function isIPv4Loopback(value) {
  const parts = value.split('.')
  return parts.length === 4
    && parts[0] === '127'
    && parts.every(part => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

/** The routes answer the local GUI only: they read and write a secret. */
function isLocalSocket(request) {
  const address = request.socket?.remoteAddress
  if (address === undefined || address === null || address === '') return false
  const normalized = address.toLowerCase()
  if (normalized === '::1') return true
  if (normalized.startsWith('::ffff:')) return isIPv4Loopback(normalized.slice('::ffff:'.length))
  return isIPv4Loopback(normalized)
}

/**
 * DSH answers exact plugin routes before its own `/api` browser-trust fence, so
 * this plugin enforces an equivalent one: a loopback peer, a Host header naming
 * this very port on a loopback name (DNS rebinding breaks exactly this), no
 * cross-site fetch context, and a same-origin Origin on every write.
 */
function isTrustedRequest(request) {
  if (!isLocalSocket(request)) return false
  const host = request.headers.host
  if (typeof host !== 'string' || host === '') return false
  const match = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(host)
  if (match === null) return false
  if (!isLoopbackHost(match[1])) return false
  const localPort = request.socket?.localPort
  if (typeof localPort === 'number' && String(localPort) !== match[2]) return false
  const site = request.headers['sec-fetch-site']
  if (typeof site === 'string' && (site === 'cross-site' || site === 'same-site')) return false
  const origin = request.headers.origin
  if ((request.method ?? 'GET').toUpperCase() !== 'GET' && typeof origin !== 'string') return false
  if (typeof origin === 'string') {
    try {
      if (new URL(origin).host !== host) return false
    } catch {
      return false
    }
  }
  return true
}

/** At most one call of a rate-limited route per RATE_LIMIT_MS. */
const lastRateLimitedCall = new Map()

/** How long until `path` may be called again, or 0 when it may now. */
function rateLimitDelay(path) {
  const now = Date.now()
  const last = lastRateLimitedCall.get(path)
  if (typeof last === 'number' && now - last < RATE_LIMIT_MS) return RATE_LIMIT_MS - (now - last)
  lastRateLimitedCall.set(path, now)
  return 0
}

/** Validate one settings payload; unknown fields are ignored, bad values throw. */
function validateSettingsPayload(body) {
  const payload = {}
  if ('chatId' in body) {
    const value = chatIdOf(body.chatId) ?? ''
    if (value !== '' && !CHAT_ID.test(value) && !CHANNEL_NAME.test(value)) {
      throw new Error('chatId: ожидается -100…, числовой id или @channelname')
    }
    payload.chatId = value
  }
  if ('targets' in body) {
    const targets = {}
    if (body.targets !== null && typeof body.targets === 'object') {
      for (const [rawName, rawChat] of Object.entries(body.targets)) {
        const key = String(rawName).trim()
        if (key === '') continue
        if (!TARGET_NAME.test(key)) throw new Error(`targets: имя «${key}» — до 32 символов, буквы/цифры/-/_`)
        const chat = chatIdOf(rawChat)
        if (chat === undefined) continue
        if (!CHAT_ID.test(chat) && !CHANNEL_NAME.test(chat)) throw new Error(`targets: ${key} — ожидается -100… или @channelname`)
        targets[key] = chat
      }
    }
    payload.targets = targets
  }
  if ('format' in body) {
    const format = formatOf(body.format)
    if (format === undefined) throw new Error('format: ожидается plain, markdown или html')
    payload.format = format
  }
  for (const key of ['silent', 'noPreview', 'pin']) {
    if (key in body) payload[key] = body[key] === true
  }
  return payload
}

/** Persist the settings through the config editor, so the profile patch stays authoritative. */
async function saveSettings(ctx, body) {
  const patch = validateSettingsPayload(body ?? {})
  if (Object.keys(patch).length === 0) return { ok: true }
  const entry = ctx.fiber?.entry
  const editor = ctx.get?.('configEditor')
  if (entry === undefined || editor === undefined || typeof editor.edit !== 'function') {
    throw new Error('этот профиль не может сохранять настройки плагина — правь строку telegram-publish в cordis.patch.yml')
  }
  let next
  await editor.edit(entry, current => {
    next = { ...(current ?? {}), ...patch }
    return next
  })
  return { ok: true, config: describeSettings(readConfig(next)) }
}

/** Bot identity for a candidate token; also proves the token works. */
async function verifyBotToken(settings, token) {
  const me = await callApi({ base: settings.apiBase, token }, 'getMe', new URLSearchParams())
  return {
    id: typeof me?.id === 'number' ? me.id : undefined,
    username: typeof me?.username === 'string' ? me.username : undefined,
    name: typeof me?.first_name === 'string' ? me.first_name : undefined,
  }
}

/** Store the token after Telegram confirms it; a rejected token is never stored. */
async function saveToken(ctx, settings, body) {
  const value = typeof body?.value === 'string' ? body.value.trim() : ''
  if (!BOT_TOKEN.test(value)) throw new Error('токен не похож на токен бота: ожидается 123456:AA…')
  const bot = await verifyBotToken(settings, value)
  const credentials = credentialsOf(ctx)
  if (credentials === undefined || typeof credentials.set !== 'function') throw new Error('хранилище креденшелов недоступно')
  await credentials.set(settings.tokenRef, value)
  botCache = undefined
  return { ok: true, bot, token: { configured: true, source: 'store' } }
}

/** Forget the stored token. */
async function removeToken(ctx, settings) {
  const credentials = credentialsOf(ctx)
  if (credentials === undefined || typeof credentials.unset !== 'function') throw new Error('хранилище креденшелов недоступно')
  await credentials.unset(settings.tokenRef)
  botCache = undefined
  return { ok: true, token: { configured: false } }
}

/** Cached getMe answer for the page. */
async function knownBot(ctx, settings) {
  if (botCache !== undefined && Date.now() - botCache.at < BOT_CACHE_MS) return botCache.value
  const credential = await credentialValue(ctx, settings.tokenRef)
  if (credential === undefined) return undefined
  const bot = await verifyBotToken(settings, credential.value)
  botCache = { at: Date.now(), value: bot }
  return bot
}

/** Token status, bot identity and current settings. */
async function statePayload(ctx, settings) {
  const credentials = credentialsOf(ctx)
  let token = { configured: false, writable: true }
  if (credentials !== undefined && typeof credentials.describe === 'function') {
    try {
      const info = await credentials.describe(settings.tokenRef)
      token = {
        configured: info?.configured === true,
        source: typeof info?.source === 'string' ? info.source : undefined,
        writable: info?.writable !== false,
      }
    } catch {
      token = { configured: false, writable: false, unavailable: true }
    }
  }
  let bot
  if (token.configured) {
    try {
      bot = await knownBot(ctx, settings)
    } catch (error) {
      bot = { error: String(error?.message ?? error) }
    }
  }
  return { ok: true, token, bot, config: describeSettings(settings) }
}

/** Publish one test message into the selected chat. */
async function testPublish(ctx, settings, body) {
  const requested = chatIdOf(body?.chatId)
  if (requested !== undefined && !CHAT_ID.test(requested) && !CHANNEL_NAME.test(requested)) {
    throw new Error('chatId: ожидается -100…, числовой id или @channelname')
  }
  const chatId = requested ?? settings.chatId
  if (chatId === undefined) throw new Error('чат не выбран: укажи id группы и сохрани настройки')
  const result = await publishMessage(ctx, settings, {
    text: 'Проверка связи из DeepSeek Harness — публикация настроена ✅',
    chatId,
  }, {})
  return result
}

/** Groups, supergroups and channels the bot has recently seen. */
async function discoverChats(ctx, settings) {
  const credential = await credentialValue(ctx, settings.tokenRef)
  if (credential === undefined) throw new Error('сначала сохрани токен бота')
  const updates = await callApi({ base: settings.apiBase, token: credential.value }, 'getUpdates', new URLSearchParams({ limit: '100' }))
  const seen = new Map()
  for (const update of Array.isArray(updates) ? updates : []) {
    const chat = update?.message?.chat ?? update?.channel_post?.chat ?? update?.my_chat_member?.chat ?? update?.edited_message?.chat
    if (chat === undefined || chat?.id === undefined) continue
    if (chat.type !== 'group' && chat.type !== 'supergroup' && chat.type !== 'channel') continue
    const id = String(chat.id)
    if (seen.has(id)) continue
    seen.set(id, {
      id,
      type: chat.type,
      title: typeof chat.title === 'string' && chat.title !== '' ? chat.title : (chat.username ?? id),
      username: typeof chat.username === 'string' ? chat.username : undefined,
    })
  }
  return [...seen.values()]
}

/** Dispatch one settings route. */
async function handleRoute(ctx, route, request, response) {
  try {
    if (!isTrustedRequest(request)) {
      sendJson(response, 403, { ok: false, error: 'forbidden' })
      return
    }
    const method = (request.method ?? 'GET').toUpperCase()
    if (method !== route.method) {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    if (route.path === '/test' || route.path === '/discover') {
      const wait = rateLimitDelay(route.path)
      if (wait > 0) {
        response.setHeader?.('retry-after', String(Math.ceil(wait / 1000)))
        sendJson(response, 429, { ok: false, error: `too many requests, retry in ${Math.ceil(wait / 1000)} s` })
        return
      }
    }
    const body = route.method === 'POST' ? await readJsonBody(request) : {}
    sendJson(response, 200, await route.handle(body, request))
  } catch (error) {
    const message = errorMessage(error)
    ctx.logger?.warn?.(`telegram-publish: ${route.path} failed: ${message}`)
    sendJson(response, 400, { ok: false, error: message })
  }
}

/** Mount the six settings routes; unloading the plugin removes them. */
function mountSettingsRoutes(ctx, settings) {
  const routes = [
    { path: '/state', method: 'GET', handle: async () => statePayload(ctx, settings) },
    { path: '/config', method: 'POST', handle: async body => saveSettings(ctx, body) },
    { path: '/token', method: 'POST', handle: async body => saveToken(ctx, settings, body) },
    { path: '/token/remove', method: 'POST', handle: async () => removeToken(ctx, settings) },
    { path: '/test', method: 'POST', handle: async body => testPublish(ctx, settings, body) },
    { path: '/discover', method: 'POST', handle: async () => ({ ok: true, chats: await discoverChats(ctx, settings) }) },
  ]
  ctx.inject(['webServer'], web => {
    if (web.webServer === undefined) return
    for (const route of routes) {
      web.effect(() => web.webServer.register({
        kind: 'exact',
        path: ROUTE_PREFIX + route.path,
        handler: (request, response) => { void handleRoute(ctx, route, request, response) },
      }), `telegram-publish: ${ROUTE_PREFIX}${route.path}`)
    }
  })
}

/** Mount the tool, `/tg` and the settings routes; unloading the plugin removes them. */
export function apply(ctx, rawConfig) {
  const settings = readConfig(rawConfig)
  if (settings.chatId === undefined && Object.keys(settings.targets).length === 0) {
    ctx.logger?.warn?.('telegram-publish: no chat destination yet; open Settings → Публикация в Telegram')
  }

  ctx.inject(['tools'], toolCtx => {
    toolCtx.tools.register(createPublishTool(toolCtx, settings))
  })

  ctx.commands.register({
    name: 'tg',
    description: 'Publish a message into the configured Telegram chat (repeat of /tg <text>), or show the current setup',
    input: { hint: '<text>' },
    handler: async invocation => {
      const raw = String(invocation?.rawInput ?? '').trim()
      if (raw === '') {
        try {
          return { kind: 'success', text: await statusText(ctx, settings) }
        } catch (error) {
          return { kind: 'error', text: `telegram-publish: ${String(error?.message ?? error)}` }
        }
      }
      if (settings.chatId === undefined) {
        return { kind: 'error', text: 'telegram-publish: чат не выбран — открой Settings → Публикация в Telegram' }
      }
      try {
        const result = await publishMessage(ctx, settings, { text: raw }, {})
        return { kind: 'success', text: `Опубликовано: ${result.text}` }
      } catch (error) {
        return { kind: 'error', text: `telegram-publish: ${String(error?.message ?? error)}` }
      }
    },
  })

  mountSettingsRoutes(ctx, settings)
}
