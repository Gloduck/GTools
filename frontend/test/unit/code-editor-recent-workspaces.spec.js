import {expect, test} from '@playwright/test';

test('历史目录跨刷新复用句柄，区分同名目录，移除记录时保留当前工作区和磁盘文件', async ({page}) => {
    await page.addInitScript(() => {
        window.showDirectoryPicker = async () => {
            const root = await navigator.storage.getDirectory();
            const parent = await root.getDirectoryHandle(window.testParent, {create: true});
            const folder = await parent.getDirectoryHandle('shared', {create: true});
            await folder.getFileHandle(window.testParent + '.txt', {create: true});
            return folder;
        };
    });
    await page.goto('/codeEditor');
    const panel = page.locator('.panel-actions');
    const history = panel.getByRole('button', {name: '最近打开的文件夹'});
    const rows = page.locator('.recent-folder-row');
    const file = name => page.locator('.file-tree').getByTitle(name + '.txt', {exact: true});
    for (const parent of ['first', 'second', 'first']) {
        await page.evaluate(name => { window.testParent = name; }, parent);
        await panel.getByRole('button', {name: '打开文件夹', exact: true}).click();
        await expect(file(parent)).toBeVisible();
        await history.click();
        await expect(rows.first()).toBeVisible();
        await history.click();
    }

    await page.reload();
    await history.click();
    await expect(rows).toHaveCount(2);
    await rows.nth(1).getByRole('button', {name: 'shared', exact: true}).click();
    await expect(file('second')).toBeVisible();
    await history.click();
    await rows.first().getByRole('button', {name: '从历史记录中移除“shared”'}).click();
    await expect(rows).toHaveCount(1);
    await expect(file('second')).toBeVisible();
    expect(await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const parent = await root.getDirectoryHandle('second');
        const folder = await parent.getDirectoryHandle('shared');
        return (await folder.getFileHandle('second.txt')).kind;
    })).toBe('file');
    await page.reload();
    const empty = page.locator('.empty-state');
    await empty.getByRole('button', {name: '最近打开的文件夹'}).click();
    await expect(page.locator('.recent-folder-row')).toHaveCount(1);
    await page.locator('#recent-folder-menu').getByRole('button', {name: 'shared', exact: true}).click();
    await expect(file('first')).toBeVisible();
});

test('升级会话数据库保留旧记录，取消历史目录授权后保留当前目录', async ({page}) => {
    await page.goto('/test/runtime-harness.html');
    await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        await root.getDirectoryHandle('target', {create: true});
        await new Promise((resolve, reject) => {
            const request = indexedDB.open('browser-code-editor', 1);
            request.onupgradeneeded = () => {
                const sessions = request.result.createObjectStore('aiSessions', {keyPath: 'id'});
                sessions.createIndex('updatedAt', 'updatedAt');
                sessions.put({id: 'saved', title: 'existing session', messages: [], updatedAt: 1});
            };
            request.onsuccess = () => { request.result.close(); resolve(); };
            request.onerror = () => reject(request.error);
        });
    });
    await page.addInitScript(() => {
        window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(window.testDirName || 'target', {create: true});
    });
    await page.goto('/codeEditor');
    const panel = page.locator('.panel-actions');
    await panel.getByRole('button', {name: '打开文件夹', exact: true}).click();
    await expect(page.locator('.panel-workspace-name')).toHaveText('target');
    await panel.getByRole('button', {name: '最近打开的文件夹'}).click();
    await expect(page.locator('#recent-folder-menu').getByRole('button', {name: 'target', exact: true})).toBeVisible();
    await page.reload();
    await page.evaluate(() => { window.testDirName = 'current'; });
    await panel.getByRole('button', {name: '打开文件夹', exact: true}).click();
    await expect(page.locator('.panel-workspace-name')).toHaveText('current');
    await page.evaluate(() => {
        window.originalPermissionMethod = FileSystemHandle.prototype.requestPermission;
        FileSystemHandle.prototype.requestPermission = async () => 'denied';
    });
    await panel.getByRole('button', {name: '最近打开的文件夹'}).click();
    await page.locator('#recent-folder-menu').getByRole('button', {name: 'target', exact: true}).click();
    await expect(page.getByRole('dialog')).toContainText('无法打开历史目录');
    await expect(page.locator('.panel-workspace-name')).toHaveText('current');
    await page.getByRole('dialog').getByRole('button', {name: '确定', exact: true}).click();
    await page.evaluate(async () => {
        FileSystemHandle.prototype.requestPermission = window.originalPermissionMethod;
        await (await navigator.storage.getDirectory()).removeEntry('target');
    });
    await panel.getByRole('button', {name: '最近打开的文件夹'}).click();
    await page.locator('#recent-folder-menu').getByRole('button', {name: 'target', exact: true}).click();
    await expect(page.getByRole('dialog')).toContainText('无法打开历史目录');
    await expect(page.locator('.panel-workspace-name')).toHaveText('current');
    const record = await page.evaluate(async () => {
        const {EditorDatabase} = await import('/src/shared/editor-database.js');
        const store = new EditorDatabase();
        const sessions = await store.listAiSessions();
        await store.close();
        return sessions.find(session => session.id === 'saved');
    });
    expect(record?.title).toBe('existing session');
});

test('重开当前目录保留编辑，取消切换也保留未保存文件', async ({page}) => {
    await page.addInitScript(() => {
        window.showDirectoryPicker = async () => {
            const root = await navigator.storage.getDirectory();
            const folder = await root.getDirectoryHandle(window.testDirName, {create: true});
            await folder.getFileHandle('draft.txt', {create: true});
            return folder;
        };
    });
    await page.goto('/codeEditor');
    await expect(page.locator('.monaco-host .monaco-editor').first()).toBeAttached();
    const panel = page.locator('.panel-actions');
    const history = panel.getByRole('button', {name: '最近打开的文件夹'});
    const menu = page.locator('#recent-folder-menu');
    for (const name of ['other', 'active']) {
        await page.evaluate(value => { window.testDirName = value; }, name);
        await panel.getByRole('button', {name: '打开文件夹', exact: true}).click();
        await expect(page.locator('.panel-workspace-name')).toHaveText(name);
        await history.click();
        await expect(menu.getByRole('button', {name, exact: true})).toBeVisible();
        await page.keyboard.press('Escape');
    }
    await page.locator('.file-tree').getByTitle('draft.txt', {exact: true}).click();
    const editor = page.locator('.monaco-host .monaco-editor').first();
    await editor.getByRole('textbox', {name: 'Editor content', exact: true}).press('Control+A');
    await page.keyboard.insertText('unsaved');
    await history.click();
    await menu.getByRole('button', {name: 'active', exact: true}).click();
    await expect(editor).toContainText('unsaved');
    await history.click();
    await menu.getByRole('button', {name: 'other', exact: true}).click();
    const confirm = page.getByRole('dialog');
    await expect(confirm).toContainText('未保存');
    await confirm.getByRole('button', {name: '取消', exact: true}).click();
    await expect(page.locator('.panel-workspace-name')).toHaveText('active');
    await expect(editor).toContainText('unsaved');
});
