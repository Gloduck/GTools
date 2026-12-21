#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  -h|--help) echo 'Usage: bash build.sh  Build the browser extension ZIP in dist/.'; exit 0 ;;
  "") ;;
  *) echo 'Unknown argument. Use --help.' >&2; exit 2 ;;
esac

# 复用前端的 ZIP 依赖，只打包扩展运行所需的源码目录。
cd "$(dirname "${BASH_SOURCE[0]}")"
node --input-type=module <<'JS'
import {mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {basename, join, resolve, sep} from 'node:path';

const {zipSync} = createRequire(resolve('../../frontend/package.json'))('fflate');
const files = {};
for (const name of readdirSync('src', {recursive: true})) {
    const file = join('src', name);
    if (statSync(file).isFile()) files[name.split(sep).join('/')] = readFileSync(file);
}
mkdirSync('dist', {recursive: true});
writeFileSync(join('dist', basename(process.cwd()) + '.zip'), zipSync(files));
JS
