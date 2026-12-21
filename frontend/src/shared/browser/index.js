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

// 编辑器按 tab_id 调用。是否显示给用户与 AI 正在操作哪个页面相互独立。
export async function runBrowserTool(name, args, signal, images, call = window.gtoolsBrowser) {
    const action = name.slice('browser_'.length);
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
    if (action === 'cookies') return {...result, ...await send('cookies', cookieParams(args))};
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
    if (action === 'evaluate') {
        // WebView 不会自动等待 Promise。在目标文档里保存一次性结果，跳转后不再轮询旧文档。
        const key = JSON.stringify('gtools.result.' + crypto.getRandomValues(new Uint32Array(2)).join('-'));
        let response = await evaluate(`(() => {
            const slot = Symbol.for(${key});
            const value = (${args.code}\n);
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
        const params = JSON.stringify([operation, args, revision]);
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
