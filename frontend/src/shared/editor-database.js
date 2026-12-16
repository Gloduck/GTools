const DATABASE_NAME = "browser-code-editor";
const DATABASE_VERSION = 2;
const AI_SESSION_STORE_NAME = "aiSessions";
const WORKSPACE_STORE_NAME = "recentWorkspaces";

export class EditorDatabase {
  constructor() {
    this.databasePromise = null;
  }

  async listAiSessions() {
    const database = await this.open();
    const transaction = database.transaction(AI_SESSION_STORE_NAME, "readonly");
    const completed = waitForTransaction(transaction);
    const records = await waitForRequest(transaction.objectStore(AI_SESSION_STORE_NAME).getAll());
    await completed;
    return records.sort((left, right) => Number(right.updatedAt || 0) - Number(left.updatedAt || 0));
  }

  async updateAiSession(id, record) {
    const database = await this.open();
    const transaction = database.transaction(AI_SESSION_STORE_NAME, "readwrite");
    const store = transaction.objectStore(AI_SESSION_STORE_NAME);
    if (record === null) store.delete(id);
    else store.put(record);
    await waitForTransaction(transaction);
  }

  async listRecentWorkspaces() {
    const database = await this.open();
    const store = database.transaction(WORKSPACE_STORE_NAME).objectStore(WORKSPACE_STORE_NAME);
    const records = await waitForRequest(store.getAll());
    return records.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  }

  async rememberWorkspace(handle, id) {
    const save = async () => {
      if (id === undefined) {
        // 同名目录可能位于不同路径，使用句柄判断是否是同一个目录。
        for (const entry of await this.listRecentWorkspaces()) {
          if (await handle.isSameEntry(entry.handle)) {
            id = entry.id;
            break;
          }
        }
      }
      const record = { name: handle.name, handle, lastOpenedAt: Date.now() };
      if (id !== undefined) record.id = id;
      const database = await this.open();
      const transaction = database.transaction(WORKSPACE_STORE_NAME, "readwrite");
      const saved = transaction.objectStore(WORKSPACE_STORE_NAME).put(record);
      await waitForTransaction(transaction);
      return saved.result;
    };
    // 跨标签页串行完成身份比较和写入，防止重复添加。
    if (navigator.locks) return navigator.locks.request("browser-code-editor:remember-workspace", save);
    return save();
  }

  async removeRecentWorkspace(id) {
    const database = await this.open();
    const transaction = database.transaction(WORKSPACE_STORE_NAME, "readwrite");
    transaction.objectStore(WORKSPACE_STORE_NAME).delete(id);
    await waitForTransaction(transaction);
  }

  async open() {
    if (!globalThis.indexedDB) throw new Error("IndexedDB is unavailable");
    if (!this.databasePromise) {
      const request = globalThis.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      this.databasePromise = waitForRequest(request, (event) => {
        const database = event.target.result;
        if (!database.objectStoreNames.contains(WORKSPACE_STORE_NAME)) {
          database.createObjectStore(WORKSPACE_STORE_NAME, { keyPath: "id", autoIncrement: true });
        }
        if (!database.objectStoreNames.contains(AI_SESSION_STORE_NAME)) {
          const store = database.createObjectStore(AI_SESSION_STORE_NAME, { keyPath: "id" });
          store.createIndex("updatedAt", "updatedAt");
        }
      }).then(database => {
        database.onversionchange = () => {
          database.close();
          this.databasePromise = null;
        };
        return database;
      }).catch(error => {
        this.databasePromise = null;
        throw error;
      });
    }
    return this.databasePromise;
  }

  async close() {
    if (!this.databasePromise) return;
    const database = await this.databasePromise;
    database.close();
    this.databasePromise = null;
  }
}

// 每个会话独立计时和排队，只在实际写入时生成快照。
export class AiSessionWriter {
  constructor(database, serialize) {
    this.database = database;
    this.serialize = serialize;
    this.pending = new Map();
  }

  schedule(id, session, delay = 200) {
    const change = this.pending.get(id) || { version: 0, timer: null, task: null, immediate: false };
    change.session = session;
    change.version++;
    this.pending.set(id, change);
    if (!delay) return this.flush(id);
    if (!change.immediate && change.timer === null) change.timer = setTimeout(() => this.flush(id), delay);
  }

  flush(id) {
    if (id === undefined) return Promise.all(Array.from(this.pending.keys(), key => this.flush(key)));
    const change = this.pending.get(id);
    if (!change) return Promise.resolve();
    clearTimeout(change.timer);
    change.timer = null;
    change.immediate = true;
    if (!change.task) change.task = Promise.resolve().then(() => this.write(id, change));
    return change.task;
  }

  async write(id, change) {
    // 等待事务期间如果又要求立即保存（包括删除），接着写入最新版本。
    do {
      const version = change.version;
      change.immediate = false;
      try {
        const record = change.session === null ? null : this.serialize(change.session);
        await this.database.updateAiSession(id, record);
        if (version === change.version) this.pending.delete(id);
      } catch (error) {
        console.warn("Failed to save AI session", error);
      }
      if (version === change.version) break;
    } while (change.immediate);
    change.task = null;
  }
}

function waitForRequest(request, onUpgradeNeeded) {
  return new Promise((resolve, reject) => {
    if (onUpgradeNeeded) request.onupgradeneeded = onUpgradeNeeded;
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
    if (onUpgradeNeeded) request.onblocked = () => {
      request.onsuccess = () => request.result.close();
      reject(new Error("IndexedDB upgrade blocked by another open editor tab"));
    };
  });
}

function waitForTransaction(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("IndexedDB transaction failed"));
    transaction.onabort = () => reject(transaction.error || new Error("IndexedDB transaction was aborted"));
  });
}
