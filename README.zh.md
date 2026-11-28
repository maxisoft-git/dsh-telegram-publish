# Telegram 发布

[English](README.md) · [Русский](README.ru.md) · [简体中文](README.zh.md)

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg) ![DSH >= 0.2.2-rc.1](https://img.shields.io/badge/DSH-%3E%3D%200.2.2--rc.1-555555)

通过 Bot API 把一条消息——文本、照片或文件——发布到 Telegram 的群组、超级群组或频道。插件为 agent 增加工具 `telegram_publish`，为使用者增加命令 `/tg`，并在 **Settings** 页面增加标题为 **Telegram publish** 的区块（俄文界面中为 **Публикация в Telegram**），在这里设置 bot token、目标聊天和投递开关。它只负责写入：不会把群组内容读入会话，不保存消息历史，也不运行自己的 bot。

## 新增内容

| 项目 | 作用 |
|---|---|
| 工具 `telegram_publish` | 把文本，或一个本地照片／文件连同说明，发布到已配置的聊天、显式 `chatId` 或命名目标 `target`；可指定论坛主题、回复对象，并支持静默投递、关闭链接预览和置顶。返回 `ok`、`chatId`、`messageId`，当聊天 id 允许时还返回 `t.me` 链接。 |
| 命令 `/tg <text>` | 不经过模型回合，把文本发布到默认聊天。不带参数的 `/tg` 打印当前配置：是否找到 token、默认聊天、命名目标以及标记格式。 |
| 设置区块 | **Settings** 页面上的一个区块（`settings.section`，id `telegram-publish`，顺序 40）：token 输入框与 **Save token** / **Remove** 按钮、**Find groups**、命名目标文本框、标记格式下拉框、三个投递开关、**Save settings**、**Send a test message**。 |
| 路由 `/api/telegram-publish/*` | 设置页面调用的六个 JSON 路由：`state`、`config`、`token`、`token/remove`、`test`、`discover`。只接受 loopback 套接字、同端口的 loopback `Host` 头以及同源 POST；`/test` 与 `/discover` 每 2 秒只接受一次调用；token 永不返回。 |

## 安装

需要 DSH 0.2.2-rc.1 或更新版本。

**在 DSH 中。** **Plugins → Add plugin**，安装标识为 `github:maxisoft-git/dsh-telegram-publish`。插件管理器会把它安装到整个 profile；新会话会自动加载。

**从代码检出安装。** `git clone https://github.com/maxisoft-git/dsh-telegram-publish.git`，然后用 **Plugins → Add plugin** 安装这个绝对目录。

## 使用

1. 创建 bot：@BotFather → `/newbot` → 复制 token。
2. 把 bot 加入群组或频道。如果聊天限制发言，请把 bot 设为管理员。
3. 打开 **Settings → Telegram publish**（俄文界面为 **Настройки → Публикация в Telegram**）。
4. 把 token 粘贴到 **Bot token**，按 **Save token**。插件会先调用 `getMe`；被 Telegram 拒绝的 token 不会保存。
5. 在群里随便发一条消息，按 **Find groups**。列表来自 bot 最近的 `getUpdates`；选择聊天，按 **Use**，再按 **Save settings**。
6. 可选：在 **Named targets** 中填写更多目标，每行一个 `name = -100…`。agent 用 `target` 参数选择目标。
7. 按 **Send a test message**，确认该聊天接受这个 bot。
8. 发布。agent 侧每种形式一个示例：

```
telegram_publish { "text": "1.4 版已发布", "target": "news" }
telegram_publish { "text": "截图", "photo": "shots/home.png" }
telegram_publish { "text": "今晚维护", "chatId": "-1001234567890", "topicId": 42, "pin": true }
```

会话侧：

```
/tg 1.4 版已发布
/tg
```

在上传任何内容之前就会检查的限制与行为：文本 4096 个字符，媒体说明 1024 个字符，照片 10 MB，文件 50 MB。`photo` 与 `document` 互斥。`replyTo` 只对文本消息生效；上传媒体时会被丢弃。置顶失败不会取消已发布的消息——结果中会说明失败原因。标记格式为 Telegram 语法（默认 `markdown`）；若 Telegram 解析失败，同一段文本会再以纯文本发送一次。错误以 `telegram_publish: <Telegram 返回的描述>` 形式返回。

上传路径按会话目录解析，并且必须留在该目录内；符号链接会在检查前展开，以点开头的文件名会被拒绝。行配置键 `allowOutsideWorkspace: true` 可以解除目录限制，此时任何可读文件都能上传。

## 配置

| 键 | 默认值 | 含义 | 存放位置 |
|---|---|---|---|
| `tokenRef` | `TELEGRAM_BOT_TOKEN` | 保存 bot token 的凭据引用 | 插件行 `telegram-publish`；值本身在 DSH 凭据库中 |
| `chatId` | —（无） | 默认目标：超级群组为 `-100…`，公开频道为 `@channelname` | 插件行 |
| `targets` | `{}` | 供 `target` 参数使用的命名目标，例如 `news: '-100…'` | 插件行 |
| `format` | `markdown` | 默认标记格式：`plain`、`markdown` 或 `html` | 插件行 |
| `silent` | `false` | 发送时不带提示音 | 插件行 |
| `noPreview` | `false` | 关闭链接预览 | 插件行 |
| `pin` | `false` | 置顶每条已发布的消息 | 插件行 |
| `apiBase` | `https://api.telegram.org` | Bot API 根地址。必须是 `https`——只有 loopback 主机才接受 `http`，且 URL 不得包含凭据、query 或 fragment | 插件行 |
| `allowOutsideWorkspace` | `false` | 允许 `photo` 和 `document` 路径位于会话目录之外 | 插件行 |

token 只以凭据引用的形式存在。设置页面通过 DSH 凭据服务把它保存在 `tokenRef` 名下；同一服务也能解析同名的环境变量。其他键由页面通过 config editor 写入，因此 profile 的 `cordis.patch.yml` 始终是权威来源。`apiBase` 不在页面上编辑——它是为自建 Bot API 准备的行配置键。

## 数据与网络

发往 `api.telegram.org` 或 `apiBase` 所指定主机的 HTTPS 请求，且只在插件被要求执行动作时发生：

- `getMe` — 保存 token 时，以及设置页面打开且 token 已配置时每 60 秒一次。
- `sendMessage`、`sendPhoto`、`sendDocument` — 调用 `telegram_publish`、命令 `/tg` 或按下 **Send a test message** 时。
- `pinChatMessage` — 开启置顶时。
- `getUpdates` — 只在按下 **Find groups** 时，用于列出 bot 最近见到的群组、超级群组和频道。

每个请求的 URL 是 `<apiBase>/bot<token>/<method>`，也就是说 token 会随路径发送到该主机。消息文本、聊天 id、主题 id 和回复目标作为请求内容发给 Telegram。照片或文件按会话目录内的本地路径读取——除非行配置设置了 `allowOutsideWorkspace`——并以 `multipart/form-data` 上传；不读取其他文件。Bot API 的重定向不会被跟随，因此请求体和其中的 token 不会在另一个地址重放；超过 1 MiB 的响应会被拒绝而不是缓冲。

关闭方式：在设置页面删除 token（或移除同名凭据与 `TELEGRAM_BOT_TOKEN`），或停用插件。没有队列，也不会重试——失败的请求作为错误返回给调用方。

在磁盘上插件不写自己的数据：上面的键位于 profile 的插件行，token 在 DSH 凭据库。`getMe` 得到的 bot 身份在内存中缓存 60 秒，不写入任何文件。

## 安全

[`SECURITY.md`](SECURITY.md) — 如何报告漏洞以及支持哪些版本。
[`SECURITY-AUDIT.md`](SECURITY-AUDIT.md) — 本插件的审计报告：数据流、权限、发现的问题及修复。

token 从不写入插件配置、不写日志，也不出现在工具结果或路由响应中；错误文本在到达任何界面之前会清理 token 和形似 token 的字符串。六个设置路由要求 loopback 套接字、同端口的 loopback `Host` 头，以及 POST 的同源 `Origin`；`/test` 与 `/discover` 在被调用得比每 2 秒一次更频繁时返回 `429` 和 `Retry-After` 头。

## 要求

- DeepSeek Harness 0.2.2-rc.1 或更新版本。
- Node.js 22.19.0 或更新版本，与 `engines` 声明一致。
- 来自 @BotFather 的 bot token 和一个聊天 id（`-100…` 或 `@channelname`）。
- bot 必须是群组成员；当聊天限制发言时必须是管理员。置顶需要管理员权限。

## 开发

- `npm test` 运行三个离线脚本：`scripts/smoke.mjs`（工具与 `/tg`，对接模拟 Bot API）、`scripts/smoke-settings.mjs`（六个路由与 config editor）、`scripts/smoke-client.mjs`（用 React 桩加载浏览器端 bundle）。
- `npm run verify` 检查 manifest、patch 文件、三个 locale 文件，以及必需的 README、LICENSE、CHANGELOG、SECURITY 与 SECURITY-AUDIT 文件。
- 本地链接安装：用 **Plugins → Add plugin** 指向检出目录的绝对路径。没有构建步骤，代码直接从源码运行。
- 目录结构：`index.js` 是 Host 端（工具、`/tg`、六个路由、Bot API 客户端），`client.js` 是 Browser 端（设置区块），`cordis.patch.yml` 是 Loader 行，`locale/` 存放 `en`、`ru`、`zh`，`docs/` 是详情页，`scripts/` 是上面的测试。

## 许可证

MIT © 2026 maxisoft-git
