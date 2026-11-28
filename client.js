"use strict";
/**
 * Browser half of dsh-telegram-publish: the Settings → «Публикация в Telegram»
 * page. It stores the bot token in the credential store (through the settings
 * routes of the Host half) and writes chat id, named targets, format and the
 * delivery switches through the config editor, so nothing needs a file edit.
 *
 * This file is a client-module bundle, not an ES module: the browser loader
 * evaluates the factory and reads `apply`/`inject` off the returned exports.
 * React arrives through the loader's `require`, and every helper lives inside
 * the factory closure.
 */
window.__ModuleLoader__.load({
    id: 'dsh-telegram-publish',
    factory: (require) => {
        const React = require('react');
        const h = React.createElement;

        /** Locale namespace of this section. */
        const NS = 'settings.telegramPublish';
        /** Settings route prefix of the Host half. */
        const ENDPOINT = '/api/telegram-publish';
        /** How long a notice stays on screen. */
        const NOTICE_MS = 6000;

        const COPY = {
            ru: {
                nav: 'Публикация в Telegram',
                title: 'Публикация в Telegram',
                intro: 'Агент публикует текст, фото и документы в группу или канал через бота. Настройки хранятся здесь: токен — в хранилище креденшелов, чат и переключатели — в конфигурации плагина.',
                tokenSection: 'Бот',
                tokenLabel: 'Токен бота',
                tokenHint: 'Получите токен у @BotFather (/newtoken). Токен сохраняется в хранилище креденшелов под ссылкой %s и никогда не попадает в конфигурацию.',
                tokenPlaceholder: '123456789:AA…',
                tokenSave: 'Сохранить токен',
                tokenSaving: 'Проверяю у Telegram…',
                tokenRemove: 'Удалить',
                tokenConfigured: 'Токен сохранён',
                tokenMissing: 'Токен не задан',
                tokenSource: 'источник: %s',
                tokenSaved: 'Токен принят: бот @%s',
                tokenRemoved: 'Токен удалён из хранилища.',
                tokenInvalid: 'Токен не похож на токен бота — нужен вид 123456789:AA…',
                tokenFailed: 'Не удалось сохранить токен: %s',
                tokenRemoveFailed: 'Не удалось удалить токен: %s',
                tokenReadOnly: 'Хранилище креденшелов недоступно: перезагрузите страницу после запуска DSH.',
                botLine: 'Бот: @%s',
                botNameLine: 'Бот: %s (@%s)',
                chatSection: 'Куда публиковать',
                chatLabel: 'Группа или канал по умолчанию',
                chatHint: 'Добавьте бота в группу (если группа ограничивает писать — сделайте его админом), отправьте в группе сообщение и нажмите «Найти группы». Или вставьте id вручную: у супергруппы он вида -1001234567890, у публичного канала — @name.',
                chatPlaceholder: '-1001234567890 или @channelname',
                chatPicked: 'Подставлено в поле — не забудь сохранить настройки.',
                discover: 'Найти группы',
                discovering: 'Ищу…',
                discovered: 'Найдено чатов: %s. Добавьте бота в нужную группу и напишите в ней сообщение, если списка не хватает.',
                discoverEmpty: 'Бот пока не видел ни одной группы. Добавьте его в группу и отправьте туда сообщение.',
                discoverFailed: 'Не удалось получить список: %s',
                useChat: 'Подставить',
                targetsLabel: 'Именованные цели',
                targetsHint: 'Необязательно: по строке на цель, вид «имя = -100…». Агент выбирает цель параметром target:',
                targetsPlaceholder: 'news = -1001234567890\nchat = @my_channel',
                formatLabel: 'Разметка',
                formatHint: 'markdown — разметка Telegram (*жирный*, _курсив_, `код`). Если Telegram не разберёт её, сообщение уйдёт обычным текстом.',
                formatPlain: 'Обычный текст',
                formatMarkdown: 'Markdown',
                formatHtml: 'HTML',
                delivery: 'Поведение',
                silent: 'Без звука уведомления',
                silentHint: 'Публиковать тихо.',
                noPreview: 'Без превью ссылок',
                noPreviewHint: 'Не разворачивать ссылки в карточки.',
                pin: 'Закреплять сообщения',
                pinHint: 'Нужны права администратора в чате.',
                testSection: 'Проверка',
                test: 'Отправить тестовое сообщение',
                testing: 'Отправляю…',
                testOk: 'Отправлено: %s',
                testFailed: 'Не отправлено: %s',
                testHint: 'Тестовое сообщение уходит в чат, сохранённый выше.',
                save: 'Сохранить настройки',
                saving: 'Сохраняю…',
                revert: 'Сбросить',
                saved: 'Настройки сохранены.',
                saveFailed: 'Не удалось сохранить: %s',
                unsaved: 'Есть несохранённые изменения',
                loading: 'Загружаю настройки…',
                loadFailed: 'Не удалось прочитать настройки: %s',
                unavailable: 'Плагин не отвечает на этой странице. Перезагрузите DSH и страницу.',
                readonly: 'Профиль доступен только для чтения: настройки не сохранить.',
                chatInvalid: 'Похоже на ошибку в id чата: нужен -100…, число или @channelname.',
                targetsInvalid: 'Не разобрал цели: по строке «имя = chat id».',
                footerHint: 'Токен и чат применяются сразу; переключатели — к следующей публикации.',
                docs: 'Публикация не читает сообщения группы: бот только пишет.',
            },
            en: {
                nav: 'Telegram publish',
                title: 'Telegram publish',
                intro: 'The agent publishes text, photos and documents into a Telegram group or channel through a bot. Settings live here: the token in the credential store, the chat and switches in the plugin configuration.',
                tokenSection: 'Bot',
                tokenLabel: 'Bot token',
                tokenHint: 'Get a token from @BotFather (/newtoken). It is stored in the DSH credential store under %s and never written to the plugin configuration.',
                tokenPlaceholder: '123456789:AA…',
                tokenSave: 'Save token',
                tokenSaving: 'Checking with Telegram…',
                tokenRemove: 'Remove',
                tokenConfigured: 'Token saved',
                tokenMissing: 'No token yet',
                tokenSource: 'source: %s',
                tokenSaved: 'Token accepted: bot @%s',
                tokenRemoved: 'Token removed from the store.',
                tokenInvalid: 'That does not look like a bot token — expected 123456789:AA…',
                tokenFailed: 'Could not save the token: %s',
                tokenRemoveFailed: 'Could not remove the token: %s',
                tokenReadOnly: 'The credential store is unavailable. Reload once DSH has finished starting.',
                botLine: 'Bot: @%s',
                botNameLine: 'Bot: %s (@%s)',
                chatSection: 'Destination',
                chatLabel: 'Default group or channel',
                chatHint: 'Add the bot to the group (grant administrator rights when the group restricts posting), send a message there and press “Find groups”. Or paste the id: supergroups look like -1001234567890, public channels like @name.',
                chatPlaceholder: '-1001234567890 or @channelname',
                chatPicked: 'Filled in — remember to save the settings.',
                discover: 'Find groups',
                discovering: 'Looking…',
                discovered: 'Chats found: %s. Add the bot to the group and post a message when the list is short.',
                discoverEmpty: 'The bot has not seen a group yet. Add it to the group and post a message there.',
                discoverFailed: 'Could not list chats: %s',
                useChat: 'Use',
                targetsLabel: 'Named targets',
                targetsHint: 'Optional: one per line, “name = -100…”. The agent picks one with the target parameter:',
                targetsPlaceholder: 'news = -1001234567890\nchat = @my_channel',
                formatLabel: 'Markup',
                formatHint: 'markdown is Telegram markup (*bold*, _italic_, `code`). When Telegram cannot parse it, the message goes out as plain text.',
                formatPlain: 'Plain text',
                formatMarkdown: 'Markdown',
                formatHtml: 'HTML',
                delivery: 'Behaviour',
                silent: 'Silent delivery',
                silentHint: 'Publish without a notification sound.',
                noPreview: 'No link previews',
                noPreviewHint: 'Keep links from expanding into cards.',
                pin: 'Pin messages',
                pinHint: 'Requires administrator rights in the chat.',
                testSection: 'Check',
                test: 'Send a test message',
                testing: 'Sending…',
                testOk: 'Sent: %s',
                testFailed: 'Not sent: %s',
                testHint: 'The test message goes to the chat saved above.',
                save: 'Save settings',
                saving: 'Saving…',
                revert: 'Revert',
                saved: 'Settings saved.',
                saveFailed: 'Could not save: %s',
                unsaved: 'Unsaved changes',
                loading: 'Loading settings…',
                loadFailed: 'Could not read settings: %s',
                unavailable: 'The plugin does not answer on this page. Reload DSH and the page.',
                readonly: 'This profile is read-only; settings cannot be saved.',
                chatInvalid: 'That chat id looks wrong: expected -100…, a number or @channelname.',
                targetsInvalid: 'Could not parse targets: one “name = chat id” per line.',
                footerHint: 'The token and chat apply immediately; the switches apply to the next publish.',
                docs: 'Publishing never reads the group: the bot only writes.',
            },
        };

        const CHAT_ID = /^-?\d+$/;
        const CHANNEL_NAME = /^@[A-Za-z][A-Za-z0-9_]{4,31}$/;

        const styles = {
            section: {
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                maxWidth: '760px',
                color: 'var(--dsw-alias-label-primary)',
            },
            heading: { margin: 0, fontSize: '18px', fontWeight: 600, lineHeight: 1.4 },
            intro: { margin: 0, fontSize: '13px', lineHeight: 1.6, color: 'var(--dsw-alias-label-tertiary)' },
            card: {
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                padding: '16px',
                borderRadius: 'var(--dsw-radius-md)',
                border: '1px solid var(--dsw-alias-settings-card-stroke)',
                background: 'var(--dsw-alias-settings-card-fill)',
            },
            cardTitle: { margin: 0, fontSize: '14px', fontWeight: 600 },
            field: { display: 'flex', flexDirection: 'column', gap: '6px' },
            labelRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
            label: { fontSize: '13px', fontWeight: 500 },
            hint: { margin: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary)' },
            mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
            badge: (ok, muted) => ({
                padding: '1px 7px',
                borderRadius: '999px',
                fontSize: '11px',
                lineHeight: '18px',
                color: muted ? 'var(--dsw-alias-label-tertiary)' : ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)',
                border: `1px solid ${muted ? 'var(--dsw-alias-border-l2)' : ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)'}`,
                opacity: muted ? 0.8 : 1,
            }),
            input: {
                width: '100%',
                boxSizing: 'border-box',
                padding: '7px 10px',
                fontSize: '13px',
                color: 'var(--dsw-alias-label-primary)',
                background: 'var(--dsw-alias-bg-layer-2)',
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: 'var(--dsw-radius-sm)',
                outline: 'none',
                fontFamily: 'inherit',
            },
            textarea: {
                width: '100%',
                boxSizing: 'border-box',
                minHeight: '64px',
                padding: '7px 10px',
                fontSize: '13px',
                lineHeight: 1.5,
                color: 'var(--dsw-alias-label-primary)',
                background: 'var(--dsw-alias-bg-layer-2)',
                border: '1px solid var(--dsw-alias-border-l2)',
                borderRadius: 'var(--dsw-radius-sm)',
                outline: 'none',
                resize: 'vertical',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            },
            row: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
            grow: { flex: '1 1 240px', minWidth: '200px' },
            button: (primary, disabled) => ({
                padding: '6px 12px',
                fontSize: '13px',
                lineHeight: '18px',
                color: primary ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-primary)',
                background: primary ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-bg-layer-2)',
                border: `1px solid ${primary ? 'var(--dsw-alias-button-primary-fill)' : 'var(--dsw-alias-border-l2)'}`,
                borderRadius: 'var(--dsw-radius-sm)',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.55 : 1,
                fontFamily: 'inherit',
            }),
            toggleRow: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' },
            toggleText: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 },
            toggleLabel: { fontSize: '13px' },
            switch: (on, disabled) => ({
                position: 'relative',
                flex: '0 0 auto',
                width: '34px',
                height: '20px',
                padding: 0,
                border: `1px solid ${on ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-border-l2)'}`,
                borderRadius: '999px',
                background: on ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-bg-layer-2)',
                cursor: disabled ? 'not-allowed' : 'pointer',
                opacity: disabled ? 0.55 : 1,
                marginTop: '1px',
                transition: 'background 120ms ease, border-color 120ms ease',
            }),
            knob: (on) => ({
                position: 'absolute',
                top: '2px',
                left: on ? '17px' : '2px',
                width: '14px',
                height: '14px',
                borderRadius: '50%',
                background: on ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-label-tertiary)',
                transition: 'left 120ms ease, background 120ms ease',
            }),
            footer: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
            good: { margin: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-success-primary)' },
            bad: { margin: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-state-error-primary)' },
            notice: {
                margin: 0,
                padding: '9px 12px',
                borderRadius: 'var(--dsw-radius-sm)',
                background: 'var(--dsw-alias-bg-layer-2)',
                color: 'var(--dsw-alias-label-secondary)',
                fontSize: '12px',
                lineHeight: 1.5,
            },
        };

        /** Copy for one key, with the Russian dictionary as the fallback. */
        function copyOf(key) {
            return COPY.ru[key] ?? COPY.en[key] ?? key;
        }

        /** Fill the first `%s` in a copy template. */
        function fill(template, value) {
            return String(template).replace('%s', String(value));
        }

        /** Fill every `%s` in a copy template, in order. */
        function fillAll(template, values) {
            let index = 0;
            return String(template).replace(/%s/g, () => String(values[index++] ?? ''));
        }

        /** Human text of an error. */
        function messageOf(error) {
            return error instanceof Error ? error.message : String(error);
        }

        /** Call one settings route and return its payload. */
        async function request(path, body) {
            const init = { method: 'GET', headers: { accept: 'application/json' }, credentials: 'same-origin' };
            if (body !== undefined) {
                init.method = 'POST';
                init.headers = { ...init.headers, 'content-type': 'application/json' };
                init.body = JSON.stringify(body);
            }
            const response = await fetch(ENDPOINT + path, init);
            const text = await response.text();
            let payload;
            try {
                payload = JSON.parse(text);
            } catch {
                payload = undefined;
            }
            if (!response.ok || payload === undefined || payload.ok === false) {
                throw new Error(payload?.error ?? `HTTP ${response.status}`);
            }
            return payload;
        }

        /** Targets map -> textarea text. */
        function targetsToText(targets) {
            const source = targets !== null && typeof targets === 'object' ? targets : {};
            return Object.entries(source).map(([name, chat]) => `${name} = ${chat}`).join('\n');
        }

        /** Textarea text -> targets map; blank lines and lines without '=' are skipped. */
        function textToTargets(text) {
            const targets = {};
            for (const line of String(text).split('\n')) {
                const trimmed = line.trim();
                if (trimmed === '') continue;
                const at = trimmed.indexOf('=');
                if (at < 1) continue;
                const name = trimmed.slice(0, at).trim();
                const chat = trimmed.slice(at + 1).trim();
                if (name !== '' && chat !== '') targets[name] = chat;
            }
            return targets;
        }

        /** Draft shape used by the form. */
        function toDraft(config) {
            return {
                chatId: typeof config?.chatId === 'string' ? config.chatId : '',
                targetsText: targetsToText(config?.targets),
                format: config?.format === 'plain' || config?.format === 'html' ? config.format : 'markdown',
                silent: config?.silent === true,
                noPreview: config?.noPreview === true,
                pin: config?.pin === true,
            };
        }

        /** A checkbox switch with the host's look. */
        function Toggle(props) {
            return h('button', {
                type: 'button',
                role: 'switch',
                'aria-checked': props.checked === true,
                'aria-label': props.label,
                disabled: props.disabled,
                onClick: () => props.onChange(!(props.checked === true)),
                style: styles.switch(props.checked === true, props.disabled),
            }, h('span', { style: styles.knob(props.checked === true) }));
        }

        /** One labelled toggle row. */
        function ToggleRow(props) {
            return h('div', { style: styles.toggleRow },
                h('div', { style: styles.toggleText },
                    h('span', { style: styles.toggleLabel }, props.label),
                    h('span', { style: styles.hint }, props.hint)),
                h(Toggle, props));
        }

        function TelegramPublishSection(props) {
            const t = typeof props.t === 'function' ? props.t : copyOf;
            const [snapshot, setSnapshot] = React.useState({ status: 'loading' });
            const [draft, setDraft] = React.useState(null);
            const [tokenText, setTokenText] = React.useState('');
            const [tokenBusy, setTokenBusy] = React.useState(false);
            const [configBusy, setConfigBusy] = React.useState(false);
            const [testBusy, setTestBusy] = React.useState(false);
            const [discovering, setDiscovering] = React.useState(false);
            const [chats, setChats] = React.useState(null);
            const [chosen, setChosen] = React.useState('');
            const [notice, setNotice] = React.useState(null);
            const [error, setError] = React.useState(null);

            const load = React.useCallback(() => {
                let live = true;
                request('/state').then((state) => {
                    if (!live) return;
                    setSnapshot({ status: 'ready', state });
                    setDraft((current) => current ?? toDraft(state.config));
                }, (failure) => {
                    if (!live) return;
                    setSnapshot({ status: 'error', error: messageOf(failure) });
                });
                return () => {
                    live = false;
                };
            }, []);

            React.useEffect(() => load(), [load]);
            React.useEffect(() => {
                if (notice === null) return undefined;
                const timer = setTimeout(() => setNotice(null), NOTICE_MS);
                return () => clearTimeout(timer);
            }, [notice]);

            const ready = snapshot.status === 'ready';
            const state = ready ? snapshot.state : null;
            const token = state?.token ?? { configured: false, writable: true };
            const bot = state?.bot;
            const tokenRef = state?.config?.tokenRef ?? 'TELEGRAM_BOT_TOKEN';
            const savedConfig = React.useMemo(() => (ready ? toDraft(state.config) : null), [ready, state]);
            const dirty = draft !== null && savedConfig !== null && JSON.stringify(draft) !== JSON.stringify(savedConfig);
            const disabled = !ready || configBusy;

            const edit = (patch) => {
                setDraft((current) => (current === null ? current : { ...current, ...patch }));
                setError(null);
            };

            const reload = () => {
                setSnapshot({ status: 'loading' });
                setDraft(null);
                load();
            };

            const saveToken = () => {
                const value = tokenText.trim();
                if (value === '') return;
                if (!/^\d+:[\w-]{20,}$/.test(value)) {
                    setError(t('tokenInvalid'));
                    return;
                }
                setTokenBusy(true);
                setError(null);
                request('/token', { value }).then((payload) => {
                    setTokenBusy(false);
                    setTokenText('');
                    setNotice(fill(t('tokenSaved'), payload.bot?.username ?? '?'));
                    reload();
                }, (failure) => {
                    setTokenBusy(false);
                    setError(fill(t('tokenFailed'), messageOf(failure)));
                });
            };

            const removeToken = () => {
                setTokenBusy(true);
                setError(null);
                request('/token/remove', {}).then(() => {
                    setTokenBusy(false);
                    setNotice(t('tokenRemoved'));
                    reload();
                }, (failure) => {
                    setTokenBusy(false);
                    setError(fill(t('tokenRemoveFailed'), messageOf(failure)));
                });
            };

            const discover = () => {
                setDiscovering(true);
                setError(null);
                request('/discover', {}).then((payload) => {
                    setDiscovering(false);
                    setChats(payload.chats ?? []);
                    if ((payload.chats ?? []).length > 0) setChosen(payload.chats[0].id);
                    setNotice(fill(t('discovered'), (payload.chats ?? []).length));
                }, (failure) => {
                    setDiscovering(false);
                    setError(fill(t('discoverFailed'), messageOf(failure)));
                });
            };

            const saveConfig = () => {
                if (draft === null) return;
                const chatId = draft.chatId.trim();
                if (chatId !== '' && !CHAT_ID.test(chatId) && !CHANNEL_NAME.test(chatId)) {
                    setError(t('chatInvalid'));
                    return;
                }
                setConfigBusy(true);
                setError(null);
                request('/config', {
                    chatId,
                    targets: textToTargets(draft.targetsText),
                    format: draft.format,
                    silent: draft.silent,
                    noPreview: draft.noPreview,
                    pin: draft.pin,
                }).then(() => {
                    setConfigBusy(false);
                    setNotice(t('saved'));
                    // The row config change restarts the plugin; read it back.
                    setTimeout(reload, 250);
                }, (failure) => {
                    setConfigBusy(false);
                    setError(fill(t('saveFailed'), messageOf(failure)));
                });
            };

            const sendTest = () => {
                setTestBusy(true);
                setError(null);
                request('/test', {}).then((payload) => {
                    setTestBusy(false);
                    setNotice(fill(t('testOk'), payload.text ?? 'ok'));
                }, (failure) => {
                    setTestBusy(false);
                    setError(fill(t('testFailed'), messageOf(failure)));
                });
            };

            const useChat = () => {
                if (chosen === '') return;
                edit({ chatId: chosen });
                setNotice(t('chatPicked'));
            };

            const header = h('div', null,
                h('h2', { style: styles.heading }, t('title')),
                h('p', { style: styles.intro }, t('intro')));

            if (snapshot.status === 'loading') {
                return h('section', { style: styles.section }, header, h('p', { style: styles.hint }, t('loading')));
            }
            if (snapshot.status === 'error') {
                return h('section', { style: styles.section }, header,
                    h('p', { style: styles.bad }, fill(t('loadFailed'), snapshot.error)),
                    h('p', { style: styles.hint }, t('unavailable')));
            }

            const tokenBadge = h('span', {
                style: styles.badge(token.configured, token.unavailable === true),
            }, token.unavailable === true ? t('tokenReadOnly') : token.configured ? t('tokenConfigured') : t('tokenMissing'));

            const botLine = bot?.username !== undefined
                ? h('p', { style: styles.hint }, bot?.name !== undefined ? fillAll(t('botNameLine'), [bot.name, bot.username]) : fill(t('botLine'), bot.username))
                : bot?.error !== undefined
                    ? h('p', { style: styles.bad }, String(bot.error))
                    : null;

            const chatOptions = (chats ?? []).map(chat => h('option', { key: chat.id, value: chat.id }, `${chat.title} · ${chat.id}`));

            const formatRow = h('div', { style: styles.field },
                h('label', { htmlFor: 'tg-format', style: styles.label }, t('formatLabel')),
                h('select', {
                    id: 'tg-format',
                    value: draft?.format ?? 'markdown',
                    disabled,
                    onChange: (event) => edit({ format: event.target.value }),
                    style: styles.input,
                },
                    h('option', { value: 'markdown' }, t('formatMarkdown')),
                    h('option', { value: 'plain' }, t('formatPlain')),
                    h('option', { value: 'html' }, t('formatHtml'))),
                h('p', { style: styles.hint }, t('formatHint')));

            const tokenCard = h('div', { style: styles.card, role: 'group', 'aria-label': t('tokenSection') },
                h('div', { style: styles.labelRow },
                    h('h3', { style: styles.cardTitle }, t('tokenSection')),
                    tokenBadge,
                ),
                h('div', { style: styles.field },
                    h('label', { htmlFor: 'tg-token', style: styles.label }, t('tokenLabel')),
                    h('div', { style: styles.row },
                        h('input', {
                            id: 'tg-token',
                            type: 'password',
                            autoComplete: 'off',
                            spellCheck: false,
                            value: tokenText,
                            placeholder: t('tokenPlaceholder'),
                            disabled: tokenBusy || token.writable === false,
                            onChange: (event) => setTokenText(event.target.value),
                            onKeyDown: (event) => {
                                if (event.key === 'Enter') saveToken();
                            },
                            style: { ...styles.input, ...styles.grow },
                        }),
                        h('button', {
                            type: 'button',
                            disabled: tokenBusy || tokenText.trim() === '' || token.writable === false,
                            onClick: saveToken,
                            style: styles.button(true, tokenBusy || tokenText.trim() === '' || token.writable === false),
                        }, tokenBusy ? t('tokenSaving') : t('tokenSave')),
                        token.configured
                            ? h('button', {
                                type: 'button',
                                disabled: tokenBusy,
                                onClick: removeToken,
                                style: styles.button(false, tokenBusy),
                            }, t('tokenRemove'))
                            : null,
                    ),
                    h('p', { style: styles.hint }, fill(t('tokenHint'), tokenRef)),
                    botLine,
                ),
            );

            const discoveryRow = chats === null
                ? null
                : chats.length === 0
                    ? h('p', { style: styles.hint }, t('discoverEmpty'))
                    : h('div', { style: styles.row },
                        h('select', {
                            value: chosen,
                            onChange: (event) => setChosen(event.target.value),
                            style: { ...styles.input, ...styles.grow },
                            'aria-label': t('chatLabel'),
                        }, chatOptions),
                        h('button', {
                            type: 'button',
                            disabled,
                            onClick: useChat,
                            style: styles.button(false, disabled),
                        }, t('useChat')),
                    );

            const chatCard = h('div', { style: styles.card, role: 'group', 'aria-label': t('chatSection') },
                h('h3', { style: styles.cardTitle }, t('chatSection')),
                h('div', { style: styles.field },
                    h('label', { htmlFor: 'tg-chat', style: styles.label }, t('chatLabel')),
                    h('div', { style: styles.row },
                        h('input', {
                            id: 'tg-chat',
                            type: 'text',
                            spellCheck: false,
                            value: draft?.chatId ?? '',
                            placeholder: t('chatPlaceholder'),
                            disabled,
                            onChange: (event) => edit({ chatId: event.target.value }),
                            style: { ...styles.input, ...styles.grow },
                        }),
                        h('button', {
                            type: 'button',
                            disabled: disabled || discovering,
                            onClick: discover,
                            style: styles.button(false, disabled || discovering),
                        }, discovering ? t('discovering') : t('discover')),
                    ),
                    h('p', { style: styles.hint }, t('chatHint')),
                    discoveryRow,
                ),
                h('div', { style: styles.field },
                    h('label', { htmlFor: 'tg-targets', style: styles.label }, t('targetsLabel')),
                    h('textarea', {
                        id: 'tg-targets',
                        value: draft?.targetsText ?? '',
                        placeholder: t('targetsPlaceholder'),
                        disabled,
                        spellCheck: false,
                        onChange: (event) => edit({ targetsText: event.target.value }),
                        style: styles.textarea,
                    }),
                    h('p', { style: styles.hint }, t('targetsHint')),
                ),
            );

            const deliveryCard = h('div', { style: styles.card, role: 'group', 'aria-label': t('delivery') },
                h('h3', { style: styles.cardTitle }, t('delivery')),
                formatRow,
                h(ToggleRow, {
                    label: t('silent'),
                    hint: t('silentHint'),
                    checked: draft?.silent === true,
                    disabled,
                    onChange: (next) => edit({ silent: next }),
                }),
                h(ToggleRow, {
                    label: t('noPreview'),
                    hint: t('noPreviewHint'),
                    checked: draft?.noPreview === true,
                    disabled,
                    onChange: (next) => edit({ noPreview: next }),
                }),
                h(ToggleRow, {
                    label: t('pin'),
                    hint: t('pinHint'),
                    checked: draft?.pin === true,
                    disabled,
                    onChange: (next) => edit({ pin: next }),
                }),
            );

            const testCard = h('div', { style: styles.card, role: 'group', 'aria-label': t('testSection') },
                h('h3', { style: styles.cardTitle }, t('testSection')),
                h('div', { style: styles.row },
                    h('button', {
                        type: 'button',
                        disabled: testBusy || !ready,
                        onClick: sendTest,
                        style: styles.button(false, testBusy || !ready),
                    }, testBusy ? t('testing') : t('test')),
                ),
                h('p', { style: styles.hint }, t('testHint')),
            );

            const apiBaseHint = state?.config?.apiBase !== undefined && state.config.apiBase !== 'https://api.telegram.org'
                ? h('span', { style: styles.hint }, `apiBase: ${state.config.apiBase}`)
                : null;

            const footer = h('div', { style: styles.footer },
                h('button', {
                    type: 'button',
                    disabled: disabled || !dirty,
                    onClick: saveConfig,
                    style: styles.button(true, disabled || !dirty),
                }, configBusy ? t('saving') : t('save')),
                h('button', {
                    type: 'button',
                    disabled: disabled || !dirty,
                    onClick: () => {
                        setDraft(savedConfig);
                        setError(null);
                    },
                    style: styles.button(false, disabled || !dirty),
                }, t('revert')),
                dirty ? h('span', { style: styles.hint }, t('unsaved')) : null,
                apiBaseHint,
            );

            return h('section', { style: styles.section },
                header,
                tokenCard,
                chatCard,
                deliveryCard,
                testCard,
                footer,
                notice === null ? null : h('p', { style: styles.good }, notice),
                error === null ? null : h('p', { style: styles.bad }, error),
                h('p', { style: styles.hint }, t('footerHint')),
                h('p', { style: styles.hint }, t('docs')),
            );
        }

        /** Slots and locale are the only client services this page needs. */
        const inject = ['slots', 'locale'];

        function apply(ctx) {
            const locale = ctx.locale;
            let bound;
            try {
                bound = typeof locale?.bind === 'function' ? locale.bind(NS) : undefined;
            } catch {
                bound = undefined;
            }
            const t = (key) => {
                if (typeof bound === 'function') {
                    try {
                        const value = bound(key);
                        if (typeof value === 'string' && value !== '' && value !== key) return value;
                    } catch {
                        // Fall through to the bundled copy.
                    }
                }
                return copyOf(key);
            };
            if (typeof locale?.register === 'function') {
                ctx.effect(() => locale.register(NS, { ru: COPY.ru, en: COPY.en }), 'telegram-publish: locale');
            }
            ctx.slots.inject('settings.section', () => ctx.slots.register({
                name: 'settings.section',
                id: 'telegram-publish',
                order: 40,
                label: () => t('nav'),
                locale: NS,
                inject: () => ({ t }),
            }, TelegramPublishSection));
        }

        return { apply, inject };
    },
});
