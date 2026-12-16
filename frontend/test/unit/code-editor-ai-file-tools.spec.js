import {expect, test} from '@playwright/test';

const modelUrl = 'https://api.openai.com/v1/responses';

test('批量工具公开数量上限，超限拒绝整批，合法批次完整执行', async ({page}) => {
    // 本用例经真实编辑器连续执行 50 次替换，并跨多轮请求核对文件内容。
    test.slow();
    const paths = Array.from({length: 21}, (_, index) => `part-${index}.txt`);
    const edits = Array.from({length: 51}, (_, index) => ({
        path: 'edit.txt', old_text: `[old ${index}]`, new_text: `[new ${index}]`,
    }));
    const original = edits.map((edit) => edit.old_text).join('\n');
    const files = Object.fromEntries(paths.map((path) => [path, path]));
    const call = await openFileTools(page, {...files, 'edit.txt': original});

    const sent = page.waitForRequest(modelUrl);
    expect(await call('read_files', {paths})).toMatchObject({ok: false, requested: 21, limit: 20});
    const {tools} = (await sent).postDataJSON();
    expect(tools.find((tool) => tool.name === 'read_files').parameters.properties.paths)
        .toMatchObject({minItems: 1, maxItems: 20});
    expect(tools.find((tool) => tool.name === 'replace_in_files').parameters.properties.edits)
        .toMatchObject({minItems: 1, maxItems: 50});
    expect(await call('read_files', {paths: []})).toMatchObject({ok: false, requested: 0, limit: 20});
    expect(await call('replace_in_files', {edits: []})).toMatchObject({ok: false, requested: 0, limit: 50, applied: 0});
    const read = await call('read_files', {paths: paths.slice(0, 20)});
    expect(read.files.map((file) => file.path)).toEqual(paths.slice(0, 20));

    expect(await call('replace_in_files', {edits})).toMatchObject({ok: false, requested: 51, limit: 50, applied: 0});
    // 编辑工具先改内存，因此要通过模型实际读取的工作区视图验证零副作用。
    expect((await call('read_file', {path: 'edit.txt'})).content).toBe(original);
    const valid = edits.slice(0, 50);
    expect(await call('replace_in_files', {edits: valid})).toMatchObject({ok: true, applied: 50, failed: 0});
    expect((await call('read_file', {path: 'edit.txt'})).content)
        .toBe([...valid.map((edit) => edit.new_text), edits[50].old_text].join('\n'));
});

test('文件续读支持行内游标，返回实际行号并保留原请求的行范围', async ({page}) => {
    const longLine = '长'.repeat(2400);
    const exactLine = 'x'.repeat(1000);
    const call = await openFileTools(page, {
        'long.txt': ['before', longLine, 'wanted', 'outside'].join('\n'),
        'edge.txt': ['before', exactLine, 'next', 'outside'].join('\r\n'),
        'empty.txt': '',
    });
    expect(await call('read_file', {path: 'empty.txt'}))
        .toMatchObject({ok: true, content: '', end_line: null, next_cursor: null});
    const paths = ['long.txt', 'edge.txt'];
    const first = await call('read_files', {paths, offset: 2, limit: 2, max_chars_per_file: 1000});
    const [long, edge] = first.files;
    for (const file of first.files) {
        expect(file).toMatchObject({start_line: 2, end_line: 2, returned_chars: 1000});
        expect(file.next_cursor).toEqual(expect.any(String));
    }
    const resumed = await call('read_files', {
        paths, cursors: {'long.txt': long.next_cursor, 'edge.txt': edge.next_cursor}, max_chars_per_file: 1000,
    });
    const [longMiddle, edgeEnd] = resumed.files;
    expect(longMiddle).toMatchObject({start_line: 2, end_line: 2, returned_chars: 1000});
    expect(longMiddle.next_cursor).toEqual(expect.any(String));
    expect(edgeEnd).toMatchObject({end_line: 3, next_cursor: null});
    expect(edge.content + edgeEnd.content).toBe(exactLine + '\nnext');

    const last = await call('read_file', {path: 'long.txt', cursor: longMiddle.next_cursor, max_chars: 1000});
    expect(last).toMatchObject({ok: true, start_line: 2, end_line: 3, next_cursor: null});
    expect(long.content + longMiddle.content + last.content).toBe(longLine + '\nwanted');
    expect((await call('read_file', {path: 'edge.txt', cursor: long.next_cursor})).ok).toBe(false);
    expect((await call('replace_in_file', {path: 'long.txt', old_text: 'before', new_text: 'edited'})).ok).toBe(true);
    expect((await call('read_file', {path: 'long.txt', cursor: long.next_cursor})).ok).toBe(false);
});

test('编辑器与 AI 按内容识别未知扩展名和无扩展名文本，跳过二进制文件', async ({page}) => {
    const call = await openFileTools(page, {
        'notes.custom': '匹配示例甲',
        buildflags: '匹配示例乙',
        'fake.txt': '匹配示例\0尾巴',
        'bad.custom': Uint8Array.of(...Buffer.from('匹配示例'), 0xff),
    });
    const search = await call('search_text', {query: '匹配示例'});
    expect(search.results.map(item => item.path).sort()).toEqual(['buildflags', 'notes.custom']);
    expect(await call('read_file', {path: 'notes.custom'})).toMatchObject({ok: true, content: '匹配示例甲'});
    expect(await call('read_file', {path: 'buildflags'})).toMatchObject({ok: true, content: '匹配示例乙'});
    for (const path of ['fake.txt', 'bad.custom']) expect((await call('read_file', {path})).ok).toBe(false);

    const activity = page.locator('.activity-bar');
    await activity.getByTitle('搜索', {exact: true}).click();
    const query = page.locator('.search-form input[type="search"]');
    await query.fill('匹配示例');
    await query.press('Enter');
    await expect(page.locator('.search-result-file-header')).toHaveCount(2);
    await page.locator('.search-result-file-header[title="notes.custom"]').click();
    await expect(page.locator('.monaco-host:not(.diff-host) .view-lines')).toContainText('匹配示例甲');
    await activity.getByTitle('资源管理器', {exact: true}).click();
    await page.locator('.file-tree').getByTitle('fake.txt', {exact: true}).click();
    await expect(page.locator('.unsupported-preview')).toContainText('fake.txt');
});

test('搜索报告完整的范围以及实际发生的命中数限制和读取失败', async ({page}) => {
    const call = await openFileTools(page, {'matches.txt': 'hit\nhit', 'stale.txt': 'other'});
    expect(await call('search_text', {path: 'matches.txt', query: 'absent'}))
        .toMatchObject({ok: true, results: [], complete: true, incomplete_reasons: [], scanned_files: 1, skipped_files: 0});
    expect((await call('search_text', {path: 'matches.txt', query: 'hit\nhit'})).ok).toBe(false);
    const partial = await call('search_text', {path: 'matches.txt', query: 'hit', max_results: 1});
    expect(partial.results).toHaveLength(1);
    expect(partial).toMatchObject({complete: false, incomplete_reasons: ['max_results']});
    const exact = await call('search_text', {path: 'matches.txt', query: 'hit', max_results: 2});
    expect(exact.results).toHaveLength(2);
    expect(exact).toMatchObject({complete: true, incomplete_reasons: []});

    // 树已加载但文件随后被外部删除，搜索不能把不可读误报为完整的零命中。
    await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('stale.txt'));
    expect(await call('search_text', {path: 'stale.txt', query: 'absent'}))
        .toMatchObject({results: [], complete: false, incomplete_reasons: ['unreadable_files'], skipped_files: 1});
    expect((await call('search_text', {path: 'never-existed.txt', query: 'absent'})).ok).toBe(false);
});

test('搜索超出遍历上限时报告未覆盖的节点', async ({page}) => {
    const call = await openFileTools(page, {'seed.txt': ''});
    await page.evaluate(async () => {
        await (await navigator.storage.getDirectory()).getDirectoryHandle('wide', {create: true});
        // 在提供器边界模拟大量空目录，仍经真实文件树遍历和搜索，无需大量磁盘操作。
        const {BrowserHandleProvider} = await import('/src/shared/file-system/providers/browser-handle-provider.js');
        const list = BrowserHandleProvider.prototype.list;
        BrowserHandleProvider.prototype.list = function (path, options) {
            if (path === 'wide') return Array.from({length: 2000}, (_, index) => ({
                name: String(index), path: 'wide/' + index, kind: 'directory',
            }));
            if (path.startsWith('wide/')) return [];
            return list.call(this, path, options);
        };
    });
    expect((await call('refresh_tree', {collapse_all: true})).ok).toBe(true);
    expect(await call('search_text', {path: 'wide', query: 'absent'}))
        .toMatchObject({results: [], complete: false, incomplete_reasons: ['node_limit'], skipped_files: 0});
});

async function openFileTools(page, files) {
    await page.addInitScript(() => {
        localStorage.setItem('ui-locale', 'zh-CN');
        localStorage.setItem('browser-code-editor-settings', JSON.stringify({
            ai: {apiKey: 'test-key', agentModels: 'test-model', baseUrl: 'https://api.openai.com/v1'},
        }));
        Object.defineProperty(navigator.storage, 'persisted', {configurable: true, value: async () => true});
    });
    let toolCall, result, sequence = 0;
    await page.route(modelUrl, async (route) => {
        const output = route.request().postDataJSON().input.find((item) =>
            item.type === 'function_call_output' && item.call_id === toolCall.call_id);
        if (output) result = JSON.parse(output.output);
        const response = output ? {output_text: toolCall.call_id, output: []} : {output: [toolCall]};
        await route.fulfill({contentType: 'text/event-stream', body: `data: ${JSON.stringify({type: 'response.completed', response})}\n\ndata: [DONE]\n\n`});
    });
    await page.goto('/codeEditor');
    await page.evaluate(async (files) => {
        const root = await navigator.storage.getDirectory();
        for (const [path, content] of Object.entries(files)) {
            const writer = await (await root.getFileHandle(path, {create: true})).createWritable();
            await writer.write(content);
            await writer.close();
        }
    }, files);
    await page.getByRole('button', {name: '打开浏览器文件夹', exact: true}).click();
    await expect(page.locator('.file-tree').getByTitle(Object.keys(files)[0], {exact: true})).toBeVisible();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    return async (name, args) => {
        toolCall = {type: 'function_call', call_id: `file-tool-${++sequence}`, name, arguments: JSON.stringify(args)};
        await page.locator('.ai-chat-form textarea').fill(name);
        await page.getByRole('button', {name: '发送', exact: true}).click();
        await expect(page.locator('.ai-message-assistant').last()).toContainText(toolCall.call_id);
        return result;
    };
}
