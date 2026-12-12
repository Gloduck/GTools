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

  async replaceAiSessions(records) {
    const database = await this.open();
    const transaction = database.transaction(AI_SESSION_STORE_NAME, "readwrite");
    const completed = waitForTransaction(transaction);
    const store = transaction.objectStore(AI_SESSION_STORE_NAME);
    store.clear();
    records.forEach((record) => store.put(record));
    await completed;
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
      transaction.objectStore(WORKSPACE_STORE_NAME).put(record);
      await waitForTransaction(transaction);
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
