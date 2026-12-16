// 此函数会被序列化后注入沙箱，不通过闭包引用宿主对象。
export function previewBridge(token, revision, root, hash) {
    if (hash) history.replaceState(history.state, '', hash);
    let domContentLoaded = false, loadEventFired = false;
    const injectedLines = document.currentScript.textContent.split('\n').length - 1;
    const snapshot = () => ({readyState: document.readyState, domContentLoaded, loadEventFired, observedAt: Date.now()});
    const send = (message) => parent.postMessage({channel: 'preview-session', token, revision, pageState: snapshot(), ...message}, '*');
    const bound = (value) => {
        let remaining = 20000;
        const seen = new WeakSet();
        const visit = (item, depth) => {
            if (remaining <= 0) return '[truncated]';
            remaining -= 20;
            if (item == null || typeof item === 'boolean') return item ?? null;
            if (typeof item === 'number') return Number.isFinite(item) ? item : String(item);
            if (typeof item !== 'object') {
                const text = String(item).slice(0, Math.min(4000, Math.max(0, remaining)));
                remaining -= text.length;
                return text;
            }
            if (depth >= 5 || seen.has(item)) return '[truncated]';
            seen.add(item);
            if (item instanceof Error) return {name: item.name, message: visit(item.message, depth + 1), stack: visit(item.stack, depth + 1)};
            if (item instanceof Element) return {tag: item.tagName, id: item.id, text: visit(item.textContent, depth + 1)};
            if (Array.isArray(item)) return item.slice(0, 100).map((child) => visit(child, depth + 1));
            const result = {};
            for (const key of Object.keys(item).slice(0, 100)) {
                if (remaining <= 0) break;
                Object.defineProperty(result, key.slice(0, 200), {value: visit(item[key], depth + 1), enumerable: true});
            }
            return result;
        };
        try { return visit(value, 0); } catch { return '[unserializable]'; }
    };
    // 工作区定位单独提供，保留浏览器给出的原始调用栈。
    function sourceLocation({filename, lineno, colno}) {
        if (!filename || !lineno) return;
        if (filename.startsWith(root)) {
            // 行号按注入的实际行数折回源文件，异常对象仍保留浏览器原始堆栈。
            const line = filename.split('#')[0] === location.href.split('#')[0] ? lineno - injectedLines : lineno;
            try { return decodeURIComponent(filename.slice(root.length).split(/[?#]/)[0]) + ':' + line + ':' + colno; } catch {}
        }
        return filename + ':' + lineno + ':' + colno;
    }
    // 同一轮脚本批量上报。两组各自保留最新记录，避免循环打印淹没异常或堆积跨窗口消息。
    const logs = [], errors = [];
    function log(kind, value, location) {
        if (!logs.length && !errors.length) queueMicrotask(() => {
            send({type: 'logs', logs, errors});
            logs.length = errors.length = 0;
        });
        const buffer = kind.startsWith('console.') ? logs : errors;
        if (buffer.length >= 200) buffer.shift();
        buffer.push({kind, value: bound(value), timestamp: Date.now(), location});
    }
    for (const level of ['log', 'info', 'debug', 'warn', 'error']) {
        const original = console[level].bind(console);
        console[level] = (...args) => { log(`console.${level}`, args); original(...args); };
    }
    addEventListener('error', (event) => {
        if (event.target !== window) {
            const url = event.target?.src || event.target?.href || '';
            log('resource', {tag: event.target?.tagName, url});
        } else {
            log('runtime', event.error || event.message, sourceLocation(event));
        }
    }, true);
    addEventListener('unhandledrejection', (event) => log('unhandledrejection', event.reason));
    addEventListener('message', async (event) => {
        const request = event.data;
        if (event.source !== parent || request?.channel !== 'preview-session') return;
        if (request.type === 'fragment') {
            if (location.hash !== request.hash) location.hash = request.hash;
            return;
        }
        if (request.token !== token || request.revision !== revision || request.type !== 'request') return;
        try {
            let value;
            if (request.method === 'evaluate') {
                const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
                value = await new AsyncFunction('args', request.options.code)(request.options.args);
            } else if (request.method === 'inspect') {
                const {selector = 'body, body *', limit = 100, includeStyles = false} = request.options;
                const nodes = [...document.querySelectorAll(selector)].filter((node) => {
                    const style = getComputedStyle(node);
                    return style.display !== 'none' && style.visibility !== 'hidden' && node.getClientRects().length;
                });
                const max = Math.max(1, Math.min(100, limit));
                value = {
                    title: document.title,
                    viewport: {width: innerWidth, height: innerHeight},
                    scroll: {x: scrollX, y: scrollY, width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight},
                    truncated: nodes.length > max,
                    elements: nodes.slice(0, max).map((node) => {
                        const rect = node.getBoundingClientRect();
                        const style = getComputedStyle(node);
                        const text = (node.innerText ?? node.textContent ?? '').slice(0, 2000);
                        return {tag: node.tagName.toLowerCase(), id: node.id, text,
                            role: node.getAttribute('role'),
                            name: node.getAttribute('aria-label') || [...(node.labels || [])].map((label) => label.innerText).join(' ') || text,
                            ...(node.matches('input:not([type=password]), textarea, select') ? {value: node.value} : {}),
                            ...(node.matches('input, textarea, select, button') ? {disabled: node.disabled} : {}),
                            ...(node.matches('input[type=checkbox], input[type=radio]') ? {checked: node.checked} : {}),
                            rect: {x: rect.x, y: rect.y, width: rect.width, height: rect.height},
                            display: style.display, visibility: style.visibility,
                            ...(includeStyles ? {styles: Object.fromEntries(['color', 'backgroundColor', 'fontFamily', 'fontSize', 'lineHeight', 'padding', 'margin', 'gap', 'gridTemplateColumns', 'flexDirection', 'overflow'].map((key) => [key, style[key]]))} : {})};
                    }),
                };
            } else throw new Error('Unknown preview request');
            send({type: 'response', id: request.id, result: {ok: true, value: bound(value)}});
        } catch (error) {
            send({type: 'response', id: request.id, result: {ok: false, error: bound(error)}});
        }
    });
    // 跨文档导航统一交给宿主，确保新页面也能接入调试桥。页内锚点仍由浏览器处理。
    function navigate(event, url) {
        if (!url.href.startsWith(root) || !/\.(?:html?|md|markdown|mdx)$/i.test(url.pathname)) return;
        let path;
        try { path = decodeURIComponent(url.pathname.slice(new URL(root).pathname.length)); }
        catch { return; }
        event.preventDefault();
        send({type: 'navigate', path, suffix: url.search + url.hash, navigation: event.navigationType});
    }
    addEventListener('hashchange', () => send({type: 'navigate', navigation: 'fragment', suffix: location.hash}));
    window.navigation?.addEventListener('navigate', event => {
        if (!event.cancelable || !event.canIntercept || event.defaultPrevented || event.destination.sameDocument ||
            event.downloadRequest != null || event.formData) return;
        navigate(event, new URL(event.destination.url));
    });
    // 新窗口链接不会触发当前页面的 navigate，和旧浏览器一样通过点击处理工作区链接。
    document.addEventListener('click', event => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const anchor = event.target.closest?.('a[href]');
        if (!anchor || (window.navigation && !anchor.target) || anchor.hasAttribute('download')) return;
        const href = anchor.getAttribute('href');
        if (!href.startsWith('#')) navigate(event, new URL(href, document.baseURI));
    });
    // 只观测请求，不替换 Request 或改写响应。
    function track(input, method, kind) {
        const start = performance.now();
        const url = input instanceof Request ? input.url : String(input);
        return (status, error) => send({type: 'request-log', entry: {
            url, base: document.baseURI, method, kind, status, error, durationMs: performance.now() - start,
        }});
    }
    const fetch = window.fetch;
    window.fetch = async function (input, init) {
        const finish = track(input, init?.method || input?.method || 'GET', 'fetch');
        try {
            const response = await fetch.apply(this, arguments);
            finish(response.status);
            return response;
        } catch (error) {
            finish(0, error.message);
            throw error;
        }
    };
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
        const result = open.apply(this, arguments);
        const finish = track(url, method, 'xhr');
        this.addEventListener('loadend', () => finish(this.status), {once: true});
        return result;
    };
    document.addEventListener('readystatechange', () => send({type: 'page-state'}));
    document.addEventListener('DOMContentLoaded', () => {
        domContentLoaded = true;
        send({type: 'page-state'});
    }, {once: true});
    addEventListener('load', () => {
        loadEventFired = true;
        const hash = location.hash.slice(1);
        let name = hash;
        try { name = decodeURIComponent(hash); } catch {}
        if (name) (document.getElementById(name) || document.getElementsByName(name)[0])?.scrollIntoView();
        send({type: 'page-state'});
    }, {once: true});
    // 消息处理器已安装即可连接；外部脚本、模型和图片可以继续加载。
    send({type: 'ready'});
}
