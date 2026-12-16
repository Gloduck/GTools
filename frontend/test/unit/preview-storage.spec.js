import {expect, test} from '@playwright/test';
import {mockSandbox} from './preview-relay.js';

test.beforeEach(async ({page}) => mockSandbox(page));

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

test.beforeEach(async ({page}) => {
    await page.context().route('**/storage-probe.html', route =>
        route.fulfill({contentType: 'text/html', body: '<!doctype html><body id="storage"></body>'}));
});

async function setup(page, provider = 'google') {
    await page.goto('/test/runtime-harness.html');
    await page.evaluate(async ({content, provider}) => {
        const {createPreviewSession} = await import('/src/shared/preview/index.js');
        window.session = createPreviewSession({
            sandbox: {provider},
            readFile: () => ({mimeType: 'text/html', content}),
        });
        const frame = document.body.appendChild(document.createElement('iframe'));
        frame.id = 'game';
        session.attachFrame(frame);
        await session.open('game/index.html');
    }, {content, provider});
    return page.frameLocator('#game').locator('h1');
}

// 退出后在原来的沙箱来源检查存储。探测页不运行项目代码，不创建数据库。
async function storageProbe(page) {
    await page.evaluate(() => {
        const probe = document.createElement('iframe');
        probe.id = 'probe';
        probe.src = new URL('/storage-probe.html', document.querySelector('#game, .preview-frame').src).href;
        document.body.append(probe);
    });
    return () => page.frameLocator('#probe').locator('#storage').evaluate(async () => [
        localStorage.getItem('level'), sessionStorage.getItem('tab'), (await indexedDB.databases()).map(db => db.name),
    ]);
}

for (const [provider, exit] of [['codesandbox', 'reset'], ['codesandbox', 'dispose'], ['google', 'reset']]) {
    test(`${provider} 刷新保留原生数据，${exit} 后清理当前来源数据`, async ({page}) => {
        const game = await setup(page, provider);
        await game.evaluate(async () => {
            localStorage.level = '7';
            sessionStorage.tab = 'main';
            await score(42);
        });
        await page.evaluate(() => session.refresh());
        expect(await game.evaluate(async () => [...initial, await score()])).toEqual(['7', 'main', 42]);
        // 项目保留打开的连接，退出必须卸载项目才能完成删库。
        await game.evaluate(async () => { window.db = await result(indexedDB.open('game')); });
        const inspect = await storageProbe(page);
        const saved = ['7', 'main', ['game']];
        expect(await inspect()).toEqual(saved);
        await page.evaluate(exit => session[exit](), exit);
        await expect(page.locator('iframe:not(#game):not(#probe)')).toHaveCount(0);
        expect(await inspect()).toEqual([null, null, []]);
    });
}

test('退出后立即重开同一来源，旧会话清理先于新页面加载', async ({page}) => {
    const game = await setup(page);
    await game.evaluate(async () => {
        localStorage.level = 'old';
        await score(1);
    });
    await page.evaluate(() => {
        session.reset();
        return session.open('game/next.html');
    });
    expect(await game.evaluate(async () => [...initial, await indexedDB.databases()])).toEqual([null, null, []]);
    await game.evaluate(() => score(2));
    expect(await game.evaluate(() => score())).toBe(2);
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
    expect(await page.locator('#game').getAttribute('sandbox')).toContain('allow-same-origin');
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

test('独立窗口共享持久数据，保留独立会话，刷新保持沙箱来源', async ({page}) => {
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

    await page.evaluate(() => session.refresh());
    await expect.poll(() => other.evaluate(() => initial)).toEqual(['5', 'popup']);
    await popup.close();
});

async function openEditorPreview(page) {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'onLine', {value: false});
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
    const selector = page.locator('.preview-provider');
    await expect(page.locator('.preview-storage-button')).toHaveCount(0);
    await selector.selectOption('codesandbox');
    const game = page.frameLocator('.preview-frame').locator('h1');
    await expect(page.locator('.preview-frame')).toHaveAttribute('src', /codesandbox\.io\/game.html/);
    await expect(game).toHaveText('Game');
    await expect(page.locator('.preview-storage-button')).toHaveCount(0);
    await game.evaluate(async () => {
        localStorage.level = '7';
        sessionStorage.tab = 'main';
        await score(42);
    });
    return storageProbe(page);
}

test('编辑器无本地模式和清理按钮，切换到 Google 会清空原来的独占存储', async ({page}) => {
    const inspect = await openEditorPreview(page);
    await expect(page.locator('.preview-provider option[value="local"]')).toHaveCount(0);
    await page.locator('.preview-provider').selectOption('google');
    await expect.poll(inspect).toEqual([null, null, []]);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('ui-locale'))).toBe('en-US');
    await expect(page.locator('.preview-frame')).toHaveAttribute('src', /playground-projects\/[^/]+\/game\.html$/);
    await expect(page.frameLocator('.preview-frame').locator('h1')).toHaveText('Game');
});

test('关闭内嵌预览后独立窗口仍可使用存档，最后一个窗口关闭时清理', async ({page}) => {
    const inspect = await openEditorPreview(page);
    const opened = page.waitForEvent('popup');
    await page.locator('.preview-external-link').click();
    const popup = await opened;
    const game = popup.frameLocator('iframe').locator('h1');
    await expect(game).toHaveText('Game');
    await page.locator('.preview-header').getByRole('button', {name: 'Close', exact: true}).click();
    await expect(page.locator('.preview-frame')).toHaveCount(0);
    expect(await game.evaluate(() => score())).toBe(42);
    expect(await inspect()).toEqual(['7', 'main', ['game']]);
    await popup.close();
    await expect.poll(inspect).toEqual([null, null, []]);
});
