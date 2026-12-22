import {createServer} from 'node:http';
import {chromium, expect, test} from '@playwright/test';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {unzipSync} from 'fflate';

test('普通网页不注册宿主工具', async ({page}) => {
    await page.goto('/test/runtime-harness.html');
    expect(await page.evaluate(async () => (await import('/src/shared/browser/index.js')).browserDefinitions())).toEqual([]);
});

test('凭据参数错误时不执行网页操作，空数组仍按普通文本填写', async ({page}) => {
    await page.goto('/test/runtime-harness.html');
    const {errors, operations} = await page.evaluate(async () => {
        const {runBrowserTool} = await import('/src/shared/browser/index.js');
        const {AiCredentialStore} = await import('/src/shared/ai-credential-store.js');
        const operations = [];
        const call = async (action, params) => {
            if (action === 'state') return {url: 'https://example.test/', revision: 1};
            operations.push([action, params.script?.includes('${FIELD}')]);
            return {value: true};
        };
        const options = {call, credentialStore: new AiCredentialStore()};
        const run = (name, args) => runBrowserTool(name, {tab_id: 'sample', ...args}, null, [], options);
        const field = {ref: 'r1', text: '${FIELD}'};
        const errors = await Promise.all([
            run('browser_fill', {...field, credentials: {}}),
            run('browser_evaluate', {code: 'true', credentials: 2}),
            run('browser_cookies', {action: 'set', name: 'theme', value: '${FIELD}', credentials: ['FIELD']}),
        ].map(task => task.then(() => null, error => error.message)));
        await run('browser_fill', {...field, credentials: []});
        return {errors, operations};
    });
    expect(errors).toEqual([expect.stringMatching(/array/i), expect.stringMatching(/array/i), expect.stringMatching(/import/i)]);
    expect(operations).toEqual([['evaluate', true]]);
});

test('取消截图后丢弃迟到的图片', async ({page}) => {
    await page.goto('/test/runtime-harness.html');
    const result = await page.evaluate(async () => {
        const {runBrowserTool} = await import('/src/shared/browser/index.js');
        const controller = new AbortController();
        const images = [];
        const call = async action => {
            if (action === 'state') return {url: location.href, revision: '1'};
            if (action === 'evaluate') return {width: 1, height: 1};
            if (action !== 'screenshot') throw Error(action);
            controller.abort();
            return {width: 1, height: 1, data: 'late'};
        };
        const error = await runBrowserTool('browser_screenshot', {tab_id: '1'}, controller.signal, images, {call})
            .catch(error => error.name);
        return {error, images};
    });
    expect(result).toEqual({error: 'AbortError', images: []});
});

async function launchExtension(request, directory, toolbar = false, locale = 'zh-CN') {
    const files = unzipSync(await (await request.get('/browser-extension/browser-extension.zip')).body());
    for (const [name, data] of Object.entries(files)) {
        const file = join(directory, name);
        await mkdir(dirname(file), {recursive: true});
        await writeFile(file, data);
    }
    const manifest = JSON.parse(await readFile(join(directory, 'manifest.json')));
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.permissions).toContain('tabs');
    if (toolbar) {
        // 无头测试没有工具栏点击，给测试副本只授予本地示例站点的注入权限。
        manifest.host_permissions = ['http://127.0.0.1/*'];
        await writeFile(join(directory, 'manifest.json'), JSON.stringify(manifest));
    }
    return chromium.launchPersistentContext('', {
        channel: 'chromium', locale, env: {...process.env, LANGUAGE: locale.replace('-', '_')},
        args: ['--lang=' + locale, '--disable-extensions-except=' + directory, '--load-extension=' + directory],
    });
}

for (const [locale, title, connect, allow, denied] of [
    ['zh-CN', 'GTools 浏览器助手', '连接当前编辑器', '允许并记住', '已拒绝连接'],
    ['zh-TW', 'GTools 瀏覽器助手', '連接目前的編輯器', '允許並記住', '已拒絕連接'],
    ['en-US', 'GTools Browser Assistant', 'Connect current editor', 'Allow and remember', 'Connection denied.'],
    ['fr-FR', 'GTools Browser Assistant', 'Connect current editor', 'Allow and remember', 'Connection denied.'],
]) {
    test('扩展按浏览器语言显示名称、弹窗和授权结果 ' + locale, async ({request, baseURL}) => {
        const directory = await mkdtemp(join(tmpdir(), 'gtools-extension-'));
        let context;
        try {
            context = await launchExtension(request, directory, false, locale);
            const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
            expect(await worker.evaluate(() => chrome.runtime.getManifest().name)).toBe(title);
            const popup = await context.newPage();
            await popup.goto(worker.url().replace('worker.js', 'popup.html'));
            await expect(popup).toHaveTitle(title);
            await expect(popup.locator('#name')).toHaveText(title === 'GTools Browser Assistant' ? 'GTools Assistant' : title);
            await expect(popup.getByRole('button', {name: connect})).toBeVisible();
            const editor = context.pages()[0];
            await editor.goto(baseURL + '/test/runtime-harness.html');
            const approval = context.waitForEvent('page');
            const result = editor.evaluate(async () => {
                const {connectExtension} = await import('/src/shared/browser/connection.js');
                return connectExtension(true).catch(error => error.message);
            });
            const dialog = await approval;
            await expect(dialog.getByRole('button', {name: allow})).toBeVisible();
            await dialog.locator('.secondary').click();
            expect(await result).toBe(denied);
        } finally {
            await context?.close();
            await rm(directory, {recursive: true, force: true});
        }
    });
}

// 模拟 MV3 扩展空闲时浏览器回收后台进程。
async function stopExtensionWorker(editor, scriptURL) {
    const cdp = await editor.context().newCDPSession(editor);
    let versionId;
    cdp.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
        versionId = versions.find(v => v.scriptURL === scriptURL && v.runningStatus === 'running')?.versionId;
    });
    await cdp.send('ServiceWorker.enable');
    await expect.poll(() => versionId).toBeTruthy();
    await cdp.send('ServiceWorker.stopWorker', {versionId});
    await cdp.detach();
}

test('扩展记住编辑器地址，其他标签不能接管，撤销时释放网页', async ({request, baseURL}) => {
    const directory = await mkdtemp(join(tmpdir(), 'gtools-extension-'));
    let context;
    try {
        context = await launchExtension(request, directory);
        const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
        const popupUrl = worker.url().replace('worker.js', 'popup.html');
        const editor = context.pages()[0];
        const url = baseURL + '/test/runtime-harness.html';
        const otherOrigin = url.replace('127.0.0.1', 'localhost');
        const connect = (page, interactive = false) => page.evaluate(async interactive => {
            const {connectExtension} = await import('/src/shared/browser/connection.js');
            await connectExtension(interactive);
            return typeof window.gtoolsBrowser === 'function';
        }, interactive);
        async function respond(button) {
            const approval = await context.waitForEvent('page');
            await approval.waitForURL(popupUrl + '?approval=*');
            await expect(approval.getByText(url, {exact: true})).toBeVisible();
            if (button === '允许并记住') await stopExtensionWorker(editor, worker.url());
            if (button) await approval.getByRole('button', {name: button}).click();
            else await approval.close();
        }
        const requestApproval = button => Promise.all([respond(button), connect(editor, true)]);

        await editor.goto(url);
        const other = await context.newPage();
        await other.goto(url);
        expect(await connect(editor)).toBe(false);
        expect(context.pages()).toHaveLength(2);
        // 直接关闭授权窗口也应结束连接申请，允许再次发起。
        await expect(requestApproval()).rejects.toThrow(/已取消连接/);
        await expect(requestApproval('拒绝')).rejects.toThrow(/已拒绝连接/);
        expect(await connect(editor)).toBe(false);
        await other.bringToFront();
        await requestApproval('允许并记住');
        expect(await connect(other)).toBe(false);
        await stopExtensionWorker(editor, worker.url());
        // 同地址的另一个标签可以被操作，但连接所在的标签不列入操作目标。
        const pages = await editor.evaluate(() => window.gtoolsBrowser('list'));
        expect(pages).toMatchObject([{url, visible: true}]);

        // 同地址的其他标签和编辑器内的子框架都不能直接向扩展发起操作。
        const directList = page => page.evaluate(id => chrome.runtime.sendMessage(id, {action: 'list', args: {}}),
            new URL(worker.url()).hostname);
        expect(await directList(other)).toMatchObject({connected: false});
        const attached = editor.waitForEvent('frameattached');
        await editor.evaluate(() => { document.body.append(document.createElement('iframe')); });
        const frame = await attached;
        await frame.goto(url);
        expect(await directList(frame)).toMatchObject({connected: false});

        // 预览内跳转和编辑器更新查询参数都可能触发标签加载事件，仍须能操作刚打开的同一个网页。
        const run = (action, args = {}) => editor.evaluate(({action, args}) => window.gtoolsBrowser(action, args), {action, args});
        await expect(run('open', {url: 'about:blank'})).rejects.toThrow(/普通网页/);
        const opened = await run('open', {url: otherOrigin});
        await frame.goto(url + '?preview=2');
        await run('show', {tab_id: opened.tab_id});
        await editor.evaluate(() => history.replaceState(history.state, '', '?project=1#files'));
        const ids = (await run('list')).map(tab => tab.tab_id);
        expect(ids.sort()).toEqual([pages[0].tab_id, opened.tab_id].sort());
        await run('close', {tab_id: opened.tab_id});

        // 主动断开后单独验证授权范围，避免已有连接掩盖地址匹配错误。
        await editor.evaluate(async () => (await import('/src/shared/browser/connection.js')).disconnectExtension());
        await other.goto(popupUrl);
        await expect(other.locator('#state')).toHaveText('未连接');
        const trusted = other.locator('#trusted .site').filter({hasText: url});
        await expect(trusted.getByRole('button', {name: '撤销'})).toBeVisible();
        await other.route('**/test/other.html', route => route.fulfill({contentType: 'text/html', body: '<title>Other</title>'}));
        await other.goto(baseURL + '/test/other.html');
        expect(await connect(other)).toBe(false);
        await other.goto(otherOrigin);
        expect(await connect(other)).toBe(false);
        await editor.goto(url + '?project=2#section');
        expect(await connect(editor)).toBe(true);
        const [beforeReload] = await run('list');
        await editor.reload();
        expect(await connect(editor)).toBe(true);
        await expect(run('show', {tab_id: beforeReload.tab_id})).rejects.toThrow(/重新获取/);
        // 离开已授权的编辑器路径，即使主文档没有重载也必须断开。
        await editor.evaluate(() => history.pushState(null, '', '/test/other.html'));
        await expect.poll(() => editor.evaluate(() => typeof window.gtoolsBrowser)).toBe('undefined');
        await editor.goto(url);
        expect(await connect(editor)).toBe(true);

        const list = () => editor.evaluate(() => window.gtoolsBrowser('list'));
        const existing = await list();
        expect(existing).toEqual([{tab_id: expect.any(String), url: otherOrigin, title: await other.title(),
            visible: expect.any(Boolean), loading: false}]);
        const {tab_id} = existing[0];
        await editor.evaluate(id => window.gtoolsBrowser('show', {tab_id: id}), tab_id);
        await expect.poll(list).toMatchObject([{tab_id, visible: true}]);

        const later = await context.newPage();
        await later.goto(otherOrigin + '?later');
        await expect.poll(list).toHaveLength(2);
        await later.goto('chrome://version');
        await expect.poll(list).toMatchObject([{tab_id}]);
        await later.goto(popupUrl);
        expect(await list()).toMatchObject([{tab_id}]);
        await editor.evaluate(() => { window.oldCall = window.gtoolsBrowser; });
        const address = later.locator('#address');
        await expect(address).toContainText(url);
        await address.getByRole('button', {name: '撤销授权'}).click();
        await expect(later.getByRole('button', {name: /撤销/})).toHaveCount(0);
        await expect.poll(() => editor.evaluate(() => typeof window.gtoolsBrowser)).toBe('undefined');
        await expect(editor.evaluate(id => window.oldCall('state', {tab_id: id}), tab_id)).rejects.toThrow(/断开/);
        expect(await directList(editor)).toMatchObject({connected: false});
        expect(await connect(editor)).toBe(false);
    } finally {
        await context?.close();
        await rm(directory, {recursive: true, force: true});
    }
});

test('Cookie 仅返回元数据，按当前网页和路径增删改查', async ({request, baseURL}) => {
    const directory = await mkdtemp(join(tmpdir(), 'gtools-extension-'));
    const server = createServer((req, res) => {
        if (req.url === '/shop/cart') res.setHeader('Set-Cookie', [
            'layout=sample-compact; Path=/; HttpOnly; SameSite=Strict',
            'layout=sample-wide; Path=/shop',
            'color=sample-blue; Path=/other',
        ]);
        res.end('<title>Shop</title>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let context;
    try {
        context = await launchExtension(request, directory);
        const editor = context.pages()[0];
        await editor.goto(baseURL + '/test/runtime-harness.html');
        const approve = async () => {
            const popup = await context.waitForEvent('page');
            await popup.getByRole('button', {name: '允许并记住'}).click();
        };
        await Promise.all([approve(), editor.evaluate(async () => {
            const {connectExtension} = await import('/src/shared/browser/connection.js');
            await connectExtension(true);
        })]);

        const url = `http://localhost:${server.address().port}/shop/cart`;
        const page = await context.newPage();
        await page.goto(url);
        const otherHost = url.replace('localhost', '127.0.0.1');
        await context.addCookies([{url: otherHost, name: 'layout', value: 'sample-other-host'}]);
        const [{tab_id}] = await editor.evaluate(() => window.gtoolsBrowser('list'));
        const cookies = (action, params = {}) => editor.evaluate(async args => {
            const {runBrowserTool} = await import('/src/shared/browser/index.js');
            return runBrowserTool('browser_cookies', args);
        }, {action, tab_id, ...params});
        const listed = await cookies('list');
        expect(listed.cookies).toHaveLength(2);
        expect(listed.cookies).toContainEqual(expect.objectContaining({
            name: 'layout', domain: 'localhost', path: '/', http_only: true, same_site: 'Strict', expires: null,
        }));
        for (const cookie of listed.cookies) expect(cookie).not.toHaveProperty('value');
        expect(JSON.stringify(listed)).not.toContain('sample-');

        const added = await cookies('set', {name: 'theme', value: 'sample-dark'});
        expect(added.cookie).toMatchObject({name: 'theme', path: '/', secure: false, same_site: 'Lax'});
        expect(added.cookie).not.toHaveProperty('value');
        expect(JSON.stringify(added)).not.toContain('sample-dark');
        expect(await page.evaluate(() => document.cookie)).toContain('theme=sample-dark');
        const expires = Math.floor(Date.now() / 1000) + 3600;
        await cookies('set', {name: 'theme', value: 'sample-light', http_only: true, same_site: 'Strict', expires});
        await cookies('set', {name: 'theme', value: ''});
        await expect(cookies('set', {name: 'theme', value: 'sample-invalid', http_only: false})).rejects.toThrow(/HttpOnly/);
        expect(await context.cookies(url)).toContainEqual(expect.objectContaining({
            name: 'theme', value: '', httpOnly: true, sameSite: 'Strict', expires,
        }));

        await expect(cookies('set', {name: 'layout', value: 'sample-invalid', domain: '127.0.0.1'})).rejects.toThrow(/域名/);
        await expect(cookies('delete', {name: 'layout', domain: '127.0.0.1'})).rejects.toThrow(/域名/);
        await expect(cookies('delete', {name: 'layout', path: '/sho'})).rejects.toThrow(/路径/);
        await expect(cookies('delete', {name: 'layout'})).rejects.toThrow(/路径/);
        expect(await cookies('delete', {name: 'layout', path: '/shop'})).toMatchObject({deleted: 1});
        expect(await context.cookies(url)).toContainEqual(expect.objectContaining({name: 'layout', path: '/'}));
        expect(await cookies('clear')).toMatchObject({deleted: 2});
        expect(await context.cookies(url)).toEqual([]);
        expect(await context.cookies(new URL('/other', url).href)).toMatchObject([{name: 'color'}]);
        expect(await context.cookies(otherHost)).toMatchObject([{name: 'layout', value: 'sample-other-host'}]);

        // 同名同路径时，仅主机 Cookie 和域 Cookie 仍是两条独立记录。
        const site = 'https://shop.example.test/cart';
        await page.route(site, route => route.fulfill({body: '<title>Shop</title>'}));
        await page.goto(site);
        await context.addCookies([{url: site, name: 'theme', value: 'sample-host', httpOnly: true}]);
        const domain = '.shop.example.test';
        const created = await cookies('set', {name: 'theme', value: 'sample-domain', domain});
        expect(created.cookie).toMatchObject({domain, http_only: false});
        await expect(cookies('delete', {name: 'theme'})).rejects.toThrow(/域名/);
        expect(await cookies('delete', {name: 'theme', domain})).toMatchObject({deleted: 1});
        expect((await cookies('list')).cookies).toMatchObject([{domain: 'shop.example.test', http_only: true}]);

        const importHeader = (redirect = false) => editor.evaluate(async ({tab_id, redirect}) => {
            const {AiCredentialStore} = await import('/src/shared/ai-credential-store.js');
            const {runBrowserTool} = await import('/src/shared/browser/index.js');
            const credentialStore = new AiCredentialStore();
            credentialStore.load('env.ini', 'SITE=theme=sample-new==; view=grid%2Fsmall; empty=');
            return runBrowserTool('browser_cookies', {tab_id, action: 'import', credentials: ['SITE']}, null, [], {
                credentialStore,
                call: async (action, args) => {
                    // 在获取文档版本后、首次写入前切换站点，验证旧版本不能写入新页面。
                    if (redirect && action === 'cookies') await window.navigateBeforeWrite();
                    return window.gtoolsBrowser(action, args);
                },
            });
        }, {tab_id, redirect});
        const imported = await importHeader();
        expect(imported.imported).toBe(3);
        expect(JSON.stringify(imported)).not.toContain('sample-new');
        const saved = await context.cookies(site);
        expect(saved.map(({name, value}) => [name, value]).sort()).toEqual([
            ['empty', ''], ['theme', 'sample-new=='], ['view', 'grid%2Fsmall'],
        ]);
        for (const item of saved) expect(item).toMatchObject({domain: 'shop.example.test', path: '/', secure: true, httpOnly: true});

        const plain = 'http://store.example.test:8080/cart';
        await page.route(plain, route => route.fulfill({body: '<title>Store</title>'}));
        await page.goto(plain);
        expect((await importHeader()).imported).toBe(3);
        const plainCookies = await context.cookies(plain);
        expect(plainCookies).toHaveLength(3);
        for (const item of plainCookies) expect(item).toMatchObject({domain: 'store.example.test', path: '/', secure: false, httpOnly: true});

        const nextSite = 'https://next.example.test/';
        await page.route(nextSite, route => route.fulfill({body: '<title>Next</title>'}));
        await editor.exposeFunction('navigateBeforeWrite', async () => {
            await page.goto(nextSite);
        });
        await expect(importHeader(true)).rejects.toThrow(/Imported 0\/3/);
        expect(await context.cookies(nextSite)).toEqual([]);
    } finally {
        server.close();
        await context?.close();
        await rm(directory, {recursive: true, force: true});
    }
});

test('PWA 在 AI 顶栏连接浏览器、查看 AI 打开的网页，断开后重连', async ({request, baseURL}) => {
    test.setTimeout(60000);
    const directory = await mkdtemp(join(tmpdir(), 'gtools-extension-'));
    // 真实阻塞首个文档响应，验证文档提交前即可切换至该标签。
    const requested = Promise.withResolvers();
    const server = createServer((request, response) => {
        if (request.url === '/page') requested.resolve(response);
        else response.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let context;
    try {
        context = await launchExtension(request, directory);
        const editor = context.pages()[0];
        const status = editor.locator('.ai-panel-header .browser-status-button');
        const dialog = editor.locator('.browser-assistant-dialog[role=dialog]');
        const connectButton = dialog.getByRole('button', {name: '连接浏览器'});
        const connected = dialog.locator('.setting-title-row [role=status]');
        async function expectDisconnected() {
            await expect(status).toHaveClass(/browser-status-disconnected/);
            const color = await editor.locator('.local-status-dot').evaluate(dot => getComputedStyle(dot).backgroundColor);
            await expect(status.locator('.browser-status-dot')).toHaveCSS('background-color', color);
        }
        async function connect() {
            const [approval] = await Promise.all([
                context.waitForEvent('page'),
                connectButton.click(),
            ]);
            await expect(approval.getByText(editor.url(), {exact: true})).toBeVisible();
            return approval;
        }
        await editor.goto(baseURL + '/codeEditor/pwa/');
        await editor.locator('.activity-button .codicon-sparkle').click();
        await expectDisconnected();
        await status.click();
        await expect(dialog.locator('.browser-extension-download')).toHaveAttribute('href', '/browser-extension/browser-extension.zip');
        const first = await connect();
        await expect(status).toHaveClass(/browser-status-connecting/);
        await dialog.getByRole('button', {name: '取消'}).click();
        await expect.poll(() => first.isClosed()).toBe(true);
        const second = await connect();
        await second.getByRole('button', {name: '允许并记住'}).click();
        await expect(connected).toHaveText('已连接');
        await expect(status).toHaveClass(/browser-status-connected/);

        const url = `http://127.0.0.1:${server.address().port}/page`;
        await expect(dialog.locator('input[type=url]')).toHaveCount(0);
        await expect(dialog.getByRole('button', {name: '打开网页'})).toHaveCount(0);
        const openedPage = context.waitForEvent('page');
        const {tab_id} = await editor.evaluate(url => window.gtoolsBrowser('open', {url}), url);
        const response = await requested.promise;
        try {
            await dialog.getByRole('button', {name: '刷新'}).click();
            await expect(dialog.locator('.browser-tab')).toContainText(url);
            await dialog.locator('.browser-tab').click();
            await expect.poll(() => editor.evaluate(() => window.gtoolsBrowser('list')))
                .toMatchObject([{tab_id, url, visible: true, loading: true}]);
            await expect(dialog.getByRole('alert')).toHaveCount(0);
        } finally {
            response.end('<title>New page</title>');
        }
        const opened = await openedPage;
        await opened.waitForURL(url);
        await editor.bringToFront();
        await dialog.locator('.browser-tab').filter({hasText: url}).click();
        await expect.poll(() => opened.evaluate(() => document.visibilityState)).toBe('visible');
        await editor.bringToFront();
        await dialog.getByRole('button', {name: '断开连接'}).click();
        await expectDisconnected();
        await connectButton.click();
        await expect(connected).toHaveText('已连接');
        await editor.reload();
        await editor.locator('.activity-button .codicon-settings-gear').click();
        await editor.locator('.browser-settings-button').click();
        await expect(connected).toHaveText('已连接');
    } finally {
        server.close();
        await context?.close();
        await rm(directory, {recursive: true, force: true});
    }
});

test('工具栏连接、操作已有标签、打开新页、后台截图和断开', async ({request, baseURL}) => {
    test.setTimeout(60000);
    const directory = await mkdtemp(join(tmpdir(), 'gtools-extension-'));
    const server = createServer((request, response) => {
        // 图片请求一直挂起，关闭标签时断开。等待正文不应受它影响。
        if (request.url === '/pending.png') return;
        response.setHeader('Content-Type', 'text/html');
        if (request.url === '/site-slow') {
            return response.end(`<button onclick="this.textContent='Clicked'">Page visible</button><img src="/pending.png">`);
        }
        response.end(`<title>Demo</title><label>Search<input></label>
            <button onclick="document.querySelector('p').textContent=document.querySelector('input').value">Submit</button><p>Ready</p>`);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let context;
    try {
        context = await launchExtension(request, directory, true);
        const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
        const editor = context.pages()[0];
        await editor.goto(baseURL + '/test/runtime-harness.html');
        await editor.evaluate(async () => {
            document.body.className = 'code-editor-view';
            window.browserModule = await import('/src/shared/browser/index.js');
        });
        const url = `http://127.0.0.1:${server.address().port}/site`;
        const existing = await context.newPage();
        await existing.goto(url);
        await worker.evaluate(() => {
            const attach = chrome.debugger.attach.bind(chrome.debugger);
            globalThis.attachments = 0;
            chrome.debugger.attach = (...args) => {
                globalThis.attachments++;
                return attach(...args);
            };
        });
        const popup = await context.newPage();
        await popup.goto(worker.url().replace('worker.js', 'popup.html'));
        await editor.bringToFront();
        const command = action => popup.evaluate(action => chrome.runtime.sendMessage({action}), action);
        expect(await command('connect')).toMatchObject({connected: true});
        // 工具栏仅建立临时连接，不产生需要撤销的长期授权。
        await popup.reload();
        await expect(popup.locator('#state')).toHaveText('已连接');
        await expect(popup.getByRole('button', {name: /撤销/})).toHaveCount(0);
        await editor.evaluate(() => { window.oldCall = window.gtoolsBrowser; });
        const staleCall = () => editor.evaluate(() => Promise.race([
            window.oldCall('list'),
            new Promise(resolve => setTimeout(() => resolve('timeout'), 2000)),
        ]));
        await editor.evaluate(() => window.gtoolsBrowser.disconnectExtension());
        expect(await command('status')).toMatchObject({connected: false});
        await expect(staleCall()).rejects.toThrow(/断开/);
        expect(await command('connect')).toMatchObject({connected: true});
        await expect(staleCall()).rejects.toThrow(/断开/);
        const run = (name, args = {}) => editor.evaluate(async ({name, args}) => {
            const images = [];
            const result = await window.browserModule.runBrowserTool('browser_' + name, args, null, images);
            return {result, images};
        }, {name, args});
        const tabs = (await run('tabs', {action: 'list'})).result.tabs;
        expect(tabs).toMatchObject([{title: 'Demo', url, visible: false}]);
        expect(await worker.evaluate(() => globalThis.attachments)).toBe(0);
        const [{tab_id}] = tabs;
        const {result: {snapshot}} = await run('snapshot', {tab_id});
        expect(await worker.evaluate(() => globalThis.attachments)).toBe(1);
        expect(snapshot).toContain('Submit');
        const reference = role => snapshot.match(new RegExp(role + '.*?\\[ref=([^\\]]+)'))[1];
        await run('fill', {tab_id, ref: reference('textbox'), text: 'browser input'});
        await run('click', {tab_id, ref: reference('button')});
        await run('wait', {tab_id, text: 'browser input', timeout_ms: 2000});
        expect((await run('evaluate', {tab_id, code: 'Promise.resolve(document.querySelector("p").innerText)'})).result.value).toBe('browser input');
        await expect(run('evaluate', {tab_id, code: "(() => { throw 'sample failure' })()"})).rejects.toThrow(/sample failure/);
        await expect(run('evaluate', {tab_id, code: "Promise.reject(Error('sample error'))"})).rejects.toThrow(/sample error\n\s+at /);
        await expect(run('evaluate', {tab_id, code: "Promise.reject({code: 412, message: 'sample'})"}))
            .rejects.toThrow('{"code":412,"message":"sample"}');
        await expect(run('evaluate', {tab_id, code: "Promise.reject('')"})).rejects.toThrow();
        const delta = (await run('snapshot', {tab_id, diff: true})).result.snapshot;
        expect(delta).toContain('browser input');
        expect(delta).toContain('<changed>');
        const screenshot = await run('screenshot', {tab_id});
        expect(screenshot.images[0].dataUrl).toMatch(/^data:image\/png;base64,iVBOR/);
        expect(JSON.stringify(screenshot.result)).not.toContain('base64');
        expect(screenshot.result.visible).toBe(false);
        expect((await run('tabs', {action: 'list'})).result.tabs).toHaveLength(1);
        // 编辑器设置面板用 v-show 隐藏，已有配置不应阻断当前面板、局部和增量快照。
        for (const shadow of [false, true]) {
            await existing.evaluate(shadow => {
                const host = document.body.appendChild(document.createElement('div'));
                host.hidden = true;
                host.id = 'settings';
                const parent = shadow ? host.attachShadow({mode: 'open'}) : host;
                parent.innerHTML = '<input aria-label="Key" type="password" value="test-only">';
            }, shadow);
            expect((await run('snapshot', {tab_id})).result.snapshot).toContain('Submit');
            expect((await run('snapshot', {tab_id, ref: reference('button')})).result.snapshot).toContain('Submit');
            await existing.locator('#settings').evaluate(node => node.hidden = false);
            for (const diff of [true, false]) {
                const text = (await run('snapshot', {tab_id, diff})).result.snapshot;
                expect(text).toContain('Key');
                expect(text).not.toContain('test-only');
            }
            const view = (await run('snapshot', {tab_id})).result.snapshot;
            const ref = view.match(/"Key".*?\[ref=([^\]]+)/)[1];
            const field = (await run('snapshot', {tab_id, ref})).result.snapshot;
            expect(field).toContain('Key');
            expect(field).not.toContain('test-only');
            const input = existing.locator('#settings input');
            await expect(input).toHaveValue('test-only');
            await input.evaluate(node => node.style.pointerEvents = 'none');
            expect((await run('snapshot', {tab_id})).result.snapshot).not.toContain('test-only');
            await existing.locator('#settings').evaluate(node => node.remove());
        }
        const oldRef = reference('button');
        await run('evaluate', {tab_id, code: 'history.pushState(null, "", "?route=2#detail")'});
        await expect(run('click', {tab_id, ref: oldRef})).rejects.toThrow(/unavailable/);
        const routed = await run('snapshot', {tab_id, diff: true});
        expect(routed.result.url).toBe(url + '?route=2#detail');
        expect(routed.result.snapshot).toContain('Submit');
        await run('navigate', {action: 'goto', tab_id, url: url + '-next'});
        const next = await run('snapshot', {tab_id});
        expect(next.result.url).toBe(url + '-next');
        expect(next.result.snapshot).not.toContain(oldRef);
        await expect(run('click', {tab_id, ref: oldRef})).rejects.toThrow(/unavailable/);
        // 从编辑器打开同源首页，随后在新标签中访问与编辑器完全相同的地址。
        const home = new URL('/', editor.url()).href;
        const {result: other} = await run('open', {url: home});
        const location = await run('evaluate', {tab_id: other.tab_id, code: 'location.href'});
        expect(location.result.value).toBe(home);
        await run('navigate', {action: 'goto', tab_id: other.tab_id, url: editor.url()});
        await run('wait', {tab_id: other.tab_id, text: 'NodeWorker browser runtime test harness'});
        await run('tabs', {action: 'show', tab_id: other.tab_id});
        expect((await run('snapshot', other)).result.visible).toBe(true);
        expect((await run('snapshot', {tab_id})).result).toMatchObject({visible: false, url: url + '-next'});
        await run('navigate', {action: 'goto', tab_id: other.tab_id, url: url + '-slow'});
        const visible = await run('wait', {tab_id: other.tab_id, text: 'Page visible', timeout_ms: 2000});
        expect(visible.result).toMatchObject({url: url + '-slow', loading: true});
        const slow = {tab_id: other.tab_id, timeout_ms: 2000};
        const button = (await run('snapshot', slow)).result.snapshot.match(/button .*?\[ref=([^\]]+)/)[1];
        await run('click', {...slow, ref: button});
        await run('wait', {...slow, text: 'Clicked'});
        expect((await run('screenshot', slow)).images).toHaveLength(1);
        await expect(run('wait', {...slow, timeout_ms: 300})).rejects.toThrow(/Timed out/);
        await run('tabs', {action: 'close', tab_id: other.tab_id});
        await editor.evaluate(id => window.browserModule.showBrowserPage(id), tab_id);
        expect(existing.url()).toBe(url + '-next');

        // 模拟读取标签状态或生成截图后，用户在结果交付前断开连接。
        async function disconnectDuring(request) {
            const pending = request.catch(error => error.message);
            await expect.poll(() => worker.evaluate(() => !!globalThis.resumeRequest)).toBe(true);
            await editor.evaluate(() => window.gtoolsBrowser.disconnectExtension());
            await worker.evaluate(() => {
                globalThis.resumeRequest();
                delete globalThis.resumeRequest;
            });
            expect(await pending).toMatch(/断开/);
        }
        await worker.evaluate(() => {
            const get = chrome.tabs.get.bind(chrome.tabs);
            chrome.tabs.get = async id => {
                chrome.tabs.get = get;
                const info = await get(id);
                await new Promise(resolve => globalThis.resumeRequest = resolve);
                return info;
            };
        });
        await disconnectDuring(run('tabs', {action: 'close', tab_id}));
        await editor.bringToFront();
        expect(await command('connect')).toMatchObject({connected: true});
        const [reconnected] = (await run('tabs', {action: 'list'})).result.tabs;
        expect(reconnected.url).toBe(url + '-next');
        expect(reconnected.tab_id).not.toBe(tab_id);
        await expect(run('snapshot', {tab_id})).rejects.toThrow(/重新获取网页列表/);

        await worker.evaluate(() => {
            const original = chrome.debugger.sendCommand.bind(chrome.debugger);
            chrome.debugger.sendCommand = async (...args) => {
                const result = await original(...args);
                if (args[1] === 'Page.captureScreenshot') {
                    await new Promise(resolve => globalThis.resumeRequest = resolve);
                }
                return result;
            };
        });
        await disconnectDuring(run('screenshot', reconnected));
        await expect.poll(() => editor.evaluate(() => window.browserModule.browserAvailable())).toBe(false);
    } finally {
        server.close();
        await context?.close();
        await rm(directory, {recursive: true, force: true});
    }
});
