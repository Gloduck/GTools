import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPreviewResources, normalizePreviewPath, workspacePath} from '../../src/shared/preview/resources.js';
import {createPreviewSession} from '../../src/shared/preview/index.js';

test('preview paths normalize within a case-sensitive virtual root', () => {
    assert.equal(normalizePreviewPath('/site//./a/../Index.html'), 'site/Index.html');
    assert.throws(() => normalizePreviewPath('../escape'), /escapes/);
});

test('请求路径按沙箱根目录定位，保留文件名中的转义字符', () => {
    const root = 'https://example.org/projects/a/';
    assert.equal(workspacePath(root + 'img/a%20b%23c.svg?q=1#icon', root), 'img/a b#c.svg');
    assert.equal(workspacePath('https://example.org/projects/b/index.html', root), null);
    assert.equal(workspacePath('https://other.test/projects/a/index.html', root), null);
});

test('按需缓存共享读取、限制容量，检查指定文件不等待其他在途请求，释放后丢弃旧响应', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let reads = 0;
    const resources = createPreviewResources({
        maxFiles: 3,
        maxBytes: 10,
        async readFile(path) {
            reads++;
            if (path === 'slow') await gate;
            return {content: path === 'large' ? '12345' : 'ok', mimeType: 'text/plain'};
        },
    });
    const slow = resources.read('slow');
    const [first, second] = await Promise.all([resources.read('small'), resources.read('small')]);
    assert.equal(first, second);
    assert.equal(reads, 2);
    assert.equal(await resources.check(new Set(['small'])), null);
    await assert.rejects(resources.read('large'), {status: 413, message: /budget/});
    await resources.read('third');
    assert.throws(() => resources.read('fourth'), {status: 413, message: /limit/});
    resources.dispose();
    release();
    await assert.rejects(slow, /changed/);
});

test('预览更换媒体时释放超出容量的旧快照，仍在使用的依赖只计算一次', async () => {
    const files = {page: 'A', old: new Blob(['123456']), shared: 'x', next: new Blob(['abcdef'])};
    const reads = [];
    const source = {
        maxBytes: 10,
        readFile(path) {
            reads.push(path);
            return {content: files[path]};
        },
    };
    const first = createPreviewResources(source);
    for (const path of ['page', 'old', 'shared']) await first.read(path);
    files.page = 'B';
    const reusable = await first.check(new Set(['page']));
    first.dispose();

    const next = createPreviewResources(source, reusable);
    reads.length = 0;
    assert.equal((await next.read('page')).content, 'B');
    await next.read('next');
    assert.deepEqual([...reusable.keys()], ['shared']);
    assert.equal((await next.read('shared')).content, 'x');
    assert.deepEqual(reads, ['next']);
    assert.deepEqual(next.dependencies(), ['page', 'next', 'shared']);
    await assert.rejects(next.read('old'), {status: 413, message: /budget/});
    assert.deepEqual(reads, ['next', 'old']);
    assert.deepEqual(next.dependencies(), ['page', 'next', 'shared']);
});

test('文件数量上限包含尚未复用的缺失记录，读取失败后可缩小资源重试', async () => {
    const files = {page: 'A', media: '12345'};
    const source = {
        maxFiles: 2,
        maxBytes: 6,
        readFile: path => path in files ? {content: files[path]} : null,
    };
    const first = createPreviewResources(source);
    await first.read('page');
    assert.equal(await first.read('missing'), null);
    files.page = 'B';
    const reusable = await first.check(new Set(['page']));
    first.dispose();

    const next = createPreviewResources(source, reusable);
    await next.read('page');
    await assert.rejects(next.read('media'), {status: 413, message: /budget/});
    assert.equal(reusable.size, 0);
    assert.deepEqual(next.dependencies(), ['page']);
    files.media = '12';
    assert.equal((await next.read('media')).content, '12');
    assert.throws(() => next.read('missing'), {status: 413, message: /limit/});
});

test('session rejects normalized duplicate paths and nonliteral content', () => {
    const file = {path: 'a.html', mimeType: 'text/html', content: '<p>literal</p>'};
    assert.throws(() => createPreviewSession([file, {...file, path: './a.html'}]), /Duplicate/);
    assert.throws(() => createPreviewSession([{...file, content: () => ''}]), /Expected/);
});

test('session replacement, error state, immediate subscription, reset and idempotent cleanup', async () => {
    const events = new EventTarget();
    globalThis.window = events;
    const session = createPreviewSession([]);
    const states = [];
    const unsubscribe = session.subscribe((state) => states.push(state));
    assert.equal(states.length, 1);
    await assert.rejects(session.open('missing.html'), /not previewable/);
    assert.match(session.getState().error, /missing.html/);
    const previousRevision = session.getState().revision;
    await session.setFiles([]);
    assert.ok(session.getState().revision > previousRevision);
    session.reset();
    assert.equal(session.getState().path, '');
    assert.equal(session.getState().error, null);
    unsubscribe();
    const count = states.length;
    session.dispose();
    session.dispose();
    assert.equal(states.length, count);
    assert.equal(session.getState().disposed, true);
    assert.throws(() => session.setFiles([]), /disposed/);
    delete globalThis.window;
});
