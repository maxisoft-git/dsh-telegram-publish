# Security audit — dsh-telegram-publish

**Version audited:** 0.2.0 · **Date:** 2026-11-28 · **Reviewed by:** the read-only
`security-audit` agent preset in DeepSeek Harness.

**Method:** static review of this repository's Host and Client code, manifest, patch and
packaging, followed by the plugin's own smoke tests after every fix. No code was executed
during the audit itself; nothing outside this repository was reviewed: DSH itself,
`node_modules`, and third-party services are out of scope.

## Data flow

Outbound: `POST <apiBase>/bot<token>/<method>` — by default `https://api.telegram.org`. The
payload is the message text (≤ 4096 characters) or the photo/document bytes with a caption.
When: the `telegram_publish` tool, the `/tg` command, the "send test message" and "find groups"
buttons in Settings, and a `getMe` check when a token is saved. Inbound: the bot identity and
group titles/ids from `getUpdates` during discovery. Message history is never read.


## Findings and fixes

| id | severity | problem | fix |
|---|---|---|---|
| T1 | high | The six settings routes were guarded only by a loopback socket plus `Origin.host === Host`; a DNS-rebinding page passes both and can read `/state` (chat ids, targets, bot name) and rewrite the token, the destination or send test messages. | One trust fence for all routes: loopback peer (fail closed), `Host` naming this very port on a loopback name, no `sec-fetch-site: cross-site/same-site`, same-origin `Origin` required on every write. |
| T2 | medium | `photo`/`document` accepted any readable absolute path, so a confused or injected model could post `~/.ssh/id_ed25519` into the chat. | Paths are confined to the session workspace; dotfiles are refused always; the new row switch `allowOutsideWorkspace` (default `false`) is the only way to allow other files. |
| T3 | low | `isLocalSocket` returned true when the peer address was missing. | It fails closed. |
| T4 | low | A malformed `apiBase` produced an error string containing the bot token. | Every error text is passed through `redactSecrets()` before it reaches the tool result, the HTTP body or the logger. |
| T5 | low | `apiBase` was used verbatim with redirects followed, so a 307 could re-POST the document. | `https:` is required except for loopback; `redirect: 'error'`; credentials in the URL are refused. |
| T6 | low | The Bot API answer was read unbounded. | At most 1 MB is read, then the answer is refused. |
| T7 | low | `/test` and `/discover` were unthrottled and `/test` took an unvalidated chat id. | One call per 2 s per route (429 with `retry-after`); the chat id is validated with the same patterns as the publish path. |

## Verified guarantees

- The token is never serialised to the browser: the page receives `{configured, source, writable}` and the bot identity only.
- The settings allow-list cannot change `tokenRef` or `apiBase`, so a compromised page cannot repoint the API host even with write access.
- Every route enforces its method, a 64 KiB body cap with JSON errors, and the trust fence.
- Upload size limits are checked before any bytes are read; requests carry a 30 s timeout.
- The client half builds React elements only — no `innerHTML`, no `eval`.
- No dependencies and no install lifecycle scripts.

## Residual risk

Publishing is egress by design: whatever you ask the plugin to send leaves the machine and is
stored by Telegram. The rebinding defence relies on `request.socket.localPort` matching the
`Host` port; re-test it if a future DSH changes how plugin routes are mounted.
