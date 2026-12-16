import {createPreviewResources, loadPreviewResource, normalizePreviewPath, PREVIEW_FRAME_SANDBOX, renderPreview, resolvePreviewUrl} from './resources.js';
import {previewBridge, previewFetch, previewResourceBridge, previewRuntime, previewWorkerBootstrap} from './bridge.js';
import {createPreviewCapture} from './capture.js';
import {createPreviewViewport} from './viewport.js';
import {mountPreviewStorage, storageScript} from './storage-bridge.js';
export {collectPreviewReferences, normalizePreviewPath, resolvePreviewUrl, PREVIEW_FRAME_SANDBOX} from './resources.js';
export {createPreviewWindow} from './window.js';
export {createPreviewViewport, PREVIEW_VIEWPORT_MAX_SIZE} from './viewport.js';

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
    let token, storageConfig, releaseStorage;
    if (source.storage) {
        source.storage.beforeClear = id => {
            if (storageConfig?.id !== id) return;
            releaseStorage?.();
            const current = resources;
            return () => !disposed && resources === current && path ? rebuild() : undefined;
        };
        window.addEventListener('storage', onStorageChange);
    }
    // 跨标签页清除时，旧端口先撤销，等实际删完或恢复后再重新挂载。
    function onStorageChange(event) {
        if (storageConfig && event.key === storageConfig.prefix && event.oldValue === 'off') {
            void rebuild().catch(() => {});
        }
    }
    const listeners = new Set(), pending = new Map();
    let errors = [];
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
        return {path, suffix, revision, content, ready, pageState: pageState ? {...pageState} : null, error, disposed, attached: Boolean(frame), capture: capture.getState(), ...viewportState(), viewportRevision};
    }
    function publish() { for (const listener of listeners) listener(getState()); }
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
        releaseStorage?.();
        releaseStorage = null;
        revision++;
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
    function rebuild(reusable) {
        assertLive();
        if (!reusable) checks = Promise.resolve();
        resources?.dispose();
        resources = createPreviewResources(source, reusable);
        rendering = render(resources);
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

    async function render(currentResources) {
        if (!viewport) bindViewport();
        invalidate();
        const current = revision;
        documentRevision = current;
        token = crypto.randomUUID();
        storageConfig = null;
        errors = [];
        error = null;
        content = '';
        publish();
        if (!path) return getState();
        try {
            // 参数可能来自文件名，不能让其闭合内联脚本。
            const encode = value => JSON.stringify(value).replaceAll('<', '\\u003c');
            const worker = encode(`(${previewWorkerBootstrap.toString()})(url => import(url), ${previewFetch.toString()});`);
            const runtime = `hooks => (${previewRuntime.toString()})(hooks,${worker},(url, options) => options === undefined ? import(url) : import(url, options))`;
            const args = `${encode(token)},${current}`;
            const bridge = `(${previewResourceBridge.toString()})(${args},${encode(path)},${runtime},${previewFetch.toString()});(${previewBridge.toString()})(${args},${encode(suffix)});`;
            const next = await renderPreview(currentResources.read, path, bridge);
            if (resources !== currentResources || disposed) return getState();
            const config = await source.storage?.prepare(path, token).catch(failure => {
                console.warn('Preview storage unavailable', failure);
                return null;
            });
            // 内嵌面板关闭时独立窗口可能仍在，只有替换或释放资源才作废本次渲染。
            if (resources !== currentResources || disposed) return getState();
            content = next;
            storageConfig = config && {...config, bootstrap: storageScript(token)};
            if (frame) releaseStorage = mountPreviewStorage(frame, content, storageConfig && {
                ...storageConfig, onCleared: () => void rebuild().catch(() => {}),
            });
            publish();
        } catch (failure) {
            if (resources !== currentResources || disposed) return getState();
            content = '';
            if (frame) frame.srcdoc = '';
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
    // 独立窗口和内嵌 iframe 共享读取权限与预算。旧文档的异步响应不能跨越工作区。
    function acceptsDocument(message) {
        return Boolean(resources && message.token === token && message.revision === documentRevision);
    }
    async function readResource(message) {
        const current = resources;
        if (!acceptsDocument(message) || typeof message.url !== 'string') return {blob: null};
        const resolved = resolvePreviewUrl(message.url, path);
        if (!resolved) return {blob: null};
        try {
            const result = await loadPreviewResource(current.read, resolved, message.kind);
            return current === resources ? result : {blob: null};
        } catch (error) {
            if (error.status === 413 || error.code === 'FILE_TOO_LARGE') return {blob: null, status: 413, error: 'Preview resource limit exceeded'};
            if (error.status === 404 || error.code === 'FILE_NOT_FOUND') return {blob: null, status: 404};
            return {blob: null, status: 500, error: 'Preview resource unavailable'};
        }
    }

    function receive(event) {
        const message = event.data;
        if (!frame || event.source !== frame.contentWindow || message?.token !== token || message.revision !== revision) return;
        if (message.channel !== 'preview-session') return;
        if (message.type === 'resource') {
            const port = event.ports[0];
            if (port) void readResource(message).then(result => { port.postMessage(result); port.close(); });
            return;
        }
        if (message.pageState) pageState = {...message.pageState};
        if (message.type === 'navigate') {
            if (source.onNavigate) return source.onNavigate(message.path, message.suffix);
            session.open(message.path + (message.suffix || '')).catch(() => {});
            return;
        }
        if (message.type === 'ready') { ready = true; publish(); }
        if (message.type === 'page-state') publish();
        if (message.type === 'log' && errors.length < 200 && JSON.stringify(message.entry)?.length <= 30000) errors.push({...message.entry, path, revision});
        if (message.type === 'response' && JSON.stringify(message.result)?.length <= 30000) pending.get(message.id)?.resolve(message.result);
    }
    window.addEventListener('message', receive);
    function request(method, options = {}) {
        assertLive();
        if (!frame || !ready) return Promise.reject(new Error('Preview frame is not ready'));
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
            try { frame.contentWindow.postMessage({channel: 'preview-session', type: 'request', token, revision, id, method, options}, '*'); }
            catch (failure) { finish(reject, failure); }
        });
    }
    const session = {
        getStorageConfig: () => storageConfig,
        attachFrame(next, {container} = {}) {
            assertLive();
            if (frame) { capture.stop(); invalidate(); frame.srcdoc = ''; }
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
                frame.srcdoc = '';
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
                resources?.dispose();
                resources = null;
                invalidate();
                content = '';
                error = `File not found: ${path}`;
                errors = [];
                if (frame) frame.srcdoc = '';
                publish();
                return Promise.resolve(getState());
            }
            return rebuild();
        },
        open(next) {
            assertLive();
            const index = String(next).search(/[?#]/);
            path = normalizePreviewPath(index < 0 ? next : next.slice(0, index));
            suffix = index < 0 ? '' : next.slice(index);
            return rebuild();
        },
        refresh: () => rebuild(),
        checkChanges: () => checkChanges(),
        notifyChanges: paths => checkChanges(new Set(paths.map(normalizePreviewPath))),
        getDependencies: () => resources?.dependencies() || [],
        readResource, acceptsDocument,
        invalidateFile: path => resources?.invalidateFile(path),
        inspect: (options) => request('inspect', options),
        evaluate(options) {
            if (typeof options?.code !== 'string' || options.code.length > 50000) return Promise.reject(new Error('Provide an async function body of at most 50000 characters'));
            if (JSON.stringify(options.args ?? null).length > 50000) return Promise.reject(new Error('Preview arguments exceed 50000 characters'));
            return request('evaluate', options);
        },
        getErrors({limit = 100, since = 0} = {}) { return structuredClone(errors.filter((entry) => entry.timestamp >= since).slice(-Math.max(1, Math.min(200, limit)))); },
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
            storageConfig = null;
            source.storage?.reset();
            resources?.dispose();
            resources = null;
            path = suffix = content = '';
            error = null;
            errors = [];
            capture.stop();
            // 重置时释放观察器；下次打开文档或设置尺寸时再绑定保留的宿主。
            viewport?.dispose();
            viewport = null;
            viewportSettings = null;
            if (frame) frame.srcdoc = '';
            publish();
        },
        dispose() {
            if (disposed) return;
            session.reset();
            disposed = true;
            viewport?.dispose();
            viewport = viewportContainer = null;
            frame = null;
            files?.clear();
            window.removeEventListener('message', receive);
            window.removeEventListener('storage', onStorageChange);
            publish();
            listeners.clear();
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
