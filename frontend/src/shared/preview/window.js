import {mountPreview, PREVIEW_FRAME_SANDBOX} from './resources.js';

// 独立窗口复用当前沙箱，宿主只同步页面地址和导航事件。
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
        if (!state.path || state.error || !state.sandboxOrigin) {
            if (latest) reset();
            return;
        }
        // 会话重建期间保留上一份完整文档。
        if (!state.content) return;
        if (latest?.documentRevision === state.documentRevision && latest.content === state.content && latest.path === state.path && latest.suffix === state.suffix) return;
        latest = {type: 'preview:update', content: state.content, documentRevision: state.documentRevision, title: state.path.split('/').pop(), path: state.path, suffix: state.suffix, revision: ++revision};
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
            // 远端页面依赖宿主的文件通道，退出时也需释放独立窗口里的数据库连接。
            reset();
            channel?.close();
            channel = null;
            clients.clear();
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
      const mount = ${mountPreview.toString()};
      mount(frame, frame.dataset.content);
      delete frame.dataset.content;
      if (!("BroadcastChannel" in window)) return;
      const channel = new BroadcastChannel(${JSON.stringify(channelName)});
      const clientId = crypto.randomUUID();
      let revision = ${initialUpdate.revision};
      channel.addEventListener("message", (event) => {
        const update = event.data;
        if (!update || (update.targetClientId && update.targetClientId !== clientId)) return;
        if (update.type !== "preview:update" || typeof update.content !== "string") return;
        if (Number(update.revision) <= revision) return;
        revision = Number(update.revision) || revision;
        const title = typeof update.title === "string" ? update.title : document.title;
        document.title = title;
        frame.title = title;
        mount(frame, update.content);
      });
      window.addEventListener("message", (event) => {
        const message = event.data;
        if (event.source !== frame.contentWindow || message?.channel !== "preview-session") return;
        if (message.type === "navigate") {
          channel.postMessage({type: "preview:navigate", clientId, windowRevision: revision, token: message.token, revision: message.revision, path: message.path, suffix: message.suffix});
        }
      });
      channel.postMessage({ type: "preview:subscribe", clientId });
      window.addEventListener("pagehide", () => {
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
