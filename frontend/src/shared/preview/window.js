import {PREVIEW_FRAME_SANDBOX} from './resources.js';
import {storageHostScript} from './storage-bridge.js';

// 会话仍由调用方管理；销毁此辅助对象不会清空已加载的独立窗口。
export function createPreviewWindow(session, {
    onNavigate = (path, suffix) => session.open(path + suffix),
    onClientsChanged = () => {},
    onUrlChanged = () => {},
    getLocale = () => 'en',
} = {}) {
    const channelName = `preview-window-${crypto.randomUUID()}`;
    const clients = new Set();
    let channel = null, url = '', latest = null, revision = 0;

    function replaceUrl(next) {
        const previous = url;
        url = next;
        if (previous) URL.revokeObjectURL(previous);
        onUrlChanged(url);
    }

    function getChannel() {
        if (!('BroadcastChannel' in window)) return null;
        if (channel) return channel;
        channel = new BroadcastChannel(channelName);
        channel.addEventListener('message', ({data: message}) => {
            if (!message?.clientId) return;
            if (message.type === 'preview:subscribe') {
                clients.add(message.clientId);
                if (latest) channel.postMessage({...latest, targetClientId: message.clientId});
                onClientsChanged(clients.size);
            } else if (message.type === 'preview:resource') {
                if (!clients.has(message.clientId) || message.windowRevision !== latest?.revision) return;
                const snapshot = latest;
                void session.readResource(message).then(result => {
                    if (snapshot !== latest || !clients.has(message.clientId)) return;
                    channel?.postMessage({type: 'preview:result', targetClientId: message.clientId, id: message.id, ...result});
                });
            } else if (message.type === 'preview:navigate' && clients.has(message.clientId) && message.windowRevision === latest?.revision && session.acceptsDocument(message)) {
                void Promise.resolve(onNavigate(message.path, message.suffix || '')).catch(() => {});
            } else if (message.type === 'preview:unsubscribe') {
                clients.delete(message.clientId);
                onClientsChanged(clients.size);
            }
        });
        return channel;
    }

    // 只清除宿主持有的快照和 URL，不改变已经打开的窗口。
    function clear() {
        latest = null;
        replaceUrl('');
    }

    function reset(title = '') {
        channel?.postMessage({type: 'preview:update', content: '', title, path: '', suffix: '', revision: ++revision});
        clear();
    }

    const unsubscribe = session.subscribe((state) => {
        if (!state.path || state.error) {
            if (latest) reset();
            return;
        }
        // 会话重建期间保留上一份完整文档。
        if (!state.content || state.error) return;
        if (latest?.content === state.content && latest.path === state.path && latest.suffix === state.suffix) return;
        latest = {type: 'preview:update', content: state.content, storage: session.getStorageConfig?.(), title: state.path.split('/').pop(), path: state.path, suffix: state.suffix, revision: ++revision};
        replaceUrl(createPreviewPageUrl(latest, channelName, getLocale()));
        getChannel()?.postMessage(latest);
    });

    return {
        getUrl: () => url,
        getClientCount: () => clients.size,
        clear,
        reset,
        dispose() {
            unsubscribe();
            channel?.close();
            channel = null;
            clients.clear();
            clear();
        },
    };
}

function createPreviewPageUrl(initialUpdate, channelName, locale) {
    const documentContent = `<!doctype html>
<html lang="${escapeAttribute(locale)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(initialUpdate.title)}</title>
  <style>html,body,iframe{width:100%;height:100%;margin:0;border:0}body{overflow:hidden;background:#fff}iframe{display:block}</style>
</head>
<body>
  <iframe title="${escapeAttribute(initialUpdate.title)}" sandbox="${PREVIEW_FRAME_SANDBOX}" data-content="${escapeAttribute(initialUpdate.content)}"></iframe>
  <script>
    (() => {
      const frame = document.querySelector("iframe");
      const mount = ${storageHostScript()};
      let storage = ${JSON.stringify(initialUpdate.storage || null).replaceAll('<', '\\u003c')};
      let release = mount(frame, frame.dataset.content, storage);
      delete frame.dataset.content;
      window.addEventListener("pagehide", () => release?.(), {once: true});
      if (!("BroadcastChannel" in window)) return;
      const channel = new BroadcastChannel(${JSON.stringify(channelName)});
      const clientId = crypto.randomUUID();
      // BroadcastChannel 不能传递 MessagePort，由可信的窗口外壳代为转发。
      const pending = new Map();
      function finish(id, result) {
        const request = pending.get(id);
        if (!request) return;
        pending.delete(id);
        clearTimeout(request.timer);
        request.port.postMessage(result || {blob: null, status: 404});
        request.port.close();
      }
      function cancelPending() {
        for (const id of pending.keys()) finish(id, null);
      }
      // 等待 iframe 首次加载完成，避免初始导航覆盖后续 srcdoc 更新。
      const loaded = new Promise((resolve) => window.addEventListener("load", resolve, { once: true }));
      let revision = ${initialUpdate.revision};
      channel.addEventListener("message", async (event) => {
        const update = event.data;
        if (!update || (update.targetClientId && update.targetClientId !== clientId)) return;
        if (update.type === "preview:result") return finish(update.id, update);
        if (update.type !== "preview:update" || typeof update.content !== "string") return;
        if (Number(update.revision) <= revision) return;
        cancelPending();
        revision = Number(update.revision) || revision;
        release?.();
        release = null;
        if (!update.content && storage) {
          // 独立窗口有自己的 sessionStorage，重置时一并结束旧会话。
          for (const key of Object.keys(sessionStorage)) if (key.startsWith(storage.session)) sessionStorage.removeItem(key);
        }
        storage = update.storage;
        await loaded;
        if (Number(update.revision) !== revision) return;
        const title = typeof update.title === "string" ? update.title : document.title;
        document.title = title;
        frame.title = title;
        release = mount(frame, update.content, update.storage);
      });
      window.addEventListener("message", (event) => {
        const message = event.data;
        if (event.source !== frame.contentWindow || message?.channel !== "preview-session") return;
        if (message.type === "resource" && event.ports[0]) {
          const id = crypto.randomUUID();
          pending.set(id, {port: event.ports[0], timer: setTimeout(() => finish(id, null), 30000)});
          channel.postMessage({type: "preview:resource", clientId, id, windowRevision: revision,
            token: message.token, revision: message.revision, url: message.url, kind: message.kind});
        } else if (message.type === "navigate") {
          channel.postMessage({type: "preview:navigate", clientId, windowRevision: revision, token: message.token, revision: message.revision, path: message.path, suffix: message.suffix});
        }
      });
      channel.postMessage({ type: "preview:subscribe", clientId });
      window.addEventListener("pagehide", () => {
        cancelPending();
        channel.postMessage({ type: "preview:unsubscribe", clientId });
        channel.close();
      }, { once: true });
    })();
  </script>
</body>
</html>`;
    return URL.createObjectURL(new Blob([documentContent], {type: 'text/html;charset=utf-8'}));
}

function escapeHtml(value) {
    return String(value || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function escapeAttribute(value) {
    return escapeHtml(value).replaceAll('"', '&quot;');
}
