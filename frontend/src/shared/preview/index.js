import {createPreviewResources, mountPreview, previewType, sandboxDocument, normalizePreviewPath, PREVIEW_FRAME_SANDBOX, workspacePath} from './resources.js';
import {previewBridge} from './bridge.js';
import {createPreviewCapture} from './capture.js';
import {createPreviewViewport} from './viewport.js';
import {connectSandbox, resourceStatus} from './sandbox.js';
import {disposeSandbox} from './storage.js';
export {normalizePreviewPath, PREVIEW_FRAME_SANDBOX} from './resources.js';
export {createPreviewWindow} from './window.js';
export {createPreviewViewport, PREVIEW_VIEWPORT_MAX_SIZE} from './viewport.js';

// 参数和片段按原样交给浏览器，只有文件路径参与工作区查找。
export function splitPreviewPath(value) {
    const index = value.search(/[?#]/);
    return index < 0 ? {path: value, suffix: ''} : {path: value.slice(0, index), suffix: value.slice(index)};
}

// readFile(path) 返回 {content, mimeType}，缺失或不可访问时返回 null；stat(path) 可选。
export function createPreviewSession(input) {
    let files = Array.isArray(input) ? fileMap(input) : null;
    const source = files ? {readFile: path => files.get(path)} : input;
    if (typeof source?.readFile !== 'function') throw new TypeError('Expected preview files or a readFile callback');
    let resources = null, rendering = Promise.resolve(), checks = Promise.resolve();
    let documentRevision = 0;
    let frame = null, disposed = false, revision = 0, path = '', suffix = '', content = '', ready = false, error = null;
    let requestId = 0;
    let pageState = null;
    let viewport = null, viewportContainer = null, viewportSettings = null, viewportRevision = 0;
    let token, sandbox, connecting, closing;
    function disconnect() {
        connecting?.abort();
        connecting = null;
        if (!sandbox) return closing;
        const previous = sandbox;
        sandbox = null;
        closing = disposeSandbox(previous);
        return closing;
    }
    function mount(value = '', navigation) {
        if (frame) mountPreview(frame, value, navigation);
    }
    const listeners = new Set(), pending = new Map();
    // 三类记录独立滚动，频繁的普通日志不会挤掉错误。每次渲染使用新的缓冲区。
    const errors = [], logs = [], requests = [];
    function append(buffer, entry) {
        if (buffer.length >= 200) buffer.shift();
        buffer.push(entry);
    }
    function recent(buffer, {limit = 100, since = 0} = {}) {
        return structuredClone(buffer.filter(entry => entry.timestamp >= since).slice(-Math.max(1, Math.min(200, limit))));
    }
    function recordRequest({url, workspacePath, method = 'GET', status, size = null, durationMs, error, kind}) {
        append(requests, {url, workspacePath, method, status, size, kind, timestamp: Date.now(),
            durationMs: Math.round(durationMs * 10) / 10, error: error || (status >= 400 ? 'HTTP ' + status : null)});
    }
    // 入口和沙箱按需读取的资源共用同一份请求记录。
    function traceReads(current) {
        const version = revision;
        const seen = new Set();
        return async (filePath, url = filePath) => {
            const key = filePath + '\0' + url;
            if (seen.has(key)) return current.read(filePath);
            seen.add(key);
            const start = performance.now();
            let file, failure;
            try {
                file = await current.read(filePath);
                return file;
            } catch (error) {
                failure = error;
                throw error;
            } finally {
                if (version === revision && resources === current && !disposed) {
                    const status = file ? 200 : failure ? resourceStatus(failure) : 404;
                    // 大文本只为统计大小就编码一次会额外占用内存，此时省略字节数。
                    if (file && file.byteSize === undefined) file.byteSize = file.content instanceof Blob
                        ? file.content.size : file.content.length <= 65536 ? new TextEncoder().encode(file.content).byteLength : null;
                    recordRequest({url, workspacePath: filePath, kind: 'workspace', status, size: file?.byteSize,
                        durationMs: performance.now() - start, error: failure?.message});
                }
            }
        };
    }
    const capture = createPreviewCapture(() => frame, publish);
    function viewportState() {
        if (viewport) return viewport.getState();
        const width = frame?.clientWidth || 0, height = frame?.clientHeight || 0;
        const bounds = frame?.getBoundingClientRect?.();
        return {
            viewport: {mode: 'container', width, height},
            display: {width: bounds?.width ?? width, height: bounds?.height ?? height, scale: width ? (bounds?.width ?? width) / width : 0},
            viewportReady: Boolean(frame && width && height && (!bounds || (bounds.width && bounds.height))),
        };
    }
    function getState() {
        return {path, suffix, revision, documentRevision, content,
            provider: sandbox?.provider ?? null, sandboxOrigin: sandbox ? new URL(sandbox.root).origin : null, ready, pageState: pageState ? {...pageState} : null, error, disposed, attached: Boolean(frame), capture: capture.getState(), ...viewportState(), viewportRevision};
    }
    function publish(navigation) { for (const listener of listeners) listener(getState(), navigation); }
    function assertLive() { if (disposed) throw new Error('Preview session is disposed'); }
    function bindViewport() {
        if (!viewportContainer) return;
        viewport = createPreviewViewport(frame, viewportContainer, (changed) => {
            if (changed) viewportRevision++;
            publish();
        });
        viewport.setViewport(viewportSettings);
    }
    function waitForViewport(target, timeoutMs = 10000) {
        return new Promise((resolve, reject) => {
            const finish = (failure) => {
                clearTimeout(timer);
                listeners.delete(check);
                failure ? reject(failure) : resolve();
            };
            const check = () => {
                if (disposed || viewport !== target || !frame) finish(new Error('Preview viewport is detached'));
                else {
                    const state = viewportState();
                    if (!state.display.width || !state.display.height) finish(new Error('Preview area is hidden or has zero size; show the preview before capturing or waiting for its viewport'));
                    else if (state.viewportReady) finish();
                }
            };
            const timer = setTimeout(() => finish(new Error('Preview viewport did not become ready')), Math.max(0, timeoutMs));
            listeners.add(check);
            check();
        });
    }
    function invalidate() {
        revision++;
        logs.length = errors.length = requests.length = 0;
        ready = false;
        pageState = null;
        for (const operation of pending.values()) operation.reject(new Error('Preview document changed'));
        pending.clear();
    }
    function waitUntilReady(current, timeoutMs = 10000) {
        return new Promise((resolve, reject) => {
            const finish = (failure) => {
                clearTimeout(timer);
                listeners.delete(check);
                failure ? reject(failure) : resolve(getState());
            };
            const check = () => {
                if (current !== revision || disposed) finish(new Error('Preview document changed'));
                else if (error) finish(new Error(error));
                else if (ready) finish();
            };
            const timer = setTimeout(() => finish(Object.assign(new Error('Preview bridge did not connect'), {code: 'PREVIEW_BRIDGE_TIMEOUT'})), timeoutMs);
            listeners.add(check);
            check();
        });
    }
    function rebuild(reusable, navigation) {
        assertLive();
        if (!reusable) checks = Promise.resolve();
        // 同一工作区内跳转和刷新复用原来源，关闭、切换工作区或更换服务才释放连接。
        if (connecting || (sandbox && sandbox.mode !== (source.sandbox?.provider || 'auto'))) {
            mount();
            disconnect();
        }
        resources?.dispose();
        resources = createPreviewResources(source, reusable);
        rendering = render(resources, navigation);
        return rendering;
    }

    function checkChanges(paths) {
        assertLive();
        const next = checks.then(async () => {
            const current = resources;
            if (!current || !path || disposed) return getState();
            try {
                await rendering.catch(failure => {
                    if (failure.code !== 'PREVIEW_BRIDGE_TIMEOUT' || !ready) throw failure;
                });
                if (current !== resources) return getState();
                const reusable = await current.check(paths);
                if (current === resources && reusable) return rebuild(reusable);
            } catch (failure) {
                if (current === resources) {
                    if (error) return rebuild();
                    throw failure;
                }
            }
            return getState();
        });
        checks = next.catch(() => {});
        return next;
    }

    async function prepareSandbox(currentResources) {
        const mode = source.sandbox?.provider || 'auto';
        if (sandbox) return;
        // 快速重开同一来源时，先等旧会话清理完，避免删掉新页面刚写入的数据。
        if (closing) await closing;
        if (resources !== currentResources || disposed) return;
        const controller = new AbortController();
        connecting = controller;
        const current = {mode};
        try {
            const remote = await connectSandbox({
                ...source.sandbox,
                signal: controller.signal,
                readFile: file => current.read?.(file),
            });
            if (controller.signal.aborted || resources !== currentResources) return remote.destroy();
            sandbox = Object.assign(current, remote);
        } catch (failure) {
            if (controller.signal.aborted) return;
            throw failure;
        } finally {
            if (connecting === controller) connecting = null;
        }
    }

    async function render(currentResources, navigation) {
        if (!viewport) bindViewport();
        invalidate();
        const current = revision;
        documentRevision = current;
        token = crypto.randomUUID();
        error = null;
        content = '';
        publish();
        if (!path) return getState();
        try {
            const read = traceReads(currentResources);
            const entry = await read(path, path + suffix);
            if (resources !== currentResources || disposed) return getState();
            if (!previewType(entry) || typeof entry.content !== 'string') throw new Error('File is not previewable: ' + path);
            await prepareSandbox(currentResources);
            if (resources !== currentResources || disposed) return getState();
            const {root} = sandbox;
            content = root + path.split('/').map(encodeURIComponent).join('/') + suffix;
            sandbox.read = file => {
                if (resources !== currentResources) return null;
                if (file !== entry.path) return read(file);
                const args = JSON.stringify([token, current, root, new URL(content).hash]).replaceAll('<', '\\u003c');
                return sandboxDocument(entry, `(${previewBridge.toString()})(...${args});`);
            };
            mount(content, navigation);
            publish(navigation);
        } catch (failure) {
            if (resources !== currentResources || disposed) return getState();
            disconnect();
            content = '';
            mount();
            error = failure.message;
            publish();
            throw failure;
        }
        // 桥接超时只结束本次等待，不清空仍在加载的文档；迟到的连接仍可恢复。
        if (frame && current === revision && !disposed) {
            try { await waitUntilReady(current); }
            catch (failure) {
                if (current !== revision || disposed) return getState();
                throw failure;
            }
        }
        return getState();
    }
    // 内嵌预览与独立窗口共享导航，页内锚点变化只同步位置，保留页面运行状态。
    function navigate(message) {
        if (!resources || message.token !== token || message.revision !== documentRevision) return;
        const {navigation} = message;
        if (navigation === 'fragment') {
            const hash = message.suffix;
            if (!content || typeof hash !== 'string' || (hash && !hash.startsWith('#')) || new URL(content).hash === hash) return;
            suffix = suffix.split('#')[0] + hash;
            content = content.split('#')[0] + hash;
            mount(content, navigation);
            publish(navigation);
        } else if (source.onNavigate) {
            source.onNavigate(message.path, message.suffix, navigation);
        } else {
            session.open(message.path + (message.suffix || ''), navigation).catch(() => {});
        }
    }
    function receive(event) {
        const message = event.data;
        if (!frame || event.source !== frame.contentWindow || message?.token !== token || message.revision !== revision) return;
        if (message.channel !== 'preview-session' || !sandbox || event.origin !== new URL(sandbox.root).origin) return;
        if (message.pageState) pageState = {...message.pageState};
        if (message.type === 'navigate') return navigate(message);
        if (message.type === 'ready') { ready = true; publish(); }
        if (message.type === 'page-state') publish();
        if (message.type === 'response' && JSON.stringify(message.result)?.length <= 30000) pending.get(message.id)?.resolve(message.result);
        if (message.type === 'request-log' && message.entry) {
            // 原始地址用于排查请求，实际读取的工作区路径单独返回。
            const {url, base, method, status, size, durationMs, error, kind} = message.entry;
            if (typeof url !== 'string' || typeof method !== 'string' || typeof kind !== 'string'
                || !Number.isFinite(durationMs) || (status != null && !Number.isInteger(status))) return;
            let resolved = null;
            try { resolved = workspacePath(new URL(url, base || content).href, sandbox.root); }
            catch { /* 无法解析的请求仍保留原始地址和错误。 */ }
            recordRequest({url, workspacePath: resolved, method, status, durationMs, kind,
                size: Number.isFinite(size) ? size : null, error: typeof error === 'string' ? error : null});
        }
        if (message.type === 'logs') {
            for (const buffer of [logs, errors]) {
                const entries = buffer === logs ? message.logs : message.errors;
                if (!Array.isArray(entries)) continue;
                for (const entry of entries.slice(-200)) {
                    if (typeof entry?.kind === 'string' && JSON.stringify(entry).length <= 30000) {
                        append(buffer, {...entry, path, revision});
                    }
                }
            }
        }
    }
    window.addEventListener('message', receive);
    function request(method, options = {}) {
        assertLive();
        if (!frame || !ready || !sandbox) return Promise.reject(new Error('Preview frame is not ready'));
        const id = ++requestId;
        const targetPath = path, targetRevision = revision;
        return new Promise((resolve, reject) => {
            const finish = (callback, value) => { clearTimeout(timer); pending.delete(id); callback(value); };
            const timer = setTimeout(() => finish(reject, Object.assign(new Error('Preview request timed out; execution is not interrupted'), {name: 'TimeoutError'})), Math.max(100, Math.min(30000, options.timeoutMs || 5000)));
            pending.set(id, {
                resolve(result) {
                    if (result.ok) finish(resolve, {path: targetPath, revision: targetRevision, value: result.value});
                    else finish(reject, Object.assign(new Error(result.error?.message || String(result.error)), result.error));
                },
                reject: (value) => finish(reject, value),
            });
            try { frame.contentWindow.postMessage({channel: 'preview-session', type: 'request', token, revision, id, method, options}, new URL(sandbox.root).origin); }
            catch (failure) { finish(reject, failure); }
        });
    }
    const session = {
        attachFrame(next, {container} = {}) {
            assertLive();
            if (frame) { capture.stop(); invalidate(); mount(); }
            viewport?.dispose();
            viewport = null;
            frame = next;
            viewportContainer = container || null;
            bindViewport();
            frame.setAttribute('sandbox', PREVIEW_FRAME_SANDBOX);
            if (path) void rebuild().catch(() => {});
            publish();
            return () => {
                if (frame !== next) return;
                capture.stop();
                invalidate();
                viewport?.dispose();
                viewport = viewportContainer = null;
                mount();
                frame = null;
                publish();
            };
        },
        async setViewport(value) {
            assertLive();
            if (!viewportContainer) throw new Error('Attach a preview frame with a container before setting its viewport');
            if (!viewport) bindViewport();
            const target = viewport;
            target.setViewport(value);
            viewportSettings = value === null ? null : {width: value.width, height: value.height};
            do {
                await waitForViewport(target);
                if (disposed || viewport !== target) throw new Error('Preview viewport is detached');
                target.refresh();
            } while (!target.getState().viewportReady);
            return getState();
        },
        setFiles(next) {
            assertLive();
            if (!files) throw new Error('setFiles requires an array-backed preview');
            files = fileMap(next);
            if (path && !files.has(path)) {
                disconnect();
                resources?.dispose();
                resources = null;
                invalidate();
                content = '';
                error = `File not found: ${path}`;
                mount();
                publish();
                return Promise.resolve(getState());
            }
            return rebuild();
        },
        open(next, navigation) {
            assertLive();
            const target = splitPreviewPath(String(next));
            path = normalizePreviewPath(target.path);
            suffix = target.suffix;
            return rebuild(undefined, navigation);
        },
        refresh: () => rebuild(),
        checkChanges: () => checkChanges(),
        notifyChanges: paths => checkChanges(new Set(paths.map(normalizePreviewPath))),
        getDependencies: () => resources?.dependencies() || [],
        navigate,
        invalidateFile: path => resources?.invalidateFile(path),
        inspect: (options) => request('inspect', options),
        evaluate(options) {
            if (typeof options?.code !== 'string' || options.code.length > 50000) return Promise.reject(new Error('Provide an async function body of at most 50000 characters'));
            if (JSON.stringify(options.args ?? null).length > 50000) return Promise.reject(new Error('Preview arguments exceed 50000 characters'));
            return request('evaluate', options);
        },
        getErrors: options => recent(errors, options),
        getLogs: options => recent(logs, options),
        getRequests: options => recent(requests, options),
        startCapture() { assertLive(); return capture.start(); },
        stopCapture: capture.stop,
        async screenshot(options) {
            assertLive();
            const current = revision, currentPath = path;
            const deadline = Date.now() + Math.max(100, Math.min(30000, options?.timeoutMs || 5000));
            if (capture.getState().status !== 'active') throw new Error('Start preview capture first');
            await waitUntilReady(current, deadline - Date.now());
            viewport?.refresh();
            await waitForViewport(viewport, deadline - Date.now());
            const layout = viewportState(), currentViewport = viewportRevision;
            const image = await capture.screenshot({...options, timeoutMs: deadline - Date.now()}, () => {
                viewport?.refresh();
                const next = viewportState();
                return current === revision && !disposed && ready && currentViewport === viewportRevision && next.viewportReady
                    && next.viewport.width === layout.viewport.width && next.viewport.height === layout.viewport.height
                    && next.display.width === layout.display.width && next.display.height === layout.display.height;
            });
            return {...image, path: currentPath, revision: current, viewport: layout.viewport, display: layout.display, viewportRevision: currentViewport};
        },
        getState,
        subscribe(listener) { assertLive(); listeners.add(listener); listener(getState()); return () => listeners.delete(listener); },
        reset() {
            assertLive();
            invalidate();
            const cleanup = disconnect();
            resources?.dispose();
            resources = null;
            path = suffix = content = '';
            error = null;
            capture.stop();
            // 重置时释放观察器；下次打开文档或设置尺寸时再绑定保留的宿主。
            viewport?.dispose();
            viewport = null;
            viewportSettings = null;
            mount();
            publish();
            return cleanup;
        },
        dispose() {
            if (disposed) return closing;
            const cleanup = session.reset();
            disposed = true;
            viewport?.dispose();
            viewport = viewportContainer = null;
            frame = null;
            files?.clear();
            window.removeEventListener('message', receive);
            publish();
            listeners.clear();
            return cleanup;
        },
    };
    return session;
}

function fileMap(files) {
    if (!Array.isArray(files)) throw new TypeError('Preview files must be an array');
    const result = new Map();
    for (const file of files) {
        if (typeof file.path !== 'string' || typeof file.mimeType !== 'string' || !(typeof file.content === 'string' || file.content instanceof Blob)) throw new TypeError('Expected {path, mimeType, content: string | Blob}');
        const path = normalizePreviewPath(file.path);
        if (result.has(path)) throw new Error(`Duplicate preview path: ${path}`);
        result.set(path, {...file, path});
    }
    return result;
}
