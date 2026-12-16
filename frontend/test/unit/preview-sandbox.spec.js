import {expect, test} from '@playwright/test';
import {relay} from './preview-relay.js';

test.beforeEach(async ({page}) => {
    // 代理地址与编辑器跨源，Google 代理用同站不同端口，防止 Chromium 分进程漏掉带 hash 的拦截请求。
    await page.context().route(url => url.hostname.endsWith('.test') || url.port === '22081', route => route.fulfill({
        contentType: 'text/html',
        body: route.request().url().includes('/silent/') ? '<body></body>' : `<script>(${relay})()</script>`,
    }));
    await page.goto('/test/runtime-harness.html');
    await page.evaluate(async () => {
        const {connectSandbox} = await import('/src/shared/preview/sandbox.js');
        window.connect = ({google = 'http://127.0.0.1:22081/npm/', ...options}) => connectSandbox({
            baseUrl: {google, codesandbox: 'https://relay.test/'},
            readFile(path) {
                if (path === '图/% 1.bin') return {content: new Blob([Uint8Array.of(0, 128, 255)]), mimeType: 'application/octet-stream'};
                if (path === 'empty.js') return {content: '', mimeType: 'text/javascript'};
                if (path === 'failure') throw new Error('read failed');
                if (path === 'large') throw Object.assign(new Error('too large'), {code: 'FILE_TOO_LARGE'});
                if (path === 'missing') return null;
                throw new Error('Unexpected file access: ' + path);
            },
            ...options,
        });
    });
});

for (const provider of ['google', 'codesandbox']) {
    test(`${provider} 仅解码一次，保留空文本、二进制及读取错误`, async ({page}) => {
        const root = await page.evaluate(async provider => {
            window.session = await connect({provider});
            return session.root;
        }, provider);
        const frame = page.frames().find(item => item.parentFrame());
        expect(new URL(frame.url()).origin).toBe(new URL(root).origin);
        const files = await frame.evaluate(async provider => {
            const [binary, empty, missing, failed, large, invalid] = await Promise.all([
                read('%E5%9B%BE/%25%201.bin' + (provider === 'codesandbox' ? '?v=123' : '')),
                read('empty.js'), read('missing'), read('failure'), read('large'),
                read(provider === 'codesandbox' ? 'https://other.test/empty.js' : '..%2Fempty.js'),
            ]);
            return {
                bytes: [...new Uint8Array(await binary.arrayBuffer())],
                type: binary.headers.get('content-type'),
                empty: await empty.text(),
                statuses: [binary.status, empty.status, missing.status, failed.status, large.status, invalid.status],
            };
        }, provider);
        expect(files).toEqual({bytes: [0, 128, 255], type: 'application/octet-stream', empty: '', statuses: [200, 200, 404, 500, 413, 404]});
        await page.evaluate(() => { session.destroy(); session.destroy(); });
        await expect(page.locator('iframe')).toHaveCount(0);
    });
}

test('自动模式在 Google 连接超时后释放代理，仅保留 CodeSandbox', async ({page}) => {
    const urls = [];
    page.on('request', request => { if (request.isNavigationRequest()) urls.push(request.url()); });
    const provider = await page.evaluate(async () => {
        window.session = await connect({google: 'http://127.0.0.1:22081/silent/', timeoutMs: 800});
        return session.provider;
    });
    expect(provider).toBe('codesandbox');
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('/silent/');
    expect(urls[1]).toContain('/__csb_relay/');
    await expect(page.locator('iframe')).toHaveCount(1);
    await page.evaluate(() => session.destroy());
});

test('并行初始化期间取消一个请求不会触发回退或释放其他会话', async ({page}) => {
    await page.evaluate(async () => {
        window.controller = new AbortController();
        window.pending = connect({google: 'http://127.0.0.1:22081/silent/', signal: controller.signal}).catch(error => error.name);
        window.session = await connect({provider: 'google'});
    });
    await expect(page.locator('iframe')).toHaveCount(2);
    expect(await page.evaluate(() => { controller.abort(); return pending; })).toBe('AbortError');
    await expect(page.locator('iframe')).toHaveCount(1);
    const frame = page.frames().find(item => item.parentFrame());
    expect(await frame.evaluate(async () => (await read('empty.js')).status)).toBe(200);
    await page.evaluate(() => session.destroy());
});

test('禁止使用编辑器自身的地址作为 Google 沙箱', async ({page}) => {
    const urls = [];
    page.on('frameattached', frame => urls.push(frame.url()));
    const result = await page.evaluate(() => connect({provider: 'google', google: location.origin}).catch(error => error.name));
    expect(result).toBe('TypeError');
    expect(urls).toEqual([]);
    await expect(page.locator('iframe')).toHaveCount(0);
});

test('Google 代理在 SW 重启后可重新绑定原会话的文件接口', async ({page}) => {
    await page.evaluate(async () => { window.session = await connect({provider: 'google'}); });
    const frame = page.frames().find(item => item.parentFrame());
    await frame.evaluate(() => restartWorker());
    await frame.waitForFunction(() => typeof window.read === 'function');
    expect(await frame.evaluate(async () => (await read('empty.js')).status)).toBe(200);
    await page.evaluate(() => session.destroy());
});

test('指定 Google 时版本不匹配会释放代理并直接报错', async ({page}) => {
    const result = await page.evaluate(() => connect({
        provider: 'google', google: 'http://127.0.0.1:22081/old/',
    }).catch(error => error.message));
    expect(result).toContain('version');
    await expect(page.locator('iframe')).toHaveCount(0);
});
