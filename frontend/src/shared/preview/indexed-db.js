// 两端都要能单独序列化到预览窗口。端口只属于当前页面，物理库名前缀始终由宿主决定。
export function hostPreviewIndexedDB(port, databasePrefix, onChange, live = () => true) {
    let prefix, resolving;
    const connections = new Map(), transactions = new Map();
    let disposed = false, lastId = 0;
    // 跨窗口的 storage 事件可能晚于端口消息，执行操作前也要复核授权。
    function active() {
        if (!disposed && !live()) dispose();
        return !disposed;
    }
    const send = message => { if (!disposed) port.postMessage(message); };
    const failure = error => ({name: error.name, message: error.message});
    const abort = tx => {
        try { tx.abort(); } catch { /* 浏览器可能已结束事务。 */ }
    };

    // 沙箱仅需同步读取表和索引定义。记录、键生成器和索引查询都留在浏览器中。
    function schema(db, upgrade) {
        const stores = Array.from(db.objectStoreNames);
        if (!stores.length) return [];
        const tx = upgrade || db.transaction(stores);
        return stores.map(name => {
            const store = tx.objectStore(name);
            const indexes = Array.from(store.indexNames, key => {
                const index = store.index(key);
                return {name: key, keyPath: index.keyPath, unique: index.unique, multiEntry: index.multiEntry};
            });
            return {name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes};
        });
    }

    function run(state, command) {
        const {tx, cursors} = state;
        const {method, args, store, index, cursor, range} = command;
        if (method === 'createObjectStore') return void tx.db.createObjectStore(...args);
        if (method === 'deleteObjectStore') return void tx.db.deleteObjectStore(...args);
        const objectStore = tx.objectStore(store);
        if (method === 'createIndex') return void objectStore.createIndex(...args);
        if (method === 'deleteIndex') return void objectStore.deleteIndex(...args);
        const source = index === undefined ? objectStore : objectStore.index(index);
        if (method === 'rename') {
            source.name = args[0];
            return;
        }
        // IDBKeyRange 不能直接结构化克隆，用原生构造器重建，避免将普通记录误判为范围。
        if (range) {
            const {lower, upper, lowerOpen, upperOpen} = range;
            args[0] = lower === undefined ? IDBKeyRange.upperBound(upper, upperOpen)
                : upper === undefined ? IDBKeyRange.lowerBound(lower, lowerOpen)
                    : IDBKeyRange.bound(lower, upper, lowerOpen, upperOpen);
        }
        if (cursor !== undefined) {
            const current = cursors.get(cursor);
            if (method === 'delete' || method === 'update') return current[method](...args);
            if (['advance', 'continue', 'continuePrimaryKey'].includes(method)) {
                current[method](...args);
                return current.request;
            }
        } else if (['get', 'getKey', 'getAll', 'getAllKeys', 'count', 'openCursor', 'openKeyCursor',
            'add', 'put', 'delete', 'clear'].includes(method)) {
            return source[method](...args);
        }
        throw new DOMException('Unknown IndexedDB operation', 'NotSupportedError');
    }

    function track(id, tx, name) {
        const upgrading = tx.mode === 'versionchange';
        // 首次升级可能还没有表，升级中也可能删除最后一张表。临时表随事务一起回滚，正常提交前删除。
        const hold = upgrading
            ? tx.db.createObjectStore(crypto.getRandomValues(new Uint32Array(4)).join('-'))
            : tx.objectStore(tx.objectStoreNames[0]);
        const state = {tx, queue: [], cursors: new Map(), waiting: 1};
        transactions.set(id, state);
        tx.oncomplete = tx.onabort = event => {
            transactions.delete(id);
            send({id, type: event.type, error: state.error || (tx.error && failure(tx.error))});
            // 升级一旦提交，即使页面在 open 成功回调前关闭，旧浏览器的库名清单也应记录它。
            if (event.type === 'complete' && upgrading && live()) onChange(name, false);
        };

        // 消息事件里原生事务处于非活动状态。仅在原生请求回调中取出队列，等沙箱执行完
        // 这一轮回调及其微任务后再允许自动提交。等待期间只查一个键，失联时中止释放锁。
        let idleSince;
        function pump() {
            if (disposed || state.aborting) return;
            try {
                while (!state.failed && state.queue.length) {
                    idleSince = undefined;
                    const command = state.queue.shift();
                    const native = run(state, command);
                    if (!native) continue;
                    const request = command.request;
                    native.onsuccess = () => {
                        const value = native.result;
                        state.waiting++;
                        if (value instanceof IDBCursor) {
                            state.cursors.set(request, value);
                            const {key, primaryKey, direction} = value;
                            const cursor = {key, primaryKey, direction};
                            if ('value' in value) cursor.value = value.value;
                            send({id, request, type: 'success', cursor});
                        } else {
                            state.cursors.delete(request);
                            send({id, request, type: 'success', value});
                        }
                        pump();
                    };
                    native.onerror = event => {
                        // 沙箱的 error 事件仍可以 preventDefault，未取消时由沙箱请求中止。
                        event.preventDefault();
                        if (state.aborting) return;
                        state.failed = true;
                        state.waiting++;
                        send({id, request, type: 'error', error: failure(native.error)});
                        pump();
                    };
                    return;
                }
                if (state.waiting) {
                    idleSince ??= Date.now();
                    if (Date.now() - idleSince > 15000) return abort(tx);
                    hold.getKey(0).onsuccess = pump;
                } else if (upgrading) {
                    tx.db.deleteObjectStore(hold.name);
                }
            } catch (error) {
                state.error = failure(error);
                abort(tx);
            }
        }
        pump();
    }

    function open({op, id, name, version}) {
        const deleting = op === 'deleteDatabase';
        const physical = prefix + name;
        const request = deleting ? indexedDB.deleteDatabase(physical) : indexedDB.open(physical, version);
        const versionEvent = ({type, oldVersion, newVersion}) => send({id, type, oldVersion, newVersion});
        request.onblocked = versionEvent;
        request.onerror = () => {
            connections.delete(id);
            send({id, type: 'error', error: failure(request.error)});
        };
        request.onupgradeneeded = request.onsuccess = event => {
            if (deleting) {
                if (!active()) return;
                send({id, type: 'success'});
                onChange(name, true);
                return;
            }
            const db = request.result;
            if (!active()) {
                if (request.transaction) abort(request.transaction);
                db.close();
                return;
            }
            // 升级回调已传过表结构，成功事件复用同一个连接和沙箱里的结构变更。
            if (connections.has(id)) return send({id, type: 'success'});
            connections.set(id, db);
            db.onversionchange = versionEvent;
            db.onclose = () => {
                connections.delete(id);
                send({id, type: 'close'});
            };
            const stores = schema(db, request.transaction);
            if (request.transaction) track(id, request.transaction, name);
            send({id, type: event.type, version: db.version, oldVersion: event.oldVersion, stores});
            if (!request.transaction) onChange(name, false);
        };
    }

    port.onmessage = async ({data}) => {
        if (!Number.isSafeInteger(data?.id) || !active()) return;
        const {op, id, name} = data;
        // 新对象的编号只增不减，拒绝复用编号覆盖仍在使用的连接或事务。
        if (['open', 'deleteDatabase', 'begin', 'databases'].includes(op)) {
            if (id <= lastId) return;
            lastId = id;
        }
        try {
            if (!prefix) {
                resolving ??= databasePrefix();
                prefix = await resolving;
                if (!active()) return;
            }
            if (op === 'databases') {
                indexedDB.databases().then(list => {
                    if (!active()) return;
                    const value = list.filter(db => db.name.startsWith(prefix))
                        .map(db => ({name: db.name.slice(prefix.length), version: db.version}));
                    send({id, type: 'success', value});
                }, error => send({id, type: 'error', error: failure(error)}));
            } else if ((op === 'open' || op === 'deleteDatabase') && typeof name === 'string') {
                open(data);
            } else if (op === 'close') {
                connections.get(id)?.close();
                connections.delete(id);
            } else if (op === 'begin') {
                const db = connections.get(data.db);
                const tx = db.transaction(data.stores, data.mode, data.options);
                track(id, tx);
            } else {
                const state = transactions.get(id);
                if (!state) return;
                if (op === 'run') state.queue.push(data);
                if (op === 'ack' && state.waiting) {
                    state.waiting--;
                    if (data.failed) state.failed = false;
                }
                if (op === 'abort') {
                    state.aborting = true;
                    abort(state.tx);
                }
            }
        } catch (error) {
            send({id, type: op === 'begin' ? 'abort' : 'error', error: failure(error)});
        }
    };

    function dispose() {
        if (disposed) return;
        send({type: 'revoked'});
        disposed = true;
        port.close();
        for (const {tx} of transactions.values()) abort(tx);
        for (const db of connections.values()) db.close();
        transactions.clear();
        connections.clear();
    }
    return dispose;
}

// 注入不透明源沙箱。这里只保留同步 API 所需的结构和事件对象，数据操作一律交给宿主。
export function installPreviewIndexedDB(port) {
    // 部分浏览器访问不透明源的 indexedDB 属性就会抛出异常，键比较仍可使用原生范围。
    let factory;
    try { factory = self.indexedDB; } catch { /* 使用 IDBKeyRange 比较。 */ }
    const connections = new Map(), transactions = new Map(), requests = new Map();
    const send = message => port.postMessage(message);
    const exception = name => new DOMException(name, name);
    const decode = error => error && new DOMException(error.message, error.name);
    let nextId = 1, revoked = false;
    function checkAccess() {
        if (revoked) throw exception('InvalidStateError');
    }

    // 允许 onsuccess 和 await 请求之后的微任务继续使用事务，不依赖 setTimeout 的最小延迟。
    const turns = new MessageChannel();
    turns.port1.onmessage = ({data: {id, failed}}) => {
        const tx = transactions.get(id);
        if (tx) {
            tx._turns--;
            send({op: 'ack', id, failed});
        }
    };
    function activate(tx, failed = false) {
        tx._turns++;
        turns.port2.postMessage({id: tx._id, failed});
    }

    class Names extends Array {
        contains(name) { return this.includes(String(name)); }
        item(index) { return this[index] ?? null; }
        refresh(entries) { this.splice(0, this.length, ...entries.map(entry => entry.name).sort()); }
    }

    function handlers(target, ...types) {
        for (const type of types) {
            const key = Symbol(type);
            Object.defineProperty(target.prototype, 'on' + type, {
                configurable: true,
                get() { return this[key] || null; },
                set(fn) {
                    if (this[key]) this.removeEventListener(type, this[key]);
                    this[key] = typeof fn === 'function' ? fn : null;
                    if (this[key]) this.addEventListener(type, this[key]);
                },
            });
        }
    }

    // 代理对象之间没有 DOM 父子关系。转发冒泡事件时保留最初的 request 或 transaction。
    function emit(target, type, ...parents) {
        const event = new Event(type, {bubbles: true, cancelable: type === 'error'});
        Object.defineProperty(event, 'target', {value: target});
        for (const current of [target, ...parents]) {
            current.dispatchEvent(event);
            if (event.cancelBubble) break;
        }
        return event.defaultPrevented;
    }

    class IDBRequest extends EventTarget {
        constructor(source, transaction) {
            super();
            this._id = nextId++;
            this.source = source;
            this.transaction = transaction;
            this.readyState = 'pending';
        }
        get result() {
            if (this.readyState !== 'done') throw exception('InvalidStateError');
            return this._result;
        }
        get error() {
            if (this.readyState !== 'done') throw exception('InvalidStateError');
            return this._error || null;
        }
        _dispatch(type, result, error, version) {
            this.readyState = 'done';
            this._result = result;
            this._error = error;
            const tx = this.transaction;
            // EventTarget 不会把监听器的异常抛回 dispatchEvent，浏览器则要求此时回滚事务。
            let threw = false;
            const failed = () => { threw = true; };
            if (tx) self.addEventListener('error', failed);
            let prevented = false;
            if (error) prevented = emit(this, type, ...(tx ? [tx, tx.db] : []));
            else this.dispatchEvent(version ? new IDBVersionChangeEvent(type, version) : new Event(type));
            if (!tx) return;
            self.removeEventListener('error', failed);
            if (transactions.has(tx._id) && !tx._aborted && (threw || (error && !prevented))) {
                tx._abort(error || exception('AbortError'));
            }
        }
    }
    class IDBOpenDBRequest extends IDBRequest {}

    // 缺少内联键时只有自增表可以补键。合法性和排序仍由原生 IDBKeyRange / cmp 判断。
    function checkKey(store, args, cursor) {
        const {keyPath, autoIncrement} = store;
        if (!args.length) throw new TypeError('Missing value');
        if (keyPath === null) {
            if (args[1] !== undefined) IDBKeyRange.only(args[1]);
            else if (!autoIncrement && !cursor) throw exception('DataError');
            return;
        }
        if (args[1] !== undefined) throw exception('DataError');
        function read(path) {
            let value = args[0];
            for (const part of path ? path.split('.') : []) {
                if (value == null || !Object.prototype.hasOwnProperty.call(value, part)) {
                    if (!cursor && autoIncrement && value && typeof value === 'object') return;
                    throw exception('DataError');
                }
                value = value[part];
            }
            return IDBKeyRange.only(value).lower;
        }
        const key = Array.isArray(keyPath) ? keyPath.map(read) : read(keyPath);
        if (cursor && cmp(key, cursor.primaryKey)) throw exception('DataError');
    }

    class IDBTransaction extends EventTarget {
        constructor(db, stores, mode, options, id = nextId++) {
            super();
            this._id = id;
            this.db = db;
            this.mode = mode;
            this.durability = options?.durability || 'default';
            this.error = null;
            this.objectStoreNames = mode === 'versionchange' ? db.objectStoreNames : Names.from(stores).sort();
            // 每个事务按定义对象缓存表和索引，改名时仍返回已有实例。
            this._sources = new Map();
            this._turns = 0;
            transactions.set(id, this);
            activate(this);
        }
        objectStore(name) {
            name = String(name);
            if (this._closed) throw exception('InvalidStateError');
            if (!this.objectStoreNames.contains(name)) throw exception('NotFoundError');
            return this._source(this.db._schema, name, IDBObjectStore, this);
        }
        _source(entries, name, Source, owner) {
            const entry = entries.find(item => item.name === name);
            if (!entry) throw exception('NotFoundError');
            if (!this._sources.has(entry)) this._sources.set(entry, new Source(owner, entry));
            return this._sources.get(entry);
        }
        _check(write = false) {
            checkAccess();
            if (!this._turns || this._closed) throw exception('TransactionInactiveError');
            if (write && this.mode === 'readonly') throw exception('ReadOnlyError');
        }
        _run(method, args, target, cursor) {
            const write = method === 'update' || writes.includes(method);
            this._check(write);
            const store = target.objectStore || target;
            if (store._deleted || target._deleted) throw exception('InvalidStateError');
            if (['add', 'put', 'update'].includes(method)) checkKey(store, args, cursor);
            let range;
            if (!cursor && (!write || method === 'delete') && args[0] instanceof IDBKeyRange) {
                const {lower, upper, lowerOpen, upperOpen} = args[0];
                range = {lower, upper, lowerOpen, upperOpen};
                args[0] = undefined;
            } else if (!cursor && ['get', 'getKey', 'delete'].includes(method)) {
                if (!args.length) throw new TypeError('Missing key');
                IDBKeyRange.only(args[0]);
            }
            const moving = ['advance', 'continue', 'continuePrimaryKey'].includes(method);
            const request = moving ? cursor.request : new IDBRequest(cursor || target, this);
            send({op: 'run', id: this._id, method, args, store: store.name, index: target.objectStore && target.name,
                cursor: cursor?.request._id, request: request._id, range});
            request.readyState = 'pending';
            requests.set(request._id, request);
            return request;
        }
        _schemaChange(method, args, store, index) {
            if (this.mode !== 'versionchange') throw exception('InvalidStateError');
            this._check();
            send({op: 'run', id: this._id, method, args, store, index});
        }
        _abort(error) {
            this._closed = true;
            this._aborted = true;
            this.error = error;
            send({op: 'abort', id: this._id});
        }
        abort() {
            if (this._closed) throw exception('InvalidStateError');
            this._abort(null);
        }
        commit() {
            if (this._closed || !this._turns) throw exception('InvalidStateError');
            this._closed = true;
        }
    }

    class IDBDatabase extends EventTarget {
        constructor(id, name, version, stores) {
            super();
            this._id = id;
            this.name = name;
            this.version = version;
            this._schema = stores;
            this.objectStoreNames = new Names();
            this.objectStoreNames.refresh(stores);
            connections.set(id, this);
        }
        transaction(names, mode = 'readonly', options) {
            checkAccess();
            if (this._closed || transactions.has(this._id)) throw exception('InvalidStateError');
            const stores = [...new Set(typeof names === 'string' ? [names] : Array.from(names, String))];
            if (!stores.length) throw exception('InvalidAccessError');
            if (stores.some(name => !this.objectStoreNames.contains(name))) throw exception('NotFoundError');
            if (!['readonly', 'readwrite'].includes(mode)) throw new TypeError('Invalid transaction mode');
            const tx = new IDBTransaction(this, stores, mode, options);
            send({op: 'begin', id: tx._id, db: this._id, stores, mode, options});
            return tx;
        }
        createObjectStore(name, options = {}) {
            name = String(name);
            const tx = transactions.get(this._id);
            if (!tx) throw exception('InvalidStateError');
            if (this.objectStoreNames.contains(name)) throw exception('ConstraintError');
            const {keyPath = null, autoIncrement = false} = options;
            if (autoIncrement && (keyPath === '' || Array.isArray(keyPath))) throw exception('InvalidAccessError');
            tx._schemaChange('createObjectStore', [name, {keyPath, autoIncrement}]);
            this._schema.push({name, keyPath, autoIncrement, indexes: []});
            this.objectStoreNames.refresh(this._schema);
            return tx.objectStore(name);
        }
        deleteObjectStore(name) {
            name = String(name);
            const tx = transactions.get(this._id);
            if (!tx) throw exception('InvalidStateError');
            const store = tx.objectStore(name);
            tx._schemaChange('deleteObjectStore', [name]);
            store._remove();
        }
        close() {
            if (this._closed) return;
            this._closed = true;
            connections.delete(this._id);
            send({op: 'close', id: this._id});
        }
    }

    class QuerySource {
        constructor(entry) { this._entry = entry; }
        get name() { return this._entry.name; }
        get keyPath() { return this._entry.keyPath; }
        get _entries() { return this.objectStore ? this.objectStore._entry.indexes : this.transaction.db._schema; }
        get _names() { return this.objectStore ? this.objectStore.indexNames : this.transaction.db.objectStoreNames; }
        _remove() {
            this._deleted = true;
            this._entries.splice(this._entries.indexOf(this._entry), 1);
            this._names.refresh(this._entries);
        }
        set name(value) {
            const store = this.objectStore || this;
            value = String(value);
            if (this.name === value) return;
            if (this._names.contains(value)) throw exception('ConstraintError');
            store.transaction._schemaChange('rename', [value], store.name, this.objectStore && this.name);
            this._entry.name = value;
            this._names.refresh(this._entries);
        }
    }
    class IDBObjectStore extends QuerySource {
        constructor(tx, entry) {
            super(entry);
            this.transaction = tx;
            this.indexNames = new Names();
            this.indexNames.refresh(entry.indexes);
        }
        get autoIncrement() { return this._entry.autoIncrement; }
        index(name) {
            return this.transaction._source(this._entry.indexes, String(name), IDBIndex, this);
        }
        createIndex(name, keyPath, options = {}) {
            name = String(name);
            if (this.indexNames.contains(name)) throw exception('ConstraintError');
            const {unique = false, multiEntry = false} = options;
            if (multiEntry && Array.isArray(keyPath)) throw exception('InvalidAccessError');
            this.transaction._schemaChange('createIndex', [name, keyPath, {unique, multiEntry}], this.name);
            this._entry.indexes.push({name, keyPath, unique, multiEntry});
            this.indexNames.refresh(this._entry.indexes);
            return this.index(name);
        }
        deleteIndex(name) {
            name = String(name);
            const index = this.index(name);
            this.transaction._schemaChange('deleteIndex', [name], this.name);
            index._remove();
        }
    }
    class IDBIndex extends QuerySource {
        constructor(store, entry) {
            super(entry);
            this.objectStore = store;
        }
        get unique() { return this._entry.unique; }
        get multiEntry() { return this._entry.multiEntry; }
    }
    const writes = ['add', 'put', 'delete', 'clear'];
    const queries = ['get', 'getKey', 'getAll', 'getAllKeys', 'count', 'openCursor', 'openKeyCursor'];
    for (const method of [...queries, ...writes]) {
        const target = writes.includes(method) ? IDBObjectStore : QuerySource;
        target.prototype[method] = function (...args) {
            return (this.objectStore || this).transaction._run(method, args, this);
        };
    }

    class IDBCursor {
        constructor(request) {
            this.request = request;
            this.source = request.source;
        }
        _move(method, args) {
            if (this.request.readyState !== 'done' || this.request.result !== this) throw exception('InvalidStateError');
            if (!(this instanceof IDBCursorWithValue) && (method === 'update' || method === 'delete')) throw exception('InvalidStateError');
            if (method === 'advance' && !(args[0] >= 1)) throw new TypeError('Invalid cursor count');
            if (method === 'continuePrimaryKey' || (method === 'continue' && args[0] !== undefined)) {
                const primary = method === 'continuePrimaryKey';
                if (primary && (!(this.source instanceof IDBIndex) || this.direction.endsWith('unique'))) {
                    throw exception('InvalidAccessError');
                }
                const primaryOrder = primary ? cmp(args[1], this.primaryKey) : 0;
                const order = cmp(args[0], this.key) || primaryOrder;
                if (this.direction.startsWith('next') ? order <= 0 : order >= 0) throw exception('DataError');
            }
            return this.request.transaction._run(method, args, this.source, this);
        }
        advance(count) { this._move('advance', [count]); }
        continue(...args) { this._move('continue', args); }
        continuePrimaryKey(key, primaryKey) { this._move('continuePrimaryKey', [key, primaryKey]); }
        update(value) { return this._move('update', [value]); }
        delete() { return this._move('delete', []); }
    }
    class IDBCursorWithValue extends IDBCursor {}

    function open(op, name, version) {
        checkAccess();
        name = String(name);
        if (version !== undefined) {
            version = Math.trunc(version);
            if (!Number.isSafeInteger(version) || version <= 0) throw new TypeError('Invalid database version');
        }
        const request = new IDBOpenDBRequest(null, null);
        request._name = name;
        requests.set(request._id, request);
        send({op, id: request._id, name, version});
        return request;
    }
    class IDBFactory {
        open(name, version) { return open('open', name, version); }
        deleteDatabase(name) { return open('deleteDatabase', name); }
        databases() {
            return new Promise((resolve, reject) => {
                checkAccess();
                const id = nextId++;
                requests.set(id, {resolve, reject});
                send({op: 'databases', id});
            });
        }
        cmp(a, b) { return cmp(a, b); }
    }
    function cmp(a, b) {
        if (factory) return factory.cmp(a, b);
        if (IDBKeyRange.only(a).includes(b)) return 0;
        return IDBKeyRange.lowerBound(a).includes(b) ? -1 : 1;
    }

    function settle(id, value, error, cursor) {
        const pending = requests.get(id);
        if (!pending) return;
        requests.delete(id);
        if (pending.resolve) return error ? pending.reject(error) : pending.resolve(value);
        if (cursor) {
            const Cursor = 'value' in cursor ? IDBCursorWithValue : IDBCursor;
            pending._cursor ||= new Cursor(pending);
            value = Object.assign(pending._cursor, cursor);
        }
        pending._dispatch(error ? 'error' : 'success', value, error);
    }

    function finish(tx, type, error) {
        const {db, _id: id} = tx;
        tx._closed = true;
        transactions.delete(id);
        if (tx.mode === 'versionchange') {
            requests.get(id).transaction = null;
            if (type === 'abort') {
                db._closed = true;
                connections.delete(id);
            }
        }
        if (type === 'abort') {
            tx.error ||= error;
            for (const [key, item] of requests) {
                if (item.transaction === tx) settle(key, undefined, exception('AbortError'));
            }
            emit(tx, type, db);
        } else tx.dispatchEvent(new Event(type));
    }

    function close(db) {
        connections.delete(db._id);
        db._closed = true;
        db.dispatchEvent(new Event('close'));
    }

    // 清除存储后旧窗口可能继续运行，必须结算所有在途请求，不能让它们一直等待已关闭的端口。
    function revoke() {
        revoked = true;
        port.close();
        turns.port1.close();
        turns.port2.close();
        const error = exception('AbortError');
        for (const tx of transactions.values()) finish(tx, 'abort', error);
        for (const id of requests.keys()) settle(id, undefined, error);
        for (const db of connections.values()) close(db);
    }

    port.onmessage = ({data}) => {
        const {id, type, request, cursor, value, version, oldVersion, newVersion, stores} = data;
        if (type === 'revoked') return revoke();
        const error = decode(data.error);
        const db = connections.get(id);
        const tx = transactions.get(id);
        if (type === 'versionchange' || type === 'blocked') {
            const target = type === 'blocked' ? requests.get(id) : db;
            target?.dispatchEvent(new IDBVersionChangeEvent(type, {oldVersion, newVersion}));
        } else if (type === 'close') {
            if (db) close(db);
        } else if (type === 'upgradeneeded') {
            const pending = requests.get(id);
            const database = new IDBDatabase(id, pending._name, version, stores);
            pending.transaction = new IDBTransaction(database, [], 'versionchange', null, id);
            pending._dispatch(type, database, null, {oldVersion, newVersion: version});
        } else if (type === 'complete' || type === 'abort') {
            if (tx) finish(tx, type, error);
        } else if (request !== undefined) {
            if (!tx || tx._aborted) return;
            activate(tx, !!error);
            settle(request, value, error, cursor);
        } else {
            const result = stores ? new IDBDatabase(id, requests.get(id)._name, version, stores) : db || value;
            settle(id, result, error);
        }
    };

    handlers(IDBRequest, 'success', 'error');
    handlers(IDBOpenDBRequest, 'blocked', 'upgradeneeded');
    handlers(IDBDatabase, 'abort', 'error', 'close', 'versionchange');
    handlers(IDBTransaction, 'complete', 'error', 'abort');
    const api = {indexedDB: new IDBFactory(), IDBFactory, IDBDatabase, IDBTransaction, IDBObjectStore,
        IDBIndex, IDBRequest, IDBOpenDBRequest, IDBCursor, IDBCursorWithValue};
    for (const [key, value] of Object.entries(api)) {
        Object.defineProperty(self, key, {value, configurable: true, writable: true});
    }
}
