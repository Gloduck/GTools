import {expect, test} from '@playwright/test';
import {deflateRawSync} from 'node:zlib';

test('手动导入设置 URL 在本页确认、取消和处理无效链接', async ({page}) => {
    await page.goto('/codeEditor#workspace');
    const originalUrl = page.url();
    const readEmail = () => page.evaluate(() =>
        JSON.parse(localStorage.getItem('browser-code-editor-settings') || '{}').git?.email || '');
    const originalEmail = await readEmail();
    await page.getByRole('button', {name: '设置', exact: true}).click();
    const dialog = page.getByRole('dialog');
    const paste = async (url) => {
        await page.getByRole('button', {name: '导入设置 URL', exact: true}).click();
        await dialog.getByRole('textbox').fill(url);
        await dialog.getByRole('button', {name: '确定', exact: true}).click();
    };

    await paste('invalid-url');
    await expect(dialog).toContainText('无法解析');
    await dialog.getByRole('button').last().click();

    const email = 'import@example.org';
    const encoded = deflateRawSync(JSON.stringify({git: {email}})).toString('base64url');
    const link = 'https://example.org/codeEditor#settings=' + encoded;
    await paste(link);
    await dialog.getByRole('button', {name: '保留本地配置'}).click();
    expect(await readEmail()).toBe(originalEmail);
    await paste(link);
    await dialog.getByRole('button', {name: '覆盖配置'}).click();
    await expect.poll(readEmail).toBe(email);
    expect(page.url()).toBe(originalUrl);
});
