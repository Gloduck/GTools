import {sha256} from '@noble/hashes/sha2.js';
import {MarkdownUtils} from '../markdown-utils.js';

export const PREVIEW_FRAME_SANDBOX = 'allow-forms allow-modals allow-popups allow-scripts allow-same-origin allow-pointer-lock allow-downloads';

// 独立窗口也内联此函数，只有异源沙箱可以承载项目页面。
export function mountPreview(frame, content, navigation) {
    if (!content) {
        frame.removeAttribute('src');
        return;
    }
    const url = new URL(content);
    if (!['https:', 'http:'].includes(url.protocol) || url.origin === location.origin) throw new Error('Invalid sandbox origin');
    if (navigation === 'fragment') {
        frame.contentWindow.postMessage({channel: 'preview-session', type: 'fragment', hash: url.hash}, url.origin);
        return;
    }
    frame.allow = 'fullscreen ' + url.origin;
    frame.referrerPolicy = 'no-referrer';
    // 带片段的同址刷新可能仅滚动到锚点，先加载文档，由调试桥在项目脚本前恢复片段。
    url.hash = '';
    if (navigation === 'replace' && frame.hasAttribute('src')) frame.contentWindow.location.replace(url.href);
    else frame.src = url.href;
}

// 保留浏览器原生的 URL、模块和资源加载语义，只在用户脚本前安装调试桥。
export function sandboxDocument(file, bridge) {
    const html = sourceDocument(file);
    const start = /^(?:\s|<!--[\s\S]*?-->|<!doctype[^>]*>|<html\b[^>]*>|<head\b[^>]*>)*/i.exec(html)[0];
    const script = '<script>' + bridge.replace(/<\/script/gi, '<\\/script') + '</script>';
    return {content: start + script + html.slice(start.length), mimeType: 'text/html; charset=utf-8'};
}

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

// 按浏览器实际解析的地址定位工作区资源，保留日志里的原始 URL。
export function workspacePath(url, root) {
    if (!url.startsWith(root)) return null;
    try {
        return decodeURIComponent(url.slice(root.length).split(/[?#]/, 1)[0]);
    } catch {
        return null;
    }
}

export function previewType(file) {
    const mime = file?.mimeType?.split(';')[0];
    return mime === 'text/html' ? 'html' : mime === 'text/markdown' ? 'markdown' : '';
}

function sourceDocument(file) {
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
        const file = {path, content, mimeType: mimeType || content.type || 'application/octet-stream', size};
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
            if (file && previous && file.mimeType === previous.mimeType && file.size === previous.size &&
                (file.content === previous.content || (file.digest && previous.digest && file.digest.every((v, i) => v === previous.digest[i])))) {
                // 内容相同也要替换可能已失效的磁盘文件句柄。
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
