import {hostPreviewIndexedDB, installPreviewIndexedDB} from './indexed-db.js';

// 可信窗口独占物理库名和存储前缀。内嵌预览及独立窗口共用同一套挂载逻辑。
export function mountPreviewStorage(frame, content, config, hostIDB = hostPreviewIndexedDB) {
    if (!config) {
        frame.srcdoc = content;
        return;
    }
    const {prefix, token, sessionPrefix, record} = config;
    const channel = !record.generation && globalThis.BroadcastChannel ? new BroadcastChannel(prefix) : null;
    const areas = [localStorage, sessionStorage];
    const prefixes = [prefix + 'local:', sessionPrefix];
    const keys = i => Object.keys(areas[i]).filter(key => key.startsWith(prefixes[i]));
    const snapshot = i => keys(i).map(key => [key.slice(prefixes[i].length), areas[i].getItem(key)]);
    let web, closeDatabase, retired = false, marker;
    // 后台窗口的 storage 事件可能迟到。绑定过存档的页面不能把已清掉的目录当作首次写入。
    function live() {
        if (retired) return false;
        const value = localStorage.getItem(prefix);
        if (!value || value === 'off') return !value && !record.generation;
        if (value !== marker) {
            const {generation} = JSON.parse(value);
            if (record.generation && generation !== record.generation) return false;
            record.generation = generation;
            marker = value;
        }
        return true;
    }
    function register() {
        if (record.generation) return;
        localStorage.setItem(prefix, JSON.stringify({...record, generation: token, lastAccessAt: Date.now()}));
        record.generation = token;
    }
    function disconnect() {
        web?.postMessage({revoked: true});
        web?.close();
        closeDatabase?.();
        web = closeDatabase = null;
    }
    function dispose() {
        retired = true;
        channel?.close();
        window.removeEventListener('message', connect);
        window.removeEventListener('storage', synchronize);
        disconnect();
    }
    // 未写入目录记录时无法依赖 storage 事件，先关闭数据库，等清除完成后再刷新。
    if (channel) channel.onmessage = ({data}) => {
        if (data === 'off') {
            retired = true;
            for (const key of keys(1)) sessionStorage.removeItem(key);
            disconnect();
        } else if (data === 'done') {
            dispose();
            config.onCleared?.();
        }
    };
    function synchronize(event) {
        if (event.storageArea !== localStorage) return;
        if (!event.key || (event.key === prefix && (event.newValue === 'off' || !live()))) {
            for (const key of keys(1)) sessionStorage.removeItem(key);
            return dispose();
        }
        if (event.key.startsWith(prefixes[0])) {
            web?.postMessage({key: event.key.slice(prefixes[0].length), oldValue: event.oldValue, newValue: localStorage.getItem(event.key)});
        }
    }
    function write({data}) {
        if (!live()) return dispose();
        const {area, method, key, value} = data || {};
        if (area !== 0 && area !== 1) return;
        const storage = areas[area];
        const name = prefixes[area] + key;
        try {
            if (method === 'clear') {
                for (const item of keys(area)) storage.removeItem(item);
            } else if (typeof key === 'string') {
                if (method === 'setItem' && typeof value === 'string') {
                    if (!area) register();
                    storage.setItem(name, value);
                }
                if (method === 'removeItem') storage.removeItem(name);
            }
            web.postMessage({ack: true});
        } catch (error) {
            web.postMessage({ack: true, error: error.message, newValue: storage.getItem(name)});
        }
    }
    // 只有首次使用 IndexedDB 才枚举。按固定目录标识复用旧库，工作区改名不影响存档。
    async function databasePrefix() {
        if (!indexedDB.databases) return prefix + 'db:';
        const pattern = new RegExp('^' + prefix + '(?:dir:[^:]+:)?db:');
        for (const {name} of await indexedDB.databases()) {
            const match = pattern.exec(name);
            if (match) return match[0];
        }
        const metadata = JSON.stringify([record.workspaceId, record.workspaceName, record.path]);
        return prefix + 'dir:' + encodeURIComponent(metadata) + ':db:';
    }
    function connect(event) {
        if (event.source !== frame.contentWindow || event.data?.channel !== 'preview-storage'
            || event.data.token !== token || event.ports.length !== 2 || !live()) return;
        disconnect();
        web = event.ports[0];
        web.onmessage = write;
        closeDatabase = hostIDB(event.ports[1], databasePrefix, (name, deleted) => {
            if (!live()) return;
            try {
                if (!deleted) register();
                if (indexedDB.databases) return;
                const key = prefix + 'name:' + name;
                if (deleted) localStorage.removeItem(key);
                else localStorage.setItem(key, '1');
            } catch (error) {
                // 原生事务已提交，目录记录配额不足不能影响数据库请求。
                if (error.name !== 'QuotaExceededError') throw error;
            }
        }, live);
        web.postMessage({content, snapshots: [snapshot(0), snapshot(1)]});
    }
    window.addEventListener('message', connect);
    window.addEventListener('storage', synchronize);
    frame.srcdoc = config.bootstrap;
    return dispose;
}

// srcdoc 只负责引导。包括 location.reload() 在内的每次加载，都先获取最新值再执行用户脚本。
function startPreview(token, installIDB) {
    // 模块脚本等引导页解析结束再打开文档流，避免空白页额外触发一次 load。
    document.open();
    const web = new MessageChannel(), db = new MessageChannel();
    const port = web.port1;
    let revoked = false;
    const pending = [];
    function wrap(map, area) {
        const send = (method, key, value) => {
            if (revoked) throw new DOMException('Preview storage disconnected', 'InvalidStateError');
            pending.push({area, key});
            port.postMessage({area, method, key, value});
        };
        const api = {
            get length() { return map.size; },
            key(index) { return Array.from(map.keys())[index >>> 0] ?? null; },
            getItem(key) { return map.get(String(key)) ?? null; },
            setItem(key, value) {
                key = String(key);
                value = String(value);
                send('setItem', key, value);
                map.set(key, value);
            },
            removeItem(key) {
                key = String(key);
                send('removeItem', key);
                map.delete(key);
            },
            clear() { send('clear'); map.clear(); },
        };
        return new Proxy(Object.create(Storage.prototype), {
            get(target, key) { return key in api ? api[key] : map.get(key); },
            set(target, key, value) { api.setItem(key, value); return true; },
            deleteProperty(target, key) { api.removeItem(key); return true; },
            has(target, key) { return key in api || map.has(key); },
            ownKeys() { return Array.from(map.keys()); },
            getOwnPropertyDescriptor(target, key) {
                if (map.has(key)) return {value: map.get(key), writable: true, enumerable: true, configurable: true};
            },
        });
    }
    port.onmessage = ({data: {content, snapshots}}) => {
        // Web Storage 需要同步返回值。只在当前文档缓存，写入失败时以宿主值为准。
        const maps = snapshots.map(entries => new Map(entries));
        const [local, session] = maps.map(wrap);
        Object.defineProperties(window, {
            localStorage: {value: local, configurable: true},
            sessionStorage: {value: session, configurable: true},
        });
        port.onmessage = ({data}) => {
            if (data.revoked) {
                revoked = true;
                pending.length = 0;
                return;
            }
            const {area = 0, key} = data.ack ? pending.shift() : data;
            if (data.ack && !data.error) return;
            if (data.error) console.error(data.error);
            if (pending.some(op => op.area === area && (op.key === undefined || op.key === key))) return;
            const {oldValue, newValue} = data;
            if (newValue === null) maps[area].delete(key);
            else maps[area].set(key, newValue);
            if (data.ack) return;
            const event = new StorageEvent('storage', {key, oldValue, newValue});
            Object.defineProperty(event, 'storageArea', {value: local});
            window.dispatchEvent(event);
        };
        installIDB(db.port1);
        document.write(content);
        document.close();
    };
    parent.postMessage({channel: 'preview-storage', token}, '*', [web.port2, db.port2]);
}

export function storageScript(token) {
    return '<!doctype html><script type="module">(' + startPreview.toString() + ')(' + JSON.stringify(token)
        + ',' + installPreviewIndexedDB.toString() + ');</script>';
}

export function storageHostScript() {
    return '(frame,content,config)=>(' + mountPreviewStorage.toString() + ')(frame,content,config,' + hostPreviewIndexedDB.toString() + ')';
}
