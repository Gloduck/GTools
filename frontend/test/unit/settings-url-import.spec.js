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

    // 只截获测试页面生成的链接，不读写系统剪贴板。
    await page.evaluate(() => {
        navigator.clipboard.writeText = async value => { window.exportedSettings = value; };
    });
    await page.getByRole('button', {name: '添加 Git 凭据'}).click();
    const credential = page.locator('.git-credential');
    await credential.getByPlaceholder('github.com').fill('git.example');
    await credential.getByLabel('用户名（默认 git）').fill('alice');
    await credential.getByLabel('Token').fill('test-token');
    await page.getByRole('button', {name: '复制导出 URL'}).click();
    await page.waitForFunction(() => window.exportedSettings);
    await credential.getByRole('button', {name: '删除 Git 凭据'}).click();
    await expect(credential).toHaveCount(0);
    await paste(await page.evaluate(() => window.exportedSettings));
    await dialog.getByRole('button', {name: '覆盖配置'}).click();
    await expect(credential.getByPlaceholder('github.com')).toHaveValue('git.example');
    await expect(credential.getByLabel('用户名（默认 git）')).toHaveValue('alice');
    await expect(credential.getByLabel('Token')).toHaveValue('test-token');
});
