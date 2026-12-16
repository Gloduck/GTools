import {expect, test} from '@playwright/test';

const content = `<script>
    window.initial = [localStorage.getItem('level'), sessionStorage.getItem('tab')];
    function result(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }
    async function score(value) {
        const request = indexedDB.open('game', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('scores');
        const db = await result(request);
        const tx = db.transaction('scores', value === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('scores');
        const operation = value === undefined ? store.get('best') : store.put(value, 'best');
        db.close();
        return new Promise((resolve, reject) => {
            tx.oncomplete = () => resolve(operation.result);
            tx.onabort = () => reject(tx.error);
        });
    }
</script><h1>Game</h1>`;

async function setup(page, workspace = 'one', html = content) {
    await page.goto('/test/runtime-harness.html');
    await page.evaluate(async ({content, workspace}) => {
        const {createPreviewSession} = await import('/src/shared/preview/index.js');
        const {createPreviewStorage} = await import('/src/shared/preview/storage.js');
        window.storage = createPreviewStorage({workspace: () => ({id: workspace, name: 'Workspace'})});
        window.session = createPreviewSession({
            storage,
            readFile: () => ({mimeType: 'text/html', content}),
        });
        session.attachFrame(document.body.appendChild(document.createElement('iframe')));
        await session.open('game/index.html');
    }, {content: html, workspace});
    return page.frameLocator('iframe').locator('h1');
}

test('首次预览静态页面不创建持久化存储记录', async ({page}) => {
    const heading = await setup(page, 'one', '<h1>Static</h1>');
    await expect(heading).toHaveText('Static');
    expect(await page.evaluate(async () => [
        await storage.list(), Object.keys(localStorage).filter(key => key.startsWith('preview-storage:')),
    ])).toEqual([[], []]);
});

test('旧版库缺少目录记录时仍复用原库，打开后补全目录信息', async ({page}) => {
    const game = await setup(page);
    await page.evaluate(async () => {
        const request = indexedDB.open(session.getStorageConfig().prefix + 'db:game', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('scores').put(13, 'best');
        await new Promise((resolve, reject) => {
            request.onsuccess = () => { request.result.close(); resolve(); };
            request.onerror = () => reject(request.error);
        });
    });
    expect(await page.evaluate(() => storage.list())).toHaveLength(1);
    expect(await game.evaluate(() => score())).toBe(13);
    expect(await page.evaluate(() => storage.list())).toMatchObject([{workspaceName: 'Workspace', path: 'game'}]);
    expect(await game.evaluate(() => indexedDB.databases())).toEqual([{name: 'game', version: 1}]);
});

test('localStorage 写满后 IndexedDB 存档仍能跨窗口查找、读取和清除', async ({page, context}) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const game = await setup(page);
    const size = await page.evaluate(() => {
        // 逐步填满浏览器真实配额，连清除标记也无法写入。
        let size = 0;
        for (let step = 8 * 1024 * 1024; step; step >>= 1) {
            try {
                localStorage.setItem('pad', 'a'.repeat(size + step));
                size += step;
            } catch (error) {
                if (error.name !== 'QuotaExceededError') throw error;
            }
        }
        return size;
    });
    await game.evaluate(() => score(17));
    expect(await page.evaluate(() => localStorage.getItem(session.getStorageConfig().prefix))).toBeNull();
    const second = await context.newPage();
    const other = await setup(second, 'two');
    const entries = await second.evaluate(() => storage.list());
    expect(entries).toMatchObject([{workspaceName: 'Workspace', workspaceId: 'one', path: 'game', localBytes: 0}]);
    expect(entries[0].dbBytes).toBeGreaterThan(0);
    await page.evaluate(() => session.refresh());
    expect(await game.evaluate(() => score())).toBe(17);
    await game.evaluate(async () => {
        sessionStorage.tab = 'old';
        window.connection = await result(indexedDB.open('game'));
    });
    await other.evaluate(() => score(23));
    await second.evaluate(id => storage.clear([id]), entries[0].id);
    await expect.poll(() => game.evaluate(() => sessionStorage.tab)).toBeUndefined();
    expect(await game.evaluate(() => indexedDB.databases())).toEqual([]);
    expect(await other.evaluate(() => score())).toBe(23);
    expect(await second.evaluate(() => localStorage.pad.length)).toBe(size);
    expect(errors).toEqual([]);
});

test('页面自行 reload 后首段脚本读取最新快照，存储仍可读写', async ({page}) => {
    const game = await setup(page);
    await game.evaluate(async () => {
        await score(12);
        localStorage.level = '1';
        sessionStorage.tab = 'first';
        location.reload();
    });
    await expect.poll(() => game.evaluate(() => initial)).toEqual(['1', 'first']);
    expect(await game.evaluate(() => score())).toBe(12);
    await game.evaluate(async () => {
        localStorage.level = '2';
        sessionStorage.tab = 'second';
        await score(19);
    });
    await page.evaluate(() => session.refresh());
    expect(await game.evaluate(async () => [...initial, await score()])).toEqual(['2', 'second', 19]);
});

test('另一编辑器清除当前目录后自动重载，后续写入在两个编辑器中可见', async ({page, context}) => {
    const game = await setup(page);
    await game.evaluate(async () => {
        localStorage.level = 'before';
        await score(11);
    });
    const second = await context.newPage();
    const other = await setup(second);
    expect(await other.evaluate(() => initial[0])).toBe('before');
    await other.evaluate(() => { sessionStorage.tab = 'other'; });
    await page.evaluate(async () => {
        const [entry] = await storage.list();
        await storage.clear([entry.id]);
    });
    await expect.poll(() => other.evaluate(() => initial)).toEqual([null, null]);
    expect(await other.evaluate(() => indexedDB.databases())).toEqual([]);
    await other.evaluate(async () => {
        localStorage.level = 'after';
        await score(22);
    });
    await expect.poll(() => game.evaluate(() => localStorage.level)).toBe('after');
    expect(await game.evaluate(() => score())).toBe(22);
});

test('同目录共享持久数据，刷新保留会话，重置、目录和工作区隔离', async ({page}) => {
    const game = await setup(page);
    expect(await game.evaluate(() => {
        localStorage.level = 7;
        sessionStorage.setItem('tab', 'main');
        localStorage.setItem('old', 'a');
        localStorage.removeItem('old');
        return [localStorage.length, localStorage.key(0), localStorage.getItem('level'), sessionStorage.tab];
    })).toEqual([1, 'level', '7', 'main']);
    await game.evaluate(() => score(42));
    await page.evaluate(() => session.refresh());
    expect(await game.evaluate(() => initial)).toEqual(['7', 'main']);
    await page.evaluate(() => session.open('game/other.html'));
    expect(await game.evaluate(async () => [...initial, await score()])).toEqual(['7', 'main', 42]);
    await page.evaluate(() => session.open('game/sub/index.html'));
    expect(await game.evaluate(async () => [...initial, await indexedDB.databases()])).toEqual([null, null, []]);
    await game.evaluate(() => { localStorage.level = 'sub'; });
    await page.evaluate(async () => { session.reset(); await session.open('game/index.html'); });
    expect(await game.evaluate(() => initial)).toEqual(['7', null]);
    await game.evaluate(() => { sessionStorage.tab = 'temporary'; });
    await setup(page, 'two');
    expect(await game.evaluate(async () => [...initial, await indexedDB.databases()])).toEqual([null, null, []]);
    await setup(page);
    expect(await game.evaluate(async () => [...initial, await score()])).toEqual(['7', null, 42]);
    const spaces = await page.evaluate(() => storage.list());
    const main = spaces.find(item => item.path === 'game');
    expect(main.workspaceName).toBe('Workspace');
    expect(main.localBytes).toBeGreaterThan(0);
    expect(main.dbBytes).toBeGreaterThan(0);
    // 清理非活动目录不能重载正在操作的页面。
    await game.evaluate(() => { window.unsaved = 'draft'; });
    await page.evaluate(id => storage.clear([id]), spaces.find(item => item.path === 'game/sub').id);
    expect(await game.evaluate(() => [window.unsaved, localStorage.level])).toEqual(['draft', '7']);
    expect(await page.evaluate(async () => (await storage.list()).map(item => item.id))).toEqual([main.id]);
});

test('宿主原生 API 可直接读写预览记录，刷新会读取宿主最新数据', async ({page}) => {
    const game = await setup(page);
    await game.evaluate(async () => {
        localStorage.level = 'first';
        sessionStorage.tab = 'main';
        await score(17);
    });
    const saved = await page.evaluate(async () => {
        const {prefix, sessionPrefix} = session.getStorageConfig();
        const {name} = (await indexedDB.databases()).find(db => db.name.startsWith(prefix) && db.name.endsWith(':db:game'));
        const request = indexedDB.open(name);
        const db = await new Promise((resolve, reject) => {
            request.onupgradeneeded = () => request.transaction.abort();
            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve(request.result);
        });
        const tx = db.transaction('scores', 'readwrite');
        const store = tx.objectStore('scores');
        const previous = store.get('best');
        store.put(38, 'best');
        db.close();
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
        });
        const data = [previous.result, localStorage.getItem(prefix + 'local:level'), sessionStorage.getItem(sessionPrefix + 'tab')];
        localStorage.setItem(prefix + 'local:level', '</script><script>window.leaked=true</script>$&');
        await session.refresh();
        return data;
    });
    expect(saved).toEqual([17, 'first', 'main']);
    expect(await game.evaluate(async () => [await score(), ...initial, !!window.leaked]))
        .toEqual([38, '</script><script>window.leaked=true</script>$&', 'main', false]);
});

test('沙箱内同名数据库和 Web Storage 不可读写编辑器数据', async ({page}) => {
    const game = await setup(page);
    await page.evaluate(async () => {
        localStorage.level = sessionStorage.tab = 'private';
        const {EditorDatabase} = await import('/src/shared/editor-database.js');
        const editor = new EditorDatabase();
        await editor.updateAiSession('private', {id: 'private'});
        await editor.close();
    });
    expect(await page.locator('iframe').getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(await page.evaluate(() => document.querySelector('iframe').contentDocument)).toBeNull();
    await page.evaluate(() => session.refresh());
    expect(await game.evaluate(async () => {
        const before = [...initial, await indexedDB.databases()];
        localStorage.clear();
        sessionStorage.clear();
        const db = await result(indexedDB.open('browser-code-editor'));
        const stores = Array.from(db.objectStoreNames);
        db.close();
        await result(indexedDB.deleteDatabase('browser-code-editor'));
        return [...before, stores];
    })).toEqual([null, null, [], []]);
    expect(await page.evaluate(async () => {
        const {EditorDatabase} = await import('/src/shared/editor-database.js');
        return [localStorage.level, sessionStorage.tab, await new EditorDatabase().listAiSessions()];
    })).toEqual(['private', 'private', [{id: 'private'}]]);
});

test('IndexedDB 升级建表、回调内追加写入、索引游标、事务回滚和删库', async ({page}) => {
    const game = await setup(page);
    expect(await game.evaluate(async () => {
        const open = indexedDB.open('cards', 1);
        open.onupgradeneeded = event => {
            const store = event.target.result.createObjectStore('items', {keyPath: 'id', autoIncrement: true});
            store.createIndex('rank', 'rank');
            store.add({rank: 2});
        };
        const db = await result(open);
        const tx = db.transaction('items', 'readwrite');
        const store = tx.objectStore('items');
        store.get(1).onsuccess = event => store.add({rank: event.target.result.rank - 1});
        await new Promise((resolve, reject) => {
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
        });
        const rollback = db.transaction('items', 'readwrite');
        rollback.objectStore('items').clear().onsuccess = () => rollback.abort();
        await new Promise(resolve => { rollback.onabort = resolve; });
        db.close();
        const upgrade = indexedDB.open('cards', 2);
        let previous;
        upgrade.onupgradeneeded = event => {
            previous = event.oldVersion;
            upgrade.result.createObjectStore('extra');
        };
        const updated = await result(upgrade);
        const index = updated.transaction('items').objectStore('items').index('rank');
        const cursor = index.openCursor(IDBKeyRange.bound(1, 2));
        const ids = [];
        await new Promise((resolve, reject) => {
            cursor.onerror = () => reject(cursor.error);
            cursor.onsuccess = () => {
                if (!cursor.result) return resolve();
                ids.push(cursor.result.value.id);
                cursor.result.continue();
            };
        });
        updated.close();
        await result(indexedDB.deleteDatabase('cards'));
        return [previous, updated.version, ids, await indexedDB.databases()];
    })).toEqual([1, 2, [2, 1], []]);
});

test('IndexedDB 缺失内联键同步抛错，重复键中止事务并取消剩余请求', async ({page}) => {
    const game = await setup(page);
    expect(await game.evaluate(async () => {
        const open = indexedDB.open('notes');
        open.onupgradeneeded = () => open.result.createObjectStore('items', {keyPath: 'id'});
        const db = await result(open);
        const tx = db.transaction('items', 'readwrite');
        const store = tx.objectStore('items');
        const events = [];
        db.onabort = event => events.push(event.target === tx);
        try { store.put({}); } catch (error) { events.push(error.name); }
        store.add({id: 1}).onsuccess = () => events.push('saved');
        store.add({id: 1}).onerror = event => events.push(event.target.error.name);
        store.add({id: 2}).onerror = event => events.push(event.target.error.name);
        await new Promise(resolve => { tx.onabort = tx.oncomplete = resolve; });
        const count = await result(db.transaction('items').objectStore('items').count());
        db.close();
        return [...events, tx.error?.name, count];
    })).toEqual(['DataError', 'saved', 'ConstraintError', 'AbortError', true, 'ConstraintError', 0]);
});

test('独立窗口共享持久数据，保留独立会话，清除后旧窗口无法回写', async ({page}) => {
    const game = await setup(page);
    await game.evaluate(() => { localStorage.level = '3'; sessionStorage.tab = 'main'; });
    await game.evaluate(() => score(10));
    await page.evaluate(async () => {
        const {createPreviewWindow} = await import('/src/shared/preview/window.js');
        const link = document.body.appendChild(document.createElement('a'));
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Open';
        window.previewWindow = createPreviewWindow(session, {onUrlChanged: url => { link.href = url; }});
    });
    const opened = page.waitForEvent('popup');
    await page.getByRole('link', {name: 'Open'}).click();
    const popup = await opened;
    const other = popup.frameLocator('iframe').locator('h1');
    expect(await other.evaluate(async () => [...initial, await score()])).toEqual(['3', null, 10]);
    await other.evaluate(() => { localStorage.level = '4'; sessionStorage.tab = 'popup'; });
    await other.evaluate(() => score(20));
    await expect.poll(() => game.evaluate(() => [localStorage.level, sessionStorage.tab])).toEqual(['4', 'main']);
    expect(await game.evaluate(() => score())).toBe(20);
    await game.evaluate(() => { localStorage.level = '5'; });
    await expect.poll(() => other.evaluate(() => [localStorage.level, sessionStorage.tab])).toEqual(['5', 'popup']);

    await page.evaluate(async () => { session.reset(); await session.open('game/index.html'); });
    await expect.poll(() => other.evaluate(() => initial)).toEqual(['5', null]);

    await page.evaluate(async () => {
        previewWindow.dispose();
        const entry = (await storage.list()).find(item => item.path === 'game');
        await storage.clear([entry.id]);
    });
    await expect.poll(() => game.evaluate(() => initial[0])).toBeNull();
    await expect.poll(() => other.evaluate(() => {
        try { localStorage.level = 'stale'; } catch (error) { return error.name; }
    })).toMatch(/^(InvalidStateError|SecurityError)$/);
    await page.evaluate(() => session.refresh());
    expect(await game.evaluate(async () => [initial[0], await indexedDB.databases()])).toEqual([null, []]);
});

test('编辑器预览存储面板清除选中目录并刷新当前文档', async ({page}) => {
    await page.addInitScript(() => {
        if (window === window.top) localStorage.setItem('ui-locale', 'en-US');
    });
    await page.goto('/codeEditor');
    await expect(page.locator('.monaco-host:not(.diff-host) .monaco-editor')).toBeAttached({timeout: 15000});
    await page.evaluate(async content => {
        Object.defineProperty(navigator.storage, 'persisted', {configurable: true, value: async () => true});
        const root = await navigator.storage.getDirectory();
        const file = await root.getFileHandle('game.html', {create: true});
        const writable = await file.createWritable();
        await writable.write(content);
        await writable.close();
    }, content);
    await page.getByRole('button', {name: 'Open Browser Folder', exact: true}).click();
    await page.locator('.file-tree').getByTitle('game.html', {exact: true}).click();
    await page.getByRole('button', {name: 'Preview', exact: true}).click();
    const game = page.frameLocator('.preview-frame').locator('h1');
    await game.evaluate(() => { localStorage.level = '9'; });
    await game.evaluate(() => score(99));
    await page.getByRole('button', {name: 'Refresh Preview', exact: true}).click();
    await expect.poll(() => game.evaluate(() => initial[0])).toBe('9');
    // 同名本地工作区与 OPFS 必须能区分。另一个连接暂时占用当前数据库。
    await page.evaluate(async () => {
        const {createPreviewStorage} = await import('/src/shared/preview/storage.js');
        const other = createPreviewStorage({workspace: () => ({name: 'OPFS', id: 'local:7'})});
        const {prefix, record} = await other.prepare('index.html');
        localStorage.setItem(prefix, JSON.stringify(record));
        localStorage.setItem(prefix + 'local:level', 'keep');
        const db = (await indexedDB.databases()).find(item => item.name.endsWith(':db:game'));
        const request = indexedDB.open(db.name);
        window.blockingConnection = await new Promise(resolve => { request.onsuccess = () => resolve(request.result); });
    });
    await page.locator('.preview-storage-button').click();
    const dialog = page.locator('.preview-storage-dialog');
    await expect(dialog.getByRole('checkbox', {name: 'OPFS [local:7]'})).toBeVisible();
    await dialog.getByRole('checkbox', {name: 'OPFS [opfs]'}).check();
    await dialog.locator('.preview-storage-clear').click();
    await expect(page.locator('form.editor-dialog .editor-dialog-message')).toContainText('OPFS [opfs]');
    await page.locator('form.editor-dialog[aria-labelledby=editor-dialog-title] button.primary').click();
    await expect(dialog.getByRole('status')).toContainText('Waiting for another window');
    await expect(dialog.locator('.preview-storage-clear')).toBeDisabled();
    await page.evaluate(() => blockingConnection.close());
    await expect.poll(() => game.evaluate(() => initial[0])).toBeNull();
    await expect(dialog.locator('.preview-storage-row')).toHaveCount(1);
    await expect(dialog.getByRole('checkbox', {name: 'OPFS', exact: true})).toBeVisible();
    expect(await game.evaluate(() => indexedDB.databases())).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem('ui-locale'))).toBe('en-US');
});
