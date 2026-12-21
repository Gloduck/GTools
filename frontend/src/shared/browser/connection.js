import {sha256} from '@noble/hashes/sha2.js';
import {key} from '../../../../plugins/browser-extension/src/manifest.json';
import {t} from '../../i18n/index.js';

// Chrome 将扩展公钥摘要的前 16 字节按半字节映射到 a–p。
const extensionId = Array.from(sha256(Uint8Array.from(atob(key), c => c.charCodeAt(0))).subarray(0, 16),
    byte => String.fromCharCode(97 + (byte >> 4), 97 + (byte & 15))).join('');

const unavailable = () => Error(t('codeEditor.settings.browserUnavailable'));
const disconnected = () => Error(t('codeEditor.settings.browserDisconnected'));
let closeSession;

export function disconnectExtension() {
    closeSession?.(true);
    window.gtoolsBrowser?.disconnectExtension?.();
}

export async function connectExtension(interactive = false) {
    // 宿主可提供相同的连接接口，已有连接不重复建立。
    if (typeof window.gtoolsBrowser === 'function') return true;
    if (window.gtoolsBrowserConnect) return window.gtoolsBrowserConnect(interactive);
    closeSession?.(true);
    const runtime = window.chrome?.runtime;
    if (!runtime?.sendMessage) {
        if (interactive) throw unavailable();
        return false;
    }

    const pending = new Set();
    let port;
    let closeApproval;
    closeSession = close;

    function send(message) {
        return new Promise((resolve, reject) => {
            const reply = runtime.sendMessage(extensionId, message);
            pending.add(reject);
            reply.then(resolve, reject).finally(() => pending.delete(reject));
        });
    }

    function close(notify = false) {
        if (closeSession !== close) return;
        closeSession = null;
        window.removeEventListener('focus', listen);
        port?.disconnect();
        closeApproval?.();
        for (const reject of pending) reject(disconnected());
        pending.clear();
        if (notify) send({type: 'disconnect'}).catch(() => {});
        if (window.gtoolsBrowser === call) {
            delete window.gtoolsBrowser;
            window.dispatchEvent(new Event('gtools-browser-change'));
        }
    }

    // MV3 后台休眠会断开通知端口，不代表撤销授权。下次聚焦或操作时再订阅。
    function listen() {
        if (port || window.gtoolsBrowser !== call) return;
        const listener = runtime.connect(extensionId, {name: 'gtools-browser'});
        port = listener;
        listener.onMessage.addListener(message => {
            if (port === listener && message.connected === false) close();
        });
        listener.onDisconnect.addListener(() => {
            void runtime.lastError;
            if (port === listener) port = null;
        });
    }

    async function call(action, args = {}) {
        if (closeSession !== close || window.gtoolsBrowser !== call) throw disconnected();
        let result;
        try {
            listen();
            result = await send({action, args});
        } catch {
            close();
            throw disconnected();
        }
        if (window.gtoolsBrowser !== call) throw disconnected();
        if (!result || result.connected === false) {
            close();
            throw result?.error ? Error(result.error) : disconnected();
        }
        if (result.error) throw Error(result.error);
        return result.value;
    }

    async function approve(approval) {
        const popup = window.open(approval, '_blank', 'popup,width=420,height=370');
        if (!popup) throw Error(t('codeEditor.settings.browserPopupBlocked'));
        // 窗口可能在确认页载入前就被关闭，只在本次授权期间检查它。
        await new Promise(resolve => {
            const timer = setInterval(() => {
                if (popup.closed) closeApproval();
            }, 300);
            closeApproval = () => {
                clearInterval(timer);
                if (!popup.closed) popup.close();
                closeApproval = null;
                resolve();
            };
        });
        if (closeSession === close) return send({type: 'finish', approval});
    }

    let result;
    try {
        result = await send({type: 'connect', interactive}).catch(() => null);
        if (closeSession !== close) return false;
        if (result?.approval && interactive) result = await approve(result.approval);
        if (closeSession !== close) return false;
        if (!result) throw unavailable();
        if (result.error) throw Error(result.error);
        if (!result.connected || typeof window.gtoolsBrowser === 'function') {
            close();
            return false;
        }
        window.gtoolsBrowser = call;
        listen();
        window.addEventListener('focus', listen);
        window.dispatchEvent(new Event('gtools-browser-change'));
        return true;
    } catch (error) {
        if (closeSession !== close) return false;
        // 未安装或其他编辑器占用时，本页面没有申请或连接需要释放。
        close(Boolean(result?.approval || result?.connected));
        if (interactive) throw error;
        return false;
    }
}
