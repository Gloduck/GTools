import {expect, test} from '@playwright/test';
import {mockSandbox} from './preview-relay.js';

test.beforeEach(async ({page}) => mockSandbox(page));

async function setup(page) {
    await page.goto('/test/runtime-harness.html');
    await page.evaluate(async () => {
        const {createPreviewSession} = await import('/src/shared/preview/index.js');
        const {createPreviewWindow} = await import('/src/shared/preview/window.js');
        window.session = createPreviewSession([
            {path: 'index.html', mimeType: 'text/html', content: '<h1>Initial</h1><a href="next.html?q=1#target">Next</a>'},
            {path: 'next.html', mimeType: 'text/html', content: '<h1 id="target">Next page</h1>'},
        ]);
        document.body.innerHTML = '<a target="_blank" rel="noopener noreferrer">Open</a>';
        window.previewWindow = createPreviewWindow(session, {
            onUrlChanged: (url) => { document.querySelector('a').href = url; },
        });
        await session.open('index.html');
    });
}

test('独立窗口同步最新状态、独立导航，并在宿主销毁后卸载文档', async ({page}) => {
    await setup(page);
    // 会话更新后再打开旧窗口文档，验证订阅时能够补齐最新状态。
    await page.evaluate(async () => {
        window.oldWrapper = URL.createObjectURL(await (await fetch(previewWindow.getUrl())).blob());
        await session.open('next.html');
        document.querySelector('a').href = oldWrapper;
    });
    const opened = page.waitForEvent('popup');
    await page.getByRole('link', {name: 'Open', exact: true}).click();
    const popup = await opened;
    const frame = popup.frameLocator('iframe');
    await expect(frame.locator('h1')).toHaveText('Next page');
    expect(await popup.evaluate(() => window.opener)).toBeNull();
    await expect.poll(() => page.evaluate(() => previewWindow.getClientCount())).toBe(1);
    await page.evaluate(() => session.open('index.html'));
    await frame.getByRole('link', {name: 'Next', exact: true}).click();
    await expect(frame.locator('h1')).toHaveText('Next page');
    expect(await page.evaluate(() => session.getState())).toMatchObject({path: 'next.html', suffix: '?q=1#target', attached: false});

    await page.evaluate(() => previewWindow.clear());
    expect(await page.evaluate(() => previewWindow.getUrl())).toBe('');
    await expect(frame.locator('h1')).toHaveText('Next page');
    await page.evaluate(() => session.refresh());
    await page.evaluate(() => session.reset());
    await expect(frame.locator('body')).toBeEmpty();
    await page.evaluate(() => session.open('index.html'));
    await expect(frame.locator('h1')).toHaveText('Initial');

    await page.evaluate(() => session.setFiles([]));
    await expect(frame.locator('body')).toBeEmpty();
    await page.evaluate(() => session.setFiles([{path: 'index.html', mimeType: 'text/html', content: '<h1>Initial</h1>'}]));
    await expect(frame.locator('h1')).toHaveText('Initial');

    const secondOpened = page.waitForEvent('popup');
    await page.getByRole('link', {name: 'Open', exact: true}).click();
    const second = await secondOpened;
    await expect.poll(() => page.evaluate(() => previewWindow.getClientCount())).toBe(2);
    await second.goto('about:blank');
    await expect.poll(() => page.evaluate(() => previewWindow.getClientCount())).toBe(1);
    await second.close();

    await page.evaluate(() => {
        URL.revokeObjectURL(oldWrapper);
        previewWindow.dispose();
        session.dispose();
    });
    await expect(frame.locator('body')).toBeEmpty();
    await page.close();
});

test('standalone wrapper retains initial content without BroadcastChannel', async ({page, context}) => {
    await context.addInitScript(() => { delete window.BroadcastChannel; });
    await setup(page);
    const opened = page.waitForEvent('popup');
    await page.getByRole('link', {name: 'Open', exact: true}).click();
    const popup = await opened;
    await expect(popup.frameLocator('iframe').locator('h1')).toHaveText('Initial');
    expect(await popup.evaluate(() => window.opener)).toBeNull();
    await popup.close();
    await page.evaluate(() => { previewWindow.dispose(); session.dispose(); });
});

test('首次文档的脚本仍在加载时，独立窗口直接导航到最新页面', async ({page, context, baseURL}) => {
    let releaseScript, requestedScript;
    const scriptGate = new Promise(resolve => { releaseScript = resolve; });
    const scriptRequested = new Promise(resolve => { requestedScript = resolve; });
    const scriptUrl = baseURL + '/test/initial-preview-load.js';
    await context.route(scriptUrl, async route => {
        requestedScript();
        await scriptGate;
        await route.fulfill({contentType: 'text/javascript', body: ''});
    });
    try {
        await setup(page);
        await page.evaluate(async scriptUrl => {
            await session.setFiles([
                {path: 'index.html', mimeType: 'text/html', content: `<h1>Initial</h1><script src="${scriptUrl}"></script>`},
                {path: 'latest.html', mimeType: 'text/html', content: '<h1>Latest page</h1>'},
            ]);
        }, scriptUrl);
        const opened = page.waitForEvent('popup');
        await page.getByRole('link', {name: 'Open', exact: true}).click();
        const popup = await opened;
        await scriptRequested;
        await expect.poll(() => page.evaluate(() => previewWindow.getClientCount())).toBe(1);
        await page.evaluate(() => session.open('latest.html'));
        await expect(popup.frameLocator('iframe').locator('h1')).toHaveText('Latest page');
        await expect(popup).toHaveTitle('latest.html');
        await page.evaluate(() => { previewWindow.dispose(); session.dispose(); });
    } finally {
        releaseScript();
        await context.unrouteAll({behavior: 'wait'});
    }
});

test('独立窗口授予预览权限并将脚本导航同步到宿主', async ({page}) => {
    await setup(page);
    const opened = page.waitForEvent('popup');
    await page.getByRole('link', {name: 'Open', exact: true}).click();
    const popup = await opened;
    const frame = popup.frameLocator('iframe');
    await expect(popup.locator('iframe')).toHaveAttribute('sandbox', /allow-pointer-lock/);
    await expect(popup.locator('iframe')).toHaveAttribute('sandbox', /allow-downloads/);
    expect(await frame.locator('h1').evaluate(() => document.fullscreenEnabled)).toBe(true);
    await frame.locator('h1').evaluate(() => location.assign('next.html?mode=play#target'));
    await expect(frame.locator('h1')).toHaveText('Next page');
    expect(await page.evaluate(() => session.getState())).toMatchObject({path: 'next.html', suffix: '?mode=play#target'});
    await popup.close();
    await page.evaluate(() => { previewWindow.dispose(); return session.dispose(); });
});
