import {expect, test} from '@playwright/test';
import {mockSandbox} from './preview-relay.js';

test.beforeEach(async ({page}) => mockSandbox(page));

const files = [
    {path: 'site/index.html', mimeType: 'text/html', content: '<link rel="stylesheet" href="css/main.css"><style>#inline{background-image:url(../images/tile.svg)}</style><h1>Hello</h1><div id="inline">Inline</div><div id="attr" style="background:url(../images/tile.svg)">Attribute</div><img src="../images/tile.svg"><a href="pages/next.html#target">Next</a><script src="js/app.js"></script>'},
    {path: 'site/css/main.css', mimeType: 'text/css', content: '@import "nested/base.css"; h1{color:rgb(12,34,56);background-image:url(../../images/tile.svg)}'},
    {path: 'site/css/nested/base.css', mimeType: 'text/css', content: 'body{background:rgb(240,241,242)} #inline{border:3px solid red;background-size:7px 9px}'},
    {path: 'site/js/app.js', mimeType: 'text/javascript', content: 'document.querySelector("h1").dataset.script="loaded"; console.warn("linked warning");'},
    {path: 'images/tile.svg', mimeType: 'image/svg+xml', content: '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="9"><rect width="7" height="9" fill="red"/></svg>'},
    {path: 'site/pages/next.html', mimeType: 'text/html', content: '<h1 id="target">Next page</h1><a href="../index.html">Home</a>'},
];

async function setup(page, input = files, {onDemand = false, withStat = true, maxBytes} = {}) {
    await page.goto('/test/runtime-harness.html');
    await page.evaluate(async ({input, onDemand, withStat, maxBytes}) => {
        const {createPreviewSession} = await import('/src/shared/preview/index.js');
        window.files = input;
        const image = input.find((file) => file.mimeType === 'image/svg+xml');
        if (image) image.content = new Blob([image.content], {type: image.mimeType});
        document.body.innerHTML = '<button id="capture">Capture</button><iframe id="preview" style="width:640px;height:400px"></iframe>';
        window.reads = [];
        const source = {
            maxBytes,
            async readFile(path) {
                reads.push(path);
                const file = input.find(item => item.path === path);
                return file ? {content: file.content, mimeType: file.mimeType} : null;
            },
        };
        if (withStat) source.stat = async path => {
            const file = input.find(item => item.path === path);
            return file ? {version: file.version || 'v1'} : null;
        };
        window.session = createPreviewSession(onDemand ? source : input);
        window.detach = session.attachFrame(document.querySelector('#preview'));
        window.captureError = '';
        document.querySelector('button').onclick = () => session.startCapture().catch((error) => { window.captureError = error.message; });
        await session.open(input[0].path);
    }, {input, onDemand, withStat, maxBytes});
    await ready(page);
}

async function ready(page) {
    // 调试桥就绪时，页面的异步资源可能还没加载完。
    await expect.poll(() => page.evaluate(() => session.getState().pageState?.loadEventFired)).toBe(true);
}

test('跨域预览使用原生 URL 加载脚本、图片和嵌套样式，无法读取宿主页面', async ({page}) => {
    await setup(page);
    const frame = page.frameLocator('#preview');
    await expect(frame.locator('h1')).toHaveAttribute('data-script', 'loaded');
    await expect(frame.locator('h1')).toHaveCSS('color', 'rgb(12, 34, 56)');
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(240, 241, 242)');
    await expect(frame.locator('#inline')).toHaveCSS('border-top-width', '3px');
    expect(await frame.locator('img').evaluate((image) => image.naturalWidth)).toBe(7);
    const preview = page.locator('#preview');
    const src = await preview.getAttribute('src');
    expect(src).toMatch(/\/site\/index\.html$/);
    expect(await preview.getAttribute('srcdoc')).toBeNull();
    const tile = new URL('../images/tile.svg', src).href;
    for (const selector of ['h1', '#inline', '#attr']) {
        await expect(frame.locator(selector)).toHaveCSS('background-image', 'url("' + tile + '")');
    }
    expect(await preview.getAttribute('sandbox')).toContain('allow-same-origin');
    expect(await page.evaluate(() => document.querySelector('#preview').contentDocument)).toBeNull();
    const isolation = await page.evaluate(() => session.evaluate({code: 'try { return parent.document.body.innerHTML } catch(e) { return e.name }'}));
    expect(isolation).toMatchObject({path: 'site/index.html', value: 'SecurityError'});
    await frame.getByRole('link', {name: 'Next', exact: true}).click();
    await expect(frame.locator('h1')).toHaveText('Next page');
    await ready(page);
    expect(await page.evaluate(() => session.getState().path)).toBe('site/pages/next.html');
});

test('inspect/evaluate await, mutate, bound values, report logs/errors, reject stale operations and refresh', async ({page}) => {
    await setup(page);
    const result = await page.evaluate(() => session.evaluate({code: 'await new Promise(r=>setTimeout(r,10)); document.querySelector("h1").textContent=args.title; return {title:document.querySelector("h1").textContent}', args: {title: 'Changed'}}));
    expect(result).toMatchObject({path: 'site/index.html', value: {title: 'Changed'}});
    const summary = await page.evaluate(() => session.inspect({selector: 'h1'}));
    expect(summary.value.elements[0].text).toBe('Changed');
    expect(summary.value.elements[0].rect.width).toBeGreaterThan(0);
    const failed = await page.evaluate(() => session.evaluate({code: 'throw new Error("Expected failure")'}).catch((error) => ({name: error.name, message: error.message})));
    expect(failed.message).toBe('Expected failure');
    const bounded = await page.evaluate(() => session.evaluate({code: 'const x={text:"a".repeat(50000)}; x.self=x; return x'}));
    expect(JSON.stringify(bounded).length).toBeLessThan(21000);
    const timeout = await page.evaluate(() => session.evaluate({code: 'await new Promise(()=>{})', timeoutMs: 100}).catch((error) => ({name: error.name})));
    expect(timeout.name).toBe('TimeoutError');
    await page.evaluate(() => session.evaluate({code: 'console.error("evaluation error"); setTimeout(()=>{throw new Error("runtime failure")}); Promise.reject(new Error("rejection failure")); const img=new Image(); img.src="data:image/png,broken"; document.body.append(img)'}));
    await expect.poll(() => page.evaluate(() => session.getErrors().map(entry => entry.kind).sort())).toEqual(['resource', 'runtime', 'unhandledrejection']);
    expect(await page.evaluate(() => session.getLogs().map(entry => entry.kind))).toEqual(['console.warn', 'console.error']);
    expect(await page.evaluate(() => session.getErrors({limit: 2}).length)).toBe(2);
    const stale = await page.evaluate(async () => {
        const pending = session.evaluate({code: 'await new Promise(r=>setTimeout(r,500)); return 1'}).catch((error) => error.message);
        await session.refresh();
        return pending;
    });
    expect(stale).toContain('changed');
    await ready(page);
    await expect(page.frameLocator('#preview').locator('h1')).toHaveText('Hello');
    await page.evaluate(() => session.evaluate({code: 'for(let i=0;i<300;i++)console.warn(i)'}));
    expect(await page.evaluate(() => session.getLogs({limit: 500}).length)).toBe(200);
});

test('控制台保留最近日志，警告和错误输出只进入日志列表，刷新清空调试记录', async ({page}) => {
    await setup(page, [{path: 'site/index.html', mimeType: 'text/html', content: '<h1>Console</h1>'}]);
    await page.evaluate(() => session.evaluate({code: `
        console.log('start', {count: 2});
        console.info('info');
        console.debug('debug');
        console.warn('warning');
        console.error('failure');
    `}));
    const logs = await page.evaluate(() => session.getLogs());
    expect(logs.map(entry => entry.kind)).toEqual(['console.log', 'console.info', 'console.debug', 'console.warn', 'console.error']);
    expect(logs[0].value).toEqual(['start', {count: 2}]);
    expect(await page.evaluate(() => session.getErrors())).toEqual([]);
    expect(await page.evaluate(() => session.getLogs({limit: 2}))).toEqual(logs.slice(-2));
    expect(await page.evaluate(since => session.getLogs({since}), logs.at(-1).timestamp + 1)).toEqual([]);
    await page.evaluate(() => session.evaluate({code: 'for (let i = 0; i < 250; i++) console.log(i);'}));
    const recent = await page.evaluate(() => session.getLogs({limit: 200}));
    expect(recent).toHaveLength(200);
    expect(recent[0].value).toEqual([50]);
    expect(recent.at(-1).value).toEqual([249]);
    await page.evaluate(() => session.refresh());
    expect(await page.evaluate(() => [session.getLogs(), session.getErrors()])).toEqual([[], []]);
});

test('外链普通脚本和模块的运行时错误指向工作区原文件和行号', async ({page}) => {
    await setup(page, [
        {path: 'site/index.html', mimeType: 'text/html', content: '<script src="js/plain.js"></script><script type="module" src="js/main.js"></script>'},
        {path: 'site/js/plain.js', mimeType: 'text/javascript', content: 'const plain = 1;\nthrow new Error("plain failure");'},
        {path: 'site/js/main.js', mimeType: 'text/javascript', content: 'import "./dep.js";\nconst moduleValue = 2;\nthrow new Error("module failure");'},
        {path: 'site/js/dep.js', mimeType: 'text/javascript', content: 'export default 0;'},
    ], {onDemand: true});
    await expect.poll(() => page.evaluate(() => session.getErrors().map(entry => entry.value?.stack))).toEqual(expect.arrayContaining([
        expect.stringContaining('site/js/plain.js:2:'),
        expect.stringContaining('site/js/main.js:3:'),
    ]));
});

test('内联脚本与外部语法错误保留原始行号，静态资源缺失可定位', async ({page}) => {
    await setup(page, [
        {path: 'site/index.html', mimeType: 'text/html', content: '<body>\n<script>\nthrow new Error("inline");\n</script>\n<script src="bad.js"></script><img src="missing.png">'},
        {path: 'site/bad.js', mimeType: 'text/javascript', content: 'const x = 1;\nconst broken = ;'},
    ]);
    await expect.poll(() => page.evaluate(() => session.getErrors().map(entry => entry.location))).toEqual(expect.arrayContaining([
        expect.stringMatching(/^site\/index.html:3:/), expect.stringMatching(/^site\/bad.js:2:/),
    ]));
    expect(await page.evaluate(() => session.getRequests())).toContainEqual(expect.objectContaining({workspacePath: 'site/missing.png', status: 404}));
});

test('调试输出保留原始堆栈、资源地址和请求失败信息', async ({page}) => {
    await page.route('https://assets.example.invalid/**', route => route.abort());
    await setup(page, [
        {path: 'site/index.html', mimeType: 'text/html', content: '<body><img src="dot.svg?size=2#icon"><script>\nwindow.problem = new Error("inline"); throw problem;\n</script></body>'},
        {path: 'site/dot.svg', mimeType: 'image/svg+xml', content: '<svg xmlns="http://www.w3.org/2000/svg"/>'},
    ]);
    const raw = await page.frameLocator('#preview').locator('body').evaluate(async () => {
        const url = 'https://assets.example.invalid/img?v=1&v=2#tile';
        const image = new Image();
        document.body.append(image);
        image.src = url;
        await image.decode().catch(() => {});
        const failure = await fetch(url).catch(error => error.message);
        return {stack: window.problem.stack, failure, url, image: document.querySelector('img').src};
    });
    expect(raw.image).toMatch(/\/site\/dot\.svg\?size=2#icon$/);
    await expect.poll(() => page.evaluate(() => session.getErrors())).toEqual(expect.arrayContaining([
        expect.objectContaining({kind: 'runtime', value: expect.objectContaining({stack: raw.stack})}),
        expect.objectContaining({kind: 'resource', value: expect.objectContaining({url: raw.url})}),
    ]));
    await expect.poll(() => page.evaluate(() => session.getRequests())).toEqual(expect.arrayContaining([
        expect.objectContaining({workspacePath: 'site/dot.svg', status: 200}),
        expect.objectContaining({url: raw.url, kind: 'fetch', error: raw.failure}),
    ]));
});

test('full file replacement refreshes dependencies, latest update wins, reset retains files and dispose detaches', async ({page}) => {
    await setup(page);
    await page.evaluate(async () => {
        const modified = files.map((file) => file.path.endsWith('main.css') ? {...file, content: 'h1{color:rgb(1,2,3)}'} : file);
        await Promise.all([session.setFiles(files), session.setFiles(modified)]);
    });
    await ready(page);
    await expect(page.frameLocator('#preview').locator('h1')).toHaveCSS('color', 'rgb(1, 2, 3)');
    await page.evaluate(async () => { session.reset(); await session.open('site/index.html'); });
    await ready(page);
    await expect(page.frameLocator('#preview').locator('h1')).toHaveCSS('color', 'rgb(1, 2, 3)');
    await page.evaluate(() => session.setFiles([]));
    expect(await page.evaluate(() => session.getState().error)).toContain('File not found');
    await expect(page.frameLocator('#preview').locator('body')).toBeEmpty();
    await page.evaluate(() => { detach(); session.dispose(); session.dispose(); });
    expect(await page.evaluate(() => session.getState())).toMatchObject({disposed: true, attached: false, path: ''});
    await expect(page.locator('iframe[hidden]')).toHaveCount(0);
});

test('Markdown preview and nested CSS imports resolve from their referencing file', async ({page}) => {
    await setup(page, [
        {path: 'docs/readme.md', mimeType: 'text/markdown', content: '# Markdown\n\n![tile](../images/tile.svg)\n\n[Next](../site/pages/next.html)'},
        ...files,
    ]);
    await expect(page.frameLocator('#preview').getByRole('heading', {name: 'Markdown'})).toBeVisible();
    expect(await page.frameLocator('#preview').locator('img').evaluate((image) => image.naturalWidth)).toBe(7);
    await page.frameLocator('#preview').getByRole('link', {name: 'Next'}).click();
    await expect(page.frameLocator('#preview').locator('h1')).toHaveText('Next page');
});

test('open waits for readiness and inspect summarizes visible controls without password values', async ({page}) => {
    await setup(page, [{path: 'index.html', mimeType: 'text/html', content: `
        <style>.hidden { display: none; } button { color: rgb(12,34,56); }</style>
        <label for="email">Email</label><input id="email" value="sample@example.com">
        <input id="password" type="password" value="secret">
        <input id="choice" type="checkbox" checked><button disabled>Submit</button>
        <div class="hidden">Hidden content</div>
    `}]);
    const result = await page.evaluate(async () => {
        await session.refresh();
        return session.inspect({includeStyles: true});
    });
    expect(result.path).toBe('index.html');
    const nodes = result.value.elements;
    expect(nodes.find((node) => node.id === 'email')).toMatchObject({name: 'Email', value: 'sample@example.com'});
    expect(nodes.find((node) => node.id === 'password')).not.toHaveProperty('value');
    expect(nodes.find((node) => node.id === 'choice')).toMatchObject({checked: true});
    expect(nodes.find((node) => node.tag === 'button')).toMatchObject({disabled: true, styles: {color: 'rgb(12, 34, 56)'}});
    expect(nodes.some((node) => node.text === 'Hidden content')).toBe(false);
    expect(await page.evaluate(async () => (await session.inspect({limit: 2})).value.truncated)).toBe(true);
});

async function mockCapture(page, mode = 'success') {
    await page.evaluate((mode) => {
        window.captureMock = {stopped: 0, crops: 0, requests: [], constraints: []};
        window.CropTarget = {fromElement: async (element) => { if (element.tagName !== 'IFRAME') throw new Error('Expected preview-only target'); return {}; }};
        Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {configurable: true, value: async (options) => {
            captureMock.requests.push(options);
            if (mode === 'cancel') throw new DOMException('Permission cancelled', 'NotAllowedError');
            const canvas = document.createElement('canvas');
            canvas.width = 320; canvas.height = 180;
            const paint = () => { const ctx = canvas.getContext('2d'); ctx.fillStyle = 'rgb(255,0,0)'; ctx.fillRect(0,0,320,180); };
            paint();
            const stream = canvas.captureStream(10);
            const interval = setInterval(paint, 50);
            const track = stream.getVideoTracks()[0];
            const stop = track.stop.bind(track);
            track.stop = () => { captureMock.stopped++; clearInterval(interval); stop(); };
            track.getSettings = () => ({displaySurface: mode === 'wrong' ? 'monitor' : 'browser'});
            track.applyConstraints = async (constraints) => { captureMock.constraints.push(constraints); };
            track.cropTo = async () => { captureMock.crops++; if (mode === 'crop-fail') throw new Error('Wrong tab or crop failure'); };
            captureMock.end = () => { track.stop(); track.dispatchEvent(new Event('ended')); };
            return stream;
        }});
        if (mode === 'unsupported') delete window.CropTarget;
    }, mode);
}

for (const mode of ['unsupported', 'cancel', 'wrong', 'crop-fail']) {
    test(`capture mock: ${mode} fails clearly and releases acquired tracks`, async ({page}) => {
        await setup(page);
        await mockCapture(page, mode);
        await page.locator('#capture').click();
        await expect.poll(() => page.evaluate(() => session.getState().capture.status)).toBe('error');
        expect(await page.evaluate(() => captureError)).not.toBe('');
        expect(await page.evaluate(() => captureMock.stopped)).toBe(['wrong', 'crop-fail'].includes(mode) ? 1 : 0);
    });
}

test('capture mock: crop, real video/canvas PNG, refresh preservation, stale screenshot, ended/stop/restart/detach', async ({page}) => {
    await setup(page);
    await mockCapture(page);
    await page.locator('#capture').click();
    await expect.poll(() => page.evaluate(() => session.getState().capture.status)).toBe('active');
    const result = await page.evaluate(async () => {
        const image = await session.screenshot();
        const bitmap = await createImageBitmap(image.blob);
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const ctx = canvas.getContext('2d'); ctx.drawImage(bitmap, 0, 0);
        return {...image, blob: {type: image.blob.type, size: image.blob.size}, pixel: [...ctx.getImageData(10,10,1,1).data]};
    });
    expect(result).toMatchObject({width: 320, height: 180, path: 'site/index.html', blob: {type: 'image/png'}, pixel: [255,0,0,255]});
    expect(result.blob.size).toBeGreaterThan(100);
    expect(await page.evaluate(() => captureMock.requests[0].video)).toEqual({frameRate: {ideal: 1}});
    expect(await page.evaluate(() => captureMock.constraints[0])).toEqual({frameRate: {ideal: 1, max: 1}});
    await page.evaluate(() => session.refresh());
    await ready(page);
    expect(await page.evaluate(() => session.getState().capture.status)).toBe('active');
    expect(await page.evaluate(() => captureMock.stopped)).toBe(0);
    expect(await page.evaluate(async () => {
        const pending = session.screenshot().then(() => 'unexpected', (error) => error.message);
        await session.refresh();
        return pending;
    })).toContain('changed');
    await page.evaluate(() => captureMock.end());
    expect(await page.evaluate(() => session.getState().capture.status)).toBe('ended');
    await page.locator('#capture').click();
    await expect.poll(() => page.evaluate(() => session.getState().capture.status)).toBe('active');
    await page.evaluate(() => session.stopCapture());
    expect(await page.evaluate(() => session.getState().capture.status)).toBe('idle');
    await page.locator('#capture').click();
    await expect.poll(() => page.evaluate(() => session.getState().capture.status)).toBe('active');
    await page.evaluate(() => detach());
    expect(await page.evaluate(() => session.getState().capture.status)).toBe('idle');
});

test('按需预览仅检查依赖，内容未变保留表单，批量变更只重载一次并可补齐缺失文件', async ({page}) => {
    await setup(page, [
        {path: 'site/index.html', mimeType: 'text/html', content: '<input><h1>标题</h1><link rel="stylesheet" href="css/main.css"><link rel="stylesheet" href="late.css">'},
        ...files.slice(1),
    ], {onDemand: true});
    const frame = page.frameLocator('#preview');
    const revision = () => page.evaluate(() => session.getState().revision);
    const initial = await revision();
    await frame.locator('input').fill('保留');
    expect(await page.evaluate(() => session.getDependencies())).toEqual(expect.arrayContaining([
        'site/index.html', 'site/css/main.css', 'site/css/nested/base.css', 'images/tile.svg', 'site/late.css',
    ]));
    expect(await page.evaluate(async () => {
        reads.length = 0;
        await session.notifyChanges(['site/pages/next.html']);
        await session.checkChanges();
        return reads;
    })).not.toContain('site/pages/next.html');
    await page.evaluate(async () => {
        const image = files.find(file => file.path === 'images/tile.svg');
        image.content = image.content.slice(0, image.content.size, image.mimeType);
        image.version = 'v2';
        await session.checkChanges();
        await session.notifyChanges(['site/css/main.css']);
    });
    expect(await revision()).toBe(initial);
    await expect(frame.locator('input')).toHaveValue('保留');

    // 即使版本号未变，显式通知的依赖也必须核对实际内容。
    await page.evaluate(async () => {
        files.find(file => file.path.endsWith('base.css')).content = 'body{background:rgb(1,2,3)}';
        files.find(file => file.path.endsWith('main.css')).content += 'h1{color:rgb(7,8,9)}';
        await session.notifyChanges(['site/css/nested/base.css', 'site/css/main.css', 'site/css/main.css']);
    });
    await expect(frame.locator('body')).toHaveCSS('background-color', 'rgb(1, 2, 3)');
    await expect(frame.locator('h1')).toHaveCSS('color', 'rgb(7, 8, 9)');
    await ready(page);
    expect(await revision()).toBe(initial + 1);
    await page.evaluate(async () => {
        files.push({path: 'site/late.css', mimeType: 'text/css', content: 'h1{font-size:37px}'});
        await session.checkChanges();
    });
    await expect(frame.locator('h1')).toHaveCSS('font-size', '37px');
    expect(await revision()).toBe(initial + 2);
    await page.evaluate(() => session.refresh());
    expect(await revision()).toBe(initial + 3);
    await page.evaluate(() => session.reset());
    expect(await page.evaluate(() => session.getDependencies())).toEqual([]);
    await page.evaluate(() => session.dispose());
});

test('动态读取按页面路径解析，模块按自身路径导入，无版本接口时检查内容，外域和越界不读取工作区', async ({page}) => {
    await page.route('https://preview.example.invalid/**', route => route.fulfill({
        headers: {'Access-Control-Allow-Origin': '*'}, contentType: 'text/plain', body: 'external',
    }));
    await setup(page, [
        {path: 'site/index.html', mimeType: 'text/html', content: '<h1></h1><script type="module" src="./scripts/main.js"></script>'},
        {path: 'site/scripts/main.js', mimeType: 'text/javascript', content: 'import {title} from "./lib/title.js";document.querySelector("h1").textContent=title'},
        {path: 'site/scripts/lib/title.js', mimeType: 'text/javascript', content: 'export const title = "模块";'},
        {path: 'site/data/file one.txt', mimeType: 'text/plain', content: '动态内容'},
        {path: 'shared.json', mimeType: 'application/json', content: '{"count":42}'},
        files.find(file => file.path === 'images/tile.svg'),
    ], {onDemand: true, withStat: false});
    const frame = page.frameLocator('#preview');
    await expect(frame.locator('h1')).toHaveText('模块');
    const initial = await page.evaluate(() => session.getState().revision);
    const values = await frame.locator('body').evaluate(async () => {
        const text = await fetch('./data/file%20one.txt?cache=1#fragment').then(r => r.text());
        const cloned = await fetch(new Request('./data/file%20one.txt').clone()).then(r => r.text());
        const count = await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('GET', '../shared.json?v=1#part');
            xhr.responseType = 'json';
            xhr.onload = () => resolve(xhr.response.count);
            xhr.onerror = () => reject(new Error('XHR 失败'));
            xhr.send();
        });
        const image = new Image();
        await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = () => reject(new Error('图片加载失败'));
            image.src = '../images/tile.svg';
        });
        await fetch('?mode=test#page');
        const missing = await fetch('missing.json');
        await fetch('../../escape.txt').catch(() => {});
        const external = await fetch('https://preview.example.invalid/outside.txt?token=private-query#private-fragment').then(r => r.text());
        return [text, cloned, count, image.naturalWidth, missing.status, external];
    });
    expect(values).toEqual(['动态内容', '动态内容', 42, 7, 404, 'external']);
    await expect.poll(() => page.evaluate(() => session.getRequests())).toEqual(expect.arrayContaining([
        expect.objectContaining({url: './data/file%20one.txt?cache=1#fragment', workspacePath: 'site/data/file one.txt', method: 'GET', status: 200, durationMs: expect.any(Number)}),
        expect.objectContaining({kind: 'workspace', workspacePath: 'site/data/file one.txt', size: 12}),
        expect.objectContaining({url: '../shared.json?v=1#part', workspacePath: 'shared.json', method: 'GET', status: 200}),
        expect.objectContaining({url: 'missing.json', workspacePath: 'site/missing.json', method: 'GET', status: 404}),
        expect.objectContaining({url: 'https://preview.example.invalid/outside.txt?token=private-query#private-fragment', method: 'GET', status: 200}),
    ]));
    const requests = await page.evaluate(() => session.getRequests());
    expect(requests).toContainEqual(expect.objectContaining({url: '?mode=test#page', workspacePath: 'site/index.html'}));
    expect(await page.evaluate(() => session.getRequests({limit: 2}))).toEqual(requests.slice(-2));
    expect(await page.evaluate(since => session.getRequests({since}), requests.at(-1).timestamp + 1)).toEqual([]);
    expect(await page.evaluate(() => session.getDependencies())).toEqual(expect.arrayContaining([
        'site/scripts/lib/title.js', 'site/data/file one.txt', 'shared.json', 'images/tile.svg', 'site/missing.json',
    ]));
    expect(await page.evaluate(() => reads.some(path => /escape|outside/.test(path)))).toBe(false);
    await page.evaluate(() => session.checkChanges());
    expect(await page.evaluate(() => session.getState().revision)).toBe(initial);
    await page.evaluate(async () => {
        files.find(file => file.path === 'shared.json').content = '{"count":43}';
        await session.checkChanges();
    });
    expect(await page.evaluate(() => session.getState().revision)).toBe(initial + 1);
    await expect(frame.locator('h1')).toHaveText('模块');
    expect(await page.evaluate(() => session.getRequests().map(entry => entry.workspacePath))).toEqual([
        'site/index.html', 'site/scripts/main.js', 'site/scripts/lib/title.js',
    ]);
    await page.evaluate(() => session.dispose());
});

test('普通脚本和模块均可动态导入，嵌套模块中的资源相对 import.meta.url 解析', async ({page}) => {
    await setup(page, [
        {path: 'web/index.html', mimeType: 'text/html', content: `<body><img>
            <script>import('./inline.js').then(m => document.body.dataset.inline = m.default)</script>
            <script src="js/plain.js"></script><script type="module" src="js/app.js"></script>`},
        {path: 'web/inline.js', mimeType: 'text/javascript', content: 'export default "内联"'},
        {path: 'web/js/plain.js', mimeType: 'text/javascript', content: `
            const path = "./plain-value.js";
            import(path).then(m => document.body.dataset.plain = m.default);`},
        {path: 'web/js/plain-value.js', mimeType: 'text/javascript', content: 'export default "外链"'},
        {path: 'web/js/app.js', mimeType: 'text/javascript', content: 'const name = "part"; await import(`./lib/${name}.js`);'},
        {path: 'web/js/lib/part.js', mimeType: 'text/javascript', content: `
            import {file} from "./value.js";
            const response = await fetch(new URL(file, import.meta.url));
            document.body.dataset.fetched = await response.text();
            document.querySelector("img").src = new URL("./tile.svg", import.meta.url);`},
        {path: 'web/js/lib/value.js', mimeType: 'text/javascript', content: 'export const file = "./value.txt"'},
        {path: 'web/js/lib/value.txt', mimeType: 'text/plain', content: '模块资源'},
        {...files.find(file => file.path === 'images/tile.svg'), path: 'web/js/lib/tile.svg'},
    ], {onDemand: true});
    const frame = page.frameLocator('#preview');
    await expect(frame.locator('body')).toHaveAttribute('data-inline', '内联');
    await expect(frame.locator('body')).toHaveAttribute('data-plain', '外链');
    await expect(frame.locator('body')).toHaveAttribute('data-fetched', '模块资源');
    await expect.poll(() => frame.locator('img').evaluate(img => img.naturalWidth)).toBe(7);
    expect(await page.evaluate(() => session.getDependencies())).toEqual(expect.arrayContaining([
        'web/js/plain-value.js', 'web/js/lib/value.js', 'web/js/lib/tile.svg', 'web/js/lib/value.txt',
    ]));
});

test('经典和模块 Worker 都能接收启动期间发送的消息，模块 Worker 可导入依赖', async ({page}) => {
    await setup(page, [
        {path: 'web/index.html', mimeType: 'text/html', content: '<body>Worker'},
        {path: 'web/js/classic.js', mimeType: 'text/javascript', content: 'onmessage = e => postMessage(e.data + 1)'},
        {path: 'web/js/module.js', mimeType: 'text/javascript', content: `
            import {n} from "./dep.js";
            self.onmessage = async e => {
                const response = await fetch(new URL("./test.txt", import.meta.url));
                postMessage(await response.text() + (e.data + n));
            };`},
        {path: 'web/js/test.txt', mimeType: 'text/plain', content: '结果'},
        {path: 'web/js/dep.js', mimeType: 'text/javascript', content: 'export const n = 2'},
    ], {onDemand: true});
    const body = page.frameLocator('#preview').locator('body');
    await body.evaluate(el => {
        for (const type of ['classic', 'module']) {
            const worker = new Worker('./js/' + type + '.js', {type});
            worker.onerror = event => { el.dataset[type] = event.message || 'Worker 加载失败'; };
            worker.onmessage = e => {
                el.dataset[type] = e.data;
                worker.terminate();
            };
            worker.postMessage(40);
        }
    });
    await expect(body).toHaveAttribute('data-classic', '41');
    await expect(body).toHaveAttribute('data-module', '结果42');
    expect(await page.evaluate(() => session.getDependencies())).toEqual(expect.arrayContaining(['web/js/dep.js', 'web/js/test.txt']));
});

test('动态创建脚本、样式和音频，并从 srcset 加载图片', async ({page}) => {
    await setup(page, [
        {path: 'web/index.html', mimeType: 'text/html', content: '<body><img srcset="../images/tile.svg 1x">'},
        {path: 'web/main.js', mimeType: 'text/javascript', content: 'document.body.dataset.loaded = "yes"'},
        {path: 'web/js/mod.js', mimeType: 'text/javascript', content: 'import {value} from "./dep.js"; document.body.dataset.module = value'},
        {path: 'web/js/dep.js', mimeType: 'text/javascript', content: 'export const value = "动态模块"'},
        {path: 'web/main.css', mimeType: 'text/css', content: 'body {color: rgb(8, 9, 10)}'},
        files.find(file => file.path === 'images/tile.svg'),
    ], {onDemand: true});
    await page.evaluate(() => {
        // 8 位单声道 PCM，8 kHz，80 个采样点。
        const header = [82,73,70,70,116,0,0,0,87,65,86,69,102,109,116,32,16,0,0,0,1,0,1,0,64,31,0,0,64,31,0,0,1,0,8,0,100,97,116,97,80,0,0,0];
        files.push({path: 'web/tone.wav', mimeType: 'audio/wav', content: new Blob([new Uint8Array([...header, ...Array(80).fill(128)])])});
    });
    const frame = page.frameLocator('#preview');
    const body = frame.locator('body');
    await body.evaluate(el => {
        for (const [src, type] of [['main.js', 'text/javascript'], ['js/mod.js', 'module']]) {
            const script = document.createElement('script');
            script.type = type;
            script.src = src;
            el.append(script);
        }
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'main.css';
        document.head.append(link);
        const audio = new Audio('tone.wav');
        audio.onloadedmetadata = () => { el.dataset.duration = audio.duration; };
        el.append(audio);
    });
    await expect(body).toHaveAttribute('data-loaded', 'yes');
    await expect(body).toHaveAttribute('data-module', '动态模块');
    await expect(body).toHaveCSS('color', 'rgb(8, 9, 10)');
    await expect(body).toHaveAttribute('data-duration', '0.01');
    await expect.poll(() => frame.locator('img').evaluate(img => img.naturalWidth)).toBe(7);
});

test('动态 HTML 图片、样式标签和行内背景均按预览页目录加载', async ({page}) => {
    await setup(page, [
        {path: 'web/index.html', mimeType: 'text/html', content: '<main></main><div id="sheet"></div><div id="direct"></div><div id="property"></div>'},
        files.find(file => file.path === 'images/tile.svg'),
    ], {onDemand: true});
    const frame = page.frameLocator('#preview');
    await frame.locator('main').evaluate(main => {
        main.innerHTML = '<img src="../images/tile.svg">';
        main.insertAdjacentHTML('beforeend', '<img src="../images/tile.svg?second">');
        const style = document.createElement('style');
        style.textContent = '#sheet { background-image: url("../images/tile.svg") }';
        document.head.append(style);
        document.querySelector('#direct').style.backgroundImage = 'url(../images/tile.svg)';
        document.querySelector('#property').style.setProperty('background-image', 'url(../images/tile.svg)', 'important');
    });
    await expect.poll(() => frame.locator('main img').evaluateAll(images => images.map(image => image.naturalWidth))).toEqual([7, 7]);
    const tile = await frame.locator('main img').first().evaluate(image => image.src);
    expect(tile).toMatch(/\/images\/tile\.svg$/);
    for (const id of ['sheet', 'direct', 'property']) {
        await expect(frame.locator('#' + id)).toHaveCSS('background-image', 'url("' + tile + '")');
    }
    expect(await page.evaluate(() => session.getDependencies())).toContain('images/tile.svg');
});

test('越界静态资源不请求宿主，动态读取区分缺失和超预算', async ({page}) => {
    const requests = [];
    await page.route('**/outside-*', route => {
        requests.push(route.request().url());
        return route.abort();
    });
    await setup(page, [
        {path: 'web/index.html', mimeType: 'text/html', content: `
            <link rel="stylesheet" href="../../outside-main.css">
            <style>body { background: url(../../outside-bg.svg) }</style>
            <body><img src="../../outside-img.png"><script src="../../outside-app.js"></script>`},
        {path: 'web/big.txt', mimeType: 'text/plain', content: 'x'.repeat(4096)},
    ], {onDemand: true, maxBytes: 2048});
    const statuses = await page.frameLocator('#preview').locator('body').evaluate(() =>
        Promise.all(['missing.txt', 'big.txt'].map(async path => (await fetch(path)).status)));
    expect(statuses).toEqual([404, 413]);
    // 浏览器会将越界 URL 解析至沙箱源，但不可从宿主或工作区读取。
    const {sandboxOrigin} = await page.evaluate(() => session.getState());
    expect([...new Set(requests.map(url => new URL(url).origin))]).toEqual([sandboxOrigin]);
    expect(await page.evaluate(() => reads.some(path => path.includes('outside-')))).toBe(false);
});

test('静态导入的模块缺失时预览仍能就绪并显示正文', async ({page}) => {
    await setup(page, [
        {path: 'web/index.html', mimeType: 'text/html', content: '<h1>正文</h1><script type="module" src="entry.js"></script>'},
        {path: 'web/entry.js', mimeType: 'text/javascript', content: 'import "./missing.js";'},
    ], {onDemand: true});
    await expect(page.frameLocator('#preview').locator('h1')).toHaveText('正文');
    expect(await page.evaluate(() => session.getDependencies())).toContain('web/missing.js');
});

test('用户可在预览内全屏、锁定鼠标和下载文件', async ({page}) => {
    await setup(page, [{path: 'index.html', mimeType: 'text/html', content: `
        <button onclick="document.body.requestFullscreen()">Fullscreen</button>
        <button onclick="document.body.requestPointerLock()">Lock</button>
        <a download="save.txt" href="data:text/plain,game">Save</a>`}]);
    const frame = page.frameLocator('#preview');
    const body = frame.locator('body');
    await frame.getByText('Fullscreen').click();
    await expect.poll(() => body.evaluate(el => document.fullscreenElement === el)).toBe(true);
    await body.evaluate(() => document.exitFullscreen());
    await frame.getByText('Lock').click();
    await expect.poll(() => body.evaluate(el => document.pointerLockElement === el)).toBe(true);
    await body.evaluate(() => document.exitPointerLock());
    await expect.poll(() => body.evaluate(() => document.pointerLockElement)).toBeNull();
    const download = page.waitForEvent('download');
    await frame.getByText('Save').click();
    expect((await download).suggestedFilename()).toBe('save.txt');
});

test('脚本导航保留查询串和片段，重载后仍能调试并读取原始文件', async ({page}) => {
    const html = '<h1>Next</h1><script>window.startUrl = location.search + location.hash</script>';
    await setup(page, [
        {path: 'site/start.html', mimeType: 'text/html', content: '<h1>Start</h1>'},
        {path: 'site/next.html', mimeType: 'text/html', content: html},
        {path: 'site/help.md', mimeType: 'text/markdown', content: '# Help'},
    ]);
    const frame = page.frameLocator('#preview');
    const state = () => page.evaluate(() => session.getState());
    const suffix = '?level=3&file=a%2Fb#part';
    await frame.locator('h1').evaluate((el, suffix) => { location.href = 'next.html' + suffix; }, suffix);
    await expect(frame.locator('h1')).toHaveText('Next');
    await expect.poll(state).toMatchObject({ready: true, path: 'site/next.html', suffix});
    const startUrl = () => page.evaluate(() => session.evaluate({code: 'return window.startUrl;'}));
    expect(await startUrl()).toMatchObject({value: suffix});
    await page.evaluate(() => session.refresh());
    expect(await startUrl()).toMatchObject({value: suffix});
    const historyLength = await frame.locator('h1').evaluate(el => {
        el.textContent = 'Running';
        location.hash = 'another';
        return history.length;
    });
    await expect.poll(state).toMatchObject({suffix: '?level=3&file=a%2Fb#another'});
    await expect(frame.locator('h1')).toHaveText('Running');
    await page.evaluate(() => session.refresh());
    expect(await startUrl()).toMatchObject({value: '?level=3&file=a%2Fb#another'});
    await ready(page);
    const beforeReplace = await page.evaluate(() => history.length);
    expect(beforeReplace).toBeGreaterThanOrEqual(historyLength);
    await frame.locator('h1').evaluate(() => location.replace('help.md?q=abc#help'));
    await expect(frame.locator('h1')).toHaveText('Help');
    await expect.poll(state).toMatchObject({ready: true, path: 'site/help.md', suffix: '?q=abc#help'});
    expect(await page.evaluate(() => history.length)).toBe(beforeReplace);
    expect(await frame.locator('h1').evaluate(async () => (await fetch('next.html')).text())).toBe(html);
});
