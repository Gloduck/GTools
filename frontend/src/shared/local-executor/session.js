import {computed, reactive, watch} from 'vue';
import {t} from '../../i18n/index.js';
import {isLocalTaskFinished, LocalExecutorClient, normalizeLocalWaitSeconds, normalizeLocalMaxChars, normalizeLocalLifecycle, LOCAL_OUTPUT_MAX_CHARS} from './client.js';

const tr = (key, params) => t(`codeEditor.${key}`, params);

// 摘要会进入后续对话；仅从本次真实响应摘取游标，不能复用页面轮询位置。
function formatTaskResult(endpoint, task, snapshot = {}, extra = {}) {
    const result = {ok: !extra.output_unavailable && extra.execution_state !== 'not_started', task_id: task.id, endpoint, lifecycle: task.lifecycle, shell: task.shell, cwd: task.cwd,
        ...snapshot, ...extra};
    result.status ||= 'unknown';
    if (result.status === 'unknown' && result.error) result.ok = false;
    const details = [tr(`ai.summary.state.${result.status}`)];
    if (result.lifecycle) details.push(tr('ai.summary.localLifecycle', {lifecycle: tr(`local.lifecycle.${result.lifecycle}`)}));
    if (result.exit_code !== undefined && result.exit_code !== null) details.push(tr('ai.summary.localExit', {code: result.exit_code}));
    if (Number.isSafeInteger(snapshot.cursor)) details.push(tr('ai.summary.localCursor', {cursor: snapshot.cursor, more: tr(snapshot.has_more ? 'ai.summary.yes' : 'ai.summary.no')}));
    if (extra.cancel_requested) details.push(tr('ai.summary.localCancelRequested'));
    if (result.error) details.push(tr('ai.summary.error', {error: String(result.error).slice(0, 500)}));
    result.summary = tr('ai.summary.localTask', {id: task.id, endpoint, details: details.join('; ')});
    if (result.execution_state === 'not_started') result.summary += ` ${tr('ai.summary.localNotStarted')}`;
    else if (result.output_unavailable || result.status === 'unknown') result.summary += ` ${tr('ai.summary.localUnconfirmed')}`;
    else if (!isLocalTaskFinished(result)) result.summary += ` ${tr('ai.summary.localRunning')}`;
    return result;
}

// 仅将非敏感展示状态放入响应式对象；凭据不进入设置、
// 会话序列化、模型上下文、URL 或组件属性。
export function createLocalExecutorSession({heartbeatMs = 15000} = {}) {
    const state = reactive({connected: false, connecting: false, reachable: false, shell: '', info: null, url: '', error: '', whitelistText: '', autoApprove: false, autoReview: false, tasks: []});
    let client = null;
    let generation = 0;
    let heartbeatTimer;
    let connection;
    let panelVisible = false;
    let expanded = new Set();
    const records = new Map();
    // 记录已失效的任务仍保留在历史中，提交结果暂时未知的任务仍需关注。
    const activeTasks = computed(() => state.tasks.filter(task => !isLocalTaskFinished(task) && !task.missingError));
    function apply(task, snapshot) {
        if (snapshot.id !== task.id || !Number.isSafeInteger(snapshot.cursor) || snapshot.cursor < task.cursor) throw new Error('Invalid task response');
        task.status = snapshot.status;
        task.lifecycle = snapshot.lifecycle;
        task.created_at = snapshot.created_at;
        task.exit_code = snapshot.exit_code;
        task.error = snapshot.error || '';
        task.truncated ||= !!snapshot.truncated;
        task.decoding_loss ||= !!snapshot.decoding_loss;
        task.has_more = snapshot.has_more;
        task.cwd = snapshot.cwd;
        task.cursor = snapshot.cursor;
        const output = (snapshot.output_lost ? '' : task.output) + snapshot.output;
        task.output_lost ||= !!snapshot.output_lost || output.length > 100000;
        task.truncated ||= output.length > 100000;
        task.output = output.slice(-100000);
    }
    async function heartbeat() {
        const current = client;
        try {
            await current.info(connection.signal);
            if (current !== client) return;
            state.reachable = true;
            state.error = '';
        } catch (error) {
            if (current !== client) return;
            state.error = error.message;
            state.reachable = false;
        }
        heartbeatTimer = setTimeout(heartbeat, heartbeatMs);
    }

    // 每个任务只保留一个定时器。面板和工具同时关注时，采用较短的间隔。
    function schedule(task) {
        const record = records.get(task.id);
        if (!record) return;
        clearTimeout(record.timer);
        if (record.pending || task.missingError || task.status === 'submitting') return;
        // 终态已从面板移除，剩余输出由 AI 按自己的游标续读。
        if (isLocalTaskFinished(task)) return;
        let delay = panelVisible ? (expanded.has(task.id) ? 1000 : 3000) : Infinity;
        if (record.wait) {
            const now = Date.now();
            const elapsed = now - record.wait.start;
            const interval = elapsed < 2000 ? 500 : elapsed < 5000 ? 1000 : elapsed < 15000 ? 2000 : 3000;
            delay = Math.min(delay, interval);
            // 到期由工具按自己的游标和长度读取，避免在同一时刻多查一次。
            if (now + delay >= record.wait.deadline) return;
        }
        if (Number.isFinite(delay)) record.timer = setTimeout(() => refresh(task), delay);
    }

    function markMissing(task, error) {
        const record = records.get(task.id);
        if (!record || error.status !== 404 || isLocalTaskFinished(task)) return;
        clearTimeout(record.timer);
        task.missingError = error.message || tr('ai.summary.localMissing');
        task.status = 'unknown';
        task.exit_code = null;
        task.error = tr('ai.summary.localMissing');
        task.has_more = false;
    }

    // 等待、列表和面板共享进行中的查询。AI 的分页快照只有与页面游标衔接时才追加。
    async function snapshot(task, cursor, signal, maxChars) {
        const current = client;
        const status = task.status;
        try {
            const result = await current.read(task.id, cursor, signal, maxChars);
            if (current !== client) throw new Error('Connection changed during execution');
            if ((task.status !== status || isLocalTaskFinished(task)) && !isLocalTaskFinished(result)) return result;
            if (cursor === task.cursor) {
                apply(task, result);
            } else {
                task.status = result.status;
                task.exit_code = result.exit_code;
                task.error = result.error || '';
                if (result.cursor > task.cursor || (result.cursor === task.cursor && result.has_more)) task.has_more = true;
            }
            task.missingError = '';
            return result;
        } catch (error) {
            if (current === client && task.status === status) markMissing(task, error);
            throw error;
        }
    }

    function refresh(task) {
        const record = records.get(task.id);
        if (!record || task.missingError || task.status === 'submitting') return;
        if (record.pending) return record.pending;
        if (isLocalTaskFinished(task)) return;
        clearTimeout(record.timer);
        record.pending = snapshot(task, task.cursor, connection.signal, LOCAL_OUTPUT_MAX_CHARS)
            .catch(error => {
                if (!task.missingError && !isLocalTaskFinished(task)) task.error = error.message;
            })
            .finally(() => {
                record.pending = null;
                schedule(task);
            });
        return record.pending;
    }

    // 列表取消时只结束本次等待，不能中断面板和正在执行的命令共用的请求。
    async function refreshList(tasks, signal) {
        signal?.throwIfAborted();
        const pending = Promise.all(tasks.map(refresh));
        if (!signal) return pending;
        let abort;
        const interrupted = new Promise((_, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, {once: true});
        });
        try {
            await Promise.race([pending, interrupted]);
        } finally {
            signal.removeEventListener('abort', abort);
        }
    }

    function setPanel(visible, expandedIds = []) {
        const previous = expanded;
        const opened = visible && !panelVisible;
        const closed = !visible && panelVisible;
        panelVisible = visible;
        expanded = new Set(expandedIds);
        for (const task of state.tasks) {
            if (opened || (visible && expanded.has(task.id) && !previous.has(task.id))) refresh(task);
            else if (closed || (previous.has(task.id) && !expanded.has(task.id))) schedule(task);
        }
    }

    // 这里只决定工具何时返回，不向执行端传递执行时长限制。
    function waitForTask(task, seconds, version, signal) {
        return new Promise((resolve, reject) => {
            let timer;
            let stopWatching = () => {};
            let settled = false;
            const record = records.get(task.id);
            const start = Date.now();
            const deadline = start + seconds * 1000;
            function finish(error) {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                stopWatching();
                signal?.removeEventListener('abort', onAbort);
                record.wait = null;
                schedule(task);
                if (error) reject(error); else resolve();
            }
            function onAbort() { finish(signal.reason || new DOMException('Aborted', 'AbortError')); }
            function check() {
                if (signal?.aborted) return onAbort();
                if (version !== generation) return finish(new Error('Connection changed during execution'));
                if (task.error || !state.reachable || isLocalTaskFinished(task)) finish();
            }
            function checkDeadline() {
                if (settled) return;
                const remaining = deadline - Date.now();
                if (remaining <= 0) return finish();
                // 分段计时，较长等待不会触发浏览器 setTimeout 的整数溢出。
                timer = setTimeout(checkDeadline, Math.min(remaining, 60000));
            }
            record.wait = {start, deadline};
            schedule(task);
            stopWatching = watch(() => [state.connected, state.reachable, task.status, task.has_more, task.error], check);
            signal?.addEventListener('abort', onAbort, {once: true});
            check();
            checkDeadline();
        });
    }
    // 面板停止、AI 打断和断开连接共用在途取消请求，失败后仍可重试。
    function requestCancel(id) {
        const record = records.get(id);
        record.cancelling ??= client.cancel(id, {keepalive: true}).finally(() => { record.cancelling = null; });
        return record.cancelling;
    }

    function disconnect({cancel = true} = {}) {
        generation++;
        clearTimeout(heartbeatTimer);
        connection?.abort();
        for (const record of records.values()) clearTimeout(record.timer);
        panelVisible = false;
        expanded.clear();
        if (client && cancel) {
            for (const task of activeTasks.value) {
                if (task.status === 'cancelling') continue;
                const missed = requestCancel(task.id).then(() => false, error => error.status === 404);
                if (task.status === 'submitting') records.get(task.id).cancelMissedTask = missed;
            }
        }
        client = null;
        records.clear();
        // 清理当前连接的授权状态；重新配对时由页面应用用户保存的配置。
        Object.assign(state, {connected: false, connecting: false, reachable: false, shell: '', info: null, url: '', error: '', whitelistText: '', autoApprove: false, autoReview: false, tasks: []});
    }
    async function finishInterruptedTask(current, task, version, maxChars) {
        let cancelRequested = false;
        let cancellationError = '';
        if (version === generation && task.lifecycle === 'task' && !isLocalTaskFinished(task) && !task.missingError) {
            cancelRequested = true;
            try {
                const result = await requestCancel(task.id);
                if (version === generation) task.status = result.status;
            } catch (error) {
                cancellationError = error.message;
                markMissing(task, error);
            }
        }
        const facts = {cancel_requested: cancelRequested,
            ...(cancellationError ? {cancellation_error: cancellationError} : {})};
        try {
            // 使用独立读取游标取得真实输出；页面尾缓存不能代表本次工具结果。
            if (version !== generation) throw new Error('Connection changed during execution');
            if (task.missingError) throw new Error(task.missingError);
            const result = await snapshot(task, 0, undefined, maxChars);
            return formatTaskResult(current.url, task, result, {...facts, ok: result.status === 'completed', interrupted: result.status !== 'completed',
                execution_state: isLocalTaskFinished(result) ? 'finished' : 'unknown'});
        } catch (error) {
            return formatTaskResult(current.url, task, {}, {...facts, ok: false, interrupted: true, execution_state: 'unknown',
                output_unavailable: true, error: error.message});
        } finally {
            schedule(task);
        }
    }
    return {
        state,
        activeTasks,
        get generation() { return generation; },
        async connect(value) {
            if (client || state.connecting) throw new Error('Disconnect the current executor before connecting again');
            state.connecting = true;
            state.error = '';
            const version = generation;
            try {
                const candidate = new LocalExecutorClient(value);
                const info = await candidate.info();
                if (version !== generation) return;
                client = candidate;
                Object.assign(state, {connected: true, reachable: true, shell: info.shell, info, url: candidate.url, whitelistText: '', autoApprove: false, autoReview: false});
                connection = new AbortController();
                heartbeatTimer = setTimeout(heartbeat, heartbeatMs);
            } catch (error) {
                if (version === generation) state.error = error.message;
                throw error;
            } finally { if (version === generation) state.connecting = false; }
        },
        disconnect,
        setPanel,
        async execute(args, owner, signal) {
            if (!client || !state.reachable) throw new Error('Executor is not connected');
            const waitSeconds = normalizeLocalWaitSeconds(args.wait_seconds);
            const maxChars = normalizeLocalMaxChars(args.max_chars);
            const lifecycle = normalizeLocalLifecycle(args.lifecycle);
            if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
            const current = client;
            const version = generation;
            const id = crypto.randomUUID();
            const shell = args.shell || state.shell || state.info.shell;
            if (!(state.info.shells || [state.info.shell]).includes(shell)) throw new Error('Shell is unavailable on this connection');
            const task = reactive({id, shell, lifecycle, command: args.command, reason: args.reason || '', cwd: args.cwd || state.info.default_cwd, status: 'submitting', output: '', cursor: 0, has_more: false, exit_code: null, error: '', truncated: false, output_lost: false, decoding_loss: false, created_at: Date.now() / 1000});
            state.tasks.unshift(task);
            const record = {sessionId: owner.sessionId};
            records.set(id, record);
            try {
                const result = await current.submit({id, command: args.command, cwd: args.cwd, shell, lifecycle}, signal);
                if (version !== generation) {
                    // 取消可能抢在任务登记之前到达。仅在先收到 404、又确认任务启动后补发。
                    if (record.cancelMissedTask && !isLocalTaskFinished(result)) {
                        record.cancelMissedTask.then(missed => {
                            if (missed) current.cancel(id, {keepalive: true}).catch(() => {});
                        });
                    }
                    throw new Error('Connection changed during execution');
                }
                apply(task, result);
            } catch (error) {
                // 响应丢失不代表任务未执行。保留编号用于查询，
                // 不自动重新提交命令。
                const rejected = [400, 401, 403, 409, 410, 413, 415, 429].includes(error.status);
                task.status = rejected ? 'failed' : 'unknown';
                task.error = error.message;
                if (rejected) return formatTaskResult(current.url, task, {}, {status: 'failed', execution_state: 'not_started', error: error.message, output_unavailable: true});
                if (signal?.aborted || version !== generation) {
                    if (signal?.aborted) return finishInterruptedTask(current, task, version, maxChars);
                    throw error;
                }
                schedule(task);
                return formatTaskResult(current.url, task, {}, {execution_state: 'unknown', error: error.message, output_unavailable: true});
            }
            try {
                await waitForTask(task, waitSeconds, version, signal);
                // AI 的读取游标与页面轮询独立。页面裁剪日志不能推进 AI 尚未收到的内容。
                if (version !== generation) throw new Error('Connection changed during execution');
                if (task.missingError) throw new Error(task.missingError);
                const result = await snapshot(task, 0, signal, maxChars);
                return formatTaskResult(current.url, task, result);
            } catch (error) {
                // 会话任务只结束等待；普通任务请求取消，再读取一次真实状态。
                if (signal?.aborted) return finishInterruptedTask(current, task, version, maxChars);
                if (version !== generation) throw error;
                // 读取失败不表示命令未执行，也不能把页面尾缓存当作完整结果。
                return formatTaskResult(current.url, task, {}, {execution_state: 'unknown', output_unavailable: true, error: error.message});
            }
        },
        async read(id, cursor, owner, signal, maxChars) {
            if (!client) throw new Error('No executor connection');
            if (records.get(id)?.sessionId !== owner.sessionId) throw new Error('Task does not belong to this AI session');
            const current = client;
            const task = state.tasks.find((item) => item.id === id);
            try {
                const result = await snapshot(task, cursor, signal, maxChars);
                return formatTaskResult(current.url, task, result);
            } catch (error) {
                return formatTaskResult(current.url, task, {}, {execution_state: 'unknown', output_unavailable: true, error: error.message});
            }
        },
        async cancel(id, owner) {
            if (!client) throw new Error('No executor connection');
            if (owner && records.get(id)?.sessionId !== owner.sessionId) throw new Error('Task does not belong to this AI session');
            const current = client;
            const task = state.tasks.find((item) => item.id === id);
            try {
                const result = await requestCancel(id);
                if (task) {
                    task.status = result.status;
                    task.exit_code = result.exit_code;
                    task.has_more = true;
                    schedule(task);
                }
                return formatTaskResult(current.url, task || {id}, result, {cancel_requested: true});
            } catch (error) {
                if (task) markMissing(task, error);
                return formatTaskResult(current.url, task || {id}, {}, {execution_state: 'unknown', output_unavailable: true, error: error.message, cancel_requested: true});
            }
        },
        async list(owner, signal) {
            if (!client) throw new Error('No executor connection');
            const endpoint = client.url;
            const version = generation;
            const owned = state.tasks.filter((task) => owner?.sessionId && records.get(task.id)?.sessionId === owner.sessionId);
            await refreshList(owned, signal);
            if (version !== generation) throw new Error('Connection changed during execution');
            const tasks = owned.map((task) => ({task_id: task.id, endpoint, lifecycle: task.lifecycle, status: task.status, command: task.command,
                    reason: task.reason, shell: task.shell, cwd: task.cwd, exit_code: task.exit_code, created_at: task.created_at}));
            return {tasks, endpoint, reachable: state.reachable, summary: tr('ai.summary.localTasks', {endpoint, reachable: tr(state.reachable ? 'ai.summary.yes' : 'ai.summary.no'), details: tasks.map((task) => `${task.task_id} (${tr(`local.lifecycle.${task.lifecycle}`)}, ${tr(`ai.summary.state.${task.status}`)})`).join(', ') || tr('ai.summary.none')})};
        },
        dispose() { disconnect(); },
    };
}
