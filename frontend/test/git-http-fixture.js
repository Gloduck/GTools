import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export const ssh = 'git@git.example:team/project.git';
export const url = 'https://git.example/team/project.git';

export async function gitHttpFixture(dir, {remote = ssh, endpoint = url} = {}) {
    // 测试只能读写临时仓库，避免继承外部的仓库路径及 Git 配置。
    const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'));
    const env = {...Object.fromEntries(inherited), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(dir, 'empty-config')};
    const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args],
        {encoding: 'utf8', env}).trim();
    git('init', '-q', '-b', 'main', '--object-format=sha1');
    git('config', 'receive.denyCurrentBranch', 'updateInstead');
    git('remote', 'add', 'origin', remote);
    await writeFile(join(dir, 'a.txt'), 'base');
    await writeFile(join(dir, '.gitignore'), '*.tmp\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    const files = {};
    for (const path of ['a.txt', '.gitignore', '.git/HEAD', '.git/index', '.git/config', '.git/refs/heads/main',
        ...(await readdir(join(dir, '.git/objects'), {recursive: true})).filter(name => /[a-f0-9]{38}$/.test(name))
            .map(name => '.git/objects/' + name.replaceAll('\\', '/'))]) {
        files[path] = (await readFile(join(dir, path))).toString('base64');
    }
    git('branch', 'feature/base');
    // 直接调用本机 CGI，覆盖 Git 协议和二进制包传输，不启动服务器。
    async function fetch(request) {
        const target = new URL(request.url);
        assert.ok(request.url.startsWith(endpoint + '/'));
        const body = Buffer.from(await request.arrayBuffer());
        const output = execFileSync('git', ['http-backend'], {cwd: dir, input: body, env: {
            ...env, GIT_PROJECT_ROOT: dir, GIT_HTTP_EXPORT_ALL: '1', REMOTE_USER: 'alice',
            PATH_INFO: '/.git' + target.pathname.slice(new URL(endpoint).pathname.length), QUERY_STRING: target.search.slice(1),
            REQUEST_METHOD: request.method, CONTENT_TYPE: request.headers.get('Content-Type') || '', CONTENT_LENGTH: String(body.length),
        }});
        const split = output.indexOf('\r\n\r\n');
        assert.ok(split > 0);
        const headers = new Headers(output.toString('utf8', 0, split).split('\r\n').map(line => line.split(/: (.*)/, 2)));
        return new Response(output.subarray(split + 4), {headers, status: parseInt(headers.get('Status')) || 200});
    }
    async function advance() {
        await writeFile(join(dir, 'a.txt'), 'remote');
        await writeFile(join(dir, 'added.txt'), 'new');
        git('add', '.');
        git('commit', '-qm', 'remote');
        return git('rev-parse', 'HEAD');
    }
    return {files, git, base, advance, fetch};
}
