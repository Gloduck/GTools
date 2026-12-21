const t = chrome.i18n.getMessage;
const storage = chrome.storage.session;
const popupUrl = chrome.runtime.getURL('popup.html');
const pendingKey = id => 'approval-' + id;
const openingTabs = new Map();
let editorPort;

// 连接、确认、撤销与断开会修改同一份授权，按到达顺序处理。
const changeEditor = task => navigator.locks.request('editor', task);
const send = (id, method, params = {}) => chrome.debugger.sendCommand({tabId: id}, method, params);
const tabKey = id => 'tab-' + id;
const tabId = (editor, id) => editor.session + ':' + id;

function pageUrl(value, editor) {
    if (!value || !/^https?:/i.test(value)) return null;
    const url = new URL(value);
    return url.origin === editor.origin || url.username || url.password ? null : url;
}

function webUrl(value, editor) {
    const url = pageUrl(value, editor);
    if (!url) throw Error(t('chooseWebPage'));
    return url;
}

// 标签标识只在本次连接有效。列出网页不需要调试权限，首次读取页面内容时才附加调试器。
function describe(info, editor) {
    if (info.id === editor.id || info.incognito) return null;
    // 创建标签后，Chrome 在首次提交文档前可能同时清空 url 和 pendingUrl。
    const current = info.url === 'about:blank' ? '' : info.url;
    const pending = info.pendingUrl || (info.status === 'loading' && openingTabs.get(info.id));
    const url = pageUrl(current || pending, editor);
    if (!url) return null;
    return {tab_id: tabId(editor, info.id), url: url.href, title: info.title || url.href,
        visible: info.active, loading: info.status === 'loading'};
}

// 在用户选中的编辑器页面建立调用端。站点拿不到 chrome.debugger 或任意 CDP 命令接口。
function install(disconnected) {
    const requests = new Map();
    const session = crypto.getRandomValues(new Uint32Array(2)).join('-');
    let sequence = 0;
    const call = (action, args = {}) => new Promise((resolve, reject) => {
        // 等待网页变化的任务可能在断开后继续轮询，不能投递给新连接。
        if (window.gtoolsBrowser !== call) throw Error(disconnected);
        const id = session + '-' + ++sequence;
        const detail = JSON.stringify({id, action, args});
        requests.set(id, {resolve, reject});
        window.dispatchEvent(new CustomEvent('gtools-browser-request', {detail}));
    });
    function reply(event) {
        const {id, value, error} = JSON.parse(event.detail);
        const request = requests.get(id);
        if (!request) return;
        requests.delete(id);
        if (error) request.reject(Error(error));
        else request.resolve(value);
    }
    function disconnect() {
        window.removeEventListener('gtools-browser-reply', reply);
        for (const request of requests.values()) request.reject(Error(disconnected));
        requests.clear();
        if (window.gtoolsBrowser === call) delete window.gtoolsBrowser;
        window.dispatchEvent(new Event('gtools-browser-change'));
    }
    window.dispatchEvent(new Event('gtools-browser-disconnected'));
    window.addEventListener('gtools-browser-disconnected', disconnect, {once: true});
    window.addEventListener('gtools-browser-reply', reply);
    // 单页路由切出编辑器时，原标签页和文档仍然存在。
    call.disconnectExtension = () => call('disconnect').catch(() => {});
    window.gtoolsBrowser = call;
    window.dispatchEvent(new Event('gtools-browser-change'));
}

async function connect(id) {
    const [page] = await chrome.scripting.executeScript({
        target: {tabId: id},
        func: () => document.querySelector('.code-editor-view') && {origin: location.origin, path: location.pathname},
    });
    if (!page.result) throw Error(t('openEditorFirst'));
    const target = {tabId: id, documentIds: [page.documentId]};
    await chrome.scripting.executeScript({target, files: ['bridge.js']});
    await storage.set({editor: {...page.result, id, documentId: page.documentId, session: crypto.randomUUID()}});
    await chrome.scripting.executeScript({target, world: 'MAIN', func: install, args: [t('assistantDisconnected')]});
}

async function attach(tab) {
    await changeEditor(async () => {
        await checkAccess(tab.owner);
        const key = tabKey(tab.id);
        if ((await storage.get(key))[key]) return;
        await chrome.debugger.attach({tabId: tab.id}, '1.3');
        await storage.set({[key]: tab});
    });
}

async function release(id) {
    await storage.remove(tabKey(id));
    await chrome.debugger.detach({tabId: id}).catch(() => {});
}

async function disconnect(editor) {
    const entries = await storage.get(null);
    if (entries.editor?.session !== editor.session) return;
    openingTabs.clear();
    await storage.remove('editor');
    await Promise.all(Object.values(entries).filter(entry => entry.owner === editor.session).map(t => release(t.id)));
    if (editorPort) {
        const port = editorPort;
        editorPort = null;
        port.postMessage({connected: false});
    } else if (!editor.external) {
        await chrome.tabs.sendMessage(editor.id, 'disconnect', {documentId: editor.documentId}).catch(() => {});
    }
}

const address = editor => editor.origin + editor.path;

async function trustedEditors() {
    return (await chrome.storage.local.get('browserEditors')).browserEditors || [];
}

function matches(editor, sender) {
    return editor && sender.frameId === 0 && sender.tab?.id === editor.id &&
        sender.documentId === editor.documentId && sender.origin === editor.origin &&
        new URL(sender.url).pathname === editor.path;
}

// PWA 有独立窗口。只使用 Chrome 提供的主文档身份，不保留查询参数和片段。
async function connection(message, sender) {
    const {tab, frameId, documentId, origin, url} = sender;
    const page = new URL(url);
    if (!tab || tab.incognito || frameId !== 0 || !documentId || origin !== page.origin || !['http:', 'https:'].includes(page.protocol)) {
        throw Error(t('connectFromMainPage'));
    }
    const key = pendingKey(tab.id);
    let {editor, [key]: pending} = await storage.get(['editor', key]);
    if (message.type === 'disconnect') {
        if (pending?.editor.documentId === documentId) await storage.remove(key);
        if (editor?.documentId === documentId) await disconnect(editor);
        return {connected: false};
    }
    // 同址刷新时旧页面可能来不及通知断开。只由同一标签的新主文档替换旧会话，随后重新核对授权。
    if (message.type === 'connect' && editor?.id === tab.id && editor.documentId !== documentId &&
        sender.documentLifecycle === 'active') {
        await disconnect(editor);
        editor = null;
    }
    if (editor && (!editor.external || !matches(editor, sender))) {
        if (message.type === 'connect' && !message.interactive) return {connected: false};
        throw Error(t('editorBusy'));
    }
    const current = {id: tab.id, documentId, origin, path: page.pathname, external: true};
    const trusted = await trustedEditors();
    const site = address(current);
    if (message.type === 'finish') {
        if (!matches(pending?.editor, sender) || pending.approval !== message.approval) throw Error(t('approvalExpired'));
        await storage.remove(key);
        if (!pending.allowed) throw Error(pending.allowed === false ? t('connectionDenied') : t('connectionCanceled'));
        if (!trusted.includes(site)) await chrome.storage.local.set({browserEditors: [...trusted, site]});
    } else if (!trusted.includes(site)) {
        if (!message.interactive) return {connected: false};
        // 等待确认期间后台进程可能休眠。申请只在当前浏览器会话中有效。
        const approval = popupUrl + '?approval=' + crypto.randomUUID();
        await storage.set({[key]: {approval, editor: current}});
        return {approval};
    }
    if (!editor) await storage.set({editor: {...current, session: crypto.randomUUID()}});
    return {connected: true};
}

async function confirmConnection(action, sender) {
    const pending = Object.values(await storage.get(null)).find(entry => entry.approval === sender.url);
    if (!pending) throw Error(t('approvalExpired'));
    if (action === 'status') return {address: address(pending.editor)};
    await storage.set({[pendingKey(pending.editor.id)]: {...pending, allowed: action === 'allow'}});
    return {done: true};
}

// 端口只推送断开通知。每次操作都独立核对发起消息的文档，后台进程重启不影响授权。
chrome.runtime.onConnectExternal.addListener(port => {
    if (port.name !== 'gtools-browser') return port.disconnect();
    let closed = false;
    port.onDisconnect.addListener(() => {
        closed = true;
        if (editorPort === port) editorPort = null;
    });
    changeEditor(async () => {
        const {editor} = await storage.get('editor');
        if (closed) return;
        if (editor?.external && matches(editor, port.sender)) editorPort = port;
        else port.postMessage({connected: false});
    });
});

async function popup({action, site}) {
    const {editor} = await storage.get('editor');
    if (action === 'revoke') {
        const trusted = await trustedEditors();
        await chrome.storage.local.set({browserEditors: trusted.filter(url => url !== site)});
        if (editor && address(editor) === site) await disconnect(editor);
    }
    if (action === 'connect' && !editor) {
        const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
        if (tab.incognito || !/^https?:/.test(tab.url)) throw Error(t('connectFromEditor'));
        await connect(tab.id);
    }
    const current = (await storage.get('editor')).editor;
    return {connected: !!current, address: current && address(current), trusted: await trustedEditors()};
}

// 异步读取期间用户可能已经断开，不能把旧操作或截图交给新连接。
async function checkAccess(session) {
    if ((await storage.get('editor')).editor?.session !== session) throw Error(t('assistantDisconnected'));
}

async function inspect(tab, editor) {
    const [{frameTree: {frame}}, info] = await Promise.all([
        send(tab.id, 'Page.getFrameTree'), chrome.tabs.get(tab.id),
    ]);
    const url = frame.url + (frame.urlFragment || '');
    if (frame.url !== 'about:blank') webUrl(url, editor);
    await checkAccess(tab.owner);
    const navigating = frame.url === 'about:blank' || !!info.pendingUrl;
    return {tab_id: tabId(editor, tab.id), title: info.title || url, url, visible: info.active,
        revision: frame.loaderId, navigating, loading: navigating || info.status === 'loading'};
}

async function checkDocument(tab, revision) {
    const {frameTree: {frame}} = await send(tab.id, 'Page.getFrameTree');
    if (frame.loaderId !== revision) throw Error(t('refreshSnapshot'));
    await checkAccess(tab.owner);
}

// 只查询当前主文档。排除父域和分区项，连接端只接收 Cookie 的名称和属性。
async function pageCookies(id, url) {
    const {cookies} = await send(id, 'Network.getCookies', {urls: [url.href]});
    return cookies.filter(cookie => !cookie.partitionKey && !cookie.partitionKeyOpaque &&
        cookie.domain.replace(/^\./, '') === url.hostname)
        .map(({name, domain, path, secure, httpOnly, sameSite, session, expires}) => ({
            name, domain, path, secure, http_only: httpOnly, same_site: sameSite ?? null,
            expires: session ? null : Math.floor(expires),
        }));
}

function cookieTarget(url, cookies, args) {
    const {name, value} = args;
    const set = args.operation === 'set';
    let domain = args.domain?.toLowerCase() ?? (set ? url.hostname : undefined);
    const path = args.path ?? (set ? '/' : undefined);
    if (typeof name !== 'string' || !/^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/.test(name)) throw Error(t('cookieNameInvalid'));
    if (domain !== undefined && domain !== url.hostname && domain !== '.' + url.hostname) throw Error(t('cookieDomainInvalid'));
    // 本地域名和 IP 的 Domain 会被 Chromium 归一为仅主机。
    if (set && (!url.hostname.includes('.') || /^[0-9.]+$/.test(url.hostname))) domain = url.hostname;
    if (path !== undefined && (typeof path !== 'string' || path.length > 1024 || !/^\/[\x21-\x3a\x3c-\x7e]*$/.test(path) ||
        url.pathname !== path && !url.pathname.startsWith(path.endsWith('/') ? path : path + '/'))) {
        throw Error(t('cookiePathInvalid'));
    }
    const matches = cookies.filter(item => item.name === name && (domain === undefined || item.domain === domain) &&
        (path === undefined || item.path === path));
    if (matches.length > 1) throw Error(t('cookieAmbiguous'));
    if (!set) return matches;

    const [old] = matches;
    const secure = args.secure ?? (url.protocol === 'https:' || !!old?.secure);
    const httpOnly = args.http_only ?? old?.http_only ?? false;
    const sameSite = args.same_site ?? old?.same_site ?? 'Lax';
    const expires = args.expires ?? old?.expires;
    if (typeof value !== 'string' || !/^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/.test(value)) throw Error(t('cookieValueInvalid'));
    if (typeof secure !== 'boolean' || typeof httpOnly !== 'boolean') throw Error(t('cookieFlagInvalid'));
    if (old?.http_only && !httpOnly) throw Error(t('cookieHttpOnly'));
    if (secure && url.protocol !== 'https:') throw Error(t('cookieRequiresHttps'));
    if (!['Strict', 'Lax', 'None'].includes(sameSite)) throw Error(t('cookieSameSiteInvalid'));
    if (sameSite === 'None' && !secure) throw Error(t('cookieRequiresSecure'));
    if (expires != null && (!Number.isInteger(expires) || expires <= Date.now() / 1000 || expires > 253402300799)) {
        throw Error(t('cookieExpiryInvalid'));
    }
    return [{name, domain, path, secure, http_only: httpOnly, same_site: sameSite, expires}];
}

async function manageCookies(tab, state, args) {
    if (state.navigating || args.revision !== state.revision) throw Error(t('refreshPageState'));
    const url = new URL(state.url);
    const cookies = await pageCookies(tab.id, url);
    await checkDocument(tab, state.revision);
    const {operation} = args;
    if (operation === 'list') return {cookies};
    if (!['set', 'delete', 'clear'].includes(operation)) throw Error(t('cookieActionUnknown'));
    const targets = operation === 'clear' ? cookies : cookieTarget(url, cookies, args);
    if (!targets.length) return {deleted: 0};
    const set = operation === 'set';
    // 用同域同路径的过期项删除，避免连带删除同名的分区 Cookie。
    await Promise.all(targets.map(cookie => send(tab.id, 'Network.setCookie', {
        url: url.href, name: cookie.name, value: set ? args.value : '', path: cookie.path,
        domain: cookie.domain.startsWith('.') ? cookie.domain : undefined,
        secure: cookie.secure, httpOnly: cookie.http_only, sameSite: cookie.same_site ?? undefined,
        expires: set ? cookie.expires ?? undefined : 1,
    })));
    const saved = await pageCookies(tab.id, url);
    await checkDocument(tab, state.revision);
    const remaining = saved.filter(item => targets.some(target => item.name === target.name &&
        item.path === target.path && item.domain === target.domain));
    if (!set) return {deleted: targets.length - remaining.length};
    if (!remaining.length) throw Error(t('cookieNotSaved'));
    return {cookie: remaining[0]};
}

async function run({action, args}, editor) {
    if (action === 'list') {
        const pages = await chrome.tabs.query({});
        await checkAccess(editor.session);
        return pages.map(page => describe(page, editor)).filter(Boolean);
    }
    if (action === 'open') {
        const url = webUrl(args.url, editor).href;
        const created = await chrome.tabs.create({url, active: false});
        if (!created.url || created.url === 'about:blank') openingTabs.set(created.id, url);
        return {tab_id: tabId(editor, created.id), url, loading: true};
    }
    const id = Number(args.tab_id?.split(':')[1]);
    if (!Number.isInteger(id) || args.tab_id !== tabId(editor, id)) throw Error(t('refreshTabList'));
    const info = await chrome.tabs.get(id);
    if (!describe(info, editor)) throw Error(t('chooseWebPage'));
    const tab = {id, owner: editor.session};
    if (action === 'show' || action === 'close') {
        await checkAccess(tab.owner);
        if (action === 'close') await chrome.tabs.remove(id);
        else {
            const visible = await chrome.tabs.update(id, {active: true});
            await chrome.windows.update(visible.windowId, {focused: true});
        }
        return true;
    }
    await attach(tab);
    const state = await inspect(tab, editor);
    if (args.revision && state.revision !== args.revision) throw Error(t('refreshSnapshot'));
    switch (action) {
        case 'state': return state;
        case 'cookies': return manageCookies(tab, state, args);
        case 'goto': {
            const url = webUrl(args.url, editor).href;
            const result = await send(id, 'Page.navigate', {url});
            if (result.errorText) throw Error(result.errorText);
            return {...state, url, loading: true};
        }
        case 'back': await chrome.tabs.goBack(id); break;
        case 'forward': await chrome.tabs.goForward(id); break;
        case 'stop': await send(id, 'Page.stopLoading'); break;
        case 'reload': await send(id, 'Page.reload'); break;
        case 'evaluate': {
            const origin = JSON.stringify(webUrl(state.url, editor).origin);
            const {result, exceptionDetails} = await send(id, 'Runtime.evaluate', {
                expression: `(() => {
                    if (location.origin !== ${origin}) throw Error(${JSON.stringify(t('pageUrlChanged'))});
                    return (${args.script}\n);
                })()`,
                returnByValue: true,
            });
            await checkDocument(tab, state.revision);
            if (exceptionDetails) {
                const {exception, text} = exceptionDetails;
                throw Error(exception?.description ?? exception?.value ?? text);
            }
            return result.value;
        }
        case 'tap': {
            if (!(args.x >= 0 && args.x < 1 && args.y >= 0 && args.y < 1)) throw Error(t('pointOutsidePage'));
            const {cssVisualViewport: viewport} = await send(id, 'Page.getLayoutMetrics');
            await checkDocument(tab, state.revision);
            const point = {x: args.x * viewport.clientWidth, y: args.y * viewport.clientHeight, button: 'left', clickCount: 1};
            await send(id, 'Input.dispatchMouseEvent', {...point, type: 'mousePressed'});
            await send(id, 'Input.dispatchMouseEvent', {...point, type: 'mouseReleased'});
            break;
        }
        case 'press': {
            const keys = {ENTER: ['Enter', 13], DEL: ['Backspace', 8], TAB: ['Tab', 9], SPACE: [' ', 32],
                ESCAPE: ['Escape', 27], DPAD_LEFT: ['ArrowLeft', 37], DPAD_UP: ['ArrowUp', 38],
                DPAD_RIGHT: ['ArrowRight', 39], DPAD_DOWN: ['ArrowDown', 40]};
            const [key, windowsVirtualKeyCode] = keys[args.key];
            const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : '';
            await send(id, 'Input.dispatchKeyEvent', {type: 'keyDown', key, windowsVirtualKeyCode, text});
            await send(id, 'Input.dispatchKeyEvent', {type: 'keyUp', key, windowsVirtualKeyCode});
            break;
        }
        case 'screenshot': {
            const {data} = await send(id, 'Page.captureScreenshot', {format: 'png', fromSurface: true});
            await checkDocument(tab, state.revision);
            const header = new DataView(Uint8Array.from(atob(data.slice(0, 32)), c => c.charCodeAt(0)).buffer);
            return {data, width: header.getUint32(16), height: header.getUint32(20)};
        }
        default: throw Error(t('unknownAction'));
    }
    return state;
}

async function dispatch(message, sender) {
    if (sender.id === chrome.runtime.id && sender.url === popupUrl) return changeEditor(() => popup(message));
    if (sender.id === chrome.runtime.id && sender.url.startsWith(popupUrl + '?approval=')) {
        return changeEditor(() => confirmConnection(message.action, sender));
    }
    if (message.action === 'disconnect' && sender.id === chrome.runtime.id) {
        return changeEditor(() => connection({type: 'disconnect'}, sender));
    }
    if (['connect', 'finish', 'disconnect'].includes(message.type)) {
        return changeEditor(() => connection(message, sender));
    }
    const {editor} = await storage.get('editor');
    if (!matches(editor, sender)) return {connected: false, error: t('reconnect')};
    return {value: await run(message, editor)};
}

function receive(message, sender, respond) {
    dispatch(message, sender).then(respond, error => respond({error: error.message}));
    return true;
}
chrome.runtime.onMessage.addListener(receive);
chrome.runtime.onMessageExternal.addListener(receive);
chrome.debugger.onDetach.addListener(({tabId}) => storage.remove(tabKey(tabId)));

function editorLeft(id, url) {
    const page = url && new URL(url);
    const left = current => current?.id === id && (!page || current.origin !== page.origin || current.path !== page.pathname);
    return changeEditor(async () => {
        const key = pendingKey(id);
        const {editor, [key]: pending} = await storage.get(['editor', key]);
        if (left(pending?.editor)) await storage.remove(key);
        if (left(editor)) await disconnect(editor);
    });
}

chrome.tabs.onRemoved.addListener(id => {
    openingTabs.delete(id);
    editorLeft(id);
});
chrome.tabs.onUpdated.addListener((id, change) => {
    if ((change.url && change.url !== 'about:blank') || change.status === 'complete') openingTabs.delete(id);
    // 子框架跳转也会触发 loading。仅在标签被丢弃或离开授权地址时结束连接。
    if (change.discarded) editorLeft(id);
    else if (change.url) editorLeft(id, change.url);
});
