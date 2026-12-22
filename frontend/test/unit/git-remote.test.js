import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {FileSystem} from '../../src/shared/file-system/file-system.js';
import {MemoryProvider} from '../../src/shared/file-system/providers/memory-provider.js';
import {openGitRepository} from '../../src/shared/git.js';
import {createGitTransport, gitCredentialHost, gitHttpUrl} from '../../src/shared/git-remote.js';
import {gitHttpFixture, ssh, url} from '../git-http-fixture.js';

const credential = {host: 'git.example', username: 'alice', token: 'test-token'};
const author = {name: 'Test', email: 'test@example.invalid'};

test('保留 HTTP 和 HTTPS，自动转换常见 SSH 地址，拒绝非标准 SSH 端口和内嵌凭据', () => {
    assert.equal(gitHttpUrl(ssh), url);
    assert.equal(gitHttpUrl('ssh://git@git.example/team/project.git'), url);
    assert.equal(gitHttpUrl(url), url);
    assert.equal(gitHttpUrl('ssh://git@git.example:22/team/project.git'), url);
    const plain = 'http://git.example:8080/team/project.git';
    assert.equal(gitHttpUrl(plain + '/'), plain);
    assert.equal(createGitTransport({url: plain}).onAuth(), undefined);
    for (const invalid of ['ssh://git@git.example:2222/team/project.git', 'http://user@git.example/project.git', 'https://user:secret@git.example/project.git', 'file:///repo']) {
        assert.equal(gitHttpUrl(invalid), '');
    }
});

test('凭据只用于指定主机和端口，代理请求禁止重定向或携带浏览器 Cookie', async () => {
    assert.equal(gitCredentialHost(' Git.Example:8443 '), 'git.example:8443');
    assert.equal(gitCredentialHost('git.example:80', 'http:'), 'git.example');
    assert.equal(gitCredentialHost('git.example:443', 'http:'), 'git.example:443');
    assert.equal(gitCredentialHost('git.example/path'), '');
    for (const host of ['git.example:8443', 'other.git.example']) {
        const transport = createGitTransport({url, credential: {...credential, host}});
        assert.equal(transport.onAuth(), undefined);
    }
    const requests = [];
    const transport = createGitTransport({url, credential, backendUrl: 'https://proxy.example', fetch: async (input, init) => {
        requests.push(new Request(input, init));
        return new Response('', {status: 401});
    }});
    assert.equal(transport.onAuthFailure(), undefined);
    await assert.rejects(transport.http.request({url: 'https://other.example/info/refs'}), {gitReason: 'invalidRemote'});
    await transport.http.request({url: url + '/info/refs?service=git-upload-pack'});
    assert.equal(requests.length, 1);
    const [request] = requests;
    const target = new URL(request.url);
    assert.equal(target.origin, 'https://proxy.example');
    assert.equal(target.searchParams.get('X-Proxy-Host'), 'https://git.example');
    assert.equal(target.searchParams.get('X-Proxy-Follow-Redirect'), 'false');
    assert.equal(request.credentials, 'omit');
    assert.equal(request.redirect, 'error');
    assert.ok(!request.url.includes(credential.token));
});

async function repository(t, backendUrl = '', remote = ssh) {
    const dir = await mkdtemp(join(tmpdir(), 'gtools-remote-'));
    t.after(() => rm(dir, {recursive: true, force: true}));
    const endpoint = gitHttpUrl(remote);
    const {files, git, base, advance, fetch: serve} = await gitHttpFixture(dir, {remote, endpoint});
    const disk = new FileSystem({provider: new MemoryProvider()});
    for (const [path, data] of Object.entries(files)) {
        await disk.writeBlob(path, new Blob([Buffer.from(data, 'base64')]), {createParents: true});
    }
    async function fetch(input, init) {
        const request = new Request(input, init);
        if (request.method === 'GET' && !request.headers.has('Authorization')) return new Response('', {status: 401});
        assert.equal(request.headers.get('Authorization'), 'Basic ' + Buffer.from('alice:test-token').toString('base64'));
        if (!backendUrl) return serve(request);
        // 还原代理请求后交给原生 Git 解析，POST 体损坏会导致推送失败。
        const proxy = new URL(request.url);
        assert.equal(proxy.origin, backendUrl);
        assert.ok(proxy.pathname.startsWith('/api/requestProxy/'));
        assert.equal(proxy.searchParams.get('X-Proxy-Host'), new URL(endpoint).origin);
        const target = new URL(proxy.pathname.slice('/api/requestProxy'.length), proxy.searchParams.get('X-Proxy-Host'));
        if (proxy.searchParams.has('service')) target.searchParams.set('service', proxy.searchParams.get('service'));
        const body = request.method === 'POST' ? Buffer.from(await request.arrayBuffer()) : null;
        if (target.pathname.endsWith('/git-receive-pack')) assert.ok(body.includes('PACK'));
        return serve(new Request(target, {method: request.method, headers: request.headers, body}));
    }
    const progress = [];
    const options = {...createGitTransport({url: endpoint, credential, fetch, backendUrl}), remote: 'origin', branch: 'main',
        onProgress: event => progress.push(event)};
    const repo = await openGitRepository(disk);
    async function localCommit() {
        await disk.writeText('a.txt', 'local');
        await repo.stage('a.txt', await repo.status());
        return repo.commitStaged(await repo.status(), 'local', author);
    }
    return {repo, disk, dir, git, base, options, advance, localCommit, progress};
}

test('通过 HTTP 后端认证、抓取和推送 HTTP 仓库，保持仓库原地址', async t => {
    const remote = 'http://git.example/team/project.git';
    const {repo, git, options, localCommit} = await repository(t, 'http://proxy.example:8080', remote);
    await repo.fetch(options);
    const local = await localCommit();
    await repo.push(await repo.status(), options);
    assert.equal(git('rev-parse', 'main'), local);
    assert.equal((await repo.remoteStatus()).remotes[0].url, remote);
});

test('抓取远程分支并查看未推送提交和差异，新建分支不切换，普通推送保持配置不变', async t => {
    const {repo, disk, git, options, base, localCommit, progress} = await repository(t, 'https://proxy.example');
    const config = await disk.readText('.git/config');
    const initial = await repo.remoteStatus();
    assert.equal(initial.remotes[0].name, 'origin');
    assert.equal(initial.remotes[0].url, ssh);
    assert.equal(initial.ahead, null);
    await repo.fetch(options);
    assert.deepEqual(progress[0], {phase: 'fetch', done: 0});
    const fetched = await repo.remoteStatus();
    assert.deepEqual(fetched.branches.sort(), ['feature/base', 'main']);
    assert.equal(fetched.trackingRef, 'refs/remotes/origin/main');
    assert.equal(fetched.ahead, 0);
    assert.equal(fetched.behind, 0);
    const local = await localCommit();
    const ahead = await repo.remoteStatus();
    assert.equal(ahead.ahead, 1);
    assert.deepEqual(ahead.unpushed.map(entry => entry.oid), [local]);
    const [file] = await repo.listFiles({ref: local, baseRef: ahead.trackingRef});
    assert.equal(file.path, 'a.txt');
    assert.equal(await (await repo.readBlob(file.before.oid)).text(), 'base');
    assert.equal(await (await repo.readBlob(file.after.oid)).text(), 'local');
    await repo.createBranch('feature/copy', base);
    await assert.rejects(repo.createBranch('feature/copy', local), {gitReason: 'branchExists'});
    await assert.rejects(repo.createBranch('../bad', local), {gitReason: 'invalidBranch'});
    assert.equal((await repo.listCommits({ref: 'refs/heads/feature/copy'}))[0].oid, base);
    assert.equal((await repo.listBranches()).current, 'refs/heads/main');
    progress.length = 0;
    await repo.push(await repo.status(), options);
    assert.deepEqual(progress[0], {phase: 'push', done: 0});
    assert.equal(git('rev-parse', 'main'), local);
    assert.equal(git('show', 'main:a.txt'), 'local');
    assert.equal((await repo.remoteStatus()).ahead, 0);
    assert.equal(await disk.readText('.git/config'), config);
});

test('抓取不修改工作区，快进拉取同步文件、索引和分支', async t => {
    const {repo, disk, options, base, advance, progress} = await repository(t);
    const config = await disk.readText('.git/config');
    const remote = await advance();
    await repo.fetch(options);
    assert.equal((await repo.status()).head.oid, base);
    assert.equal(await disk.readText('a.txt'), 'base');
    assert.equal((await repo.remoteStatus()).behind, 1);
    assert.ok(progress.some(event => event.phase === 'fetch' && event.gitPhase && event.done > 0 && event.done === event.total));
    progress.length = 0;
    const result = await repo.pull(await repo.status(), options);
    assert.deepEqual(progress.filter(event => event.phase === 'checkout').map(({path}) => path).sort(), ['a.txt', 'added.txt']);
    assert.deepEqual(progress.slice(-2).map(event => event.phase), ['writeIndex', 'writeRef']);
    assert.equal(result.oid, remote);
    assert.deepEqual(result.paths.sort(), ['a.txt', 'added.txt']);
    assert.equal(await disk.readText('a.txt'), 'remote');
    assert.equal(await disk.readText('added.txt'), 'new');
    const state = await repo.status();
    assert.equal(state.head.oid, remote);
    assert.deepEqual(state.changes, []);
    assert.deepEqual(state.staged, []);
    assert.deepEqual(state.unavailable, []);
    assert.equal((await repo.remoteStatus()).behind, 0);
    assert.equal(await disk.readText('.git/config'), config);
});

test('拉取遇到未保存、不可读取、未暂存或已暂存的更改时保护工作区', async t => {
    const {repo, disk, options, base, advance} = await repository(t);
    await advance();
    const state = await repo.status();
    await assert.rejects(repo.pull(state, {...options, beforeWrite() { throw new Error('draft'); }}), /draft/);
    assert.equal(await disk.readText('a.txt'), 'base');
    await disk.remove('a.txt');
    assert.equal((await repo.status()).unavailable[0].path, 'a.txt');
    await assert.rejects(repo.pull(await repo.status(), options), {gitReason: 'dirtyWorktree'});
    await assert.rejects(disk.stat('a.txt'), {code: 'FILE_NOT_FOUND'});
    await disk.writeText('a.txt', 'draft');
    await assert.rejects(repo.pull(state, options), {gitReason: 'dirtyWorktree'});
    await repo.stage('a.txt', await repo.status());
    const staged = await repo.status();
    await assert.rejects(repo.pull(staged, options), {gitReason: 'dirtyWorktree'});
    assert.equal(await disk.readText('a.txt'), 'draft');
    assert.deepEqual((await repo.status()).staged, staged.staged);
    assert.equal((await repo.status()).head.oid, base);
    await assert.rejects(disk.stat('added.txt'), {code: 'FILE_NOT_FOUND'});
});

test('分叉后拒绝快进拉取和强制推送，两端的提交均保留', async t => {
    const {repo, disk, git, options, advance, localCommit} = await repository(t);
    await repo.fetch(options);
    const local = await localCommit();
    const remote = await advance();
    // 模拟最后一次抓取之后远程发生变化，客户端不能信任过期的跟踪分支。
    await assert.rejects(repo.push(await repo.status(), {...options, force: true}), {gitReason: 'nonFastForward'});
    assert.equal(git('rev-parse', 'main'), remote);
    await repo.fetch(options);
    const status = await repo.remoteStatus();
    assert.equal(status.ahead, 1);
    assert.equal(status.behind, 1);
    assert.deepEqual(status.unpushed.map(row => row.oid), [local]);
    await assert.rejects(repo.pull(await repo.status(), options), {gitReason: 'nonFastForward'});
    assert.equal((await repo.status()).head.oid, local);
    assert.equal(await disk.readText('a.txt'), 'local');
});

test('快进发布分支失败后回滚工作区、索引和新增文件，并可重试同步删除', async t => {
    const {repo, disk, git, options, base, advance} = await repository(t);
    const original = await repo.status();
    const index = await disk.readBlob('.git/index');
    await advance();
    git('rm', '-q', '.gitignore');
    git('commit', '-qm', 'remove');
    const write = disk.writeBlob.bind(disk);
    disk.writeBlob = (path, ...args) => {
        if (path === '.git/refs/heads/main') throw new Error('disk full');
        return write(path, ...args);
    };
    await assert.rejects(repo.pull(original, options), /disk full/);
    disk.writeBlob = write;
    assert.equal((await repo.status()).head.oid, base);
    assert.deepEqual(await (await disk.readBlob('.git/index')).arrayBuffer(), await index.arrayBuffer());
    assert.equal(await disk.readText('a.txt'), 'base');
    assert.equal(await disk.readText('.gitignore'), '*.tmp\n');
    await assert.rejects(disk.stat('added.txt'), {code: 'FILE_NOT_FOUND'});
    const result = await repo.pull(await repo.status(), options);
    assert.deepEqual(result.deleted, ['.gitignore']);
    await assert.rejects(disk.stat('.gitignore'), {code: 'FILE_NOT_FOUND'});
    assert.deepEqual((await repo.status()).unavailable, []);
});

test('拉取不能覆盖 Git 忽略的本地文件', async t => {
    const {repo, disk, dir, git, options, base} = await repository(t);
    await disk.writeText('local.tmp', 'private');
    await writeFile(join(dir, 'local.tmp'), 'remote');
    git('add', '-f', 'local.tmp');
    git('commit', '-qm', 'track tmp');
    const clean = await repo.status();
    assert.deepEqual(clean.changes, []);
    await assert.rejects(repo.pull(clean, options), {gitReason: 'pathConflict'});
    assert.equal(await disk.readText('local.tmp'), 'private');
    assert.equal((await repo.status()).head.oid, base);
});

test('推送可创建指定的新远端分支，不改变默认分支', async t => {
    const {repo, git, options, base, localCommit} = await repository(t);
    const local = await localCommit();
    const branch = 'feature/new';
    await repo.push(await repo.status(), {...options, branch});
    assert.equal(git('rev-parse', branch), local);
    assert.equal(git('rev-parse', 'main'), base);
    assert.equal((await repo.remoteStatus({branch})).ahead, 0);
});

test('按当前分支上游选择远程并隐藏配置中的认证信息', async t => {
    const {repo, disk, base} = await repository(t);
    const config = await disk.readText('.git/config') + [
        '[remote "backup"]', '    url = https://alice:secret@read.example/team.git',
        '    pushurl = https://alice:secret@write.example/team.git',
        '[branch "main"]', '    remote = backup', '    merge = refs/heads/trunk', '',
    ].join('\n');
    await disk.writeText('.git/config', config);
    await disk.writeText('.git/refs/remotes/backup/trunk', base + '\n', {createParents: true});
    const state = await repo.remoteStatus();
    assert.equal(state.remote, 'backup');
    assert.equal(state.branch, 'trunk');
    assert.equal(state.ahead, 0);
    assert.deepEqual(state.remotes.find(item => item.name === 'backup'), {
        name: 'backup', url: 'https://read.example/team.git', pushurl: 'https://write.example/team.git',
    });
    assert.equal(await disk.readText('.git/config'), config);
});

test('推送优先使用分支指定的远程，再使用全局默认远程，显式选择可覆盖两者', async t => {
    const {repo, disk} = await repository(t);
    const config = await disk.readText('.git/config') + [
        '[remote "fork"]', '    url = https://fork.example/project.git',
        '[remote "team"]', '    url = https://team.example/project.git',
        '[branch "main"]', '    remote = origin', '    merge = refs/heads/trunk', '',
    ].join('\n');
    await disk.writeText('.git/config', config);
    const upstream = await repo.remoteStatus();
    assert.equal(upstream.pushRemote, 'origin');
    assert.equal(upstream.pushBranch, 'trunk');
    const defaults = config + '[remote]\n    pushDefault = team\n';
    await disk.writeText('.git/config', defaults);
    const team = await repo.remoteStatus();
    assert.equal(team.pushRemote, 'team');
    assert.equal(team.pushBranch, 'main');
    const fork = defaults + '[branch "main"]\n    pushRemote = fork\n';
    await disk.writeText('.git/config', fork);
    const sync = await repo.remoteStatus();
    assert.equal(sync.remote, 'origin');
    assert.equal(sync.branch, 'trunk');
    assert.equal(sync.pushRemote, 'fork');
    assert.equal(sync.pushBranch, 'main');
    const selected = await repo.remoteStatus({remote: 'origin'});
    assert.equal(selected.pushRemote, 'origin');
    assert.equal(selected.pushBranch, 'trunk');
    assert.equal(await disk.readText('.git/config'), fork);
    await disk.writeText('.git/config', fork.replace('pushRemote = fork', 'pushRemote = missing'));
    assert.equal((await repo.remoteStatus()).pushIssue, 'invalidRemote');
});

test('跟踪本地或已移除的上游时不自动改用 origin，仍可明确选择远程', async t => {
    const {repo, disk} = await repository(t);
    const config = await disk.readText('.git/config');
    for (const remote of ['.', 'missing']) {
        await disk.writeText('.git/config', config + '[branch "main"]\n    remote = ' + remote + '\n    merge = refs/heads/trunk\n');
        const automatic = await repo.remoteStatus();
        assert.equal(automatic.remote, remote);
        assert.equal(automatic.pushIssue, 'invalidRemote');
        assert.equal(automatic.trackingRef, '');
        const selected = await repo.remoteStatus({remote: 'origin'});
        assert.equal(selected.remote, 'origin');
        assert.equal(selected.branch, 'main');
        assert.ok(!selected.pushIssue);
    }
});

test('多个抓取地址只使用第一条，单独指定一个推送地址时允许推送', async t => {
    const {repo, disk, options, git, localCommit} = await repository(t);
    const config = (await disk.readText('.git/config')).replace(ssh,
        ssh + '\n    url = https://mirror.example/team.git\n    pushurl = ' + url);
    await disk.writeText('.git/config', config);
    const sync = await repo.remoteStatus();
    assert.equal(sync.remotes[0].url, ssh);
    assert.equal(sync.remotes[0].pushurl, url);
    assert.ok(!sync.pushIssue);
    await repo.fetch({...options, sourceUrl: ssh});
    const oid = await localCommit();
    await repo.push(await repo.status(), {...options, sourceUrl: url});
    assert.equal(git('rev-parse', 'main'), oid);
    assert.equal(await disk.readText('.git/config'), config);
});

test('多个推送目标或损坏的推送地址在请求前被拒绝，不能回退到抓取地址', async t => {
    const {repo, disk, options} = await repository(t);
    const original = await disk.readText('.git/config');
    const http = {request: async () => assert.fail('不应发出网络请求')};
    for (const [extra, gitReason] of [
        ['url = https://mirror.example/team.git', 'multiplePushUrls'],
        ['pushurl = ' + url + '\n    pushurl = https://other.example/team.git', 'multiplePushUrls'],
        ['pushurl = https://[invalid/team.git', 'invalidRemote'],
    ]) {
        const config = original.replace(ssh, ssh + '\n    ' + extra);
        await disk.writeText('.git/config', config);
        const sync = await repo.remoteStatus();
        assert.equal(sync.remotes[0].url, ssh);
        assert.equal(sync.pushIssue, gitReason);
        await assert.rejects(repo.push(await repo.status(), {...options, http}), {gitReason});
        assert.equal(await disk.readText('.git/config'), config);
    }
});

test('合并历史按可达提交统计，未推送列表排除另一侧已有的提交', async t => {
    const {repo, git, options} = await repository(t);
    git('checkout', '-qb', 'topic');
    git('commit', '--allow-empty', '-qm', 'topic');
    git('checkout', '-q', 'main');
    git('commit', '--allow-empty', '-qm', 'main');
    git('merge', '-q', '--no-ff', 'topic', '-m', 'merge');
    await repo.pull(await repo.status(), options);
    const status = await repo.remoteStatus({branch: 'topic'});
    const expected = git('rev-list', 'topic..main').split('\n');
    assert.equal(status.ahead, expected.length);
    assert.equal(status.behind, 0);
    assert.deepEqual(status.unpushed.map(row => row.oid), expected);
});

test('切换已有本地分支同步工作区和索引，同一提交也切换 HEAD，保留分支和配置', async t => {
    const {repo, disk, base, localCommit} = await repository(t);
    const config = await disk.readText('.git/config');
    const main = await localCommit();
    await repo.createBranch('feature/base', base);
    await repo.createBranch('alias', base);
    const result = await repo.switchBranch(await repo.status(), {branch: 'feature/base'});
    assert.equal(result.oid, base);
    assert.deepEqual(result.paths, ['a.txt']);
    assert.equal(await disk.readText('a.txt'), 'base');
    const state = await repo.status();
    assert.equal(state.head.ref, 'refs/heads/feature/base');
    assert.deepEqual(state.changes, []);
    assert.deepEqual(state.staged, []);
    const same = await repo.switchBranch(state, {branch: 'alias'});
    assert.deepEqual(same.paths, []);
    assert.equal((await repo.status()).head.ref, 'refs/heads/alias');
    await repo.switchBranch(await repo.status(), {branch: 'main'});
    assert.equal(await disk.readText('a.txt'), 'local');
    for (const [branch, oid] of [['main', main], ['feature/base', base], ['alias', base]]) {
        assert.equal((await disk.readText('.git/refs/heads/' + branch)).trim(), oid);
    }
    assert.equal(await disk.readText('.git/config'), config);
});

test('切换分支拒绝不存在或已在其他工作树检出的目标，保留不可读及未提交的文件', async t => {
    const {repo, disk, base, localCommit} = await repository(t);
    const main = await localCommit();
    const branch = 'feature/base';
    const clean = await repo.status();
    await assert.rejects(repo.switchBranch(clean, {branch}), {gitReason: 'missingLocalBranch'});
    await repo.createBranch(branch, base);
    const other = '.git/worktrees/other/HEAD';
    await disk.writeText(other, 'ref: refs/heads/feature/base\n', {createParents: true});
    await assert.rejects(repo.switchBranch(clean, {branch}), {gitReason: 'branchInUse'});
    await disk.writeText(other, main + '\n');
    await disk.remove('a.txt');
    const missing = await repo.status();
    assert.equal(missing.unavailable[0].path, 'a.txt');
    await assert.rejects(repo.switchBranch(missing, {branch}), {gitReason: 'dirtyWorktree'});
    await assert.rejects(disk.stat('a.txt'), {code: 'FILE_NOT_FOUND'});
    await disk.writeText('a.txt', 'draft');
    await assert.rejects(repo.switchBranch(clean, {branch}), {gitReason: 'dirtyWorktree'});
    await repo.stage('a.txt', await repo.status());
    const staged = await repo.status();
    await assert.rejects(repo.switchBranch(staged, {branch}), {gitReason: 'dirtyWorktree'});
    assert.deepEqual((await repo.status()).staged, staged.staged);
    assert.equal(await disk.readText('a.txt'), 'draft');
    assert.equal((await repo.status()).head.ref, 'refs/heads/main');
});

test('切换分支写入 HEAD 失败时回滚文件和索引，释放锁后可以重试', async t => {
    const {repo, disk, base, localCommit} = await repository(t);
    await localCommit();
    const branch = 'feature/base';
    await repo.createBranch(branch, base);
    const original = await repo.status();
    const index = await (await disk.readBlob('.git/index')).arrayBuffer();
    const write = disk.writeBlob.bind(disk);
    disk.writeBlob = (path, ...args) => {
        if (path === '.git/HEAD') throw new Error('disk full');
        return write(path, ...args);
    };
    await assert.rejects(repo.switchBranch(original, {branch}), /disk full/);
    disk.writeBlob = write;
    assert.deepEqual((await repo.status()).head, original.head);
    assert.equal(await disk.readText('a.txt'), 'local');
    assert.deepEqual(await (await disk.readBlob('.git/index')).arrayBuffer(), index);
    assert.equal((await repo.switchBranch(await repo.status(), {branch})).oid, base);
});

// 仅把指定文件的一次写入交给浏览器适配器，模拟 close 已落盘、随后的 stat 失败。
function failStatAfterClose(disk, target, afterClose) {
    const write = disk.writeBlob.bind(disk);
    disk.writeBlob = async (path, data, options) => {
        if (path !== target) return write(path, data, options);
        disk.writeBlob = write;
        const {BrowserHandleProvider} = await import('../../src/shared/file-system/providers/browser-handle-provider.js');
        const root = {
            kind: 'directory',
            getDirectoryHandle() { return this; },
            getFileHandle() { return {createWritable: () => ({close: () => write(path, data, options)})}; },
        };
        const provider = new BrowserHandleProvider({root});
        provider.stat = disk.stat.bind(disk);
        const opened = await provider.openWrite(path, options);
        provider.stat = async () => {
            await afterClose?.();
            throw new Error('stat after close');
        };
        return opened.commit();
    };
}

test('切换分支写入 HEAD 后读取版本失败，连同 HEAD 一起回滚', async t => {
    const {repo, disk, base, localCommit} = await repository(t);
    await localCommit();
    await repo.createBranch('previous', base);
    const original = await repo.status();
    failStatAfterClose(disk, '.git/HEAD');
    await assert.rejects(repo.switchBranch(original, {branch: 'previous'}), {writeCommitted: true, message: 'stat after close'});
    const restored = await repo.status();
    assert.deepEqual(restored.head, original.head);
    assert.equal(restored.signature, original.signature);
    assert.equal(await disk.readText('a.txt'), 'local');
});

test('写入后读取版本失败，回滚保留外部替换的同长度内容并提示路径', async t => {
    const {repo, disk, base, localCommit} = await repository(t);
    await localCommit();
    await repo.createBranch('previous', base);
    const original = await repo.status();
    failStatAfterClose(disk, 'a.txt', () => disk.writeText('a.txt', 'mine'));
    await assert.rejects(repo.switchBranch(original, {branch: 'previous'}), {gitReason: 'rollbackFailed', path: 'a.txt'});
    assert.equal(await disk.readText('a.txt'), 'mine');
    assert.deepEqual((await repo.status()).head, original.head);
});

test('拉取新增文件后读取版本失败，不清理外部程序刚写入的空文件', async t => {
    const {repo, disk, options, advance} = await repository(t);
    await advance();
    const original = await repo.status();
    failStatAfterClose(disk, 'added.txt', () => disk.writeText('added.txt', ''));
    await assert.rejects(repo.pull(original, options), {gitReason: 'rollbackFailed', path: 'added.txt'});
    assert.equal(await disk.readText('added.txt'), '');
    assert.equal(await disk.readText('a.txt'), 'base');
    assert.deepEqual((await repo.status()).head, original.head);
});
