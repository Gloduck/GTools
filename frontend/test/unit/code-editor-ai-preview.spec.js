import {expect, test} from '@playwright/test';
import {mockSandbox} from './preview-relay.js';

test.beforeEach(async ({page}) => mockSandbox(page));

test.use({
    channel: 'chromium',
    viewport: {width: 1280, height: 900},
    // 只自动接受浏览器选择器，截图和工作区写入均使用真实实现。
    launchOptions: async ({launchOptions}, use) => {
        await use({...launchOptions, args: [...(launchOptions.args || []), '--auto-accept-this-tab-capture']});
    },
});

async function setup(page, {backend = false, memoryLimits = {}, openWorkspace = true, files = {}} = {}) {
    const requests = [];
    let pending = [], sequence = 0;
    await page.addInitScript(({backend, memoryLimits}) => {
        // 离线标记不应阻止浏览器尝试连接沙箱。
        Object.defineProperty(navigator, 'onLine', {value: false});
        if (window !== window.top) return;
        localStorage.setItem('ui-locale', 'en-US');
        localStorage.setItem('browser-code-editor-settings', JSON.stringify({
            ...memoryLimits,
            ai: {apiKey: 'test-key', agentModels: 'test-model', baseUrl: 'https://api.openai.com/v1'},
            backend: {enabled: backend, baseUrl: location.origin},
        }));
        window.displayRequests = 0;
        const getDisplayMedia = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getDisplayMedia = (...args) => {
            window.displayRequests++;
            return getDisplayMedia(...args);
        };
    }, {backend, memoryLimits});
    await page.route('https://api.openai.com/v1/responses', async (route) => {
        requests.push(route.request().postDataJSON());
        const output = pending;
        pending = [];
        const response = output.length ? {output} : {output: [], output_text: '检查完成'};
        await route.fulfill({
            status: 200,
            headers: {'content-type': 'text/event-stream'},
            body: `data: ${JSON.stringify({type: 'response.completed', response})}\n\ndata: [DONE]\n\n`,
        });
    });
    // 无头浏览器可能拒绝持久化授权，确认提示不影响后续真实文件与预览操作。
    const storageNotice = page.getByRole('dialog', {name: 'Notice', exact: true}).filter({hasText: 'persistent storage'});
    await page.addLocatorHandler(storageNotice, async () => {
        await storageNotice.getByRole('button', {name: 'OK', exact: true}).click();
    });
    await page.goto('/codeEditor');
    await expect(page.locator('.monaco-host:not(.diff-host) .monaco-editor')).toBeAttached({timeout: 15000});
    if (openWorkspace) {
        await page.evaluate(async files => {
            const root = await navigator.storage.getDirectory();
            for await (const [name] of root.entries()) await root.removeEntry(name, {recursive: true});
            for (const [name, content] of Object.entries({
                'index.html': '<style>body{background:rgb(20,180,60)}</style><h1>Original</h1><script src="main.js"></script>',
                'main.js': 'document.querySelector("h1").dataset.version="saved";',
                'existing.png': 'existing-file-content',
                ...files,
            })) {
                const handle = await root.getFileHandle(name, {create: true});
                const writable = await handle.createWritable();
                await writable.write(content);
                await writable.close();
            }
        }, files);
        await page.getByRole('button', {name: 'Open Browser Folder', exact: true}).click();
        await expect(page.locator('.file-tree').getByTitle('index.html', {exact: true})).toBeVisible();
    }

    async function start(calls) {
        const startIndex = requests.length;
        sequence++;
        const ids = calls.map((_, index) => `preview-${sequence}-${index}`);
        pending = calls.map(([name, args = {}], index) => ({
            type: 'function_call', id: ids[index], call_id: ids[index], name, arguments: JSON.stringify(args),
        }));
        if (!await page.locator('.ai-chat-form textarea').isVisible()) {
            await page.getByRole('button', {name: 'AI Assistant', exact: true}).click();
        }
        await page.locator('.ai-chat-form textarea').fill(`检查预览 ${sequence}`);
        await page.getByRole('button', {name: 'Send', exact: true}).click();
        return {startIndex, ids};
    }
    async function finish({startIndex, ids}) {
        await expect.poll(() => requests.length, {timeout: 20000}).toBe(startIndex + 2);
        await expect(page.getByRole('button', {name: 'Stop AI task', exact: true})).toBeDisabled();
        const request = requests[startIndex + 1];
        const results = ids.map((id) => JSON.parse(request.input.find((item) => item.type === 'function_call_output' && item.call_id === id).output));
        const images = request.input.flatMap((item) => Array.isArray(item.content) ? item.content : []).filter((item) => item.type === 'input_image');
        return {results, images, request};
    }
    return {requests, start, finish, run: async (calls) => finish(await start(calls))};
}

test('预览工具无需共享即可检查和执行，未授权截图明确失败且不写文件', async ({page}) => {
    const ai = await setup(page);
    const waitForScripts = 'if (document.readyState === "loading") await new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, {once: true})); ';
    const {results, images} = await ai.run([
        ['preview_get_state'],
        ['preview_open', {path: 'index.html'}],
        ['preview_evaluate', {code: waitForScripts + 'document.querySelector("h1").textContent=args.title; console.warn("检查警告"); console.error("检查错误日志"); return document.querySelector("h1").textContent;', args: {title: 'Temporary'}}],
        ['preview_inspect', {selector: 'h1', include_styles: true}],
        ['preview_get_errors'],
        ['preview_screenshot', {path: 'denied.png'}],
        ['get_tool_availability', {names: ['preview_inspect', 'preview_screenshot']}],
    ]);
    expect(results[0]).toMatchObject({ok: true, attached: false});
    expect(results[0]).not.toHaveProperty('content');
    expect(results[1]).toMatchObject({ok: true, path: 'index.html', ready: true, attached: true});
    expect(results[2]).toMatchObject({ok: true, value: 'Temporary'});
    expect(results[3].value.elements[0]).toMatchObject({tag: 'h1', text: 'Temporary'});
    expect(results[4].errors).toEqual([]);
    expect(results[5]).toMatchObject({ok: false});
    expect(results[5].summary).toContain('enable sharing');
    expect(results[6].tools.map((tool) => tool.available)).toEqual([true, false]);
    expect(images).toHaveLength(0);
    expect(await page.evaluate(() => window.displayRequests)).toBe(0);
    expect(await readFile(page, 'denied.png')).toBeNull();
    expect(await readFile(page, 'index.html')).toContain('Original');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const definitions = ai.requests[0].tools.filter((tool) => tool.name.startsWith('preview_'));
    expect(definitions.map((tool) => tool.name).sort()).toEqual(['preview_evaluate', 'preview_get_errors', 'preview_get_logs', 'preview_get_requests', 'preview_get_state', 'preview_inspect', 'preview_open', 'preview_refresh', 'preview_screenshot', 'preview_set_viewport']);
    expect(definitions.find((tool) => tool.name === 'preview_screenshot').parameters.properties).toHaveProperty('path');

    const diagnostics = await ai.run([
        ['preview_evaluate', {code: 'console.info("loaded"); await fetch("missing.json?token=private");'}],
        ['preview_get_logs', {limit: 3}],
        ['preview_get_requests', {since: 0}],
    ]);
    expect(diagnostics.results[1].logs).toMatchObject([
        {kind: 'console.warn', value: ['检查警告']},
        {kind: 'console.error', value: ['检查错误日志']},
        {kind: 'console.info', value: ['loaded']},
    ]);
    expect(diagnostics.results[2].requests).toContainEqual(expect.objectContaining({url: 'missing.json?token=private', workspacePath: 'missing.json', status: 404}));

    const refreshed = await ai.run([
        ['write_file', {path: 'main.js', content: 'document.querySelector("h1").dataset.version="unsaved";'}],
        ['preview_refresh'],
        ['preview_evaluate', {code: waitForScripts + 'return {title:document.querySelector("h1").textContent, version:document.querySelector("h1").dataset.version};'}],
    ]);
    expect(refreshed.results.every((result) => result.ok)).toBe(true);
    expect(refreshed.results[2].value).toEqual({title: 'Original', version: 'unsaved'});
});

test('AI 打开和刷新预览时保留查询串与片段，不把编码参数解析为文件路径', async ({page}) => {
    const ai = await setup(page);
    const search = '?next=..%2Fassets%2Fother.html%3Fx%3D1%23part&value=a%252Fb';
    const hash = '#/menu?step=2%23end';
    const locationProbe = ['preview_evaluate', {
        code: 'return {file: location.pathname.split("/").pop(), search: location.search, hash: location.hash};',
    }];
    const {results} = await ai.run([
        ['preview_open', {path: 'index.html' + search + hash}],
        locationProbe,
        ['preview_refresh'],
        locationProbe,
    ]);
    expect(results.every(result => result.ok)).toBe(true);
    expect(results[1].value).toEqual({file: 'index.html', search, hash});
    expect(results[3].value).toEqual(results[1].value);
});

test('可选预览数值 null 使用默认值，自由 JSON 保留 null', async ({page}) => {
    const ai = await setup(page);
    const {results} = await ai.run([
        ['preview_open', {path: 'index.html'}],
        ['preview_inspect', {selector: 'h1', limit: null, timeout_ms: null, include_styles: false}],
        ['preview_get_errors', {limit: null, since: null}],
        ['preview_evaluate', {code: 'return args === null;', args: null, timeout_ms: null}],
        ['preview_evaluate', {code: 'return args;', args: {nested: {value: null}, list: [null], empty: '', zero: 0, flag: false}}],
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results[1].value.elements[0]).toMatchObject({tag: 'h1', text: 'Original'});
    expect(results[3].value).toBe(true);
    expect(results[4].value).toEqual({nested: {value: null}, list: [null], empty: '', zero: 0, flag: false});
    for (const tool of ai.requests[0].tools.filter((tool) => tool.type === 'function')) expect(tool).not.toHaveProperty('strict');
    const evaluate = ai.requests[0].tools.find((tool) => tool.name === 'preview_evaluate');
    expect(evaluate.parameters.properties.timeout_ms.type).toContain('null');
    expect(evaluate.parameters.required).toContain('code');
});

test('JavaScript 用法和当前限额随工具定义发送，首轮可直接执行多个脚本', async ({page}) => {
    const memoryLimits = {maxMemoryReadBytes: 2 * 1024 * 1024, maxMemoryWriteBytes: 3 * 1024 * 1024};
    const ai = await setup(page, {memoryLimits});
    const {results} = await ai.run([
        ['run_javascript', {reason: '检查文件名', format: 'commonjs', code: 'module.exports = require("node:path").basename("/dir/a.txt");'}],
        ['run_javascript', {reason: '读取输入值', format: 'module', code: 'export default input.value;', input: {value: 42}}],
    ]);
    expect(results[0]).toMatchObject({ok: true, result: {text: 'a.txt', truncated: false}});
    expect(results[1]).toMatchObject({ok: true, result: {default: 42}});
    expect(ai.requests).toHaveLength(2);

    const {results: [availability]} = await ai.run([['get_tool_availability', {names: ['run_javascript']}]]);
    expect(availability.tools[0]).toMatchObject({name: 'run_javascript', available: true, capabilities: {files: true}});
    expect(availability.tools[0]).not.toHaveProperty('reference');
    for (const request of ai.requests) {
        const tools = request.tools;
        const definition = tools.find((tool) => tool.name === 'run_javascript');
        expect(definition.description).toContain('jpeg-js@0.4.4');
        expect(definition.description).toContain('UNSUPPORTED_ESM_CYCLE');
        expect(definition.description).toContain(`${memoryLimits.maxMemoryReadBytes} bytes`);
        expect(definition.description).toContain(`${memoryLimits.maxMemoryWriteBytes} bytes`);
        const status = tools.find((tool) => tool.name === 'get_tool_availability');
        expect(Object.keys(status.parameters.properties)).toEqual(['names']);
    }
});

test('entry_file 可搭配 code null，GET 接受 body null 但拒绝空字符串', async ({page}) => {
    let proxyRequests = 0;
    await page.route('**/api/requestProxy/**', async (route) => {
        proxyRequests++;
        await route.fulfill({status: 200, contentType: 'text/plain', body: 'proxy-null-body-ok'});
    });
    const ai = await setup(page, {backend: true});
    const {results} = await ai.run([
        ['write_file', {path: 'null-entry.cjs', content: 'module.exports = input;'}],
        ['run_javascript', {reason: '验证可选参数', entry_file: 'null-entry.cjs', code: null, format: null, timeout_ms: null, input: {value: null, list: [null], flag: false}}],
        ['request_proxy', {url: 'https://example.test/data', method: 'GET', body: null}],
        ['request_proxy', {url: 'https://example.test/data', method: 'GET', body: ''}],
    ]);
    expect(results[0].ok).toBe(true);
    expect(results[1]).toMatchObject({ok: true, exit_code: 0});
    expect(results[1].result).toEqual({value: null, list: [null], flag: false});
    expect(results[2]).toMatchObject({ok: true, body: 'proxy-null-body-ok'});
    expect(results[3].ok).toBe(false);
    expect(results[3].summary).toContain('GET requests cannot include a body');
    expect(proxyRequests).toBe(1);
});

const slowResourceTest = test.extend({
    // 仅此用例绕开 Chromium 沙箱独立进程的拦截遗漏，不改变页面 sandbox 权限。
    launchOptions: async ({launchOptions}, use) => {
        await use({...launchOptions, args: [...(launchOptions.args || []), '--disable-features=IsolateSandboxedIframes']});
    },
});

slowResourceTest('AI 工具与截图不等慢资源，只有状态工具返回页面加载阶段', async ({page, baseURL}) => {
    const ai = await setup(page);
    let releaseScript, releaseImage;
    let scriptRequests = 0;
    const scriptUrl = `${baseURL}/test/ai-loading-model.js`;
    const imageUrl = `${baseURL}/test/ai-loading-texture.svg`;
    const scriptGate = new Promise((resolve) => { releaseScript = resolve; });
    const imageGate = new Promise((resolve) => { releaseImage = resolve; });
    await page.context().route(scriptUrl, async (route) => {
        scriptRequests++;
        await scriptGate;
        await route.fulfill({contentType: 'text/javascript', body: 'document.querySelector("h1").textContent="资源已加载";'});
    });
    await page.context().route(imageUrl, async (route) => {
        await imageGate;
        await route.fulfill({contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'});
    });
    try {
        const opened = await ai.run([
            ['write_file', {path: 'index.html', content: `<h1>加载中</h1><img src="${imageUrl}"><script src="${scriptUrl}"></script>`}],
            ['preview_open', {path: 'index.html'}],
            ['preview_get_state'],
        ]);
        expect(opened.results.every((result) => result.ok)).toBe(true);
        await expect.poll(() => scriptRequests).toBeGreaterThan(0);
        expect(opened.results[1]).not.toHaveProperty('page_state');
        expect(opened.results[2].page_state).toMatchObject({bridge_connected: true, ready_state: 'loading', dom_content_loaded: false, load_event_fired: false});
        await page.getByRole('button', {name: 'Share Preview for Screenshots', exact: true}).click();
        await expect(page.getByRole('button', {name: 'Stop Preview Sharing', exact: true})).toBeVisible({timeout: 10000});
        const checked = await ai.run([
            ['preview_evaluate', {code: 'console.warn("模型仍在加载"); return document.readyState;'}],
            ['preview_inspect', {selector: 'h1'}],
            ['preview_get_logs', {limit: 15, since: 0}],
            ['preview_set_viewport', {width: 960, height: 600}],
            ['preview_screenshot', {path: ''}],
            ['preview_get_state'],
        ]);
        expect(checked.results.every((result) => result.ok)).toBe(true);
        for (const result of checked.results.slice(0, -1)) {
            expect(result).not.toHaveProperty('page_state');
            expect(result).not.toHaveProperty('pageState');
        }
        expect(checked.results[0].value).toBe('loading');
        expect(checked.results[1].value.elements[0].text).toBe('加载中');
        expect(checked.results[2].logs.some((entry) => entry.kind === 'console.warn')).toBe(true);
        expect(checked.images).toHaveLength(1);
        expect(checked.results.at(-1).page_state).toMatchObject({ready_state: 'loading', load_event_fired: false});
        const revision = checked.results.at(-1).revision;
        releaseScript();
        await expect.poll(() => page.frameLocator('.preview-frame').locator('body').evaluate(() => document.readyState)).toBe('interactive');
        const interactive = await ai.run([['preview_get_state']]);
        expect(interactive.results[0].page_state).toMatchObject({ready_state: 'interactive', dom_content_loaded: true, load_event_fired: false});
        releaseImage();
        await expect.poll(() => page.frameLocator('.preview-frame').locator('body').evaluate(() => document.readyState)).toBe('complete');
        const loaded = await ai.run([['preview_get_state'], ['preview_refresh'], ['preview_get_state']]);
        expect(loaded.results[0]).toMatchObject({revision, page_state: {ready_state: 'complete', dom_content_loaded: true, load_event_fired: true}});
        expect(loaded.results[1].ok).toBe(true);
        expect(loaded.results[1]).not.toHaveProperty('page_state');
        expect(loaded.results[2].page_state.bridge_connected).toBe(true);
        await expect(page.getByRole('dialog')).toHaveCount(0);
    } finally {
        releaseScript();
        releaseImage();
        await page.context().unrouteAll({behavior: 'wait'});
    }
});

test('截图按路径进入临时态，可读取且拒绝覆盖，用户保存后才落盘', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    await page.getByRole('button', {name: 'Share Preview for Screenshots', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Stop Preview Sharing', exact: true})).toBeVisible({timeout: 10000});

    const attached = await ai.run([
        ['preview_screenshot'],
        ['preview_screenshot', {path: '', timeout_ms: 10000}],
        ['preview_screenshot', {path: '   '}],
    ]);
    for (const result of attached.results) {
        expect(result).toMatchObject({ok: true, path: 'index.html', image_path: null, dirty: false, mime_type: 'image/png'});
    }
    expect(attached.images).toHaveLength(3);
    for (const image of attached.images) expect(image.image_url).toMatch(/^data:image\/png;base64,/);
    expect(await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const names = [];
        for await (const [name] of root.entries()) names.push(name);
        return names.sort();
    })).toEqual(['existing.png', 'index.html', 'main.js']);

    const staged = await ai.run([['preview_screenshot', {path: 'screenshots/home.png'}]]);
    expect(staged.results[0]).toMatchObject({ok: true, path: 'index.html', image_path: 'screenshots/home.png', dirty: true});
    expect(staged.results[0]).not.toHaveProperty('blob');
    expect(staged.results[0]).not.toHaveProperty('dataUrl');
    expect(staged.images).toHaveLength(1);
    expect(await readFile(page, 'screenshots/home.png', true)).toBeNull();
    expect(await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const names = [];
        for await (const [name] of root.entries()) names.push(name);
        return names.includes('screenshots');
    })).toBe(false);
    const bytes = [...Buffer.from(staged.images[0].image_url.split(',')[1], 'base64')];
    expect(bytes.slice(0, 8)).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(await page.locator('.tab[title="screenshots/home.png"]').count()).toBe(0);

    const read = await ai.run([['read_image', {path: 'screenshots/home.png'}]]);
    expect(read.results[0].ok).toBe(true);
    expect(read.images[0].image_url).toBe(staged.images[0].image_url);

    const collision = await ai.run([['preview_screenshot', {path: 'screenshots/home.png'}]]);
    expect(collision.results[0]).toMatchObject({ok: false});
    expect(collision.results[0].summary).toContain('already exists');
    expect(collision.images).toHaveLength(0);
    expect(await readFile(page, 'screenshots/home.png', true)).toBeNull();
    await page.getByRole('button', {name: 'Changes', exact: true}).click();
    const change = page.locator('.change-row').filter({has: page.locator('small', {hasText: 'screenshots/home.png'})});
    await expect(change).toBeVisible();
    await change.getByRole('checkbox').check();
    await page.getByRole('button', {name: 'Save Selected', exact: true}).click();
    await expect(change).toHaveCount(0);
    expect(await readFile(page, 'screenshots/home.png', true)).toEqual(bytes);
    expect(await page.evaluate(() => window.displayRequests)).toBe(1);
    await page.getByRole('button', {name: 'Stop Preview Sharing', exact: true}).click();
    const stopped = await ai.run([['preview_screenshot']]);
    expect(stopped.results[0].ok).toBe(false);
    expect(stopped.images).toHaveLength(0);
});

test('截图拒绝非法路径和暂存失败，不覆盖文件也不附加失败图片', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    await page.getByRole('button', {name: 'Share Preview for Screenshots', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Stop Preview Sharing', exact: true})).toBeVisible({timeout: 10000});
    await page.evaluate(async () => {
        const {FileSession} = await import('/src/shared/file-system/file-session.js');
        const stageBlob = FileSession.prototype.stageBlob;
        FileSession.prototype.stageBlob = function (path, ...args) {
            if (path === 'blocked.png') throw new Error('测试暂存失败');
            return stageBlob.call(this, path, ...args);
        };
    });
    const {results: [attachment, ...rejected], images} = await ai.run([
        ['preview_screenshot', {path: null}],
        ...['/tmp/a.png', 'C:\\temp\\a.png', 'https://example.com/a.png', '../a.png', 'image.jpg', 12, 'existing.png', 'blocked.png'].map((path) => ['preview_screenshot', {path}]),
    ]);
    expect(attachment.ok).toBe(true);
    expect(rejected.every((result) => result.ok === false)).toBe(true);
    expect(rejected.at(-1).summary).toContain('测试暂存失败');
    expect(images).toHaveLength(1);
    expect(await readFile(page, 'existing.png')).toBe('existing-file-content');
    expect(await readFile(page, 'blocked.png')).toBeNull();
    // 复用文件暂存流程的错误提示，关闭提示后确认没有残留变更。
    const notice = page.getByRole('dialog', {name: 'Notice', exact: true});
    await expect(notice).toContainText('测试暂存失败');
    await notice.getByRole('button', {name: 'OK', exact: true}).click();
    await page.getByRole('button', {name: 'Changes', exact: true}).click();
    await expect(page.locator('.change-row')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('未保存的截图可以回滚，且不留下本地文件或目录', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    await page.getByRole('button', {name: 'Share Preview for Screenshots', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Stop Preview Sharing', exact: true})).toBeVisible({timeout: 10000});
    const staged = await ai.run([['preview_screenshot', {path: 'temporary/revert.png'}]]);
    expect(staged.results[0]).toMatchObject({ok: true, dirty: true});
    await page.getByRole('button', {name: 'Changes', exact: true}).click();
    const change = page.locator('.change-row').filter({has: page.locator('small', {hasText: 'temporary/revert.png'})});
    await expect(change).toBeVisible();
    await change.click({button: 'right'});
    await page.getByRole('menuitem', {name: 'Revert Changes', exact: true}).click();
    await page.getByRole('dialog', {name: 'Revert Changes'}).getByRole('button', {name: 'OK', exact: true}).click();
    await expect(change).toHaveCount(0);
    const read = await ai.run([['read_image', {path: 'temporary/revert.png'}]]);
    expect(read.results[0].ok).toBe(false);
    expect(await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const names = [];
        for await (const [name] of root.entries()) names.push(name);
        return names.includes('temporary');
    })).toBe(false);
});

test('执行期间关闭预览会返回失败，不把旧文档结果作为成功', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    const run = await ai.start([['preview_evaluate', {code: 'document.body.dataset.waiting="yes"; await new Promise(r=>setTimeout(r,10000)); return "旧文档结果";', timeout_ms: 15000}]]);
    await expect(page.frameLocator('.preview-frame').locator('body')).toHaveAttribute('data-waiting', 'yes');
    await page.locator('.preview-header').getByRole('button', {name: 'Close', exact: true}).click();
    const {results} = await ai.finish(run);
    expect(results[0].ok).toBe(false);
    expect(results[0].summary).toMatch(/changed|ready/i);
});

test('预览容器隐藏时 AI 仍可刷新、读取日志和检查 DOM，恢复显示后无需重开', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    await page.locator('.preview-viewport-host').evaluate((host) => { host.style.display = 'none'; });
    const result = await ai.run([
        ['preview_refresh'],
        ['preview_evaluate', {code: 'console.warn("预览隐藏日志"); document.body.dataset.retained="yes";'}],
        ['preview_get_logs', {limit: 15, since: 0}],
        ['preview_inspect', {selector: 'body', limit: 5, include_styles: false, timeout_ms: 5000}],
        ['preview_get_state'],
    ]);
    expect(result.results.every((item) => item.ok)).toBe(true);
    expect(result.results[2].logs.some((entry) => entry.kind === 'console.warn')).toBe(true);
    expect(result.results[3].value).toHaveProperty('elements');
    expect(result.results[4]).toMatchObject({ready: true, viewportReady: false, visible: false, error: null});
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.locator('.preview-viewport-host').evaluate((host) => { host.style.display = ''; });
    await expect(page.frameLocator('.preview-frame').locator('body')).toHaveAttribute('data-retained', 'yes');
    const recovered = await ai.run([['preview_get_state']]);
    expect(recovered.results[0]).toMatchObject({ready: true, viewportReady: true, visible: true});
    expect(recovered.results[0].revision).toBe(result.results[4].revision);
});

test('AI 与用户共用指定视口和恢复控制，缩放不重载页面或清空表单', async ({page}) => {
    const ai = await setup(page);
    const opened = await ai.run([
        ['preview_open', {path: 'index.html'}],
        ['preview_evaluate', {code: 'const input=document.createElement("input");input.id="retained";input.value="保留输入";document.body.append(input);const style=document.createElement("style");style.textContent="h1{color:rgb(0,0,255)}@media(min-width:1000px){h1{color:rgb(255,0,0)}}";document.head.append(style);'}],
    ]);
    const revision = opened.results[0].revision;
    const frame = page.frameLocator('.preview-frame');
    const resized = await ai.run([
        ['preview_set_viewport', {width: 1440, height: 900}],
        ['preview_evaluate', {code: 'return {width:innerWidth,height:innerHeight,value:document.querySelector("#retained").value};'}],
    ]);
    expect(resized.results[0]).toMatchObject({ok: true, revision, viewportReady: true, viewport: {mode: 'fixed', width: 1440, height: 900}});
    expect(resized.results[0].display.scale).toBeLessThan(1);
    expect(resized.results[1]).toMatchObject({ok: true, revision, value: {width: 1440, height: 900, value: '保留输入'}});
    const toggleViewport = page.getByRole('button', {name: 'Toggle Preview Dimensions', exact: true});
    await expect(toggleViewport).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.preview-viewport-controls')).toBeHidden();
    await toggleViewport.click();
    await expect(page.getByRole('spinbutton', {name: 'Preview Width', exact: true})).toHaveValue('1440');
    await expect(page.getByRole('spinbutton', {name: 'Preview Height', exact: true})).toHaveValue('900');
    await expect(frame.locator('h1')).toHaveCSS('color', 'rgb(255, 0, 0)');

    await page.getByRole('combobox', {name: 'Preview Dimension Preset', exact: true}).selectOption('390x844');
    await expect.poll(() => frame.locator('body').evaluate(() => ({width: innerWidth, height: innerHeight}))).toEqual({width: 390, height: 844});
    await expect(frame.locator('h1')).toHaveCSS('color', 'rgb(0, 0, 255)');
    await page.getByRole('spinbutton', {name: 'Preview Width', exact: true}).fill('1200');
    await page.getByRole('spinbutton', {name: 'Preview Height', exact: true}).fill('800');
    await page.getByRole('button', {name: 'Apply Preview Dimensions', exact: true}).click();
    await expect.poll(() => frame.locator('body').evaluate(() => ({width: innerWidth, height: innerHeight}))).toEqual({width: 1200, height: 800});
    await expect(page.getByRole('combobox', {name: 'Preview Dimension Preset', exact: true})).toHaveValue('custom');
    await toggleViewport.click();
    await expect(page.locator('.preview-viewport-controls')).toBeHidden();
    expect(await frame.locator('body').evaluate(() => ({width: innerWidth, height: innerHeight}))).toEqual({width: 1200, height: 800});
    await expect(frame.locator('#retained')).toHaveValue('保留输入');
    await toggleViewport.click();

    const reset = await ai.run([['preview_set_viewport', {reset: true}], ['preview_set_viewport', {width: 0, height: 900}]]);
    expect(reset.results[0]).toMatchObject({ok: true, revision, viewportReady: true, viewport: {mode: 'container'}, display: {scale: 1}});
    expect(reset.results[1].ok).toBe(false);
    await expect(page.getByRole('combobox', {name: 'Preview Dimension Preset', exact: true})).toHaveValue('container');
    const container = await page.locator('.preview-viewport-host').evaluate((node) => ({width: node.clientWidth, height: node.clientHeight}));
    expect(await frame.locator('body').evaluate(() => ({width: innerWidth, height: innerHeight}))).toEqual(container);
    await expect(frame.locator('#retained')).toHaveValue('保留输入');
    expect(await page.evaluate(() => window.displayRequests)).toBe(0);
});

test('执行预览脚本期间切换编辑文件不会中断请求或丢失 DOM 状态', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    const run = await ai.start([['preview_evaluate', {code: 'document.body.dataset.waiting="yes"; await new Promise(resolve => window.finishInspection=resolve); return document.querySelector("h1").textContent;', timeout_ms: 15000}]]);
    const frame = page.frameLocator('.preview-frame');
    await expect(frame.locator('body')).toHaveAttribute('data-waiting', 'yes');
    await page.getByRole('button', {name: 'Explorer', exact: true}).click();
    await page.locator('.file-tree').getByTitle('main.js', {exact: true}).click();
    await frame.locator('body').evaluate(() => window.finishInspection());
    // 返回 AI 面板只改变界面，不应使已经完成的预览结果过期。
    await page.getByRole('button', {name: 'AI Assistant', exact: true}).click();
    const {results} = await ai.finish(run);
    expect(results[0]).toMatchObject({ok: true, value: 'Original'});
    await expect(frame.locator('body')).toHaveAttribute('data-waiting', 'yes');
});

test('停止 AI 立即结束预览脚本等待，不继续执行后续工具', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    const run = await ai.start([
        ['preview_evaluate', {code: 'document.body.dataset.waiting="yes"; await new Promise(()=>{});', timeout_ms: 30000}],
        ['preview_evaluate', {code: 'document.querySelector("h1").textContent="不应执行";'}],
    ]);
    await expect(page.frameLocator('.preview-frame').locator('body')).toHaveAttribute('data-waiting', 'yes');
    await page.getByRole('button', {name: 'Stop AI task', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Stop AI task', exact: true})).toBeDisabled();
    expect(ai.requests).toHaveLength(run.startIndex + 1);
    await expect(page.frameLocator('.preview-frame').locator('h1')).toHaveText('Original');
});

test('截图编码期间停止共享会丢弃结果，不保存也不附图', async ({page}) => {
    const ai = await setup(page);
    await ai.run([['preview_open', {path: 'index.html'}]]);
    await page.getByRole('button', {name: 'Share Preview for Screenshots', exact: true}).click();
    await expect(page.getByRole('button', {name: 'Stop Preview Sharing', exact: true})).toBeVisible({timeout: 10000});
    await page.evaluate(() => {
        const toBlob = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
            toBlob.call(this, (blob) => { window.finishScreenshot = () => callback(blob); }, ...args);
        };
    });
    const run = await ai.start([['preview_screenshot', {path: 'stopped.png'}]]);
    await expect.poll(() => page.evaluate(() => typeof window.finishScreenshot)).toBe('function');
    await page.getByRole('button', {name: 'Stop Preview Sharing', exact: true}).click();
    await page.evaluate(() => window.finishScreenshot());
    const {results, images} = await ai.finish(run);
    expect(results[0].ok).toBe(false);
    expect(images).toHaveLength(0);
    expect(await readFile(page, 'stopped.png')).toBeNull();
});

async function readFile(page, path, binary = false) {
    return page.evaluate(async ({path, binary}) => {
        try {
            let directory = await navigator.storage.getDirectory();
            const parts = path.split('/');
            const name = parts.pop();
            for (const part of parts) directory = await directory.getDirectoryHandle(part);
            const file = await (await directory.getFileHandle(name)).getFile();
            return binary ? [...new Uint8Array(await file.arrayBuffer())] : file.text();
        } catch (error) {
            if (error.name === 'NotFoundError') return null;
            throw error;
        }
    }, {path, binary});
}

async function connectBrowser(page, url = 'https://example.org/') {
    await page.evaluate(url => {
        window.gtoolsBrowser = async (action, args) => {
            if (action === 'cookies') {
                window.cookieRequest = args;
                return {cookies: [{name: 'theme', path: '/', http_only: true}]};
            }
            if (action === 'show') window.shownTab = args.tab_id;
            if (action === 'evaluate') return {width: 360, height: 720};
            if (action === 'screenshot') {
                const data = document.createElement('canvas').toDataURL().split(',')[1];
                return {data, width: 300, height: 150};
            }
            return {tab_id: 'sample', url, revision: 1, title: 'Example'};
        };
        window.dispatchEvent(new Event('gtools-browser-change'));
    }, url);
}

test('浏览器助手按宿主能力启用，查看网页定位原标签，截图只通过图片传给模型', async ({page}) => {
    const ai = await setup(page);
    const {request} = await ai.run([['get_tool_availability', {names: ['browser_open']}]]);
    expect(request.tools.some(tool => tool.name === 'browser_open')).toBe(false);
    await connectBrowser(page);
    // 同一会话从断开变为连接后，首个模型请求就要带上浏览器工具。
    const next = ai.requests.length;
    const {results, images} = await ai.run([
        ['browser_open', {url: 'https://example.org/'}], ['browser_screenshot', {tab_id: 'sample'}],
        ['get_tool_availability', {names: ['browser_open', 'browser_tabs']}],
    ]);
    expect(ai.requests[next].tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['browser_open', 'browser_tabs']));
    expect(results[2].tools.map(tool => tool.available)).toEqual([true, true]);
    expect(results[0]).toMatchObject({ok: true, tab_id: 'sample'});
    expect(results[1]).toMatchObject({ok: true, width: 300, viewport_css: {width: 360}});
    expect(JSON.stringify(results)).not.toContain('base64');
    expect(images).toHaveLength(1);
    await page.getByRole('button', {name: 'View page'}).click();
    expect(await page.evaluate(() => window.shownTab)).toBe('sample');
});

test('Cookie 工具沿用当前标签的版本与地址，不需要工作区', async ({page}) => {
    const ai = await setup(page, {openWorkspace: false});
    await connectBrowser(page);
    const {request, results} = await ai.run([
        ['browser_cookies', {action: 'list', tab_id: 'sample', url: 'https://other.example.org/'}],
    ]);
    const tool = request.tools.find(tool => tool.name === 'browser_cookies');
    expect(tool.parameters.properties.action.enum).toEqual(['list', 'set', 'delete', 'clear', 'import']);
    expect(await page.evaluate(() => window.cookieRequest)).toEqual({tab_id: 'sample', revision: 1, operation: 'list'});
    expect(results[0]).toMatchObject({ok: true, cookies: [{name: 'theme', path: '/', http_only: true}]});
});

test('按凭据名直接导入整串 Cookie，模型和对话不接收原文', async ({page}) => {
    const secret = 'sample-private-' + 'a'.repeat(2100) + '==';
    const ai = await setup(page, {files: {'env.ini': `SITE="Cookie: theme=dark; layout=${secret};"`}});
    await connectBrowser(page);
    const load = await ai.run([['load_credentials', {path: 'env.ini'}]]);
    expect(load.results[0]).toMatchObject({ok: true, loaded_keys: ['SITE']});
    const {results} = await ai.run([['browser_cookies', {tab_id: 'sample', action: 'import', credentials: ['SITE']}]]);
    expect(results[0]).toMatchObject({ok: true, imported: 2});
    expect(await page.evaluate(() => window.cookieRequest)).toEqual({
        tab_id: 'sample', revision: 1, operation: 'set', name: 'layout', value: secret, http_only: true,
    });
    expect(JSON.stringify(ai.requests)).not.toContain('sample-private');
    await page.locator('.ai-tool-toggle').filter({hasText: 'browser_cookies'}).last().click();
    await expect(page.locator('.ai-tool-details').last()).toContainText('SITE');
    await expect(page.locator('.ai-chat-messages')).not.toContainText('sample-private');
});

test('Cookie 凭据缺失、格式错误或同名项有歧义时不写入任何一项', async ({page}) => {
    const ai = await setup(page, {files: {'env.ini': 'BAD=a=sample-private; broken\nDUP=a=1; a=2\nEMPTY='}});
    await connectBrowser(page);
    await ai.run([['load_credentials', {path: 'env.ini'}]]);
    const {results} = await ai.run(['MISSING', 'BAD', 'DUP', 'EMPTY'].map(key =>
        ['browser_cookies', {tab_id: 'sample', action: 'import', credentials: [key]}]));
    expect(results.map(item => item.summary)).toEqual([
        'Credentials not loaded: MISSING', 'Invalid Cookie header', 'Duplicate cookie name in Cookie header', 'Empty Cookie header',
    ]);
    expect(await page.evaluate(() => window.cookieRequest)).toBeUndefined();
    expect(JSON.stringify(ai.requests)).not.toContain('sample-private');
});

test('HTTP 网页填表和表达式只使用本次声明的键，凭据不进入原始调用和默认结果', async ({page}) => {
    const sample = 'sample-private-"\\${NAME}';
    const ai = await setup(page, {files: {'env.ini': `FIELD=${sample}\nOTHER=sample-hidden`}});
    const target = await page.context().newPage();
    const url = 'http://example.org:8080/';
    await target.route(url, route => route.fulfill({
        contentType: 'text/html', body: '<input aria-label="Field" type="password">',
    }));
    await target.goto(url);
    await page.bringToFront();
    // 在独立页面执行与宿主收到的相同表达式，避免把目标页面状态混进编辑器。
    await page.exposeFunction('runOnTarget', script => target.evaluate(script));
    await connectBrowser(page, url);
    await page.evaluate(() => {
        const call = window.gtoolsBrowser;
        window.gtoolsBrowser = (action, args) => action === 'evaluate' ? window.runOnTarget(args.script) : call(action, args);
    });
    const {results, request} = await ai.run([['load_credentials', {path: 'env.ini'}], ['browser_snapshot', {tab_id: 'sample'}]]);
    for (const name of ['browser_fill', 'browser_evaluate']) {
        expect(request.tools.find(tool => tool.name === name).parameters.properties.credentials.items.type).toBe('string');
    }
    const ref = results[1].snapshot.match(/"Field".*?\[ref=([^\]]+)/)[1];
    const args = {tab_id: 'sample', credentials: ['FIELD']};
    const fill = ['browser_fill', {...args, ref, text: 'test-${FIELD}'}];
    const expression = 'Promise.resolve({matches: document.querySelector("input").value === `test-${credentials.FIELD}`, keys: Object.keys(credentials)})';
    const evaluate = ['browser_evaluate', {...args, code: expression}];
    const invalid = await ai.run([
        ['browser_fill', {...args, ref, text: '${OTHER}'}],
        ['browser_evaluate', {...args, credentials: ['MISSING'], code: 'true'}],
    ]);
    expect(invalid.results.every(result => !result.ok)).toBe(true);
    await expect(target.locator('input')).toHaveValue('');
    const {results: [filled, evaluated]} = await ai.run([fill, evaluate]);
    expect(filled.ok).toBe(true);
    await expect(target.locator('input')).toHaveValue('test-' + sample);
    expect(evaluated).toMatchObject({ok: true, value: {matches: true, keys: ['FIELD']}});
    await page.locator('.ai-tool-toggle').filter({hasText: 'browser_fill'}).last().click();
    await expect(page.locator('.ai-tool-details').last()).toContainText('test-${FIELD}');
    await expect(page.locator('.ai-chat-messages')).not.toContainText('sample-private');
    expect(await target.evaluate(() => Object.hasOwn(window, 'credentials'))).toBe(false);
    expect(JSON.stringify(ai.requests)).not.toContain('sample-private');
    expect(JSON.stringify(ai.requests)).not.toContain('sample-hidden');
    await target.close();
});

test('浏览器截图只在指定路径时暂存，保存前能读回原图，不能覆盖已有文件', async ({page}) => {
    const ai = await setup(page);
    await connectBrowser(page);
    const path = 'screenshots/browser.png';
    const capture = path => ['browser_screenshot', {tab_id: 'sample', path}];
    const staged = await ai.run([capture(path)]);
    const tool = staged.request.tools.find(tool => tool.name === 'browser_screenshot');
    expect(tool.parameters.properties).toHaveProperty('path');
    expect(staged.results[0]).toMatchObject({ok: true, image_path: path, dirty: true, mime_type: 'image/png'});
    expect(staged.images).toHaveLength(1);
    expect(JSON.stringify(staged.results)).not.toContain('base64');
    const bytes = [...Buffer.from(staged.images[0].image_url.split(',')[1], 'base64')];
    expect(staged.results[0].size).toBe(bytes.length);
    expect(await readFile(page, path, true)).toBeNull();

    const rejected = await ai.run([path, 'existing.png', '../escape.png', '/absolute.png', 'test.jpg'].map(capture));
    expect(rejected.results.every(result => !result.ok)).toBe(true);
    expect(rejected.images).toHaveLength(0);
    expect(await readFile(page, 'existing.png')).toBe('existing-file-content');
    const read = await ai.run([['read_image', {path}]]);
    expect(read.images[0].image_url).toBe(staged.images[0].image_url);
    await page.getByRole('button', {name: 'Changes', exact: true}).click();
    const change = page.locator('.change-row').filter({has: page.locator('small', {hasText: path})});
    await change.getByRole('checkbox').check();
    await page.getByRole('button', {name: 'Save Selected', exact: true}).click();
    await expect(change).toHaveCount(0);
    expect(await readFile(page, path, true)).toEqual(bytes);
});

test('没有工作区时浏览器截图仍可附图，指定保存路径才需要工作区', async ({page}) => {
    const ai = await setup(page, {openWorkspace: false});
    await connectBrowser(page);
    const {results, images} = await ai.run([undefined, null, '  ', 'page.png'].map(path =>
        ['browser_screenshot', {tab_id: 'sample', path}]));
    expect(results.map(result => result.ok)).toEqual([true, true, true, false]);
    expect(images).toHaveLength(3);
});
