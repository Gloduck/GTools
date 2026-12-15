// 专用 Worker 先接收独立的资源通道。脚本准备好之前暂存普通消息，保持发送顺序。
export function previewWorkerBootstrap(importModule, installFetch) {
    const pending = [];
    function queue(event) {
        event.stopImmediatePropagation();
        pending.push(event);
    }
    addEventListener('message', event => {
        addEventListener('message', queue);
        const port = event.ports[0];
        port.onmessage = async ({data}) => {
            try {
                if (data.error) throw new Error(data.error);
                installFetch((url, reply) => port.postMessage(url, [reply]), data.entry);
                if (data.module) await importModule(data.url);
                else importScripts(data.url);
                removeEventListener('message', queue);
                for (const message of pending) dispatchEvent(new MessageEvent('message', {
                    data: message.data, ports: message.ports, origin: message.origin,
                }));
                pending.length = 0;
            } catch (error) {
                setTimeout(() => { throw error; });
            }
        };
    }, {once: true});
}

// 由资源桥在沙箱内安装。原生 import() 与 Worker 均使用沙箱可读取的地址。
export function previewRuntime({local, objectUrl, workspaceUrl, send}, workerSource, importModule) {
    // 页面首批静态导入已经注册，动态导入共享依赖时不重复提交同一条映射。
    const installed = new Set(JSON.parse(document.currentScript?.dataset.previewModules || '[]'));
    function onResource({images, imports}) {
        if (images) window.__previewStyles(images);
        if (!imports) return;
        const additions = {};
        for (const [name, url] of Object.entries(imports)) {
            if (installed.has(name)) continue;
            installed.add(name);
            additions[name] = url;
        }
        if (!Object.keys(additions).length) return;
        const map = document.createElement('script');
        map.type = 'importmap';
        map.textContent = JSON.stringify({imports: additions});
        document.head.append(map);
    }
    window.__previewStyles = images => {
        for (const [name, path] of Object.entries(images)) {
            objectUrl(path).then(url => {
                document.documentElement.style.setProperty(name, 'url(' + JSON.stringify(url) + ')');
            }).catch(error => console.error('Preview image:', path, error));
        }
    };
    window.__previewImport = async (base, specifier, options) => {
        const url = String(workspaceUrl(specifier));
        if (!local(url) || !/^(?:\.{1,2}\/|\/)/.test(url)) return importModule(url, options);
        const directory = workspaceUrl(base).split(/[?#]/, 1)[0];
        const path = url.startsWith('/') ? url : directory.slice(0, directory.lastIndexOf('/') + 1) + url;
        return importModule(await objectUrl(path, 'module'), options);
    };
    if (window.Worker) {
        let bootstrap;
        const channels = new WeakMap();
        window.Worker = class extends Worker {
            constructor(input, options) {
                const url = workspaceUrl(input);
                if (!local(url)) {
                    super(input, options);
                    return;
                }
                bootstrap ??= URL.createObjectURL(new Blob([workerSource], {type: 'text/javascript'}));
                // 沙箱没有可用于模块 Worker 顶层 Blob 的同源站点，模块入口在启动器里原生导入。
                super(bootstrap, {...options, type: 'classic'});
                const {port1, port2} = new MessageChannel();
                channels.set(this, port1);
                const base = url.split(/[?#]/, 1)[0];
                const directory = base.slice(0, base.lastIndexOf('/') + 1);
                port1.onmessage = event => {
                    const path = event.data;
                    send(path.startsWith('/') ? path : directory + path, event.ports[0]);
                };
                super.postMessage(null, [port2]);
                const module = options?.type === 'module';
                objectUrl(url, module ? 'module-worker' : 'worker').then(
                    address => port1.postMessage({url: address, module, entry: url.slice(directory.length)}),
                    error => port1.postMessage({error: error.message}),
                );
            }
            terminate() {
                channels.get(this)?.close();
                super.terminate();
            }
        };
        addEventListener('pagehide', event => {
            if (!event.persisted && bootstrap) URL.revokeObjectURL(bootstrap);
        });
    }
    return {onResource};
}

// 此函数会被序列化后注入不透明源沙箱，不通过闭包引用宿主对象。
export function previewBridge(token, revision, suffix) {
    let domContentLoaded = false, loadEventFired = false;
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
    let logCount = 0;
    const log = (kind, value) => {
        if (logCount++ < 200) send({type: 'log', entry: {kind, value: bound(value), timestamp: Date.now()}});
    };
    for (const level of ['warn', 'error']) {
        const original = console[level].bind(console);
        console[level] = (...args) => { log(`console.${level}`, args); original(...args); };
    }
    addEventListener('error', (event) => {
        if (event.target !== window) log('resource', {tag: event.target?.tagName, url: event.target?.src || event.target?.href});
        else log('runtime', event.error || event.message);
    }, true);
    addEventListener('unhandledrejection', (event) => log('unhandledrejection', event.reason));
    addEventListener('message', async (event) => {
        const request = event.data;
        if (event.source !== parent || request?.channel !== 'preview-session' || request.token !== token || request.revision !== revision || request.type !== 'request') return;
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
    document.addEventListener('click', (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const anchor = event.target.closest?.('a[data-preview-path]');
        if (!anchor || anchor.hasAttribute('download')) return;
        event.preventDefault();
        send({type: 'navigate', path: anchor.dataset.previewPath, suffix: anchor.dataset.previewSuffix});
    }, true);
    document.addEventListener('readystatechange', () => send({type: 'page-state'}));
    document.addEventListener('DOMContentLoaded', () => {
        domContentLoaded = true;
        send({type: 'page-state'});
    }, {once: true});
    addEventListener('load', () => {
        loadEventFired = true;
        const hash = suffix.includes('#') ? suffix.slice(suffix.indexOf('#') + 1) : '';
        let name = hash;
        try { name = decodeURIComponent(hash); } catch {}
        if (name) (document.getElementById(name) || document.getElementsByName(name)[0])?.scrollIntoView();
        send({type: 'page-state'});
    }, {once: true});
    // 消息处理器已安装即可连接；外部脚本、模型和图片可以继续加载。
    send({type: 'ready'});
}

// 页面和 Worker 共用相对路径解析、取消和请求错误处理，资源通道由各自的宿主提供。
export function previewFetch(send, entryUrl, onResource) {
    const local = (url) => typeof url === 'string' && !/^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(url.trim());
    // 模块内的 import.meta.url 使用虚拟地址，不能把它当作外部协议交给浏览器。
    function workspaceUrl(value) {
        const url = value instanceof URL ? value.href : typeof value === 'string' ? value.trim() : '';
        return /^preview:\//i.test(url) ? url.replace(/^preview:[\\/]+/i, '/') : value;
    }
    const statusText = {404: 'Not Found', 413: 'Payload Too Large', 500: 'Internal Server Error'};
    function read(url, signal, kind) {
        if (!url) url = entryUrl;
        return new Promise((resolve, reject) => {
            signal?.throwIfAborted();
            const {port1, port2} = new MessageChannel();
            const close = () => {
                clearTimeout(timer);
                port1.close();
                signal?.removeEventListener('abort', abort);
            };
            const abort = () => { close(); reject(signal.reason); };
            const fail = () => { close(); reject(new TypeError('Failed to fetch')); };
            const timer = setTimeout(fail, 30000);
            signal?.addEventListener('abort', abort, {once: true});
            port1.onmessage = ({data}) => {
                close();
                if (!data.blob) {
                    const status = data.status || (data.error ? 500 : 404);
                    reject(Object.assign(new Error(data.error || statusText[status]), {status}));
                    return;
                }
                try {
                    onResource?.(data);
                    resolve(data.blob);
                } catch (error) { reject(error); }
            };
            port1.onmessageerror = fail;
            try { send(url, port2, kind); }
            catch { fail(); }
        });
    }

    // 部分加载器先构造 Request。保留原始相对路径，避免浏览器按宿主页面地址解析后丢失信息。
    const localRequests = new WeakMap();
    globalThis.Request = class extends globalThis.Request {
        constructor(input, init) {
            input = workspaceUrl(input);
            const url = local(input) ? input : localRequests.get(input);
            // 独立预览的父页面是 blob:，没有可供原生 Request 解析的相对基址。
            super(local(input) ? new URL(input, 'https://preview.invalid/') : input, init);
            if (url !== undefined) localRequests.set(this, url);
        }
        clone() {
            const copy = super.clone();
            if (localRequests.has(this)) {
                // 原生 clone 返回基础 Request，连续克隆时也要保留本地路径。
                Object.setPrototypeOf(copy, globalThis.Request.prototype);
                localRequests.set(copy, localRequests.get(this));
            }
            return copy;
        }
    };
    const nativeFetch = globalThis.fetch;
    globalThis.fetch = async function (input, init) {
        const url = localRequests.get(input) ?? workspaceUrl(input);
        const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase();
        if (!local(url)) return nativeFetch.apply(this, arguments);
        if (!['GET', 'HEAD'].includes(method)) throw new TypeError('Local preview resources are read-only');
        if (init?.body != null) throw new TypeError('Request with GET/HEAD method cannot have body');
        const signal = init?.signal ?? input?.signal;
        let blob;
        try { blob = await read(url, signal); }
        catch (error) {
            if (signal?.aborted || !error?.status) throw error;
            return new Response(null, {status: error.status, statusText: statusText[error.status]});
        }
        return new Response(method === 'HEAD' ? null : blob, {statusText: 'OK',
            headers: {'Content-Type': blob.type || 'application/octet-stream', 'Content-Length': String(blob.size)}});
    };

    return {local, workspaceUrl, statusText, read};
}

// 独立注入预览文档。相对地址只交给父页面解析，不能回退到编辑器所在站点。
export function previewResourceBridge(token, revision, entryPath, install, installFetch) {
    const moduleUrls = new WeakMap();
    function send(url, port, kind) {
        if (!parent || parent === window || parent.closed) throw new TypeError('Failed to fetch');
        parent.postMessage({channel: 'preview-session', type: 'resource', token, revision, url, kind}, '*', [port]);
    }
    const entryUrl = '/' + entryPath.split('/').map(encodeURIComponent).join('/');
    const {local, workspaceUrl, statusText, read} = installFetch(send, entryUrl, data => {
        hooks.onResource?.(data);
        if (data.moduleUrl) moduleUrls.set(data.blob, data.moduleUrl);
    });
    // 图片和 XHR 共用当前文档创建的地址，保留浏览器的解码、响应类型和加载事件。
    const urls = new Map();
    async function objectUrl(url, kind) {
        const module = kind === 'module' || kind === 'module-worker';
        const key = (kind || '') + ':' + (module ? url : url.split(/[?#]/, 1)[0]);
        if (!urls.has(key)) {
            const pending = read(url, undefined, kind).then(blob => moduleUrls.get(blob) || URL.createObjectURL(blob));
            urls.set(key, pending);
            pending.catch(() => urls.delete(key));
        }
        const address = await urls.get(key);
        return !module && url.includes('#') ? address + url.slice(url.indexOf('#')) : address;
    }
    const hooks = install?.({local, objectUrl, workspaceUrl, send}) || {};
    addEventListener('pagehide', (event) => {
        if (event.persisted) return;
        for (const pending of urls.values()) pending.then(url => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); }, () => {});
        urls.clear();
    });

    const requests = new WeakMap();
    window.XMLHttpRequest = class extends window.XMLHttpRequest {
        open(method, url, async = true) {
            requests.delete(this);
            url = workspaceUrl(url);
            const verb = String(method).toUpperCase();
            if (!local(url)) return super.open(...arguments);
            if (!async || verb !== 'GET') throw new DOMException('Local preview XHR requires asynchronous GET', 'NotSupportedError');
            requests.set(this, {url});
            // 先进入 OPENED，允许调用方在 send 前设置 responseType 等选项。
            super.open('GET', 'data:,');
        }
        send() {
            const request = requests.get(this);
            if (!request) return super.send(...arguments);
            if (request.sent) throw new DOMException('Request already sent', 'InvalidStateError');
            request.sent = request.waiting = true;
            objectUrl(request.url).catch(error => {
                request.status = error.status || 500;
                return 'data:,';
            }).then(url => {
                if (requests.get(this) !== request) return;
                request.waiting = false;
                super.open('GET', url);
                super.send();
            });
        }
        get status() { return super.status && requests.get(this)?.status || super.status; }
        get statusText() { return super.status && statusText[requests.get(this)?.status] || super.statusText; }
        abort() {
            const request = requests.get(this);
            requests.delete(this);
            super.abort();
            if (request?.waiting) {
                this.dispatchEvent(new ProgressEvent('abort'));
                this.dispatchEvent(new ProgressEvent('loadend'));
            }
        }
    };

    // srcset 中 data URL 自身可以包含逗号。只替换候选地址，保留原有的宽度和像素密度描述。
    function sourceSet(value) {
        const parts = [];
        const candidate = /[^\s,]\S*/g;
        let offset = 0, match;
        while ((match = candidate.exec(value))) {
            const raw = match[0].replace(/,+$/, '');
            const url = workspaceUrl(raw);
            if (local(url)) {
                parts.push(value.slice(offset, match.index), objectUrl(url).catch(() => 'data:,'));
                offset = match.index + raw.length;
            }
            if (!match[0].endsWith(',')) {
                const comma = value.indexOf(',', candidate.lastIndex);
                if (comma < 0) break;
                candidate.lastIndex = comma + 1;
            }
        }
        return parts.length ? Promise.all([...parts, value.slice(offset)]).then(values => values.join('')) : value;
    }

    const pendingSources = new WeakMap();
    let orderedScripts = Promise.resolve();
    function source(element, name, value) {
        if (name === 'srcset' && typeof value === 'string') return sourceSet(value);
        const url = workspaceUrl(value);
        if (!url || !local(url)) return value;
        // 允许脚本在同一次同步操作中先设置地址，再设置 type、async 或 rel。
        if (element instanceof HTMLScriptElement) return Promise.resolve().then(() => {
            const kind = element.type.trim().toLowerCase() === 'module' ? 'module' : 'script';
            const result = objectUrl(url, kind).catch(() => null);
            if (element.async) return result;
            // 并行读取，按 async=false 的赋值顺序提交给浏览器执行。
            orderedScripts = orderedScripts.then(() => result);
            return orderedScripts;
        });
        if (element instanceof HTMLLinkElement) return Promise.resolve().then(() =>
            objectUrl(url, element.rel.toLowerCase().split(/\s+/).includes('stylesheet') ? 'style' : undefined).catch(() => null));
        return objectUrl(url).catch(() => 'data:,');
    }

    function adaptSource(prototype, names) {
        const {setAttribute, removeAttribute} = prototype;
        for (const name of names) {
            const property = Object.getOwnPropertyDescriptor(prototype, name);
            Object.defineProperty(prototype, name, {...property, set(value) {
                let pending = pendingSources.get(this);
                pending?.delete(name);
                const result = source(this, name, value);
                if (!(result instanceof Promise)) return property.set.call(this, result);
                if (!pending) pendingSources.set(this, pending = new Map());
                const change = result.then(url => {
                    // 同一节点的 src、srcset、poster 独立更新，迟到的结果不能覆盖新值。
                    if (pending.get(name) !== change) return;
                    pending.delete(name);
                    if (!url) return this.dispatchEvent(new Event('error'));
                    property.set.call(this, url);
                    const media = this.parentElement;
                    if (this instanceof HTMLSourceElement && media instanceof HTMLMediaElement &&
                        !media.hasAttribute('src') && !sourceTasks(media).length) media.load();
                });
                pending.set(name, change);
            }});
        }
        prototype.setAttribute = function (name, value) {
            const key = String(name).toLowerCase();
            if (names.includes(key)) this[key] = value;
            else setAttribute.apply(this, arguments);
        };
        prototype.removeAttribute = function (name) {
            pendingSources.get(this)?.delete(String(name).toLowerCase());
            removeAttribute.apply(this, arguments);
        };
    }
    adaptSource(HTMLImageElement.prototype, ['src', 'srcset']);
    adaptSource(HTMLMediaElement.prototype, ['src']);
    adaptSource(HTMLVideoElement.prototype, ['poster']);
    adaptSource(HTMLSourceElement.prototype, ['src', 'srcset']);
    adaptSource(HTMLScriptElement.prototype, ['src']);
    adaptSource(HTMLLinkElement.prototype, ['href']);

    // 原生 Audio 构造器内部写入属性，不会调用上面的 JS setter。
    window.Audio = new Proxy(window.Audio, {construct(target, args, constructor) {
        if (!local(workspaceUrl(args[0]))) return Reflect.construct(target, args, constructor);
        const audio = Reflect.construct(target, [], constructor);
        audio.src = args[0];
        return audio;
    }});
    function sourceTasks(element) {
        const parent = element.parentElement instanceof HTMLPictureElement ? element.parentElement : element;
        const tasks = [];
        for (const node of [element, ...parent.querySelectorAll(':scope > source')]) {
            const pending = pendingSources.get(node);
            if (pending?.has('src')) tasks.push(pending.get('src'));
            if (pending?.has('srcset')) tasks.push(pending.get('srcset'));
        }
        return tasks;
    }
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
        const tasks = sourceTasks(this);
        return tasks.length ? Promise.all(tasks).then(() => decode.call(this)) : decode.call(this);
    };
    const {play, pause} = HTMLMediaElement.prototype;
    const waitingPlay = new WeakMap();
    HTMLMediaElement.prototype.play = function () {
        const tasks = sourceTasks(this);
        if (!tasks.length) return play.call(this);
        const ticket = waitingPlay.get(this) || {};
        waitingPlay.set(this, ticket);
        return Promise.all(tasks).then(() => {
            if (waitingPlay.get(this) !== ticket) throw new DOMException('Playback interrupted', 'AbortError');
            return play.call(this);
        });
    };
    HTMLMediaElement.prototype.pause = function () {
        waitingPlay.delete(this);
        pause.call(this);
    };
    // 大文件不内联到 HTML。尊重页面脚本已完成或仍在等待的赋值。
    document.addEventListener('DOMContentLoaded', () => {
        for (const element of document.querySelectorAll('img, audio, video, source')) {
            for (const name of ['src', 'srcset', 'poster']) {
                const url = element.getAttribute('data-preview-' + name);
                if (url && name in element && !element.hasAttribute(name) && !pendingSources.get(element)?.has(name)) element[name] = url;
            }
        }
    }, {once: true});
}
