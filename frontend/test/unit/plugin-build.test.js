import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'gtools plugins '));
    t.after(() => rmSync(root, {recursive: true, force: true}));
    const path = name => join(root, name);
    const write = (name, text) => {
        mkdirSync(dirname(path(name)), {recursive: true});
        writeFileSync(path(name), text);
    };
    const script = path('script/build_plugins.mjs');
    mkdirSync(dirname(script));
    copyFileSync(new URL('../../../script/build_plugins.mjs', import.meta.url), script);
    const build = () => execFileSync(process.execPath, [script], {encoding: 'utf8', stdio: 'pipe'});
    return {build, path, write};
}

test('按目录发现插件，未改动时复用构建，缺失的发布文件从 dist 恢复', t => {
    const {build, path, write} = fixture(t);
    write('plugins/example/build.sh', 'set -e\necho run >> ../runs\nmkdir -p dist\ncp src/input dist/output\n');
    write('plugins/example/src/input', 'one');
    build();
    const output = path('frontend/public/example/output');
    assert.equal(readFileSync(output, 'utf8'), 'one');
    rmSync(output);
    build();
    assert.equal(readFileSync(output, 'utf8'), 'one');
    assert.equal(readFileSync(path('plugins/runs'), 'utf8'), 'run\n');
    write('plugins/example/src/input', 'two');
    build();
    assert.equal(readFileSync(output, 'utf8'), 'two');
    write('plugins/example/src/input', 'three');
    write('plugins/other/build.sh', 'exit 1');
    assert.throws(build);
    assert.equal(readFileSync(output, 'utf8'), 'two');
    rmSync(path('plugins/other'), {recursive: true});
    build();
    assert.equal(readFileSync(output, 'utf8'), 'three');
});

test('纯静态插件保留子目录，删除资源和插件不会留下旧文件或影响其他目录', t => {
    const {build, path, write} = fixture(t);
    write('frontend/public/other/custom.txt', 'keep');
    write('plugins/static/src/zh/name.txt', '中文');
    build();
    const name = path('frontend/public/static/zh/name.txt');
    assert.equal(readFileSync(name, 'utf8'), '中文');
    rmSync(path('plugins/static/src/zh/name.txt'));
    write('plugins/static/src/en/name.txt', 'English');
    build();
    assert.equal(existsSync(name), false);
    assert.equal(readFileSync(path('frontend/public/static/en/name.txt'), 'utf8'), 'English');
    rmSync(path('plugins/static'), {recursive: true});
    build();
    assert.equal(existsSync(path('frontend/public/static')), false);
    assert.equal(readFileSync(path('frontend/public/other/custom.txt'), 'utf8'), 'keep');
});
