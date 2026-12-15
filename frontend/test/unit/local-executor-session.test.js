import test from 'node:test';
import {setLocale} from '../../src/i18n/index.js';
import assert from 'node:assert/strict';
import {createLocalExecutorSession} from '../../src/shared/local-executor/session.js';

setLocale('en-US');

const connection = {url: 'http://127.0.0.1:32100', token: 'a'.repeat(43)};
const info = {protocol_version: 2, runtime: 'python', platform: 'linux', shell: 'sh', default_cwd: '/tmp/project'};
const response = (data, status = 200) => ({ok: status === 200, status, json: async () => data});

function mockTime(t) {
    t.mock.timers.enable({apis: ['Date', 'setTimeout', 'setInterval'], now: 100000});
    return async (ms = 0) => {
        t.mock.timers.tick(ms);
        // 让模拟请求及 Vue 的异步更新在下一次推进时钟前完成。
        await new Promise(setImmediate);
    };
}

async function scheduledSession(t, onRead) {
    const tick = mockTime(t);
    const start = Date.now();
    const reads = [];
    const tasks = new Map();
    t.mock.method(globalThis, 'fetch', async (input, options) => {
        const url = new URL(input);
        if (url.pathname.endsWith('/info')) return response(info);
        if (url.pathname.endsWith('/tasks')) {
            const {id, lifecycle} = JSON.parse(options.body);
            const task = {id, lifecycle, status: 'running', output: '', cursor: 0, has_more: false};
            tasks.set(id, task);
            return response(task);
        }
        const id = url.pathname.split('/').at(-1);
        const read = {id, time: Date.now() - start, cursor: Number(url.searchParams.get('cursor')), limit: Number(url.searchParams.get('max_chars'))};
        reads.push(read);
        return onRead?.(read, tasks.get(id)) ?? response(tasks.get(id));
    });
    const session = createLocalExecutorSession();
    t.after(() => session.disconnect({cancel: false}));
    await session.connect(connection);
    const startTask = command => session.execute({command, wait_seconds: 0}, {sessionId: 'a'});
    return {session, tick, reads, startTask};
}

test('场景：会话隔离阻止其他 AI 会话读取或取消任务，凭据不进入展示状态', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, options) => {
        requests.push({url, options});
        if (url.endsWith('/info')) return response(info);
        const task = JSON.parse(options.body || '{}');
        return response({lifecycle: 'task', id: task.id, status: 'running', cursor: 0, output: '', cwd: info.default_cwd, has_more: false});
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const result = await session.execute({command: 'pwd', reason: '确认命令工作目录', wait_seconds: 0}, {sessionId: 'a'});
        assert.equal(session.state.tasks[0].reason, '确认命令工作目录');
        assert.equal(JSON.parse(requests[1].options.body).reason, undefined);
        await assert.rejects(session.read(result.task_id, 0, {sessionId: 'b'}), /does not belong/);
        await assert.rejects(session.cancel(result.task_id, {sessionId: 'b'}), /does not belong/);
        assert.equal(requests.length, 3);
        assert.ok(!JSON.stringify(session.state).includes(connection.token));
        session.disconnect({cancel: false});
        assert.equal(session.state.whitelistText, '');
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：连接断开后迟到的握手响应不能恢复连接', async () => {
    const originalFetch = globalThis.fetch;
    let finish;
    globalThis.fetch = () => new Promise((resolve) => { finish = resolve; });
    const session = createLocalExecutorSession();
    try {
        const connecting = session.connect(connection);
        session.disconnect();
        finish(response(info));
        await connecting;
        assert.equal(session.state.connected, false);
        assert.equal(session.state.info, null);
    } finally { session.dispose(); globalThis.fetch = originalFetch; }
});

test('场景：明确拒绝的提交不被标为已运行，也不自动重试', async () => {
    const originalFetch = globalThis.fetch;
    let submissions = 0;
    globalThis.fetch = async (url) => {
        if (url.endsWith('/info')) return response(info);
        submissions++;
        return response({error: 'Connection is no longer authorized'}, 403);
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const denied = await session.execute({command: 'pwd'}, {sessionId: 'a'});
        assert.equal(denied.status, 'failed');
        assert.equal(denied.execution_state, 'not_started');
        assert.match(denied.error, /no longer authorized/);
        assert.ok(denied.summary.includes(denied.task_id));
        assert.ok(denied.summary.includes(connection.url));
        assert.equal(session.state.tasks[0].status, 'failed');
        assert.equal(submissions, 1);
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：提交响应丢失时保留任务编号，不自动重跑或取消命令', async () => {
    const originalFetch = globalThis.fetch;
    const requested = [];
    globalThis.fetch = async (url) => {
        requested.push(url);
        if (url.endsWith('/info')) return response(info);
        throw new TypeError('模拟连接中断');
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const result = await session.execute({command: 'pwd'}, {sessionId: 'a'});
        assert.equal(result.status, 'unknown');
        assert.equal(session.activeTasks.value.length, 1);
        assert.equal(result.task_id, session.state.tasks[0].id);
        assert.equal(requested.length, 2);
        assert.ok(!requested.some((url) => url.endsWith('/cancel')));
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：每 15 秒检查一次连接，临时断线保留白名单和免审批配置，无法连接时禁止执行', async t => {
    const tick = mockTime(t);
    let online = true;
    const heartbeat = t.mock.method(globalThis, 'fetch', async () => {
        if (!online) throw new TypeError('模拟服务关闭');
        return response(info);
    });
    const session = createLocalExecutorSession();
    t.after(() => session.disconnect({cancel: false}));
    await session.connect(connection);
    session.state.whitelistText = 'pwd';
    session.state.autoApprove = true;
    online = false;
    await tick(14999);
    assert.equal(heartbeat.mock.callCount(), 1);
    await tick(1);
    assert.equal(heartbeat.mock.callCount(), 2);
    assert.equal(session.state.reachable, false);
    assert.equal(session.state.whitelistText, 'pwd');
    assert.equal(session.state.autoApprove, true);
    await assert.rejects(session.execute({command: 'pwd'}, {sessionId: 'a'}), /not connected/);
    online = true;
    await tick(15000);
    assert.equal(heartbeat.mock.callCount(), 3);
    assert.equal(session.state.reachable, true);
    assert.equal(session.state.whitelistText, 'pwd');
    assert.equal(session.state.autoApprove, true);
    session.disconnect();
    await tick(15000);
    assert.equal(heartbeat.mock.callCount(), 3);
});

test('场景：等待只轮询当前任务，按已等待时长逐档降频，到期独立读取首段', async t => {
    const {session, tick, reads} = await scheduledSession(t);
    await session.execute({command: '长期服务', lifecycle: 'session', wait_seconds: 0}, {sessionId: 'a'});
    reads.length = 0;
    const waiting = session.execute({command: '构建', wait_seconds: 19, max_chars: 17}, {sessionId: 'a'});
    await tick();
    const id = session.state.tasks[0].id;
    // 截止时间位于 18 秒和 21 秒的两次计划轮询之间。
    const expected = [500, 1000, 1500, 2000, 3000, 4000, 5000, 7000, 9000, 11000, 13000, 15000, 18000];
    let previous = 0;
    for (const time of expected) {
        await tick(time - previous - 1);
        await tick(1);
        previous = time;
    }
    await tick(999);
    assert.deepEqual(reads.map(read => read.time), expected);
    assert.ok(reads.every(read => read.id === id));
    await tick(1);
    assert.deepEqual(reads.at(-1), {id, time: 19000, cursor: 0, limit: 17});
    assert.equal((await waiting).status, 'running');
    reads.length = 0;
    await tick(30000);
    assert.deepEqual(reads, []);
});

test('场景：面板和 AI 同时等待时采用较短间隔，关闭面板后仍按期返回', async t => {
    const {session, tick, reads} = await scheduledSession(t);
    const waiting = session.execute({command: '编译', wait_seconds: 9, max_chars: 15}, {sessionId: 'a'});
    await tick();
    session.setPanel(true, [session.state.tasks[0].id]);
    await tick();
    for (let i = 0; i < 12; i++) await tick(500);
    assert.deepEqual(reads.map(read => read.time), [0, 500, 1000, 1500, 2000, 3000, 4000, 5000, 6000]);
    session.setPanel(false);
    for (let i = 0; i < 3; i++) await tick(1000);
    assert.equal((await waiting).status, 'running');
    assert.deepEqual(reads.slice(9).map(read => [read.time, read.limit]), [[8000, 20000], [9000, 15]]);
});

test('场景：零等待仅独立读取一次，长期任务无订阅时只按需查询所属会话', async t => {
    let complete = false;
    const {session, tick, reads} = await scheduledSession(t, (_, task) =>
        response(complete ? {...task, status: 'completed', exit_code: 0} : task));
    const owner = {sessionId: 'a'};
    const args = {command: '长期服务', lifecycle: 'session', wait_seconds: 0, max_chars: 7};
    const first = await session.execute(args, owner);
    const second = await session.execute(args, {sessionId: 'b'});
    await tick(60000);
    assert.deepEqual(reads, [first, second].map(task => ({id: task.task_id, time: 0, cursor: 0, limit: 7})));
    reads.length = 0;
    complete = true;
    const listed = await session.list(owner, new AbortController().signal);
    assert.deepEqual(listed.tasks.map(task => [task.task_id, task.status]), [[first.task_id, 'completed']]);
    assert.deepEqual(reads.map(read => read.id), [first.task_id]);
    const result = await session.read(second.task_id, 0, {sessionId: 'b'}, undefined, 13);
    assert.equal(result.status, 'completed');
    await tick(30000);
    assert.deepEqual(reads.map(read => read.id), [first.task_id, second.task_id]);
    assert.equal(reads.at(-1).limit, 13);
});

test('场景：打开面板立即刷新，展开的任务每秒刷新，其余每三秒刷新，关闭后停止', async t => {
    const {session, tick, reads, startTask} = await scheduledSession(t);
    const expanded = await startTask('展开');
    const collapsed = await startTask('折叠');
    reads.length = 0;
    session.setPanel(true, [expanded.task_id]);
    await tick();
    const times = task => reads.filter(read => read.id === task.task_id).map(read => read.time);
    assert.deepEqual(times(expanded), [0]);
    assert.deepEqual(times(collapsed), [0]);
    for (let i = 0; i < 3; i++) await tick(1000);
    assert.deepEqual(times(expanded), [0, 1000, 2000, 3000]);
    assert.deepEqual(times(collapsed), [0, 3000]);
    session.setPanel(false);
    reads.length = 0;
    await tick(30000);
    assert.deepEqual(reads, []);
    session.setPanel(true);
    await tick();
    assert.deepEqual(times(expanded), [33000]);
    assert.deepEqual(times(collapsed), [33000]);
});

test('场景：面板任务的请求未返回时不重复发起，也不阻塞其他任务刷新', async t => {
    let slow;
    let release;
    const {session, tick, reads, startTask} = await scheduledSession(t, ({id}, task) => {
        if (id === slow) return new Promise(resolve => { release = () => resolve(response(task)); });
    });
    const fast = await startTask('正常请求');
    slow = (await startTask('慢请求')).task_id;
    reads.length = 0;
    session.setPanel(true, [slow, fast.task_id]);
    await tick();
    await tick(1000);
    assert.equal(reads.filter(read => read.id === slow).length, 1);
    assert.deepEqual(reads.filter(read => read.id === fast.task_id).map(read => read.time), [0, 1000]);
    session.setPanel(false);
    release();
    await tick();
    await tick(3000);
    assert.equal(reads.length, 3);
});

test('场景：单个任务返回 404 后停止自动查询，其余面板任务继续刷新', async t => {
    let missing;
    const {session, tick, reads, startTask} = await scheduledSession(t, ({id}) =>
        id === missing ? response({error: 'Task not found'}, 404) : undefined);
    const active = await startTask('继续执行');
    missing = (await startTask('记录消失')).task_id;
    reads.length = 0;
    session.setPanel(true);
    await tick();
    await tick(3000);
    await tick(3000);
    assert.equal(session.state.tasks.find(task => task.id === missing).status, 'unknown');
    assert.deepEqual(session.activeTasks.value.map(task => task.id), [active.task_id]);
    assert.equal(reads.filter(read => read.id === missing).length, 1);
    assert.deepEqual(reads.filter(read => read.id === active.task_id).map(read => read.time), [0, 3000, 6000]);
});

test('场景：列表复用面板在途请求，打断列表不影响原查询', async t => {
    let release;
    const {session, tick, reads, startTask} = await scheduledSession(t, (read, task) => {
        if (read.limit === 20000) return new Promise(resolve => {
            release = () => resolve(response({...task, output: 'abc', cursor: 3}));
        });
    });
    await startTask('长期服务');
    reads.length = 0;
    session.setPanel(true);
    const controller = new AbortController();
    const listing = session.list({sessionId: 'a'}, controller.signal);
    controller.abort(new Error('打断查询'));
    await assert.rejects(listing, /打断查询/);
    assert.equal(reads.length, 1);
    release();
    await tick();
    assert.equal(session.state.tasks[0].output, 'abc');
});

test('场景：有剩余输出的终态不随面板和列表刷新，续读过期也不复活任务', async t => {
    const {session, tick, reads} = await scheduledSession(t, (read, task) => read.cursor
        ? response({error: 'Task not found'}, 404)
        : response({...task, status: 'completed', output: 'abc', cursor: 3, exit_code: 0, has_more: true}));
    const owner = {sessionId: 'a'};
    const first = await session.execute({command: '打印长日志', wait_seconds: 0, max_chars: 3}, owner);
    session.setPanel(true);
    await tick(3000);
    await session.list(owner);
    assert.equal(reads.length, 1);
    const tail = await session.read(first.task_id, first.cursor, owner);
    assert.equal(tail.output_unavailable, true);
    assert.equal(session.state.tasks[0].status, 'completed');
    await tick(3000);
    assert.equal(reads.length, 2);
});

test('场景：任务使用用户选择的 Shell，显式选择会覆盖默认值并拒绝不可用 Shell', async () => {
    const originalFetch = globalThis.fetch;
    const submissions = [];
    globalThis.fetch = async (url, options) => {
        if (url.endsWith('/info')) return response({...info, shell: 'powershell', shells: ['powershell', 'cmd']});
        if (options.method !== 'POST') return response({...submissions.at(-1), status: 'completed', cursor: 0, output: '', has_more: false});
        const task = JSON.parse(options.body);
        submissions.push(task);
        return response({...task, status: 'completed', cursor: 0, output: '', has_more: false});
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        session.state.shell = 'cmd';
        await session.execute({command: 'echo hello'}, {sessionId: 'a'});
        await session.execute({command: 'Write-Output hello', shell: 'powershell'}, {sessionId: 'a'});
        await assert.rejects(session.execute({command: 'pwd', shell: 'sh'}, {sessionId: 'a'}), /unavailable/);
        assert.deepEqual(submissions.map((task) => task.shell), ['cmd', 'powershell']);
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：同步返回指定长度的首段，AI 游标独立于页面轮询并可继续读取', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    let id;
    const text = '开始\n中文😀错误原因\n';
    globalThis.fetch = async (url, options) => {
        requests.push({url, options});
        if (url.endsWith('/info')) return response(info);
        if (options.method === 'POST') {
            id = JSON.parse(options.body).id;
            return response({lifecycle: 'task', id, status: 'running', output: '', cursor: 0, has_more: false});
        }
        const query = new URL(url).searchParams;
        const start = Number(query.get('cursor'));
        const output = Array.from(text.slice(start)).slice(0, Number(query.get('max_chars'))).join('');
        const cursor = start + output.length;
        return response({lifecycle: 'task', id, status: 'failed', output, cursor, has_more: cursor < text.length, exit_code: 7, decoding_loss: true});
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const first = await session.execute({command: '运行并返回错误', max_chars: 4}, {sessionId: 'a'});
        assert.equal(first.status, 'failed');
        assert.equal(first.exit_code, 7);
        assert.equal(first.decoding_loss, true);
        assert.equal(first.output, '开始\n中');
        assert.equal(first.has_more, true);
        const tail = await session.read(id, first.cursor, {sessionId: 'a'}, undefined, 20);
        assert.equal(first.output + tail.output, text);
        assert.equal(tail.has_more, false);
        assert.equal(requests.filter((item) => item.options.method === 'POST').length, 1);
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：等待窗口结束只返回任务编号，不取消命令，之后仍能读取执行结果', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    let id;
    let complete = false;
    globalThis.fetch = async (url, options) => {
        requests.push({url, options});
        if (url.endsWith('/info')) return response(info);
        if (options.method === 'POST') id = JSON.parse(options.body).id;
        return response({lifecycle: 'task', id, status: complete ? 'completed' : 'running', output: complete ? '完成' : '', cursor: complete ? 2 : 0, has_more: false, exit_code: complete ? 0 : null});
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const result = await session.execute({command: '长任务', wait_seconds: 1}, {sessionId: 'a'});
        assert.equal(result.status, 'running');
        assert.equal(result.task_id, id);
        assert.equal(requests.filter((item) => item.options.method === 'POST').length, 1);
        complete = true;
        const finished = await session.read(id, result.cursor, {sessionId: 'a'});
        assert.equal(finished.output, '完成');
        assert.equal(finished.exit_code, 0);
        assert.ok(!requests.some((item) => item.url.endsWith('/cancel')));
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：用户停止正在同步等待的调用时请求取消，已经取消的调用不会提交任务', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    let id;
    globalThis.fetch = async (url, options) => {
        requests.push(url);
        if (url.endsWith('/info')) return response(info);
        if (url.endsWith('/tasks')) id = JSON.parse(options.body).id;
        return response({lifecycle: 'task', id, status: 'running', output: '', cursor: 0, has_more: false});
    };
    const controller = new AbortController();
    const session = createLocalExecutorSession();
    let timer;
    try {
        await session.connect(connection);
        const running = session.execute({command: '长任务'}, {sessionId: 'a'}, controller.signal);
        timer = setTimeout(() => controller.abort(new Error('用户停止')), 20);
        const result = await running;
        assert.equal(result.task_id, id);
        assert.equal(result.status, 'running');
        assert.equal(result.interrupted, true);
        assert.equal(result.cancel_requested, true);
        assert.equal(requests.filter((url) => url.endsWith('/cancel')).length, 1);
        await assert.rejects(session.execute({command: '不应提交'}, {sessionId: 'a'}, controller.signal), /用户停止/);
        assert.equal(requests.filter((url) => url.endsWith('/tasks')).length, 1);
    } finally { clearTimeout(timer); session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：主动断开连接会结束同步等待，取消请求仅发送一次', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, options) => {
        requests.push(url);
        if (url.endsWith('/info')) return response(info);
        return response({lifecycle: 'task', id: JSON.parse(options.body).id, status: 'running', output: '', cursor: 0, has_more: false});
    };
    const session = createLocalExecutorSession();
    let timer;
    try {
        await session.connect(connection);
        const running = session.execute({command: '长任务'}, {sessionId: 'a'});
        timer = setTimeout(() => session.disconnect(), 20);
        await assert.rejects(running, /Connection changed/);
        assert.equal(requests.filter((url) => url.endsWith('/cancel')).length, 1);
    } finally { clearTimeout(timer); session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

for (const {name, cancel, status, expected} of [
    {name: '首次取消成功', cancel: true, status: 200, expected: 1},
    {name: '取消先于任务登记到达', cancel: true, status: 404, expected: 2},
    {name: '明确保留任务', cancel: false, expected: 0},
]) {
    test('场景：提交中断开连接，迟到的响应按原连接清理任务，' + name, async t => {
        let submit;
        const cancellations = [];
        t.mock.method(globalThis, 'fetch', async (url, options) => {
            if (url.endsWith('/info')) return response(info);
            if (url.endsWith('/tasks')) {
                const {id} = JSON.parse(options.body);
                return new Promise(resolve => {
                    submit = () => resolve(response({id, status: 'running', cursor: 0, output: ''}));
                });
            }
            cancellations.push(url);
            return response({status: 'cancelled'}, cancellations.length === 1 ? status : 200);
        });
        const session = createLocalExecutorSession();
        t.after(() => session.disconnect({cancel: false}));
        await session.connect(connection);
        const result = session.execute({command: '长任务'}, {sessionId: 'a'});
        const id = session.state.tasks[0].id;
        session.disconnect({cancel});
        await session.connect({...connection, url: 'http://127.0.0.1:32101'});
        submit();
        await assert.rejects(result, /Connection changed/);
        await new Promise(setImmediate);
        assert.deepEqual(cancellations, Array(expected).fill(connection.url + '/v1/tasks/' + id + '/cancel'));
        assert.equal(session.activeTasks.value.length, 0);
    });
}

test('场景：等待期间读取失败保留任务编号，不重新提交也不自动取消', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (url, options) => {
        requests.push(url);
        if (url.endsWith('/info')) return response(info);
        if (url.endsWith('/tasks')) return response({lifecycle: 'task', id: JSON.parse(options.body).id, status: 'running', output: '已开始', cursor: 3, has_more: false});
        throw new TypeError('连接暂时中断');
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const result = await session.execute({command: '运行一次'}, {sessionId: 'a'});
        assert.equal(result.status, 'unknown');
        assert.equal(result.task_id, session.state.tasks[0].id);
        assert.equal(result.output, undefined);
        assert.equal(result.output_unavailable, true);
        assert.equal(result.cursor, undefined);
        assert.doesNotMatch(result.summary, /cursor=/);
        assert.match(result.error, /Cannot reach/);
        assert.equal(requests.filter((url) => url.endsWith('/tasks')).length, 1);
        assert.ok(!requests.some((url) => url.endsWith('/cancel')));
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：页面尾缓存裁剪后，AI 仍从执行端读取完整结果且不继承页面损失标记', async t => {
    const tick = mockTime(t);
    const originalFetch = globalThis.fetch;
    const text = '开头😀' + '字'.repeat(120000) + '结束';
    let id;
    globalThis.fetch = async (url, options) => {
        if (url.endsWith('/info')) return response(info);
        if (options.method === 'POST') {
            id = JSON.parse(options.body).id;
            return response({lifecycle: 'task', id, status: 'running', output: '', cursor: 0, has_more: false});
        }
        const query = new URL(url).searchParams;
        const start = Number(query.get('cursor'));
        const output = Array.from(text.slice(start)).slice(0, Number(query.get('max_chars'))).join('');
        const cursor = start + output.length;
        // 让等待期间的读取实际累积超过页面容量，再完成任务。
        return response({lifecycle: 'task', id, status: cursor >= text.length ? 'completed' : 'running', output, cursor, has_more: cursor < text.length, truncated: false, output_lost: false, exit_code: 0});
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const running = session.execute({command: '输出长文本', max_chars: 20000}, {sessionId: 'a'});
        await tick();
        for (let i = 0; i < 20 && session.state.tasks[0].status === 'running'; i++) await tick(500);
        const result = await running;
        assert.equal(session.state.tasks[0].output_lost, true);
        assert.ok(session.state.tasks[0].output.length <= 100000);
        assert.equal(result.output_lost, false);
        assert.equal(result.truncated, false);
        let all = result.output;
        let page = result;
        while (page.has_more) {
            page = await session.read(id, page.cursor, {sessionId: 'a'}, undefined, 20000);
            all += page.output;
        }
        assert.equal(all, text);
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：执行端滚动丢失标记原样交付 AI，后续从返回游标读取', async () => {
    const originalFetch = globalThis.fetch;
    let id;
    globalThis.fetch = async (url, options) => {
        if (url.endsWith('/info')) return response(info);
        if (options.method === 'POST') {
            id = JSON.parse(options.body).id;
            return response({lifecycle: 'task', id, status: 'running', output: '旧输出', cursor: 3, has_more: false});
        }
        const cursor = Number(new URL(url).searchParams.get('cursor'));
        return response(cursor < 300006
            ? {id, status: 'completed', output: '保留片段\n', cursor: 300006, has_more: true, output_lost: true, truncated: true, exit_code: 0}
            : {id, status: 'completed', output: '末尾中文😀', cursor: 300012, has_more: false, output_lost: false, truncated: true, exit_code: 0});
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const result = await session.execute({command: '持续输出直到缓冲滚动'}, {sessionId: 'a'});
        assert.equal(result.output, '保留片段\n');
        assert.equal(result.output_lost, true);
        assert.equal(result.truncated, true);
        const tail = await session.read(id, result.cursor, {sessionId: 'a'});
        assert.equal(tail.output, '末尾中文😀');
        assert.equal(tail.output_lost, false);
        assert.equal(tail.has_more, false);
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：任务记录消失时明确表示结果无法确认，不把已有文本或零退出码当成成功', async () => {
    const originalFetch = globalThis.fetch;
    let submissions = 0;
    let reads = 0;
    globalThis.fetch = async (url, options) => {
        if (url.endsWith('/info')) return response(info);
        if (options.method === 'POST') {
            submissions++;
            return response({lifecycle: 'task', id: JSON.parse(options.body).id, status: 'running', output: '已开始检查', cursor: 5, has_more: false, exit_code: null});
        }
        reads++;
        return response({error: 'Task not found'}, 404);
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const result = await session.execute({command: '只执行一次的检查'}, {sessionId: 'a'});
        assert.equal(result.status, 'unknown');
        assert.equal(session.state.tasks[0].status, 'unknown');
        assert.equal(result.task_id, session.state.tasks[0].id);
        assert.equal(result.output, undefined);
        assert.equal(result.output_unavailable, true);
        assert.equal(result.cursor, undefined);
        assert.doesNotMatch(result.summary, /cursor=/);
        assert.match(result.summary, /do not repeat/);
        assert.match(result.error, /Task not found/);
        assert.equal(session.activeTasks.value.length, 0);
        assert.equal((await session.list({sessionId: 'a'})).tasks[0].status, 'unknown');
        session.disconnect();
        assert.equal(submissions, 1);
        assert.equal(reads, 1);
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：连接之间的白名单和免审批设置相互独立，切换连接后不会继承上一条授权', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => response(info);
    const first = createLocalExecutorSession();
    const second = createLocalExecutorSession();
    try {
        await assert.rejects(first.execute({command: 'pwd'}, {sessionId: 'a'}), /not connected/);
        await first.connect(connection);
        await second.connect({...connection, url: 'http://127.0.0.1:32101', token: 'b'.repeat(43)});
        assert.equal(first.state.autoApprove, false);
        first.state.autoApprove = true;
        first.state.whitelistText = 'pwd\nls';
        second.state.whitelistText = 'Get-Location';
        assert.equal(first.state.whitelistText, 'pwd\nls');
        assert.equal(second.state.whitelistText, 'Get-Location');
        assert.equal(second.state.autoApprove, false);
        first.disconnect({cancel: false});
        assert.equal(first.state.autoApprove, false);
        await first.connect({...connection, url: 'http://127.0.0.1:32102', token: 'c'.repeat(43)});
        assert.equal(first.state.whitelistText, '');
        assert.equal(first.state.autoApprove, false);
        assert.equal(second.state.whitelistText, 'Get-Location');
    } finally { first.dispose(); second.dispose(); globalThis.fetch = originalFetch; }
});


test('场景：打断后取消和快照均失败时保留任务编号并明确未知，不能伪造取消成功', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    let id;
    const controller = new AbortController();
    globalThis.fetch = async (url, options) => {
        requests.push(url);
        if (url.endsWith('/info')) return response(info);
        if (url.endsWith('/tasks')) {
            id = JSON.parse(options.body).id;
            return response({lifecycle: 'task', id, status: 'running', output: '', cursor: 0, has_more: false});
        }
        if (controller.signal.aborted) throw new TypeError('执行端连接已断开');
        return response({lifecycle: 'task', id, status: 'running', output: '', cursor: 0, has_more: false});
    };
    const session = createLocalExecutorSession();
    let timer;
    try {
        await session.connect(connection);
        const running = session.execute({command: '长任务'}, {sessionId: 'a'}, controller.signal);
        timer = setTimeout(() => controller.abort(new Error('新消息打断')), 20);
        const result = await running;
        assert.equal(result.task_id, id);
        assert.equal(result.status, 'unknown');
        assert.equal(result.interrupted, true);
        assert.equal(result.output_unavailable, true);
        assert.equal(result.output, undefined);
        assert.equal(result.cursor, undefined);
        assert.doesNotMatch(result.summary, /cursor=/);
        assert.equal(requests.filter((url) => url.endsWith('/tasks')).length, 1);
        assert.equal(requests.filter((url) => url.endsWith('/cancel')).length, 1);
    } finally { clearTimeout(timer); session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：session 任务被 AI 打断只结束等待，明确取消才请求清理', async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    let id;
    let cancelled = false;
    globalThis.fetch = async (url, options) => {
        requests.push({url, options});
        if (url.endsWith('/info')) return response(info);
        if (url.endsWith('/tasks')) {
            const body = JSON.parse(options.body);
            id = body.id;
            assert.equal(body.lifecycle, 'session');
        }
        if (url.endsWith('/cancel')) cancelled = true;
        return response({id, lifecycle: 'session', status: cancelled ? 'cancelled' : 'running', output: '已启动', cursor: 3, has_more: false, exit_code: 0});
    };
    const session = createLocalExecutorSession();
    const controller = new AbortController();
    let timer;
    try {
        await session.connect(connection);
        const running = session.execute({command: 'start-service', lifecycle: 'session'}, {sessionId: 'a'}, controller.signal);
        timer = setTimeout(() => controller.abort(new Error('新的用户要求')), 20);
        const result = await running;
        assert.equal(result.interrupted, true);
        assert.equal(result.status, 'running');
        assert.equal(result.exit_code, 0);
        assert.equal(result.cancel_requested, false);
        assert.equal(requests.filter(({url}) => url.endsWith('/cancel')).length, 0);
        assert.ok(result.summary.includes(id));
        assert.ok(result.summary.includes(connection.url));
        assert.match(result.summary, /cursor=3/);
        const stopped = await session.cancel(id, {sessionId: 'a'});
        assert.equal(stopped.status, 'cancelled');
        assert.equal(stopped.exit_code, 0);
        assert.equal(requests.filter(({url}) => url.endsWith('/cancel')).length, 1);
    } finally { clearTimeout(timer); session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});

test('场景：任务列表只含当前连接 owner 元数据，summary 游标不被页面轮询推进', async t => {
    const tick = mockTime(t);
    const originalFetch = globalThis.fetch;
    const records = new Map();
    const text = 'abc后续输出不得被列表泄漏';
    globalThis.fetch = async (url, options) => {
        if (url.endsWith('/info')) return response(info);
        if (url.endsWith('/tasks')) {
            const body = JSON.parse(options.body);
            records.set(body.id, body);
            return response({id: body.id, lifecycle: body.lifecycle, status: 'running', output: '', cursor: 0, has_more: false, exit_code: 0});
        }
        const parsed = new URL(url);
        const id = parsed.pathname.split('/').at(-1);
        const body = records.get(id);
        const cursor = Number(parsed.searchParams.get('cursor'));
        const end = Math.min(text.length, cursor + Number(parsed.searchParams.get('max_chars')));
        return response({id, lifecycle: body.lifecycle, status: end < text.length ? 'running' : 'completed', output: text.slice(cursor, end), cursor: end, has_more: end < text.length, exit_code: 0});
    };
    const session = createLocalExecutorSession();
    try {
        await session.connect(connection);
        const first = await session.execute({command: 'owner-a-command', reason: '本会话任务', lifecycle: 'session', wait_seconds: 0, max_chars: 3}, {sessionId: 'a'});
        const other = await session.execute({command: 'owner-b-private', lifecycle: 'task', wait_seconds: 0, max_chars: 3}, {sessionId: 'b'});
        session.setPanel(true, [first.task_id, other.task_id]);
        await tick();
        session.setPanel(false);
        assert.ok(session.state.tasks.every((task) => task.cursor === text.length));
        assert.match(first.summary, /cursor=3/);
        assert.doesNotMatch(first.summary, new RegExp(`cursor=${text.length}(?:;|\\b)`));
        const listed = await session.list({sessionId: 'a'});
        assert.equal(listed.endpoint, connection.url);
        assert.equal(listed.tasks.length, 1);
        assert.equal(listed.tasks[0].task_id, first.task_id);
        assert.equal(listed.tasks[0].status, 'completed');
        assert.equal(listed.tasks[0].lifecycle, 'session');
        for (const key of ['output', 'cursor', 'token']) assert.equal(key in listed.tasks[0], false);
        assert.ok(!JSON.stringify(listed).includes(other.task_id));
        assert.ok(!JSON.stringify(listed).includes('owner-b-private'));
        assert.ok(!JSON.stringify(listed).includes(text));
        assert.ok(!JSON.stringify(listed).includes(connection.token));
        const tail = await session.read(first.task_id, first.cursor, {sessionId: 'a'}, undefined, 100);
        assert.equal(first.output + tail.output, text);
        assert.match(tail.summary, new RegExp(`cursor=${text.length}(?:;|\\b)`));
        // 切换界面语言只改变新摘要，任务状态和读取游标仍取真实响应。
        setLocale('zh-CN');
        try {
            const localized = await session.read(first.task_id, first.cursor, {sessionId: 'a'}, undefined, 100);
            assert.equal(localized.cursor, tail.cursor);
            assert.equal(localized.status, tail.status);
            assert.match(localized.summary, /已完成/);
            assert.ok(localized.summary.includes(`游标=${tail.cursor}`));
            assert.ok(localized.summary.includes(first.task_id));
            assert.match((await session.list({sessionId: 'a'})).summary, /最近观测到的任务/);
            assert.doesNotMatch(localized.summary, /codeEditor\./);
        } finally { setLocale('en-US'); }
        session.disconnect({cancel: false});
        await session.connect({...connection, url: 'http://127.0.0.1:32101'});
        assert.deepEqual((await session.list({sessionId: 'a'})).tasks, []);
    } finally { session.disconnect({cancel: false}); globalThis.fetch = originalFetch; }
});
