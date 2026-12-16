const STORAGE_PREFIX = 'preview-storage:';
const prefixFor = id => STORAGE_PREFIX + id + ':';
const directoryKey = new RegExp('^' + STORAGE_PREFIX + '([0-9a-f]{32}):$');
const databaseKey = new RegExp('^' + STORAGE_PREFIX + '[0-9a-f]{32}:name:');
const databasePath = new RegExp('^' + STORAGE_PREFIX + '([0-9a-f]{32}):(?:dir:([^:]+):)?db:');

// 浏览器只提供整个来源的配额统计。打开管理面板时按表抽样，不复制整个数据库。
function estimate(value, seen = new Set()) {
    if (typeof value === 'string') return value.length * 2;
    if (!value || typeof value !== 'object') return 8;
    if (seen.has(value)) return 0;
    seen.add(value);
    if (value instanceof Blob) return value.size;
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value.byteLength;
    let size = 0;
    for (const key in value) size += key.length * 2 + estimate(value[key], seen);
    return size;
}

function estimateDatabase(name) {
    return new Promise(finish => {
        const request = indexedDB.open(name);
        let done = false;
        const resolve = size => {
            done = true;
            clearTimeout(timer);
            finish(size);
        };
        // 若前方排队的升级请求仍在等待，浏览器不会立即触发本请求的 blocked。
        const timer = setTimeout(() => resolve(0), 2000);
        // 列表读取期间库可能已被页面删除，不能将其重新建出来。
        request.onupgradeneeded = () => request.transaction.abort();
        request.onerror = request.onblocked = () => resolve(0);
        request.onsuccess = () => {
            const db = request.result;
            if (done || !db.objectStoreNames.length) {
                db.close();
                return resolve(0);
            }
            const tx = db.transaction(db.objectStoreNames);
            db.close();
            let total = 0;
            tx.onabort = () => resolve(0);
            tx.oncomplete = () => resolve(total);
            for (const name of tx.objectStoreNames) {
                const store = tx.objectStore(name);
                const count = store.count();
                const cursor = store.openCursor();
                let size = 0, samples = 0;
                cursor.onsuccess = () => {
                    const row = cursor.result;
                    if (row) {
                        size += estimate(row.primaryKey) + estimate(row.value);
                        if (++samples < 5 && size < 65536) return row.continue();
                    }
                    if (samples) total += Math.round(size * count.result / samples);
                };
            }
        };
    });
}

function dropDatabase(name, onBlocked) {
    return new Promise((resolve, reject) => {
        // 原生删除请求不能取消，等待连接关闭后以浏览器的最终结果为准。
        const request = indexedDB.deleteDatabase(name);
        request.onblocked = onBlocked;
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

async function databaseNames() {
    if (indexedDB.databases) return (await indexedDB.databases()).map(db => db.name);
    return Object.keys(localStorage).filter(key => databaseKey.test(key))
        .map(key => key.replace(':name:', ':db:'));
}

function withDirectory(id, operation) {
    return navigator.locks ? navigator.locks.request(prefixFor(id), operation) : operation();
}

function databaseDirectory(id, metadata) {
    if (metadata) {
        try {
            const [workspaceId, workspaceName, path] = JSON.parse(decodeURIComponent(metadata));
            if (typeof workspaceName === 'string' && typeof path === 'string') return {workspaceId, workspaceName, path};
        } catch { /* 单个库名损坏不影响其他目录。 */ }
    }
    // 旧版库名只有目录标识。缺少目录记录时也要让用户能找到并清理。
    return {workspaceId: id, workspaceName: id, path: ''};
}

async function catalog() {
    const entries = new Map();
    // IndexedDB 与 localStorage 配额独立。即使目录记录没写进去，也能从原生库名恢复目录。
    for (const name of await databaseNames()) {
        const match = databasePath.exec(name);
        if (!match) continue;
        const [, id, metadata] = match;
        if (!entries.has(id)) {
            entries.set(id, {...databaseDirectory(id, metadata), lastAccessAt: 0, databases: []});
        }
        entries.get(id).databases.push(name);
    }
    for (const key of Object.keys(localStorage)) {
        const match = directoryKey.exec(key);
        if (!match) continue;
        const value = localStorage.getItem(key);
        const id = match[1];
        if (value === 'off') entries.delete(id);
        else if (value) entries.set(id, {...JSON.parse(value), databases: entries.get(id)?.databases || []});
    }
    return entries;
}

export function createPreviewStorage({workspace}) {
    const session = STORAGE_PREFIX + 'session:' + crypto.randomUUID() + ':';
    function clearSession(prefix) {
        for (const key of Object.keys(sessionStorage)) if (key.startsWith(prefix)) sessionStorage.removeItem(key);
    }
    async function clearSpace(id, onBlocked) {
        const prefix = prefixFor(id);
        const record = localStorage.getItem(prefix);
        // 没有可替换的目录记录且配额已满时，直接通知其他窗口释放连接。
        const channel = !record && globalThis.BroadcastChannel ? new BroadcastChannel(prefix) : null;
        if (channel) channel.postMessage('off');
        else localStorage.setItem(prefix, 'off');
        try {
            const names = await databaseNames();
            for (const name of names) if (databasePath.exec(name)?.[1] === id) await dropDatabase(name, onBlocked);
            clearSession(session + id + ':');
            for (const key of Object.keys(localStorage)) if (key !== prefix && key.startsWith(prefix)) localStorage.removeItem(key);
            localStorage.removeItem(prefix);
        } catch (error) {
            if (record) localStorage.setItem(prefix, record);
            else localStorage.removeItem(prefix);
            throw error;
        } finally {
            channel?.postMessage('done');
            channel?.close();
        }
    }
    const storage = {
        reset() {
            try { clearSession(session); }
            catch { /* 存储被禁用时仍允许关闭预览。 */ }
        },
        async prepare(path, token) {
            const directory = path.slice(0, Math.max(0, path.lastIndexOf('/')));
            const root = await workspace();
            // 目录身份不依赖显示名称，首次打开多个窗口也能得到相同前缀，无须预建目录记录。
            const key = new TextEncoder().encode(JSON.stringify([root.id, directory]));
            const hash = await crypto.subtle.digest('SHA-256', key);
            const id = Array.from(new Uint8Array(hash, 0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
            return withDirectory(id, () => {
                const prefix = prefixFor(id);
                const record = {workspaceId: root.id, workspaceName: root.name, path: directory, lastAccessAt: Date.now()};
                const existing = localStorage.getItem(prefix);
                // 持锁后只可能残留上次关闭窗口时中断的清理标记，保留尚未删除的存档。
                if (!navigator.locks && existing === 'off') throw new Error('Clearing preview storage');
                if (existing) {
                    record.generation = existing === 'off' ? token : JSON.parse(existing).generation;
                    try {
                        localStorage.setItem(prefix, JSON.stringify(record));
                    } catch (error) {
                        if (error.name !== 'QuotaExceededError' || existing === 'off') throw error;
                    }
                }
                return {id, prefix, token, session, sessionPrefix: session + id + ':', record};
            });
        },
        async list() {
            const keys = Object.keys(localStorage);
            const result = [];
            for (const [id, {databases, ...space}] of await catalog()) {
                const localPrefix = prefixFor(id) + 'local:';
                const local = keys.filter(key => key.startsWith(localPrefix));
                if (!local.length && !databases.length) continue;
                const localBytes = local.reduce((sum, key) =>
                    sum + 2 * (key.length - localPrefix.length + (localStorage.getItem(key)?.length || 0)), 0);
                let dbBytes = 0;
                for (const name of databases) dbBytes += await estimateDatabase(name);
                result.push({...space, id, localBytes, dbBytes, bytes: localBytes + dbBytes});
            }
            return result;
        },
        async clear(ids, onBlocked = null) {
            for (const id of (await catalog()).keys()) {
                if (!ids.includes(id)) continue;
                const refresh = storage.beforeClear?.(id);
                try {
                    await withDirectory(id, () => clearSpace(id, onBlocked));
                } finally {
                    await refresh?.();
                }
            }
        },
    };
    return storage;
}
