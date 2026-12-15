import postcss from 'postcss';
import {init, parse} from 'es-module-lexer';
import {sha256} from '@noble/hashes/sha2.js';
import valueParser from 'postcss-value-parser';
import {MarkdownUtils} from '../markdown-utils.js';

export const PREVIEW_FRAME_SANDBOX = 'allow-forms allow-modals allow-popups allow-scripts';

export function normalizePreviewPath(path) {
    const parts = [];
    for (const part of String(path).replaceAll('\\', '/').split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
            if (!parts.length) throw new Error('Path escapes preview root');
            parts.pop();
        } else parts.push(part);
    }
    if (!parts.length) throw new Error('Empty preview path');
    return parts.join('/');
}

export function resolvePreviewUrl(value, from) {
    value = String(value || '').trim();
    if (!value || /^(#|\/\/|[a-z][\w+.-]*:)/i.test(value)) return null;
    const index = value.search(/[?#]/);
    const pathname = index < 0 ? value : value.slice(0, index);
    const suffix = index < 0 ? '' : value.slice(index);
    try {
        const decoded = decodeURIComponent(pathname).replaceAll('\\', '/');
        if (/^(?:\/\/|[a-z][\w+.-]*:)/i.test(decoded) || decoded.includes('\0')) return null;
        const path = !decoded ? from : decoded.startsWith('/') ? decoded : `${from.slice(0, from.lastIndexOf('/') + 1)}${decoded}`;
        const normalized = normalizePreviewPath(path);
        if (/^[a-z][\w+.-]*:/i.test(normalized)) return null;
        return {path: normalized, suffix, hash: suffix.includes('#') ? suffix.slice(suffix.indexOf('#')) : ''};
    } catch { return null; }
}

export function previewType(file) {
    const mime = file?.mimeType?.split(';')[0];
    return mime === 'text/html' ? 'html' : mime === 'text/markdown' ? 'markdown' : '';
}

export function sourceDocument(file) {
    if (previewType(file) === 'html') return file.content;
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
        :root{color-scheme:light dark;font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;line-height:1.6}
        body{max-width:960px;margin:0 auto;padding:32px;color:CanvasText;background:Canvas;overflow-wrap:anywhere}
        img,video{max-width:100%;height:auto}pre{overflow:auto;padding:16px;border-radius:6px;background:color-mix(in srgb,CanvasText 8%,Canvas)}
        code{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace}blockquote{margin-left:0;padding-left:16px;border-left:4px solid color-mix(in srgb,CanvasText 24%,Canvas)}
        table{border-collapse:collapse}th,td{padding:6px 12px;border:1px solid color-mix(in srgb,CanvasText 24%,Canvas)}a{color:LinkText}
        @media(max-width:640px){body{padding:20px}}
    </style></head><body>${MarkdownUtils.renderMarkdown(file.content)}</body></html>`;
}

// 分别解析声明值和导入参数，支持带引号的导入路径及嵌套函数。
export async function rewriteCss(css, resolve) {
    const root = postcss.parse(css);
    const rewrite = async (owner, key, isImport = false) => {
        const jobs = [];
        const parsed = valueParser(owner[key]);
        parsed.walk((node) => {
            if (node.type === 'function' && node.value.toLowerCase() === 'url') {
                const value = node.nodes.filter((child) => child.type !== 'space' && child.type !== 'comment');
                if (value.length === 1) jobs.push(Promise.resolve(resolve(value[0].value)).then((url) => {
                    if (url.variable) {
                        node.type = 'word';
                        node.value = 'var(' + url.variable + ')';
                        delete node.nodes;
                        return;
                    }
                    node.nodes = [{type: 'string', quote: '"', value: url.replaceAll('"', '\\"')}];
                }));
                return false;
            }
        });
        const first = parsed.nodes.find((node) => node.type !== 'space' && node.type !== 'comment');
        if (isImport && first?.type === 'string') jobs.push(Promise.resolve(resolve(first.value)).then((url) => { first.value = url; }));
        await Promise.all(jobs);
        owner[key] = parsed.toString();
    };
    // 先收集待处理的值，再异步重写，避免遍历 CSS 树时修改节点。
    const values = [];
    root.walkDecls((node) => values.push([node, 'value', false]));
    root.walkAtRules('import', (node) => values.push([node, 'params', true]));
    for (const value of values) {
        await rewrite(...value);
    }
    return root.toString();
}

export async function collectPreviewReferences(file) {
    const references = new Set();
    const collect = (url) => {
        const resolved = resolvePreviewUrl(url, file.path);
        if (resolved) references.add(resolved.path);
        return url;
    };
    if (file.mimeType === 'text/css') await rewriteCss(file.content, collect);
    else if (previewType(file)) {
        const doc = new DOMParser().parseFromString(sourceDocument(file), 'text/html');
        for (const element of doc.querySelectorAll('[src], [href], [poster], [style], style')) {
            for (const attr of ['src', 'href', 'poster']) if (element.hasAttribute(attr)) collect(element.getAttribute(attr));
            if (element.hasAttribute('style')) await rewriteCss(element.getAttribute('style'), collect);
            if (element.tagName === 'STYLE') await rewriteCss(element.textContent, collect);
        }
    }
    return [...references];
}

// 缓存只属于当前文档。静态依赖与运行时请求共享同一份读取结果和内存预算。
export function createPreviewResources(source, reusable = new Map()) {
    const entries = new Map();
    let bytes = 0, disposed = false;
    let reusableBytes = 0;
    for (const file of reusable.values()) reusableBytes += file?.size ?? 0;
    const limitError = message => Object.assign(new Error(message), {status: 413});
    const assertLive = () => {
        if (disposed) throw new Error('Preview document changed');
    };

    function takeReusable(path) {
        const file = reusable.get(path);
        reusable.delete(path);
        reusableBytes -= file?.size ?? 0;
        return file;
    }

    // 旧快照仍占用预算。优先释放新文档尚未引用的项，保留当前依赖和在途请求。
    function trimReusable() {
        while (reusable.size && (entries.size + reusable.size > source.maxFiles || bytes + reusableBytes > source.maxBytes)) {
            takeReusable(reusable.keys().next().value);
        }
    }
    trimReusable();

    async function load(path, stat) {
        assertLive();
        const value = await source.readFile(path);
        assertLive();
        if (!value) return null;
        const {content, mimeType} = value;
        if (typeof content !== 'string' && !(content instanceof Blob)) throw new TypeError('Expected text or Blob');
        const size = typeof content === 'string' ? content.length * 2 : content.size;
        if (size > source.maxBytes) throw limitError('Preview dependencies exceed the configured memory read budget');
        const file = {path, content, inline: value.inline !== false, mimeType: mimeType || content.type || 'application/octet-stream', size};
        file.version = value.version ?? stat?.version;
        // 文本已有不可变快照，可直接比较。文件 Blob 可能在磁盘更新后失效，首次读取时分块计算指纹。
        if (content instanceof Blob) {
            const hash = sha256.create();
            const reader = content.stream().getReader();
            try {
                while (true) {
                    const {done, value} = await reader.read();
                    assertLive();
                    if (done) break;
                    hash.update(value);
                }
                file.digest = hash.digest();
            } finally {
                reader.releaseLock();
            }
        }
        return file;
    }

    async function acquire(path) {
        const file = reusable.has(path) ? takeReusable(path) : await load(path, await source.stat?.(path));
        assertLive();
        if (file) {
            if (bytes + file.size > source.maxBytes) throw limitError('Preview dependencies exceed the configured memory read budget');
            bytes += file.size;
            trimReusable();
        }
        return file;
    }

    function read(path) {
        assertLive();
        if (!entries.has(path)) {
            if (entries.size >= source.maxFiles) throw limitError('Preview dependency file limit exceeded');
            const entry = {};
            entry.pending = acquire(path).then(file => {
                entry.file = file;
                return file;
            }, error => {
                entries.delete(path);
                throw error;
            });
            entries.set(path, entry);
            trimReusable();
        }
        return entries.get(path).pending;
    }

    // 只等待本次涉及的资源，独立的慢请求不能阻塞编辑。显式通知即使版本相同也检查内容。
    async function check(paths) {
        const changes = new Map();
        if (!paths) {
            reusable.clear();
            reusableBytes = 0;
        }
        for (const path of paths || [...entries.keys()]) {
            takeReusable(path);
            const entry = entries.get(path);
            if (!entry) continue;
            const previous = await entry.pending;
            assertLive();
            const stat = await source.stat?.(path);
            if (!paths && stat?.version != null && stat.version === previous?.version) continue;
            const file = await load(path, stat);
            if (file === previous) continue;
            if (file && previous && file.mimeType === previous.mimeType && file.inline === previous.inline && file.size === previous.size &&
                (file.content === previous.content || (file.digest && previous.digest && file.digest.every((v, i) => v === previous.digest[i])))) {
                // 复用编码结果，但磁盘上的 File 句柄可能已失效。
                file.dataUrl = previous.dataUrl;
                file.scriptUrl = previous.scriptUrl;
                entries.set(path, {file, pending: Promise.resolve(file)});
            } else {
                changes.set(path, file);
            }
        }
        if (!changes.size) return null;
        for (const [path, entry] of entries) {
            if (!changes.has(path) && entry.file !== undefined) changes.set(path, entry.file);
        }
        return changes;
    }

    return {
        read, check,
        invalidateFile(path) {
            takeReusable(path);
            return entries.has(path);
        },
        dependencies: () => [...entries.keys()],
        dispose() { disposed = true; entries.clear(); reusable.clear(); },
    };
}

function asDataUrl(content, mimeType) {
    if (typeof content === 'string') return `data:${mimeType};charset=utf-8,${encodeURIComponent(content)}`;
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([content], {type: mimeType}));
    });
}

// 模块在沙箱中实际使用 data: 地址。保留它在工作区的地址，用来解析运行时的相对引用。
function virtualUrl({path, suffix = ''}) {
    return 'preview:/' + path.split('/').map(encodeURIComponent).join('/').replaceAll("'", '%27') + suffix.replaceAll("'", '%27');
}

function externalUrl(url) {
    return /^(?:#|\/\/|[a-z][\w+.-]*:)/i.test(url.trim());
}

function scriptText(file) {
    return typeof file.content === 'string' ? file.content : file.content.text();
}

function previewModules(read) {
    const modules = new Map();
    function register(target) {
        const id = virtualUrl(target);
        modules.set(id, target);
        return id;
    }

    async function rewrite(content, from, workerAncestors = null) {
        if (!content.includes('import') && !content.includes('export')) return content;
        await init;
        let imports;
        try { [imports] = parse(content); }
        catch { return content; } // 编辑中的语法错误交由预览页报告。
        const base = JSON.stringify(virtualUrl(from)).replaceAll('<', '\\u003c');
        for (const item of imports.reverse()) {
            if (item.d === -2) {
                const property = /^\s*\.\s*url\b/.exec(content.slice(item.e));
                if (property) content = content.slice(0, item.s) + base + content.slice(item.e + property[0].length);
                continue;
            }
            if (item.d >= 0 && !workerAncestors) {
                // 只改调用入口，参数表达式和导入选项仍由原脚本求值。
                content = content.slice(0, item.ss) + 'globalThis.__previewImport(' + base + ',' + content.slice(item.d + 1);
                continue;
            }
            if (!item.n || !/^(?:\.{1,2}\/|\/)/.test(item.n) || externalUrl(item.n)) continue;
            const resolved = resolvePreviewUrl(item.n, from.path);
            // 非法相对地址不交由浏览器基于宿主站点解析。
            const id = !resolved ? 'preview:invalid' : workerAncestors ? await workerModule(resolved, workerAncestors) : register(resolved);
            const replacement = JSON.stringify(id).replaceAll('<', '\\u003c');
            const start = item.d === -1 ? item.s - 1 : item.s;
            const end = item.d === -1 ? item.e + 1 : item.e;
            content = content.slice(0, start) + replacement + content.slice(end);
        }
        return content;
    }

    // Worker 不继承文档的 importmap，按依赖关系生成可由浏览器直接加载的模块地址。
    async function workerModule(target, ancestors) {
        if (ancestors.includes(target.path)) throw new Error('Circular worker module imports are unsupported');
        const file = await read(target.path);
        if (!file) throw Object.assign(new Error('Module not found: ' + target.path), {status: 404});
        const source = await rewrite(await scriptText(file), target, [...ancestors, target.path]);
        return await asDataUrl(source, 'text/javascript') + '#' + encodeURIComponent(virtualUrl(target));
    }

    async function mappings() {
        const imports = {};
        for (const [id, target] of modules) {
            // 缺失的模块保留依赖记录，由浏览器报告加载失败，正文和预览桥仍然可用。
            const file = await read(target.path);
            if (!file) continue;
            const source = await rewrite(await scriptText(file), target);
            imports[id] = await asDataUrl(source, 'text/javascript') + '#' + encodeURIComponent(id);
        }
        return imports;
    }
    return {register, rewrite, mappings, workerModule};
}

function previewStyles(read) {
    const styles = new Map(), images = {};
    const resource = async (url, from, ancestors = []) => {
        const resolved = resolvePreviewUrl(url, from);
        if (!resolved) return externalUrl(url) ? url : 'data:,';
        const target = await read(resolved.path);
        if (!target) return 'data:,';
        if (!target.inline) {
            // 让沙箱用自己的 Blob 地址填充 CSS 变量，大图无需编码进样式表。
            const variable = '--preview-' + crypto.randomUUID();
            images[variable] = virtualUrl(resolved).slice('preview:'.length);
            return {variable};
        }
        if (ancestors.includes(target.path)) return 'data:text/css,';
        if (target.mimeType === 'text/css' && typeof target.content === 'string') {
            if (!styles.has(target.path)) {
                const css = await rewriteCss(target.content, ref => resource(ref, target.path, [...ancestors, target.path]));
                styles.set(target.path, await asDataUrl(css, target.mimeType));
            }
            return styles.get(target.path) + resolved.hash;
        }
        target.dataUrl ??= asDataUrl(target.content, target.mimeType);
        return (await target.dataUrl) + resolved.hash;
    };
    return {resource, images};
}

// 运行时脚本和样式与初始页面使用同样的依赖解析及读取权限。
export async function loadPreviewResource(read, target, kind) {
    const file = await read(target.path);
    if (!file) return {blob: null, status: 404};
    const {content, mimeType} = file;
    const blob = content instanceof Blob && content.type === mimeType ? content : new Blob([content], {type: mimeType});
    if (kind === 'style') {
        const {resource, images} = previewStyles(read);
        const css = await rewriteCss(await blob.text(), ref => resource(ref, file.path, [file.path]));
        return {blob: new Blob([css], {type: 'text/css'}), images};
    }
    if (kind === 'script' || kind === 'module' || kind === 'module-worker') {
        const modules = previewModules(read);
        if (kind === 'script') return {blob: new Blob([await modules.rewrite(await scriptText(file), target)], {type: 'text/javascript'})};
        if (kind === 'module-worker') return {blob, moduleUrl: await modules.workerModule(target, [])};
        const id = modules.register(target);
        const imports = await modules.mappings();
        return {blob, imports, moduleUrl: imports[id]};
    }
    if (kind === 'worker') return {blob: new Blob([blob], {type: 'text/javascript'})};
    return {blob};
}

export async function renderPreview(read, path, bridge) {
    const file = await read(path);
    if (!previewType(file) || typeof file.content !== 'string') throw new Error('File is not previewable: ' + path);
    const modules = previewModules(read);
    const {resource, images} = previewStyles(read);
    const doc = new DOMParser().parseFromString(sourceDocument(file), 'text/html');
    if (!doc.title) doc.title = path.split('/').pop();
    doc.querySelectorAll('base').forEach(node => node.remove());
    for (const element of doc.querySelectorAll('[src], [srcset], [href], [poster], [style], style, script')) {
        const module = element.matches('script[type="module"]');
        if (element.matches('img[srcset],source[srcset]')) {
            element.dataset.previewSrcset = element.getAttribute('srcset');
            element.removeAttribute('srcset');
        }
        if (element.tagName === 'SCRIPT' && !element.hasAttribute('src') &&
            (!element.type || module || /^(?:text|application)\/(?:java|ecma)script$/i.test(element.type))) {
            element.textContent = await modules.rewrite(element.textContent, {path});
        }
        for (const attr of ['src', 'href', 'poster']) {
            if (!element.hasAttribute(attr)) continue;
            const url = element.getAttribute(attr);
            const resolved = resolvePreviewUrl(url, path);
            if (!resolved) {
                if (!externalUrl(url)) element.setAttribute(attr, 'data:,');
                continue;
            }
            if (attr === 'src' && (element.matches('audio,video,source') || (element.matches('img') && (await read(resolved.path))?.inline === false))) {
                element.dataset.previewSrc = url;
                element.removeAttribute(attr);
            } else if (attr === 'poster' && (await read(resolved.path))?.inline === false) {
                element.dataset.previewPoster = url;
                element.removeAttribute(attr);
            } else if (element.tagName === 'SCRIPT' && attr === 'src') {
                if (module) element.setAttribute(attr, modules.register(resolved));
                else {
                    const target = await read(resolved.path);
                    // 普通脚本可能包含大块内嵌资源，避免每次重建都复制 Blob 并重新编码。
                    if (target && !target.scriptUrl) {
                        const source = await modules.rewrite(await scriptText(target), {path: target.path});
                        target.scriptUrl = await asDataUrl(source, 'text/javascript');
                    }
                    element.setAttribute(attr, target?.scriptUrl || 'data:,');
                }
            } else if (attr === 'href' && element.tagName === 'A' && /\.(?:html?|md|markdown|mdx)$/i.test(resolved.path) && !element.hasAttribute('download')) {
                element.dataset.previewPath = resolved.path;
                element.dataset.previewSuffix = resolved.suffix;
                element.removeAttribute('target');
            } else {
                const value = await resource(url, path);
                element.setAttribute(attr, typeof value === 'string' ? value : 'data:,');
            }
        }
        if (element.hasAttribute('style')) element.setAttribute('style', await rewriteCss(element.getAttribute('style'), url => resource(url, path)));
        if (element.tagName === 'STYLE') element.textContent = await rewriteCss(element.textContent, url => resource(url, path));
    }
    const imports = await modules.mappings();
    if (Object.keys(imports).length) {
        const mapping = doc.createElement('script');
        mapping.type = 'importmap';
        mapping.textContent = JSON.stringify({imports}).replaceAll('<', '\\u003c');
        doc.head.prepend(mapping);
        for (const node of doc.querySelectorAll('script[type="module"][src]')) {
            if (imports[node.getAttribute('src')]) node.src = imports[node.getAttribute('src')];
        }
    }
    const script = doc.createElement('script');
    if (Object.keys(imports).length) script.dataset.previewModules = JSON.stringify(Object.keys(imports));
    script.textContent = bridge + (Object.keys(images).length ? 'globalThis.__previewStyles(' + JSON.stringify(images).replaceAll('<', '\\u003c') + ');' : '');
    doc.head.prepend(script);
    return '<!doctype html>\n' + doc.documentElement.outerHTML;
}
