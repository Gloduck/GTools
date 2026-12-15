import {expect, test} from '@playwright/test';
import {spawn} from 'node:child_process';
import {inflateRawSync, deflateRawSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';

let service;
let connection;
const requests = [];
let terminalOutput = '';
const script = fileURLToPath(new URL('../../public/local-executor/v1/executor.py', import.meta.url));

test.beforeAll(async () => {
    service = spawn('python3', ['-B', script, '--origin', 'http://127.0.0.1:4174', '--language', 'zh-CN'], {stdio: ['ignore', 'pipe', 'pipe']});
    service.stderr.on('data', (chunk) => { terminalOutput += chunk; });
    connection = await new Promise((resolve, reject) => {
        let output = '';
        const timer = setTimeout(() => reject(new Error('执行器连接端启动超时')), 10000);
        service.once('error', reject);
        service.once('exit', (code) => { clearTimeout(timer); reject(new Error(`执行器连接端提前退出：${code}`)); });
        service.stdout.on('data', (chunk) => {
            output += chunk;
            const line = output.split('\n').find((value) => value.startsWith('{"url":'));
            if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
        });
    });
});

test.afterAll(async () => {
    if (!service || service.exitCode !== null) return;
    await new Promise((resolve) => { service.once('exit', resolve); service.kill('SIGTERM'); });
});

async function connect(page) {
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    const panel = page.locator('.local-executor-dialog');
    await panel.getByLabel('终端显示的连接 JSON').fill(JSON.stringify(connection));
    await panel.getByRole('button', {name: '连接执行器', exact: true}).click();
    await expect(panel.getByText(connection.url, {exact: true})).toBeVisible();
    await expect(panel.getByRole('checkbox', {name: '允许 AI 使用此连接'})).toHaveCount(0);
    await expect(page.locator('.local-status-button')).toHaveClass(/local-status-connected/);
    return panel;
}

async function setup(page, command, options = {}, settingsOverrides = {}) {
    requests.length = 0;
    await page.addInitScript((settingsOverrides) => {
        // 每个浏览器上下文只初始化一次，刷新和导入场景保留真实持久化结果。
        if (sessionStorage.getItem('local-test-initialized')) return;
        sessionStorage.setItem('local-test-initialized', 'true');
        localStorage.setItem('browser-code-editor-settings', JSON.stringify({
            ai: {apiKey: 'test-key', agentModels: 'test-model', baseUrl: 'https://api.openai.com/v1'},
            backend: {enabled: false},
            ...settingsOverrides,
        }));
    }, settingsOverrides);
    // 模型使用固定响应，命令由真实执行器连接端处理；禁止访问 应用后端 API。
    await page.route('**/api/**', async (route) => {
        throw new Error(`不应访问 应用后端：${route.request().url()}`);
    });
    await page.route('https://api.openai.com/v1/responses', async (route) => {
        const body = route.request().postDataJSON();
        requests.push(body);
        const response = requests.length === 1 && command !== undefined
            ? {output: [{type: 'function_call', call_id: 'local-command', name: 'execute_executor_command', arguments: JSON.stringify({command, reason: '验证执行器连接能力', commands: [command.split(' ')[0]], high_risk: false, ...options})}]}
            : {output_text: '本机命令请求已处理。', output: []};
        await route.fulfill({status: 200, headers: {'content-type': 'text/event-stream'}, body: `data: ${JSON.stringify({type: 'response.completed', response})}\n\ndata: [DONE]\n\n`});
    });
    await page.goto('/codeEditor');
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
}

async function ask(page) {
    await page.locator('.local-executor-dialog').getByRole('button', {name: '关闭', exact: true}).click();
    await expect(page.locator('.local-status-button')).toHaveClass(/local-status-connected/);
    await page.locator('.ai-chat-form textarea').fill('执行一次本机命令');
    await page.getByRole('button', {name: '发送', exact: true}).click();
}

const reviewSettings = {
    ai: {apiKey: 'test-key', agentModels: 'test-model', reviewModel: 'test-review', baseUrl: 'https://api.openai.com/v1'},
    localExecutor: {autoReview: true, whitelist: ['pwd', 'printf']},
};

async function respondToReviewTest(route, response) {
    await route.fulfill({status: 200, headers: {'content-type': 'text/event-stream'},
        body: `data: ${JSON.stringify({type: 'response.completed', response})}\n\ndata: [DONE]\n\n`});
}

function localReviewCall(id, command) {
    return {type: 'function_call', call_id: id, name: 'execute_executor_command', arguments: JSON.stringify({
        command, commands: [command.split(' ')[0]], high_risk: false, reason: '验证按场景审批',
    })};
}

test('场景：自动审查不附带历史和本轮工具结果，主 AI 仍能读取执行输出', async ({page}) => {
    const oldCommand = "printf 'prior-tool-output-marker'";
    const currentCommand = "printf 'current-tool-output-marker'";
    await setup(page, oldCommand, {}, reviewSettings);
    await page.unroute('https://api.openai.com/v1/responses');
    const reviews = [];
    const mainRequests = [];
    const submitted = [];
    page.on('request', (request) => {
        if (request.method() === 'POST' && request.url() === `${connection.url}/v1/tasks`) submitted.push(request.postDataJSON());
    });
    await page.route('https://api.openai.com/v1/responses', async (route) => {
        const body = route.request().postDataJSON();
        if (body.model === 'test-review') {
            reviews.push(body);
            return respondToReviewTest(route, {output_text: JSON.stringify({decision: 'approve', reason: '允许输出文本和查询当前目录'})});
        }
        mainRequests.push(body);
        const responses = [
            {output: [localReviewCall('prior-command', oldCommand)]},
            {output_text: '上一轮命令完成', output: []},
            {output: [{type: 'function_call', call_id: 'connection-info', name: 'get_executor_info', arguments: '{}'}, localReviewCall('current-command', currentCommand)]},
            {output: [localReviewCall('last-command', 'pwd')]},
            {output_text: '场景审查完成', output: []},
        ];
        return respondToReviewTest(route, responses[mainRequests.length - 1]);
    });
    await connect(page);
    await ask(page);
    await expect(page.locator('.ai-message-assistant').last()).toContainText('上一轮命令完成');
    await page.locator('.ai-chat-form textarea').fill('继续执行两条检查命令');
    await page.getByRole('button', {name: '发送', exact: true}).click();
    await expect(page.locator('.ai-message-assistant').last()).toContainText('场景审查完成');
    expect(reviews).toHaveLength(3);
    expect(reviews.every((request) => request.tools === undefined && request.text.format.type === 'json_schema')).toBe(true);
    expect(parseReviewInput(reviews[0].input).authorizations).toContainEqual({type: 'user_message', content: '执行一次本机命令'});
    const lastContext = parseReviewInput(reviews[2].input);
    expect(Object.keys(lastContext).sort()).toEqual(['action', 'authorizations', 'locale']);
    expect(lastContext.action.command).toBe('pwd');
    expect(JSON.stringify(reviews[2].input)).not.toContain('prior-tool-output-marker');
    expect(JSON.stringify(reviews[2].input)).not.toContain('current-tool-output-marker');
    expect(submitted.map((task) => task.command)).toEqual([oldCommand, currentCommand, 'pwd']);
    const priorResult = JSON.parse(mainRequests[1].input.find((item) => item.type === 'function_call_output' && item.call_id === 'prior-command').output);
    const currentResult = JSON.parse(mainRequests[3].input.find((item) => item.type === 'function_call_output' && item.call_id === 'current-command').output);
    expect(priorResult.output).toBe('prior-tool-output-marker');
    expect(currentResult.output).toBe('current-tool-output-marker');
    expect(JSON.stringify(reviews)).not.toContain(connection.token);
    await expect(page.locator('.ai-interaction-dialog')).toHaveCount(0);
});

test('场景：自动审查信息不足时等待人工确认，确认后只执行一次', async ({page}) => {
    const command = "printf 'confirmed-review-ok'";
    const reason = '无法从提供的上下文核实目标状态，请确认本次操作';
    await setup(page, command, {}, reviewSettings);
    await page.unroute('https://api.openai.com/v1/responses');
    const mainRequests = [];
    const submitted = [];
    let reviewCalls = 0;
    page.on('request', (request) => {
        if (request.method() === 'POST' && request.url() === `${connection.url}/v1/tasks`) submitted.push(request.postDataJSON());
    });
    await page.route('https://api.openai.com/v1/responses', async (route) => {
        const body = route.request().postDataJSON();
        if (body.model === 'test-review') {
            reviewCalls += 1;
            return respondToReviewTest(route, {output_text: JSON.stringify({decision: 'needs_confirmation', reason})});
        }
        mainRequests.push(body);
        return respondToReviewTest(route, mainRequests.length === 1 ? {output: [localReviewCall('manual-confirmation', command)]}
            : {output_text: '人工确认后执行完成', output: []});
    });
    await connect(page);
    await ask(page);
    const dialog = page.getByRole('dialog', {name: '执行命令', exact: true});
    await expect(dialog).toContainText(reason);
    await expect(dialog).toContainText(command);
    expect(submitted).toHaveLength(0);
    await dialog.getByLabel('给 AI 的意见（可选）').fill('执行后汇报结果');
    await dialog.getByRole('button', {name: '执行命令', exact: true}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('人工确认后执行完成');
    expect(submitted.map((task) => task.command)).toEqual([command]);
    expect(reviewCalls).toBe(1);
    const result = JSON.parse(mainRequests[1].input.find((item) => item.type === 'function_call_output').output);
    expect(result).toMatchObject({ok: true, output: 'confirmed-review-ok', approval: {method: 'user', user_feedback: '执行后汇报结果', review: {decision: 'needs_confirmation', reason}}});
});

for (const scenario of ['needs_confirmation', 'invalid_response', 'api_error']) {
    test(`场景：自动审查 ${scenario} 显示理由，取消后不会提交执行器任务`, async ({page}) => {
        const command = "printf 'must-not-run'";
        await setup(page, command, {}, reviewSettings);
        await page.unroute('https://api.openai.com/v1/responses');
        const submitted = [];
        let mainCalls = 0;
        page.on('request', (request) => {
            if (request.method() === 'POST' && request.url() === `${connection.url}/v1/tasks`) submitted.push(request);
        });
        await page.route('https://api.openai.com/v1/responses', async (route) => {
            const body = route.request().postDataJSON();
            if (body.model === 'test-review') {
                if (scenario === 'api_error') return route.fulfill({status: 400, json: {error: {message: 'review unavailable'}}});
                return respondToReviewTest(route, {output_text: scenario === 'invalid_response' ? 'approve'
                    : JSON.stringify({decision: 'needs_confirmation', reason: '当前请求没有授权此操作，需要用户确认'})});
            }
            mainCalls += 1;
            return respondToReviewTest(route, mainCalls === 1 ? {output: [localReviewCall('reviewed-command', command)]}
                : {output_text: '审批已取消', output: []});
        });
        await connect(page);
        await ask(page);
        const dialog = page.getByRole('dialog', {name: '执行命令', exact: true});
        await expect(dialog).toContainText('AI 审查意见');
        await expect(dialog).toContainText(command);
        expect(submitted).toHaveLength(0);
        await dialog.getByRole('button', {name: '取消', exact: true}).click();
        await expect(page.locator('.ai-message-assistant')).toContainText('审批已取消');
        expect(submitted).toHaveLength(0);
    });
}

for (const interruption of ['停止会话', '关闭审查', '断开连接', '打断发送']) {
    test(`场景：自动审查等待期间${interruption}，迟到的通过不能执行命令`, async ({page}) => {
        await setup(page, 'pwd', {}, reviewSettings);
        await page.unroute('https://api.openai.com/v1/responses');
        let reviewing = false;
        let releaseReview;
        const heldReview = new Promise((resolve) => { releaseReview = resolve; });
        const submitted = [];
        const mainRequests = [];
        page.on('request', (request) => {
            if (request.method() === 'POST' && request.url() === `${connection.url}/v1/tasks`) submitted.push(request);
        });
        await page.route('https://api.openai.com/v1/responses', async (route) => {
            const body = route.request().postDataJSON();
            if (body.model === 'test-review') {
                reviewing = true;
                await heldReview;
                await respondToReviewTest(route, {output_text: JSON.stringify({decision: 'approve', reason: '只读检查'})}).catch(() => {});
                return;
            }
            mainRequests.push(body);
            await respondToReviewTest(route, mainRequests.length === 1 ? {output: [localReviewCall('stopped-review', 'pwd')]}
                : {output_text: '变更后的请求已处理', output: []});
        });
        await connect(page);
        await ask(page);
        await expect.poll(() => reviewing).toBe(true);
        if (interruption === '停止会话') {
            await page.getByRole('button', {name: '停止 AI 任务', exact: true}).click();
        } else if (interruption === '打断发送') {
            await page.locator('.ai-chat-form textarea').fill('取消旧命令，只说明当前状态');
            await page.locator('.ai-chat-form button[type="submit"]').click();
        } else {
            await page.getByRole('button', {name: '执行器连接', exact: true}).click();
            const panel = page.locator('.local-executor-dialog');
            if (interruption === '关闭审查') await panel.getByRole('checkbox', {name: 'AI 自动审批', exact: true}).uncheck();
            else await panel.getByRole('button', {name: '断开并请求取消任务', exact: true}).click();
            await panel.getByRole('button', {name: '关闭', exact: true}).click();
        }
        releaseReview();
        if (interruption !== '停止会话') {
            await expect(page.locator('.ai-message-assistant').filter({hasText: '变更后的请求已处理'})).toHaveCount(1);
            const result = JSON.parse(mainRequests[1].input.find((item) => item.type === 'function_call_output').output);
            expect(result.ok).toBe(false);
        }
        await expect(page.getByRole('button', {name: '停止 AI 任务', exact: true})).toBeDisabled();
        await expect(page.locator('.ai-interaction-dialog')).toHaveCount(0);
        expect(submitted).toHaveLength(0);
    });
}

test('场景：自动审查配置互斥、刷新恢复并随设置链接导出', async ({page}) => {
    await setup(page, 'pwd', {}, reviewSettings);
    const panel = await connect(page);
    const review = panel.getByRole('checkbox', {name: 'AI 自动审批', exact: true});
    const bypass = panel.getByRole('checkbox', {name: '执行命令免审批', exact: true});
    await expect(review).toBeChecked();
    await expect(panel.getByLabel('AI 白名单主命令')).toBeDisabled();
    await bypass.check();
    await expect(review).not.toBeChecked();
    await review.check();
    await expect(bypass).not.toBeChecked();
    await panel.getByRole('button', {name: '关闭', exact: true}).click();
    await page.getByRole('button', {name: '设置', exact: true}).click();
    await page.getByLabel(/命令审查模型/).fill('chosen-reviewer');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
        writeText: async (value) => { window.exportedSettingsUrl = value; },
    }}));
    await page.getByRole('button', {name: '复制导出 URL', exact: true}).click();
    const exported = await page.evaluate(() => window.exportedSettingsUrl);
    const encoded = new URLSearchParams(new URL(exported).hash.slice(1)).get('settings');
    const snapshot = JSON.parse(inflateRawSync(Buffer.from(encoded, 'base64url')));
    expect(snapshot).toMatchObject({ai: {reviewModel: 'chosen-reviewer'}, localExecutor: {autoReview: true, autoApprove: false}});
    await page.reload();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await connect(page);
    await expect(review).toBeChecked();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).ai.reviewModel)).toBe('chosen-reviewer');
});

test('场景：任务列表不展示已完成任务，执行结果仍返回 AI 且凭据不进入模型或设置', async ({page}) => {
    await setup(page, "printf '执行器连接成功\\n'");
    const panel = await connect(page);
    await ask(page);
    const dialog = page.getByRole('dialog', {name: '执行命令'});
    await expect(dialog).toContainText('验证执行器连接能力');
    await expect(dialog).toContainText(connection.url);
    await expect(dialog).toContainText('printf');
    await dialog.getByRole('button', {name: '执行命令'}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(panel.locator('.local-output')).toHaveCount(0);
    await expect.poll(() => terminalOutput).toMatch(/\] 执行器连接成功\n/);
    await expect(panel.locator('.local-task')).toHaveCount(0);
    await expect(panel.locator('.local-tasks')).toHaveCount(0);
    expect(JSON.stringify(requests)).not.toContain(connection.token);
    const settings = await page.evaluate(() => JSON.stringify({...localStorage}));
    expect(settings).not.toContain(connection.token);
    const result = JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output);
    expect(result).toMatchObject({ok: true, status: 'completed', exit_code: 0, has_more: false});
    expect(result.output).toContain('执行器连接成功');
});

test('三个执行工具按界面语言说明用途和改动，命令工具不要求在最终答复列命令', async ({page}) => {
    await setup(page);
    for (const [locale, language, send] of [['zh-CN', 'Chinese', '发送'], ['en-US', 'English', 'Send']]) {
        await page.evaluate(async (locale) => (await import('/src/i18n/index.js')).setLocale(locale), locale);
        const turn = requests.length;
        await page.locator('.ai-chat-form textarea').fill('检查执行工具的用途说明');
        await page.getByRole('button', {name: send, exact: true}).click();
        await expect(page.locator('.ai-message-assistant').nth(turn)).toContainText('本机命令请求已处理');

        const expectedReason = `In ${language}, briefly describe what this call does. If it will modify files or configuration, or change remote resources through network requests, you must specify the affected targets and what will change, including changes made by scripts, subcommands, and network requests.`;
        for (const name of ['run_javascript', 'execute_executor_command', 'execute_ssh_command']) {
            const tool = requests[turn].tools.find((entry) => entry.name === name);
            expect(tool.parameters.required).toContain('reason');
            expect(tool.parameters.properties.reason.description).toBe(expectedReason);
            expect(tool.description).not.toMatch(/final answer, list every|list every SSH command/i);
        }
    }
});

test('执行器可选默认参数接受 null，保留 high_risk false', async ({page}) => {
    const submitted = [];
    page.on('request', (request) => {
        if (request.method() === 'POST' && request.url() === `${connection.url}/v1/tasks`) submitted.push(request.postDataJSON());
    });
    await setup(page, "printf 'null-defaults-ok'", {shell: null, lifecycle: null, cwd: null, wait_seconds: null, max_chars: null});
    const panel = await connect(page);
    await panel.getByLabel('AI 白名单主命令').fill('printf');
    await ask(page);
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    await expect(page.getByRole('dialog', {name: '执行命令'})).toHaveCount(0);
    const result = JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output);
    expect(result).toMatchObject({ok: true, status: 'completed', exit_code: 0});
    expect(result.output).toContain('null-defaults-ok');
    expect(submitted).toHaveLength(1);
    expect(submitted[0].lifecycle).toBe('task');
});

test('场景：任务列表不展示失败任务，错误输出和退出码仍返回 AI', async ({page}) => {
    await setup(page, "printf '失败信息\\n' >&2; exit 7", {commands: ['printf', 'exit']}, {localExecutor: {autoApprove: true}});
    const panel = await connect(page);
    await ask(page);
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(panel.locator('.local-task')).toHaveCount(0);
    await expect(panel.locator('.local-tasks')).toHaveCount(0);
    const result = JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output);
    expect(result).toMatchObject({status: 'failed', exit_code: 7});
    expect(result.output).toContain('失败信息');
});

test('场景：AI 指定读取量并续读，Unicode 正文和解码损失标记原样回传', async ({page}) => {
    const args = {command: "printf '中文😀�'; printf '\\377'", commands: ['printf'], reason: '核对输出传递', high_risk: false, max_chars: 2};
    await setup(page, args.command, {}, {localExecutor: {autoApprove: true}});
    await page.unroute('https://api.openai.com/v1/responses');
    await page.route('https://api.openai.com/v1/responses', async (route) => {
        requests.push(route.request().postDataJSON());
        let output;
        if (requests.length === 1) {
            output = [{type: 'function_call', call_id: 'execute', name: 'execute_executor_command', arguments: JSON.stringify(args)}];
        } else if (requests.length === 2) {
            const result = JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output);
            output = [{type: 'function_call', call_id: 'read', name: 'read_executor_task', arguments: JSON.stringify({task_id: result.task_id, cursor: result.cursor, max_chars: 10})}];
        }
        const response = output ? {output} : {output_text: '读取完成。', output: []};
        await route.fulfill({contentType: 'text/event-stream', body: `data: ${JSON.stringify({type: 'response.completed', response})}\n\n`});
    });
    await connect(page);
    await ask(page);
    await expect(page.locator('.ai-message-assistant')).toContainText('读取完成。');
    const results = requests[2].input.filter((item) => item.type === 'function_call_output').map((item) => JSON.parse(item.output));
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ok: true, output: '中文', has_more: true, exit_code: 0, decoding_loss: true});
    expect(results[1]).toMatchObject({ok: true, output: '😀��', has_more: false, exit_code: 0, decoding_loss: true});
    expect(results.map((item) => item.output).join('')).toBe('中文😀��');
    const schema = requests[0].tools.find((tool) => tool.name === 'read_executor_task').parameters.properties;
    expect(schema.max_chars).toMatchObject({type: ['integer', 'null'], minimum: 1, maximum: 20000});
});

test('场景：拒绝本机命令授权后不提交执行任务', async ({page}) => {
    await setup(page, "printf '不应执行'");
    let submissions = 0;
    page.on('request', (request) => {
        if (request.url() === connection.url + '/v1/tasks' && request.method() === 'POST') submissions++;
    });
    await connect(page);
    await ask(page);
    const dialog = page.getByRole('dialog', {name: '执行命令'});
    await dialog.getByRole('button', {name: '取消', exact: true}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    expect(submissions).toBe(0);
    const result = requests[1].input.find((item) => item.type === 'function_call_output');
    expect(JSON.parse(result.output)).toMatchObject({ok: false, summary: expect.stringContaining('用途：验证执行器连接能力')});
});

test('场景：任务列表按面板开关和展开状态轮询，断开取消长任务并清空连接', async ({page}) => {
    await page.clock.install();
    await setup(page, 'sleep 30', {wait_seconds: 1});
    const panel = await connect(page);
    await ask(page);
    await page.getByRole('dialog', {name: '执行命令'}).getByRole('button', {name: '执行命令'}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');

    // AI 已结束等待，单独统计面板读取，不把连接心跳算成任务查询。
    const open = page.getByRole('button', {name: '执行器连接', exact: true});
    let reads = 0;
    page.on('requestfinished', (request) => {
        if (request.method() === 'GET' && request.url().startsWith(connection.url + '/v1/tasks/')) reads++;
    });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 4000));
    expect(reads).toBe(0);
    await open.click();
    await expect.poll(() => reads).toBe(1);
    await expect(panel.locator('.local-task')).toHaveCount(1);
    await expect(panel.locator('.local-task-status')).toHaveText('运行中');
    await expect(panel.locator('.local-task-details')).toHaveCount(0);
    await panel.getByRole('button', {name: '展开', exact: true}).click();
    await expect.poll(() => reads).toBe(2);
    await page.clock.fastForward(1000);
    await expect.poll(() => reads).toBe(3);
    await panel.getByRole('button', {name: '收起', exact: true}).click();
    await page.clock.fastForward(1500);
    await expect(panel.locator('.local-task-details')).toHaveCount(0);
    expect(reads).toBe(3);
    await page.clock.fastForward(1500);
    await expect.poll(() => reads).toBe(4);
    await panel.getByRole('button', {name: '展开', exact: true}).click();
    await expect.poll(() => reads).toBe(5);
    await page.keyboard.press('Escape');
    await page.clock.fastForward(4000);
    await expect(panel).toBeHidden();
    expect(reads).toBe(5);
    await open.click();
    await expect.poll(() => reads).toBe(6);
    await expect(panel.locator('.local-task-details')).toBeVisible();
    await page.clock.resume();

    const cancellation = page.waitForResponse((response) => response.url().startsWith(connection.url + '/v1/tasks/') && response.url().endsWith('/cancel'));
    await panel.getByRole('button', {name: '断开并请求取消任务'}).click();
    const response = await cancellation;
    expect(response.ok()).toBeTruthy();
    const {id} = await response.json();
    await expect.poll(() => terminalOutput).toContain(`[${id}] 执行结束 | 状态: 已取消`);
    await expect(panel.getByRole('button', {name: '连接执行器', exact: true})).toBeVisible();
    await expect(panel.getByLabel('终端显示的连接 JSON')).toHaveValue('');
    await expect(panel.locator('.local-task')).toHaveCount(0);
});

test('场景：任务记录失效后移出面板，不再阻止离开页面', async ({page}) => {
    await setup(page, 'sleep 3', {wait_seconds: 0});
    const panel = await connect(page);
    await ask(page);
    await page.getByRole('dialog', {name: '执行命令'}).getByRole('button', {name: '执行命令'}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    const blocksLeave = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', {cancelable: true})));
    expect(await blocksLeave()).toBe(true);
    await page.route(connection.url + '/v1/tasks/*', route => route.fulfill({status: 404, json: {error: 'Task not found'}}));
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect.poll(blocksLeave).toBe(false);
    await expect(panel.locator('.local-task')).toHaveCount(0);
});

test('场景：任务列表分别展开和停止，停止失败可重试且不影响另一任务', async ({page}) => {
    await setup(page, 'pwd', {}, {localExecutor: {autoApprove: true}});
    const commands = [
        {command: "printf '任务甲输出\\n'; sleep 30", reason: '任务甲原因'},
        {command: "printf '任务乙输出\\n'; sleep 30", reason: '任务乙原因'},
    ];
    await page.route('https://api.openai.com/v1/responses', async (route) => {
        requests.push(route.request().postDataJSON());
        const response = requests.length === 1
            ? {output: commands.map((args, index) => ({type: 'function_call', call_id: `task-${index}`, name: 'execute_executor_command', arguments: JSON.stringify({...args, commands: ['printf', 'sleep'], high_risk: false, wait_seconds: 0})}))}
            : {output_text: '两条命令已提交。', output: []};
        await route.fulfill({status: 200, headers: {'content-type': 'text/event-stream'}, body: `data: ${JSON.stringify({type: 'response.completed', response})}\n\ndata: [DONE]\n\n`});
    });
    const panel = await connect(page);
    await ask(page);
    await expect(page.locator('.ai-message-assistant')).toContainText('两条命令已提交');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(panel.locator('.local-task')).toHaveCount(2);
    const first = panel.locator('.local-task').filter({has: page.locator('.local-task-reason', {hasText: '任务甲原因'})});
    const second = panel.locator('.local-task').filter({has: page.locator('.local-task-reason', {hasText: '任务乙原因'})});
    await expect(first.locator('.local-task-status')).toHaveText('运行中');
    await expect(first.locator('.local-task-details')).toHaveCount(0);
    const expand = first.getByRole('button', {name: '展开', exact: true});
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expand.click();
    await expect(first.locator('.local-command')).toHaveText(commands[0].command);
    await expect(first.locator('.local-output')).toHaveText('任务甲输出');
    await expect(second.locator('.local-task-details')).toHaveCount(0);
    const collapse = first.getByRole('button', {name: '收起', exact: true});
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await collapse.click();
    await expect(first.locator('.local-task-details')).toHaveCount(0);
    const id = await first.locator('.local-task-id').textContent();
    const results = requests[1].input.filter((item) => item.type === 'function_call_output').map((item) => JSON.parse(item.output));
    expect(results.some((result) => result.task_id === id)).toBe(true);
    let stopRequests = 0;
    let failStop;
    await page.route(`${connection.url}/v1/tasks/${id}/cancel`, async (route) => {
        stopRequests++;
        if (stopRequests === 1) {
            // 首次响应可控，验证等待期间不会重复请求，以及失败后仍可重试。
            await new Promise((resolve) => { failStop = resolve; });
            await route.fulfill({status: 503, json: {error: '模拟停止失败'}});
        } else await route.continue();
    });
    await first.getByRole('button', {name: '停止', exact: true}).click();
    await expect(first.getByRole('button', {name: '停止中…', exact: true})).toBeDisabled();
    await expect.poll(() => stopRequests).toBe(1);
    failStop();
    await expect(first.getByRole('alert')).toHaveText('模拟停止失败');
    await expect(first.getByRole('button', {name: '停止', exact: true})).toBeEnabled();
    await first.getByRole('button', {name: '停止', exact: true}).click();
    await expect(first).toHaveCount(0);
    await expect(panel.locator('.local-task')).toHaveCount(1);
    await expect(second.locator('.local-task-status')).toHaveText('运行中');
    await expect(second.getByRole('button', {name: '停止', exact: true})).toBeEnabled();
    await second.getByRole('button', {name: '展开', exact: true}).click();
    await expect(second.locator('.local-output')).toHaveText('任务乙输出');
    await second.getByRole('button', {name: '停止', exact: true}).click();
    await expect(second).toHaveCount(0);
    await expect(panel.locator('.local-tasks')).toHaveCount(0);
    expect(stopRequests).toBe(2);
    await expect.poll(() => terminalOutput).toContain(`[${id}] 执行结束 | 状态: 已取消`);
});

test('场景：低风险白名单命令直接执行，重新连接自动回填白名单', async ({page}) => {
    await setup(page, "printf '白名单测试'");
    const panel = await connect(page);
    await panel.getByLabel('AI 白名单主命令').fill('printf');
    await ask(page);
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    await expect(page.getByRole('dialog', {name: '执行命令'})).toHaveCount(0);
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect.poll(() => terminalOutput).toContain('白名单测试');
    await panel.getByRole('button', {name: '断开并请求取消任务'}).click();
    await panel.getByLabel('终端显示的连接 JSON').fill(JSON.stringify(connection));
    await panel.getByRole('button', {name: '连接执行器', exact: true}).click();
    await expect(panel.getByRole('checkbox', {name: '允许 AI 使用此连接'})).toHaveCount(0);
    await expect(panel.getByLabel('AI 白名单主命令')).toHaveValue('printf');
});

test('场景：免审批直接执行白名单外高风险命令，未保存文件保持原样，重新连接恢复已保存的开关', async ({page}) => {
    // 使用无副作用的命令并申报高风险，验证审批分支而不执行危险操作。
    await setup(page, "printf '免审批执行成功'", {high_risk: true});
    await page.evaluate(() => Object.defineProperty(navigator.storage, 'persisted', {configurable: true, value: async () => true}));
    await page.getByRole('button', {name: '资源管理器', exact: true}).click();
    await page.getByRole('button', {name: '打开浏览器文件夹', exact: true}).click();
    await page.locator('.file-tree').dispatchEvent('contextmenu', {clientX: 240, clientY: 240});
    await page.getByRole('menuitem', {name: '新建文件', exact: true}).click();
    const createDialog = page.getByRole('dialog', {name: '新建文件', exact: true});
    await createDialog.getByRole('textbox').fill('未保存.txt');
    await createDialog.getByRole('checkbox', {name: '立即应用到磁盘'}).uncheck();
    await createDialog.getByRole('button', {name: '新建文件', exact: true}).click();
    await expect(page.locator('.tab[title="未保存.txt"] .dirty-dot')).toHaveText('•');
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    const panel = await connect(page);
    const autoApprove = panel.getByRole('checkbox', {name: '执行命令免审批', exact: true});
    await expect(autoApprove).not.toBeChecked();
    await panel.getByLabel('AI 白名单主命令').fill('pwd');
    await autoApprove.check();
    await expect(panel.getByLabel('AI 白名单主命令')).toBeDisabled();
    await ask(page);
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    await expect(page.getByRole('dialog', {name: '执行命令', exact: true})).toHaveCount(0);
    const result = JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output);
    expect(result).toMatchObject({ok: true, status: 'completed', exit_code: 0});
    expect(result.output).toContain('免审批执行成功');
    await expect(page.locator('.tab[title="未保存.txt"] .dirty-dot')).toHaveText('•');
    expect(await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        for await (const name of root.keys()) if (name === '未保存.txt') return true;
        return false;
    })).toBe(false);

    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(autoApprove).toBeChecked();
    await expect(panel.getByLabel('AI 白名单主命令')).toHaveValue('pwd');
    await panel.getByRole('button', {name: '断开并请求取消任务'}).click();
    await panel.getByLabel('终端显示的连接 JSON').fill(JSON.stringify(connection));
    await panel.getByRole('button', {name: '连接执行器', exact: true}).click();
    await expect(autoApprove).toBeChecked();
    await expect(panel.getByLabel('AI 白名单主命令')).toBeDisabled();
    await expect(panel.getByLabel('AI 白名单主命令')).toHaveValue('pwd');
    await autoApprove.uncheck();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).localExecutor.autoApprove)).toBe(false);
    await panel.getByRole('button', {name: '断开并请求取消任务'}).click();
    await panel.getByLabel('终端显示的连接 JSON').fill(JSON.stringify(connection));
    await panel.getByRole('button', {name: '连接执行器', exact: true}).click();
    await expect(autoApprove).not.toBeChecked();
    await expect(panel.getByLabel('AI 白名单主命令')).toBeEnabled();
});

for (const scenario of [
    {name: '白名单外命令', whitelist: 'pwd', highRisk: false},
    {name: '高风险命令', whitelist: 'printf', highRisk: true},
]) {
    test(`场景：取消免审批后${scenario.name}恢复确认，模型参数不能开启免审批`, async ({page}) => {
        await setup(page, "printf '不应执行'", {high_risk: scenario.highRisk, auto_approve: true});
        let submissions = 0;
        page.on('request', (request) => {
            if (request.url() === connection.url + '/v1/tasks' && request.method() === 'POST') submissions++;
        });
        const panel = await connect(page);
        await panel.getByLabel('AI 白名单主命令').fill(scenario.whitelist);
        const autoApprove = panel.getByRole('checkbox', {name: '执行命令免审批', exact: true});
        await autoApprove.check();
        await autoApprove.uncheck();
        await expect(panel.getByLabel('AI 白名单主命令')).toHaveValue(scenario.whitelist);
        await ask(page);
        const approval = page.getByRole('dialog', {name: '执行命令', exact: true});
        await expect(approval).toContainText(scenario.name);
        await approval.getByRole('button', {name: '取消', exact: true}).click();
        await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
        expect(submissions).toBe(0);
    });
}


test('场景：AI Agent 顶部按钮打开配置，关闭弹窗保持连接，服务不可达时显示异常状态', async ({page}) => {
    await page.clock.install();
    await setup(page, 'pwd');
    await expect(page.locator('.command-bar .local-status-button')).toHaveCount(0);
    await expect(page.locator('.ai-header-actions .local-status-button')).toHaveClass(/local-status-disconnected/);
    await page.getByRole('button', {name: '资源管理器', exact: true}).click();
    await expect(page.getByRole('button', {name: '执行器连接', exact: true})).toBeHidden();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await connect(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('.local-executor-dialog')).toHaveCount(0);
    await expect(page.locator('.local-status-button')).toHaveClass(/local-status-connected/);
    await page.route(connection.url + '/v1/info', (route) => route.abort());
    await page.clock.fastForward(15000);
    await expect(page.locator('.local-status-button')).toHaveClass(/local-status-unreachable/);
    await page.unroute(connection.url + '/v1/info');
    await page.clock.fastForward(15000);
    await expect(page.locator('.local-status-button')).toHaveClass(/local-status-connected/);
});


test('场景：Windows 两个启动入口均无需权限模式参数', async ({page}) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', {get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}));
    await setup(page, 'pwd');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    const dialog = page.locator('.local-executor-dialog');
    await expect(dialog.getByRole('combobox', {name: '执行权限', exact: true})).toHaveCount(0);
    const command = dialog.getByLabel('启动命令', {exact: true});
    await expect(dialog.getByRole('combobox', {name: '系统', exact: true})).toHaveValue('windows');
    await expect(command).not.toHaveValue(/Sandbox/);
    await dialog.getByRole('combobox', {name: '粘贴启动命令的终端', exact: true}).selectOption('cmd');
    const encoded = (await command.inputValue()).split(' ').at(-1);
    expect(Buffer.from(encoded, 'base64').toString('utf16le')).not.toMatch(/Sandbox/);
    await dialog.getByRole('combobox', {name: '系统', exact: true}).selectOption('unix');
    await expect(command).not.toHaveValue(/sandbox/);
    await dialog.getByRole('combobox', {name: '系统', exact: true}).selectOption('windows');
});

test('场景：同步等待期间可停止 AI 任务，并在终端确认取消结果', async ({page}) => {
    await setup(page, 'sleep 30');
    await connect(page);
    await ask(page);
    const submission = page.waitForResponse((response) => response.url() === connection.url + '/v1/tasks' && response.request().method() === 'POST');
    await page.getByRole('dialog', {name: '执行命令'}).getByRole('button', {name: '执行命令'}).click();
    const {id} = await (await submission).json();
    const cancellation = page.waitForResponse((response) => response.url() === `${connection.url}/v1/tasks/${id}/cancel`);
    await page.getByRole('button', {name: '停止 AI 任务', exact: true}).click();
    expect((await cancellation).ok()).toBeTruthy();
    await expect.poll(() => terminalOutput).toContain(`[${id}] 执行结束 | 状态: 已取消`);
    await expect(page.getByRole('button', {name: '停止 AI 任务', exact: true})).toBeDisabled();
});

test('场景：与 SSH 相同，高风险命令即使命中白名单也必须审批', async ({page}) => {
    await setup(page, "printf '高风险测试'", {high_risk: true});
    const panel = await connect(page);
    await panel.getByLabel('AI 白名单主命令').fill('printf');
    await ask(page);
    const dialog = page.getByRole('dialog', {name: '执行命令'});
    await expect(dialog).toContainText('高风险命令');
    await dialog.getByRole('button', {name: '取消', exact: true}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    expect(JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output)).toMatchObject({ok: false});
});

test('场景：管道主命令未全部命中白名单时仍需审批', async ({page}) => {
    await setup(page, "printf '管道测试' | cat", {commands: ['printf', 'cat']});
    const panel = await connect(page);
    await panel.getByLabel('AI 白名单主命令').fill('printf');
    await ask(page);
    const dialog = page.getByRole('dialog', {name: '执行命令'});
    await expect(dialog).toContainText('白名单外命令');
    await expect(dialog).toContainText('printf, cat');
    await dialog.getByRole('button', {name: '取消', exact: true}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
});


test('场景：预置模板只复制到当前连接，手动修改不污染模板或已保存的 SSH 配置', async ({page}) => {
    await setup(page, 'pwd', {}, {ssh: {whitelistTemplate: 'ssh-template-only', connections: [
        {id: 'ssh-existing', name: '已有 SSH', host: 'example.invalid', username: 'test', whitelist: ['ssh-command-only'], exposeToAi: false},
    ]}});
    const readSshSettings = () => page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).ssh);
    const sshBefore = await readSshSettings();
    const panel = await connect(page);
    const whitelist = panel.getByRole('textbox', {name: /AI 白名单主命令/});
    const preset = panel.getByRole('combobox', {name: '预置白名单模板', exact: true});
    await expect(preset).toHaveValue('sh');
    await expect(whitelist).toHaveValue('');
    await panel.getByRole('button', {name: '填入模板', exact: true}).click();
    await expect(whitelist).toHaveValue(/(?:^|\n)pwd(?:\n|$)/);
    await whitelist.fill('当前连接自定义命令');
    await preset.selectOption('powershell');
    await expect(whitelist).toHaveValue('当前连接自定义命令');
    await panel.getByRole('button', {name: '填入模板', exact: true}).click();
    await expect(whitelist).toHaveValue(/Get-ChildItem/);
    await preset.selectOption('cmd');
    await panel.getByRole('button', {name: '填入模板', exact: true}).click();
    await expect(whitelist).toHaveValue(/(?:^|\n)dir(?:\n|$)/);
    await expect(whitelist).not.toHaveValue(/Get-ChildItem/);
    await preset.selectOption('sh');
    await panel.getByRole('button', {name: '填入模板', exact: true}).click();
    await expect(whitelist).not.toHaveValue(/当前连接自定义命令/);
    expect(await readSshSettings()).toEqual(sshBefore);
    await whitelist.fill('journalctl\nvmstat');
    const persisted = await page.evaluate(() => JSON.stringify({...localStorage}));
    expect(persisted).toContain('journalctl');
    expect(persisted).not.toContain(connection.token);
    expect(persisted).not.toContain(connection.url);
    await page.reload();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await connect(page);
    await expect(whitelist).toHaveValue('journalctl\nvmstat');
    await expect(preset).toHaveValue('sh');
    await expect(preset.locator('option[value="saved"]')).toHaveCount(0);
    await whitelist.fill('');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).localExecutor.whitelist)).toEqual([]);
});


test('场景：设置链接明文导出自定义 token，导入后回填并生效但不恢复会话', async ({page}) => {
    await setup(page, "printf '导入免审批成功'", {high_risk: true}, {localExecutor: {listenAddress: '192.168.1.25', port: 8321, token: 'custom-token-'.repeat(4)}});
    const panel = await connect(page);
    await panel.getByLabel('AI 白名单主命令').fill('pwd\nls\npwd');
    await panel.getByRole('checkbox', {name: '执行命令免审批', exact: true}).check();
    await panel.getByRole('button', {name: '关闭', exact: true}).click();
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
        writeText: async (value) => { window.exportedSettingsUrl = value; },
    }}));
    await page.getByRole('button', {name: '设置', exact: true}).click();
    await page.getByRole('button', {name: '复制导出 URL', exact: true}).click();
    await expect.poll(() => page.evaluate(() => window.exportedSettingsUrl)).toBeTruthy();
    const exported = await page.evaluate(() => window.exportedSettingsUrl);
    const encoded = new URLSearchParams(new URL(exported).hash.slice(1)).get('settings');
    const snapshot = JSON.parse(inflateRawSync(Buffer.from(encoded, 'base64url')));
    expect(snapshot.localExecutor).toEqual({token: 'custom-token-'.repeat(4), whitelist: ['pwd', 'ls'], listenAddress: '192.168.1.25', port: 8321, autoApprove: true, autoReview: false});
    expect(JSON.stringify(snapshot)).not.toContain(connection.token);
    expect(JSON.stringify(snapshot)).not.toContain(connection.url);

    // 自定义凭据正常导入，连接地址和运行状态不从设置恢复。
    const imported = {token: connection.token, whitelist: ['Get-WinEvent', 'Get-NetTCPConnection'], listenAddress: '::1', port: 0, autoApprove: true, autoReview: false};
    snapshot.localExecutor = {...imported, ...connection,
        connected: true, shell: 'cmd', tasks: [{id: '不应保存'}]};
    const importUrl = '/codeEditor#settings=' + deflateRawSync(Buffer.from(JSON.stringify(snapshot))).toString('base64url');
    await page.goto(importUrl);
    // 只修改 hash 属于同页导航；实际导入在打开页面时检查。
    await page.reload();
    await page.getByRole('dialog', {name: '发现导入设置'}).getByRole('button', {name: '覆盖配置', exact: true}).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).localExecutor))
        .toEqual(imported);
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await expect(page.locator('.local-status-button')).toHaveClass(/local-status-disconnected/);
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(panel.getByLabel('监听 IP', {exact: true})).toHaveValue('::1');
    await expect(panel.getByLabel('监听端口（0 为自动分配）', {exact: true})).toHaveValue('0');
    await expect(panel.getByLabel('自定义 token', {exact: true})).toHaveAttribute('type', 'password');
    await expect(panel.getByLabel('自定义 token', {exact: true})).toHaveValue(connection.token);
    await expect(panel.getByLabel('终端显示的连接 JSON')).toHaveValue(JSON.stringify({url: '', token: connection.token}));
    await panel.getByLabel('终端显示的连接 JSON').fill(JSON.stringify(connection));
    await panel.getByRole('button', {name: '连接执行器', exact: true}).click();
    await expect(panel.getByLabel('AI 白名单主命令')).toHaveValue('Get-WinEvent\nGet-NetTCPConnection');
    await expect(panel.getByRole('checkbox', {name: '执行命令免审批', exact: true})).toBeChecked();
    await ask(page);
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    const result = JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output);
    expect(result).toMatchObject({ok: true, status: 'completed', exit_code: 0});
    expect(result.output).toContain('导入免审批成功');
});


test('场景：监听 IP 和端口修改后自动保存，刷新回填，非法输入不覆盖配置', async ({page}) => {
    await setup(page, 'pwd');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    const dialog = page.locator('.local-executor-dialog');
    const ip = dialog.getByLabel('监听 IP', {exact: true});
    const port = dialog.getByLabel('监听端口（0 为自动分配）', {exact: true});
    await expect(dialog.getByLabel('访问地址（可选，含协议和端口）', {exact: true})).toHaveCount(0);
    await expect(ip).toHaveValue('127.0.0.1');
    await expect(port).toHaveValue('0');
    await ip.fill('192.168.1.25');
    await port.fill('8321');
    await dialog.getByRole('combobox', {name: '系统', exact: true}).selectOption('unix');
    await expect(dialog.getByLabel('启动命令', {exact: true})).toHaveValue(/'192\.168\.1\.25' 8321 ''/);
    await dialog.getByRole('combobox', {name: '系统', exact: true}).selectOption('windows');
    await expect(dialog.getByLabel('启动命令', {exact: true})).toHaveValue(/-ListenAddress '192\.168\.1\.25' -Port 8321 -Language 'zh-CN'$/);
    await page.reload();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(ip).toHaveValue('192.168.1.25');
    await expect(port).toHaveValue('8321');
    await ip.fill('0.0.0.0');
    await port.fill('65536');
    await expect(dialog.getByRole('button', {name: '复制启动命令', exact: true})).toBeDisabled();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).localExecutor))
        .toEqual({token: '', whitelist: [], listenAddress: '192.168.1.25', port: 8321, autoApprove: false, autoReview: false});
    await page.reload();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(ip).toHaveValue('192.168.1.25');
    await expect(port).toHaveValue('8321');
});

test('场景：刷新页面后重新连接恢复保存的免审批，关闭开关后下次连接需要审批', async ({page}) => {
    await setup(page, "printf '恢复审批测试'", {high_risk: true});
    const panel = await connect(page);
    const autoApprove = panel.getByRole('checkbox', {name: '执行命令免审批', exact: true});
    await autoApprove.check();
    await page.reload();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await connect(page);
    await expect(autoApprove).toBeChecked();
    await autoApprove.uncheck();
    await page.reload();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await connect(page);
    await expect(autoApprove).not.toBeChecked();
    await ask(page);
    const approval = page.getByRole('dialog', {name: '执行命令', exact: true});
    await expect(approval).toContainText('高风险命令');
    await approval.getByRole('button', {name: '取消', exact: true}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
});


test('场景：局域网 HTTP 地址可配对并执行，审批明确显示目标地址', async ({page}) => {
    await setup(page, "printf '远程入口结果'");
    const endpoint = 'http://192.168.1.25:8321';
    // 将模拟局域网地址的请求交给真实 Python 执行端，验证客户端使用指定地址。
    await page.route(endpoint + '/**', async (route) => {
        const source = new URL(route.request().url());
        const response = await route.fetch({url: connection.url + source.pathname + source.search});
        await route.fulfill({response});
    });
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    const panel = page.locator('.local-executor-dialog');
    await panel.getByLabel('终端显示的连接 JSON').fill(JSON.stringify({...connection, url: endpoint}));
    await panel.getByRole('button', {name: '连接执行器', exact: true}).click();
    await expect(panel.getByText(endpoint, {exact: true})).toBeVisible();
    await ask(page);
    const approval = page.getByRole('dialog', {name: '执行命令', exact: true});
    await expect(approval).toContainText(endpoint);
    await approval.getByRole('button', {name: '执行命令', exact: true}).click();
    await expect(page.locator('.ai-message-assistant')).toContainText('本机命令请求已处理');
    const result = JSON.parse(requests[1].input.find((item) => item.type === 'function_call_output').output);
    expect(result).toMatchObject({ok: true, status: 'completed', exit_code: 0});
    expect(result.output).toContain('远程入口结果');
});


test('场景：设置输入单向覆盖连接 JSON，手动编辑 JSON 不反向修改设置', async ({page}) => {
    await setup(page, 'pwd');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    const panel = page.locator('.local-executor-dialog');
    const token = panel.getByLabel('自定义 token', {exact: true});
    const port = panel.getByLabel('监听端口（0 为自动分配）', {exact: true});
    const json = panel.getByLabel('终端显示的连接 JSON');
    await expect(token).toHaveAttribute('type', 'password');
    await token.fill(connection.token);
    await port.fill(new URL(connection.url).port);
    await expect(json).toHaveValue(JSON.stringify(connection));
    await panel.getByRole('button', {name: '关闭', exact: true}).click();
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(json).toHaveValue(JSON.stringify(connection));
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).localExecutor.token)).toBe(connection.token);
    const manual = JSON.stringify({url: 'http://192.168.1.10:9000', token: 'manual-token-'.repeat(4)});
    await json.fill(manual);
    await expect(token).toHaveValue(connection.token);
    await expect(port).toHaveValue(new URL(connection.url).port);
    await expect(panel.getByLabel('监听 IP', {exact: true})).toHaveValue('127.0.0.1');
    expect(await page.evaluate(() => localStorage.getItem('browser-code-editor-settings'))).not.toContain('manual-token-');
    await port.fill('9001');
    await expect(json).toHaveValue(JSON.stringify({url: 'http://127.0.0.1:9001', token: connection.token}));
    await panel.getByLabel('监听 IP', {exact: true}).fill('192.168.1.25');
    await expect(json).toHaveValue(JSON.stringify({url: 'http://192.168.1.25:9001', token: connection.token}));
    await token.fill('abc');
    await expect(json).toHaveValue(JSON.stringify({url: 'http://192.168.1.25:9001', token: 'abc'}));
    await token.fill(connection.token);
    await panel.getByLabel('监听 IP', {exact: true}).fill('127.0.0.1');
    await port.fill(new URL(connection.url).port);
    await page.reload();
    await page.getByRole('button', {name: 'AI 助手', exact: true}).click();
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    await expect(token).toHaveValue(connection.token);
    await expect(json).toHaveValue(JSON.stringify(connection));
    await panel.getByRole('button', {name: '连接执行器', exact: true}).click();
    await expect(page.locator('.local-status-button')).toHaveClass(/local-status-connected/);
});


test('场景：自定义 token 不限制长度，逐字输入时启动命令正常更新', async ({page}) => {
    await setup(page, 'pwd');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    const panel = page.locator('.local-executor-dialog');
    await panel.getByRole('combobox', {name: '系统', exact: true}).selectOption('windows');
    const token = panel.getByLabel('自定义 token', {exact: true});
    const startup = panel.getByLabel('启动命令', {exact: true});
    const copy = panel.getByRole('button', {name: '复制启动命令', exact: true});
    for (const value of ['a', 'ab', 'abc', 'a'.repeat(256)]) {
        await token.fill(value);
        await expect(startup).toHaveValue(new RegExp(`-Token '${value}'$`));
        await expect(copy).toBeEnabled();
        await expect(panel.getByLabel('终端显示的连接 JSON')).toHaveValue(JSON.stringify({url: '', token: value}));
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('browser-code-editor-settings')).localExecutor.token)).toBe(value);
    }
    await token.fill('');
    await expect(panel.getByLabel('终端显示的连接 JSON')).toHaveValue('');
    await expect(startup).not.toHaveValue(/-Token/);
    await expect(copy).toBeEnabled();
});

// 审查是独立请求，线上只允许一个用户文本项承载授权与动作。
function parseReviewInput(input) {
    expect(input).toHaveLength(1);
    expect(input[0].role).toBe('user');
    const content = input[0].content;
    const text = typeof content === 'string' ? content : content.map((part) => {
        expect(part.type).toBe('input_text');
        return part.text;
    }).join('');
    const context = JSON.parse(text);
    expect(Object.keys(context).sort()).toEqual(['action', 'authorizations', 'locale']);
    return context;
}


test('本地命令在途时打断保留任务标识与取消快照，续轮不重复提交', async ({page}) => {
    await setup(page, 'printf "started-before-interrupt"; sleep 30');
    const submitted = [];
    page.on('request', (request) => {
        if (request.method() === 'POST' && request.url() === `${connection.url}/v1/tasks`) submitted.push(request.postDataJSON());
    });
    await connect(page);
    await ask(page);
    const submission = page.waitForResponse((response) => response.url() === `${connection.url}/v1/tasks` && response.request().method() === 'POST');
    await page.getByRole('dialog', {name: '执行命令'}).getByRole('button', {name: '执行命令'}).click();
    const {id} = await (await submission).json();
    // 确认进程已产出，再打断；不把调度竞态误判为输出丢失。
    await expect.poll(() => page.evaluate(async ({url, token, id}) => {
        const response = await fetch(`${url}/v1/tasks/${id}?cursor=0&max_chars=4096`, {headers: {Authorization: `Bearer ${token}`}});
        return (await response.json()).output;
    }, {...connection, id})).toContain('started-before-interrupt');
    const cancellation = page.waitForResponse((response) => response.url() === `${connection.url}/v1/tasks/${id}/cancel`);
    await page.locator('.ai-chat-form textarea').fill('停止长任务，说明已获得的结果');
    await page.locator('.ai-chat-form button[type="submit"]').click();
    expect((await cancellation).ok()).toBe(true);
    await expect(page.locator('.ai-message-assistant').filter({hasText: '本机命令请求已处理。'})).toHaveCount(1);
    await expect.poll(() => terminalOutput).toContain(`[${id}] 执行结束 | 状态: 已取消`);
    expect(submitted).toHaveLength(1);
    expect(requests).toHaveLength(2);
    const results = requests[1].input.filter((item) => item.type === 'function_call_output' && item.call_id === 'local-command');
    expect(results).toHaveLength(1);
    const result = JSON.parse(results[0].output);
    expect(result.task_id).toBe(id);
    expect(result.output).toContain('started-before-interrupt');
    expect(result.cancel_requested).toBe(true);
    expect(['running', 'cancelling', 'cancelled', 'failed', 'completed']).toContain(result.status);
});

test('session 任务摘要跨新一轮保留真实游标，列表刷新后仅返回元数据并可续读和取消', async ({page}) => {
    await setup(page, 'printf ABCDEFGHIJK; sleep 30');
    await page.unroute('https://api.openai.com/v1/responses');
    const turns = [];
    let first;
    let listReads = 0;
    page.on('request', (request) => {
        if (turns.length === 3 && request.method() === 'GET' && request.url().startsWith(`${connection.url}/v1/tasks/${first.task_id}?`)) listReads++;
    });
    await page.route('https://api.openai.com/v1/responses', async (route) => {
        const body = route.request().postDataJSON();
        turns.push(body);
        const toolResult = (id) => JSON.parse(body.input.find((item) => item.type === 'function_call_output' && item.call_id === id).output);
        let result;
        if (turns.length === 1) {
            result = {output: [{type: 'function_call', call_id: 'start-session', name: 'execute_executor_command', arguments: JSON.stringify({
                command: 'printf ABCDEFGHIJK; sleep 30', commands: ['printf', 'sleep'], high_risk: false,
                reason: '验证后台任务摘要', lifecycle: 'session', wait_seconds: 1, max_chars: 3,
            })}]};
        } else if (turns.length === 2) {
            first = toolResult('start-session');
            result = {output_text: '后台任务已登记。'};
        } else if (turns.length === 3) {
            const history = JSON.stringify(body.input);
            expect(history).toContain(first.task_id);
            expect(history).toContain(`游标=${first.cursor}`);
            expect(history).toContain('用途：验证后台任务摘要');
            expect(history).toContain(connection.url);
            result = {output: [{type: 'function_call', call_id: 'list-session', name: 'list_executor_tasks', arguments: '{}'}]};
        } else if (turns.length === 4) {
            const listed = toolResult('list-session');
            expect(listed.tasks).toHaveLength(1);
            expect(listed.tasks[0]).toMatchObject({task_id: first.task_id, lifecycle: 'session', status: 'running'});
            expect(listed.tasks[0].output).toBeUndefined();
            expect(listed.tasks[0].cursor).toBeUndefined();
            result = {output: [{type: 'function_call', call_id: 'read-session', name: 'read_executor_task', arguments: JSON.stringify({task_id: first.task_id, cursor: first.cursor, max_chars: 100})}]};
        } else if (turns.length === 5) {
            const tail = toolResult('read-session');
            expect(first.output + tail.output).toBe('ABCDEFGHIJK');
            expect(tail.summary).toContain(`游标=${tail.cursor}`);
            result = {output: [{type: 'function_call', call_id: 'cancel-session', name: 'cancel_executor_task', arguments: JSON.stringify({task_id: first.task_id})}]};
        } else {
            const stopped = toolResult('cancel-session');
            expect(stopped.task_id).toBe(first.task_id);
            expect(stopped.summary).toContain(first.task_id);
            result = {output_text: '后台任务续读并取消完成。'};
        }
        await respondToReviewTest(route, result);
    });
    await connect(page);
    await ask(page);
    await page.getByRole('dialog', {name: '执行命令'}).getByRole('button', {name: '执行命令'}).click();
    await expect(page.locator('.ai-message-assistant').last()).toContainText('后台任务已登记。');
    expect(first.output).toBe('ABC');
    expect(first.cursor).toBe(3);
    expect(first.lifecycle).toBe('session');
    expect(first.summary).toContain('用途：验证后台任务摘要');
    await page.locator('.ai-chat-form textarea').fill('列出当前任务，续读未返回的内容，然后取消');
    await page.locator('.ai-chat-form button[type="submit"]').click();
    await expect(page.locator('.ai-message-assistant').last()).toContainText('后台任务续读并取消完成。');
    expect(turns).toHaveLength(6);
    expect(listReads).toBe(1);
});

test('场景：界面语言变化同步更新三端启动参数，Windows CMD 也保留语言', async ({page}) => {
    await setup(page, 'pwd');
    await page.getByRole('button', {name: '执行器连接', exact: true}).click();
    const dialog = page.locator('.local-executor-dialog');
    for (const language of ['zh-CN', 'en-US']) {
        await page.evaluate(async (language) => {
            const {setLocale} = await import('/src/i18n/index.js');
            setLocale(language);
        }, language);
        const chinese = language === 'zh-CN';
        const command = dialog.getByLabel(chinese ? '启动命令' : 'Startup command', {exact: true});
        const platform = dialog.getByRole('combobox', {name: chinese ? '系统' : 'Operating system', exact: true});
        for (const target of ['unix', 'android', 'windows']) {
            await platform.selectOption(target);
            if (target === 'windows') {
                const terminal = dialog.getByRole('combobox', {name: chinese ? '粘贴启动命令的终端' : 'Terminal for the startup command', exact: true});
                await terminal.selectOption('powershell');
                await expect(command).toHaveValue(new RegExp(`-Language '${language}'`));
                await terminal.selectOption('cmd');
                const encoded = (await command.inputValue()).split(' ').at(-1);
                expect(Buffer.from(encoded, 'base64').toString('utf16le')).toContain(`-Language '${language}'`);
            } else {
                await expect(command).toHaveValue(new RegExp(`'${language}'$`));
            }
        }
    }
});
