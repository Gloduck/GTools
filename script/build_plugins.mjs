import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const plugins = join(root, 'plugins');
const assets = join(root, 'frontend/public');
const cache = join(root, 'frontend/build/plugins.json');

if (process.argv.includes('-h') || process.argv.includes('--help')) {
    console.log('Usage: node script/build_plugins.mjs\nBuild changed plugins and publish their dist directories to frontend/public.');
    process.exit(0);
}
if (process.argv.length > 2) throw Error('Unknown argument. Use --help.');

// 同时比较路径和内容，删除、重命名文件也能触发重建。
function digest(directory, source = false) {
    if (!existsSync(directory)) return null;
    const hash = createHash('sha256');
    function visit(path) {
        for (const entry of readdirSync(join(directory, path), {withFileTypes: true})) {
            const name = join(path, entry.name);
            if (entry.isDirectory()) {
                if (source && ['build', 'dist', 'node_modules', '__pycache__', '.git'].includes(entry.name)) continue;
                visit(name);
            } else if (entry.isFile()) {
                const content = readFileSync(join(directory, name));
                hash.update(name).update(':' + content.length + ':').update(content);
            }
        }
    }
    visit('');
    return hash.digest('hex');
}

mkdirSync(assets, {recursive: true});
const previous = existsSync(cache) ? JSON.parse(readFileSync(cache, 'utf8')) : {};
const current = Object.create(null);
for (const entry of readdirSync(plugins, {withFileTypes: true})) {
    if (!entry.isDirectory()) continue;
    const name = entry.name;
    const plugin = join(plugins, name);
    const dist = join(plugin, 'dist');
    const src = join(plugin, 'src');
    const build = existsSync(join(plugin, 'build.sh'));
    if (!build && !existsSync(src)) continue;

    const source = digest(plugin, true);
    let output = digest(dist);
    if (previous[name]?.source !== source || !output || previous[name].output !== output) {
        console.log('Building plugin:', name);
        rmSync(dist, {recursive: true, force: true});
        if (build) execFileSync('bash', ['build.sh'], {cwd: plugin, stdio: 'inherit'});
        else cpSync(src, dist, {recursive: true});
        output = digest(dist);
        if (!output) throw Error(`Plugin ${name} did not produce dist/`);
    }
    current[name] = {source, output};
}

// 全部构建成功后再更新 public，避免某个插件构建失败时只发布了一部分。
for (const [name, {output}] of Object.entries(current)) {
    const target = join(assets, name);
    const published = digest(target);
    if (published === output) continue;
    if (published && !Object.hasOwn(previous, name)) throw Error(`Public directory already in use: ${target}`);
    rmSync(target, {recursive: true, force: true});
    cpSync(join(plugins, name, 'dist'), target, {recursive: true});
}

// 清除已移除插件的发布目录，保留其他静态资源。
for (const name of readdirSync(assets)) {
    if (Object.hasOwn(previous, name) && !Object.hasOwn(current, name)) {
        rmSync(join(assets, name), {recursive: true, force: true});
    }
}
mkdirSync(join(root, 'frontend/build'), {recursive: true});
writeFileSync(cache, JSON.stringify(current));
