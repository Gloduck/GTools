import {browserTools, cookieFields} from './tools.js';

export function browserAvailable() {
    return typeof window.gtoolsBrowser === 'function';
}

export function browserDefinitions() {
    return browserAvailable() ? browserTools : [];
}

export function showBrowserPage(tabId) {
    return window.gtoolsBrowser('show', {tab_id: tabId});
}

const keys = {
    Enter: 'ENTER', Tab: 'TAB', Escape: 'ESCAPE', Space: 'SPACE', Backspace: 'DEL',
    ArrowUp: 'DPAD_UP', ArrowDown: 'DPAD_DOWN', ArrowLeft: 'DPAD_LEFT', ArrowRight: 'DPAD_RIGHT',
};

function delay(ms, signal) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', cancel);
            resolve();
        }, ms);
        function cancel() {
            clearTimeout(timer);
            reject(signal.reason);
        }
        signal?.addEventListener('abort', cancel, {once: true});
    });
}

function cookieParams(args) {
    const operation = args.action;
    if (typeof operation !== 'string' || !Object.hasOwn(cookieFields, operation)) throw Error('Unknown cookie action');
    if ((operation === 'set' || operation === 'delete') && (typeof args.name !== 'string' || !args.name)) throw Error('Missing cookie name');
    if (operation === 'set' && typeof args.value !== 'string') throw Error('Expected a cookie value string');
    const params = {operation};
    for (const key of cookieFields[operation]) {
        if (args[key] !== undefined) params[key] = args[key];
    }
    return params;
}

function parseCookieHeader(header) {
    // 请求头没有域名和路径，无法区分同名项。整串校验通过后再写入。
    const cookies = new Map();
    for (const part of header.replace(/^Cookie:\s*/i, '').split(';')) {
        const pair = part.trim();
        if (!pair) continue;
        const separator = pair.indexOf('=');
        if (separator < 1) throw Error('Invalid Cookie header');
        const name = pair.slice(0, separator).trim();
        const value = pair.slice(separator + 1).trim();
        // 与两端宿主支持的名称和值保持一致，保留值内的等号和百分号编码。
        if (!/^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/.test(name) ||
            !/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/.test(value)) throw Error('Invalid Cookie header');
        if (cookies.has(name)) throw Error('Duplicate cookie name in Cookie header');
        cookies.set(name, value);
    }
    if (!cookies.size) throw Error('Empty Cookie header');
    return cookies;
}

function selectBrowserCredentials(action, args, store) {
    const names = args.credentials ?? [];
    if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !name.trim())) {
        throw Error('Expected an array of credential names');
    }
    const importing = action === 'cookies' && args.action === 'import';
    if (importing && names.length !== 1) throw Error('Expected one Cookie credential key');
    if (!names.length) return null;
    // 误用凭据时不能继续执行，否则会把占位符写进页面或 Cookie。
    if (!importing && action !== 'fill' && action !== 'evaluate') {
        throw Error('Credentials require browser_cookies import, browser_fill or browser_evaluate');
    }
    const selection = store.select(names);
    if (selection.missing.length) throw Error(`Credentials not loaded: ${selection.missing.join(', ')}`);
    return selection;
}

async function importCookies({requested: [key], values}, send) {
    const cookies = parseCookieHeader(values[key]);

    // 复用本次调用的标签页和文档版本，页面跳转或写入失败时停止后续操作。
    let imported = 0;
    for (const [name, value] of cookies) {
        try {
            await send('cookies', {operation: 'set', name, value, secure: true, http_only: true});
            imported++;
        } catch (error) {
            if (error.name === 'AbortError') throw error;
            throw Error(`Imported ${imported}/${cookies.size} cookies. ${error.message}`);
        }
    }
    return imported;
}

function preparePageCredentials(action, {ref, text, code}, selection, credentialStore) {
    // 仅生成本次网页操作的参数，保留对话中的原始工具入参。
    if (action === 'fill') {
        if (typeof text !== 'string') throw Error('Expected fill text');
        return {ref, text: credentialStore.resolveTemplate(text, selection)};
    }
    if (typeof code !== 'string') throw Error('Expected a JavaScript expression');
    // 用局部参数传值，不调用网页可改写的对象构造方法，也不改动表达式里的模板字符串。
    const {requested, values} = selection;
    const fields = requested.map(key => `[${JSON.stringify(key)}]:${JSON.stringify(values[key])}`);
    return {code: `((credentials) => (${code}\n))({__proto__: null, ${fields.join(',')}})`};
}

// 编辑器按 tab_id 调用。是否显示给用户与 AI 正在操作哪个页面相互独立。
export async function runBrowserTool(name, args, signal, images, options = {}) {
    const {call = window.gtoolsBrowser} = options;
    const action = name.slice('browser_'.length);
    const selection = selectBrowserCredentials(action, args, options.credentialStore);
    const tabId = args.tab_id;
    let revision;
    async function send(operation, params = {}) {
        signal?.throwIfAborted();
        const result = await call(operation, {tab_id: tabId, revision, ...params});
        signal?.throwIfAborted();
        return result;
    }
    const evaluate = script => send('evaluate', {script});
    if (action === 'tabs') {
        if (args.action === 'list') return {summary: 'browser_tabs', tabs: await send('list')};
        if (!['show', 'close'].includes(args.action) || !tabId) throw Error('Expected a tab action and tab_id');
        await send(args.action);
        return {summary: args.action, tab_id: tabId};
    }
    if (action === 'open') {
        const state = await send('open', {url: args.url});
        return {...state, summary: state.url};
    }
    if (!tabId) throw Error('Missing tab_id');
    if (action === 'navigate') {
        if (!['goto', 'back', 'forward', 'reload', 'stop'].includes(args.action)) throw Error('Unknown navigation action');
        const state = await send(args.action, {url: args.url});
        return {...state, summary: args.action === 'goto' ? args.url : state.title};
    }
    const deadline = Date.now() + Math.min(30000, Math.max(1, args.timeout_ms || 10000));
    async function wait() {
        if (Date.now() >= deadline) throw Error('Timed out waiting for page');
        await delay(120, signal);
    }
    // 跳转时先等新文档提交。只有显式等待整页加载时才等图片等资源。
    const waitForLoad = action === 'wait' && !args.text;
    let state = await send('state');
    while (!state.error && (!state.url || !state.revision || state.navigating || (waitForLoad && state.loading))) {
        await wait();
        state = await send('state');
    }
    if (state.error) throw Error(state.error);
    revision = state.revision;
    const result = {...state, summary: state.title || state.url};
    if (selection && new URL(state.url).protocol !== 'https:') throw Error('Browser credentials require HTTPS');
    if (action === 'cookies') {
        if (args.action === 'import') return {...result, imported: await importCookies(selection, send)};
        return {...result, ...await send('cookies', cookieParams(args))};
    }
    if (action === 'wait') {
        if (args.text) {
            const matches = `Boolean(document.body?.innerText.includes(${JSON.stringify(args.text)}))`;
            while (!await evaluate(matches)) await wait();
        }
        return result;
    }
    if (state.loading) {
        while (await evaluate('document.readyState === "loading"')) await wait();
    }
    if (action === 'screenshot') {
        const viewport = await evaluate('({width:visualViewport.width,height:visualViewport.height})');
        const {data, width, height} = await send('screenshot');
        images.push({source: name, path: state.url, mimeType: 'image/png', dataUrl: 'data:image/png;base64,' + data});
        return {...result, width, height, viewport_css: viewport};
    }
    const pageArgs = selection ? preparePageCredentials(action, args, selection, options.credentialStore) : args;
    if (action === 'evaluate') {
        // WebView 不会自动等待 Promise。在目标文档里保存一次性结果，跳转后不再轮询旧文档。
        const key = JSON.stringify('gtools.result.' + crypto.getRandomValues(new Uint32Array(2)).join('-'));
        let response = await evaluate(`(() => {
            const slot = Symbol.for(${key});
            const value = (${pageArgs.code}\n);
            const pack = value => {
                const json = JSON.stringify(value ?? null);
                if (json.length > 65536) throw Error('Result exceeds 65536 characters');
                return {value};
            };
            if (!value?.then) return pack(value);
            window[slot] = {pending: true};
            // Promise 可以用普通对象拒绝，保留其字段。无法序列化时返回序列化错误。
            const failure = error => ({
                error: error?.stack || (typeof error === 'object' ? JSON.stringify(error) : String(error)),
            });
            Promise.resolve(value).then(pack, failure).catch(failure).then(data => {
                if (window[slot]) window[slot] = data;
            });
            setTimeout(() => delete window[slot], 15000);
            return window[slot];
        })()`);
        while (response.pending) {
            await wait();
            response = await evaluate(`(() => {
                const slot = Symbol.for(${key}), data = window[slot];
                if (!data) throw Error('Page changed');
                if (!data.pending) delete window[slot];
                return data;
            })()`);
        }
        if (Object.hasOwn(response, 'error')) throw Error(response.error);
        return {...result, value: response.value};
    }
    const runPage = async operation => {
        const command = 'window[Symbol.for("gtools.page")]';
        const params = JSON.stringify([operation, pageArgs, revision]);
        let response = await evaluate(`${command}?.(...${params}) ?? null`);
        if (response == null) {
            const {default: script} = await import('virtual:browser-page');
            response = await evaluate(`(() => { ${script}\nreturn ${command}(...${params}); })()`);
        }
        return response;
    };
    switch (action) {
        case 'snapshot': {
            const {snapshot, truncated} = await runPage(action);
            return {...result, snapshot, truncated};
        }
        case 'click': {
            const {x, y} = await runPage(action);
            await send('tap', {x, y});
            break;
        }
        case 'fill':
        case 'scroll': await runPage(action); break;
        case 'press':
            if (!Object.hasOwn(keys, args.key)) throw Error('Unsupported key');
            if (args.ref) await runPage('focus');
            await send('press', {key: keys[args.key]});
            break;
        default: throw Error('Unknown browser action');
    }
    return result;
}
