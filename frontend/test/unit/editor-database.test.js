import test from 'node:test';
import assert from 'node:assert/strict';
import {AiSessionWriter} from '../../src/shared/editor-database.js';

test('保存期间再次修改只写最新快照，其他会话独立保存', async () => {
    const writes = [];
    let finish;
    const first = new Promise(resolve => { finish = resolve; });
    const writer = new AiSessionWriter({
        updateAiSession(id, record) {
            writes.push([id, record]);
            if (writes.length === 1) return first;
        },
    }, session => session.title);
    const session = {title: '原始'};
    const saving = writer.schedule('a', session, 0);
    await Promise.resolve();
    session.title = '中间';
    writer.schedule('a', session);
    await writer.schedule('b', {title: '另一条'}, 0);
    const flushing = writer.flush();
    // 页面隐藏时已要求立即保存，下一帧不能把它重新推迟两秒。
    session.title = '最新';
    writer.schedule('a', session, 2000);
    assert.deepEqual(writes, [['a', '原始'], ['b', '另一条']]);
    finish();
    await Promise.all([saving, flushing]);
    assert.deepEqual(writes, [['a', '原始'], ['b', '另一条'], ['a', '最新']]);
});

test('关闭保存时取消待写快照，删除排在已开始的写入之后', async () => {
    const writes = [];
    let finish;
    const first = new Promise(resolve => { finish = resolve; });
    const writer = new AiSessionWriter({
        async updateAiSession(id, record) {
            if (record) await first;
            writes.push([id, record]);
        },
    }, session => session.title);
    writer.schedule('a', {title: '已开始'}, 0);
    await Promise.resolve();
    writer.schedule('a', {title: '待保存'});
    const deleted = writer.schedule('a', null, 0);
    finish();
    await deleted;
    await writer.flush();
    assert.deepEqual(writes, [['a', '已开始'], ['a', null]]);
});

test('快照生成或写入失败后，下次刷新可重试', async t => {
    t.mock.method(console, 'warn', () => {});
    const writes = [];
    let attempts = 0;
    const writer = new AiSessionWriter({
        async updateAiSession(id, record) {
            if (attempts === 2) throw new Error('写入失败');
            writes.push([id, record]);
        },
    }, session => {
        if (++attempts === 1) throw new Error('快照失败');
        return session.title;
    });
    await writer.schedule('a', {title: '重试'}, 0);
    await writer.flush();
    await writer.flush();
    assert.deepEqual(writes, [['a', '重试']]);
});
