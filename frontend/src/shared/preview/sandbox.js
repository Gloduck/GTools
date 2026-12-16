const adapters = {google: googleAdapter, codesandbox: codeSandboxAdapter};
export const sandboxProviders = Object.freeze(Object.keys(adapters));
const GOOGLE_BASE = 'https://unpkg.com/playground-elements@0.22.0/';
const GOOGLE_COOLDOWN_MS = 5 * 60 * 1000;
const googleRetryAfter = new Map();

// 自动模式只在建立连接时降级，已运行的网页不跨源切换。
export async function connectSandbox({provider = 'auto', baseUrl, readFile, signal, timeoutMs = 8000}) {
    const automatic = provider === 'auto';
    const addresses = typeof baseUrl === 'string' ? {[automatic ? sandboxProviders[0] : provider]: baseUrl} : baseUrl;
    const failures = [];
    let providers = automatic ? sandboxProviders : [provider];
    let google;
    if (providers.includes('google')) {
        try {
            google = sandboxBase(addresses?.google || GOOGLE_BASE, 'google').href;
            // 冷却期间仅调整自动模式的顺序，其他服务不可用时仍能重试 Google。
            if (automatic && Date.now() < googleRetryAfter.get(google)) providers = [...providers].reverse();
        } catch (error) {
            if (!automatic) throw error;
            failures.push(error);
            providers = providers.filter(name => name !== 'google');
        }
    }
    for (const name of providers) {
        signal?.throwIfAborted();
        try {
            const address = name === 'google' ? google : addresses?.[name];
            const session = await connect(name, address, readFile, signal, timeoutMs);
            if (name === 'google') googleRetryAfter.delete(google);
            return session;
        } catch (error) {
            signal?.throwIfAborted();
            if (!automatic) throw error;
            if (name === 'google') googleRetryAfter.set(google, Date.now() + GOOGLE_COOLDOWN_MS);
            failures.push(error);
        }
    }
    throw new AggregateError(failures, failures.map(error => error.message).join('\n'));
}

function sandboxBase(address, provider) {
    const base = new URL(address);
    if (base.origin === location.origin || base.username || base.password || base.search || base.hash ||
        (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
        throw new TypeError('Expected a separate secure sandbox origin for ' + provider);
    }
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    return base;
}

async function connect(provider, address, readFile, signal, timeoutMs) {
    if (!sandboxProviders.includes(provider)) throw new TypeError('Unknown sandbox provider: ' + provider);
    const id = crypto.randomUUID().replaceAll('-', '');
    const {root, relay, init, bind} = adapters[provider](address, id);
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.referrerPolicy = 'no-referrer';
    frame.sandbox = 'allow-scripts allow-same-origin';
    frame.src = relay.href;
    const {port1, port2} = new MessageChannel();
    let abort, disconnect, timer, destroyed = false;
    function destroy() {
        if (destroyed) return;
        destroyed = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        disconnect?.();
        port1.close();
        port2.close();
        frame.remove();
    }
    try {
        const result = await new Promise((resolve, reject) => {
            abort = () => {
                destroy();
                reject(signal.reason);
            };
            signal?.addEventListener('abort', abort, {once: true});
            timer = setTimeout(() => reject(new Error(provider + ' sandbox connection timed out')), timeoutMs);
            frame.onerror = () => reject(new Error(provider + ' sandbox could not load'));
            frame.onload = () => {
                frame.onload = null;
                if (destroyed) return;
                try {
                    frame.contentWindow.postMessage(init(port2), relay.origin, [port2]);
                } catch (error) { reject(error); }
            };
            const ready = () => resolve({provider, root, destroy});
            const read = path => readResource(destroyed ? null : path, readFile);
            disconnect = bind(port1, read, ready, reject);
            document.body.append(frame);
        });
        clearTimeout(timer);
        return result;
    } catch (error) {
        destroy();
        throw error;
    }
}

export function resourceStatus(error) {
    if (error?.status === 413 || error?.code === 'FILE_TOO_LARGE') return 413;
    if (error?.status === 404 || error?.code === 'FILE_NOT_FOUND') return 404;
    return 500;
}

// 同一份响应适配两套协议，URL 只解码一次，避免把文件名里的编码当成路径。
async function readResource(path, readFile) {
    const missing = {status: 404, body: 'File not found'};
    if (typeof path !== 'string') return missing;
    try { path = decodeURIComponent(path.split(/[?#]/, 1)[0]); } catch { return missing; }
    if (path.includes('\\') || path.includes('\0') || path.startsWith('/') || path.split('/').includes('..')) return missing;
    if (!path || path.endsWith('/')) path += 'index.html';
    try {
        const file = await readFile(path);
        if (!file) return missing;
        const contentType = file.mimeType || 'application/octet-stream';
        const content = file.content instanceof Blob ? new Uint8Array(await file.content.arrayBuffer()) : file.content;
        return {contentType, content};
    } catch (error) {
        return {status: resourceStatus(error), body: error?.message || String(error)};
    }
}

const CSB_CHANNEL = '$CSB_RELAY';

function codeSandboxAdapter(address, id) {
    // 官方中转页与 SW 均使用站点根路径，每个会话需要独立子域名。
    const base = sandboxBase(address || 'https://preview.sandpack-static-server.codesandbox.io/', 'codesandbox');
    if (base.pathname !== '/') throw new TypeError('CodeSandbox requires a root URL');
    base.hostname = id + '-' + base.hostname;
    if (!base.hostname.startsWith(id + '-') || base.origin === location.origin) throw new TypeError('Invalid CodeSandbox host');
    return {
        root: base.href,
        relay: new URL('__csb_relay/', base),
        init: () => ({$channel: CSB_CHANNEL, $type: 'preview/init'}),
        bind: (port, read, ready) => bindCodeSandbox(port, base.href, read, ready),
    };
}

function bindCodeSandbox(port, root, read, ready) {
    port.onmessage = async ({data}) => {
        if (data?.$channel !== CSB_CHANNEL) return;
        if (data.$type === 'preview/ready') return ready();
        if (data.$type !== 'preview/request') return;
        let path = null;
        try {
            const url = new URL(data.url, root);
            if (typeof data.url === 'string' && url.origin + '/' === root) path = url.pathname.slice(1);
        } catch { /* 非法 URL 和跨源请求统一返回 404。 */ }
        const file = await read(path);
        const body = file.body ?? file.content;
        const headers = {'Content-Type': file.contentType || 'text/plain; charset=utf-8'};
        port.postMessage({
            $channel: CSB_CHANNEL, $type: 'preview/response', id: data.id, headers, status: file.status ?? 200, body,
        }, body instanceof Uint8Array ? [body.buffer] : []);
    };
}

const GOOGLE_WORKER_VERSION = '09cd6a4e';

function googleAdapter(address, id) {
    const scope = new URL('playground-projects/', address).href;
    return {
        root: scope + id + '/',
        relay: new URL('playground-service-worker-proxy.html#playground-session-id=' + id, address),
        init: port => ({type: 1, scope, port}),
        bind: (port, read, ready, reject) => bindGoogle(port, id, read, ready, reject),
    };
}

// 对接固定版本的 Playground 代理。SW 被回收后代理会再次发送端口，须重新绑定文件接口。
function bindGoogle(relay, id, read, ready, reject) {
    let worker, files;
    function close() {
        worker?.close();
        files?.close();
    }
    relay.onmessage = ({data}) => {
        if (data?.type !== 3 || !data.port) return;
        close();
        worker = data.port;
        worker.onmessage = ({data}) => {
            if (data?.id === id && data.type === 'RAW') return ready();
            if (data?.type !== 4) return;
            if (data.version !== GOOGLE_WORKER_VERSION) return reject(new Error('Unsupported Playground worker version'));
            // 只实现 Comlink 的 setFileAPI 和 getFile 两个调用，不对远端开放通用对象访问。
            const {port1, port2} = new MessageChannel();
            files = port1;
            port1.onmessage = async ({data}) => {
                if (data?.type !== 'APPLY' || data.path?.length !== 1 || data.path[0] !== 'getFile') return;
                const value = await read(data.argumentList?.[0]?.value);
                port1.postMessage({type: 'RAW', id: data.id, value},
                    value.content instanceof Uint8Array ? [value.content.buffer] : []);
            };
            worker.postMessage({
                type: 'APPLY', id, path: ['setFileAPI'],
                argumentList: [{type: 'HANDLER', name: 'proxy', value: port2}, {type: 'RAW', value: id}],
            }, [port2]);
        };
    };
    return close;
}
