import {Buffer} from 'buffer';
import {commit, currentBranch, fetch as gitFetch, getConfig, getConfigAll, hashBlob, isDescendent, isIgnored, listRefs, listRemotes, log,
    push as gitPush, readBlob, readCommit, resolveRef, TREE, updateIndex, walk} from 'isomorphic-git';
import picomatch from 'picomatch/posix.js';
import {FileNotDirectoryError} from './file-system/file-system-errors.js';
import {getParentFilePath, normalizeFilePath} from './file-utils.js';
import {gitHttpsUrl} from './git-remote.js';

// Git metadata and working-tree ignore files are the only paths this adapter reads.
function gitPath(path) {
    const normalized = normalizeFilePath(path);
    if (normalized !== '.git' && !normalized.startsWith('.git/') && normalized.split('/').at(-1) !== '.gitignore') {
        throw new Error('Expected Git metadata or a .gitignore file');
    }
    return normalized;
}

function nodeError(error) {
    const code = {FILE_NOT_FOUND: 'ENOENT', FILE_IS_DIRECTORY: 'EISDIR', FILE_NOT_DIRECTORY: 'ENOTDIR'}[error.code];
    return code ? Object.assign(new Error(error.message, {cause: error}), {code}) : error;
}

function gitFileSystem(disk) {
    async function stat(path) {
        try {
            const entry = await disk.stat(gitPath(path));
            return {isDirectory: () => entry.kind === 'directory', isFile: () => entry.kind === 'file',
                mode: entry.kind === 'directory' ? 0o040000 : 0o100644, size: entry.size,
                mtimeMs: Number(String(entry.version).split(':')[0]) || 0, ctimeMs: 0, dev: 0, ino: 0, uid: 0, gid: 0};
        } catch (error) {
            throw nodeError(error);
        }
    }
    async function readFile(path, options) {
        try {
            const file = await disk.readBlob(gitPath(path));
            return options === 'utf8' || options?.encoding === 'utf8' ? file.text() : new Uint8Array(await file.arrayBuffer());
        } catch (error) {
            throw nodeError(error);
        }
    }
    async function readdir(path) {
        try {
            const directory = gitPath(path);
            const entries = await disk.list(directory, {withMetadata: false});
            const names = entries.map(entry => entry.name);
            if (directory !== '.git/objects/pack') return names;
            // 孤立索引可能先命中对象，使 isomorphic-git 无法继续查找其他有效包。
            const packs = new Set(entries.filter(entry => entry.kind === 'file' && entry.name.endsWith('.pack')).map(entry => entry.name));
            return names.filter(name => !name.endsWith('.idx') || packs.has(name.slice(0, -4) + '.pack'));
        } catch (error) {
            throw nodeError(error);
        }
    }
    // isomorphic-git binds the complete Node fs interface on construction.
    const unsupported = async () => { throw new Error('Unsupported Git filesystem operation'); };
    return {promises: {readFile, readdir, stat, lstat: stat, writeFile: unsupported, mkdir: unsupported,
        unlink: unsupported, rmdir: unsupported, symlink: unsupported, readlink: unsupported}};
}

async function describe(entry) {
    if (!entry) return null;
    return {oid: await entry.oid(), type: await entry.type(), mode: await entry.mode()};
}

// A scan calls isIgnored for many siblings. Reuse ignore files, including missing ones,
// only for this scan so edits to .gitignore take effect on the next refresh.
function memoizeRead(method) {
    const cache = new Map();
    return (path, options) => {
        const key = JSON.stringify([path, options]);
        if (!cache.has(key)) cache.set(key, method(path, options));
        return cache.get(key);
    };
}

async function listUntracked(options, disk, tracked, changes, unavailable, {signal, onlyPath, ignoreCase, onProgress}) {
    const fs = options.fs.promises;
    const ignoreOptions = {...options, fs: {promises: {...fs, readFile: memoizeRead(fs.readFile), stat: memoizeRead(fs.stat)}}};
    const pending = [''];
    const target = ignoreCase ? onlyPath?.toLowerCase() : onlyPath;
    let directories = 0;
    onProgress?.({phase: 'scanUntracked', done: directories});
    while (pending.length) {
        signal?.throwIfAborted();
        const directory = pending.pop();
        let entries;
        try {
            entries = await disk.list(directory, {withMetadata: false, signal});
        } catch (error) {
            signal?.throwIfAborted();
            unavailable.push({path: directory || '.', change: 'unreadable', reason: error.message});
            continue;
        } finally {
            if (!signal?.aborted) onProgress?.({phase: 'scanUntracked', done: ++directories});
        }
        if (directory && entries.some(entry => entry.name === '.git')) {
            unavailable.push({path: directory, change: 'nestedRepo'});
            continue;
        }
        for (const entry of entries) {
            signal?.throwIfAborted();
            const literalPath = directory ? directory + '/' + entry.name : entry.name;
            // 某些平台把反斜杠当作文件名的一部分；绝不能操作规范化后碰巧同名的另一个文件。
            if (literalPath !== entry.path) {
                unavailable.push({path: literalPath, change: 'unsupportedPath'});
                continue;
            }
            if (entry.name.toLowerCase() === '.git' || tracked(entry.path)) continue;
            if (target) {
                const path = ignoreCase ? entry.path.toLowerCase() : entry.path;
                if (path !== target && !target.startsWith(path + '/')) continue;
                if (path === target && entry.kind === 'directory') return false;
            }
            const isDirectory = entry.kind === 'directory';
            try {
                if (await isIgnored({...ignoreOptions, filepath: entry.path + (isDirectory ? '/' : '')})) continue;
            } catch (error) {
                unavailable.push({path: entry.path, change: 'unreadable', reason: error.message});
                continue;
            }
            if (isDirectory) pending.push(entry.path);
            else changes.push({path: entry.path, change: 'untracked'});
        }
    }
    return true;
}

const quotedPathEscapes = {a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92};

function unquotePattern(quoted) {
    const chunks = [];
    for (const [token] of quoted.slice(1, -1).matchAll(/[^\\]+|\\(?:[0-3][0-7]{2}|.)/gs)) {
        if (!token.startsWith('\\')) chunks.push(Buffer.from(token));
        else {
            const byte = token.length === 4 ? parseInt(token.slice(1), 8) : quotedPathEscapes[token[1]];
            if (byte === undefined) return '';
            chunks.push(Buffer.from([byte]));
        }
    }
    return Buffer.concat(chunks).toString('utf8');
}

function parseAttributeRules(source, ignoreCase) {
    const rules = [];
    for (const raw of source.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || line.startsWith('!')) continue;
        const fields = /^("(?:[^"\\]|\\.)*"|[^ \t]+)[ \t]+(.+)$/.exec(line);
        if (!fields) continue;
        let pattern = fields[1];
        if (pattern.startsWith('"')) pattern = unquotePattern(pattern);
        if (!pattern || pattern.startsWith('!')) continue;
        const attributes = fields[2].split(/[ \t]+/);
        if (pattern.startsWith('[attr]')) {
            rules.push({macro: pattern.slice(6), attributes});
        } else {
            const basename = !pattern.includes('/');
            const matches = picomatch(pattern.replace(/^\//, ''), {windows: false, dot: true, nocase: ignoreCase,
                nonegate: true, noext: true, nobrace: true, regex: false, literalBrackets: false});
            rules.push({basename, matches, attributes});
        }
    }
    return rules;
}

function applyAttributes(tokens, values, macros, expanding = new Set()) {
    for (const token of tokens) {
        const [, modifier, name, setting] = /^([-!]?)([^=]+)(?:=(.*))?$/.exec(token) || [];
        if (!name) continue;
        const value = modifier === '-' ? false : modifier === '!' ? undefined : setting ?? true;
        values[name] = value;
        if (value === true && macros.has(name) && !expanding.has(name)) {
            expanding.add(name);
            applyAttributes(macros.get(name), values, macros, expanding);
            expanding.delete(name);
        }
    }
}

function worktreeAttributes(disk, index, readBlob, ignoreCase, signal, fromIndex = false) {
    const cache = new Map();
    async function readRules(path) {
        let blob;
        if (!fromIndex || path === '.git/info/attributes') {
            try {
                blob = await disk.readBlob(path, {signal});
            } catch (error) {
                if (error.code !== 'FILE_NOT_FOUND') throw error;
            }
        }
        if (!blob) {
            const entry = index.get(path);
            if (!entry || ![0o100644, 0o100755].includes(entry.mode)) return [];
            blob = await readBlob(entry.oid, path);
        }
        return parseAttributeRules(await blob.text(), ignoreCase);
    }
    function rules(path) {
        if (!cache.has(path)) cache.set(path, readRules(path));
        return cache.get(path);
    }
    return async path => {
        const parts = path.split('/');
        const files = ['.gitattributes'];
        for (let i = 1; i < parts.length; i++) files.push(parts.slice(0, i).join('/') + '/.gitattributes');
        files.push('.git/info/attributes');
        const sources = await Promise.all(files.map(rules));
        const macros = new Map([['binary', ['-text']]]);
        for (const set of [sources[0], sources.at(-1)]) {
            for (const rule of set) if (rule.macro) macros.set(rule.macro, rule.attributes);
        }
        const values = Object.create(null);
        for (const [i, set] of sources.entries()) {
            const relative = i === sources.length - 1 ? path : parts.slice(i).join('/');
            for (const rule of set) {
                if (!rule.macro && rule.matches(rule.basename ? parts.at(-1) : relative)) {
                    applyAttributes(rule.attributes, values, macros);
                }
            }
        }
        return values;
    };
}

function needsContentFilter(attrs, bytes) {
    return attrs.filter || attrs['working-tree-encoding'] ||
        (attrs.ident && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes('$Id:'));
}

function textStats(bytes) {
    let lf = 0, crlf = 0, printable = 0, nonprinting = 0;
    let binary = false;
    for (let i = 0; i < bytes.length; i++) {
        const byte = bytes[i];
        if (byte === 13 && bytes[i + 1] === 10) {
            crlf++;
            i++;
        } else if (byte === 10) lf++;
        else if (byte === 13 || byte === 0) binary = true;
        else if (byte === 127 || (byte < 32 && ![8, 9, 12, 27].includes(byte))) nonprinting++;
        else printable++;
    }
    return {lf, crlf, binary: binary || (printable >> 7) < nonprinting - Number(bytes.at(-1) === 26)};
}

function cleanLineEndings(bytes, attrs, autoCrlf) {
    if (attrs.text === false || !bytes.includes(13)) return {bytes};
    const forced = attrs.text === true || (attrs.text !== 'auto' && ['lf', 'crlf'].includes(attrs.eol));
    const auto = attrs.text === 'auto' || ['true', 'yes', 'on', '1', 'input'].includes(String(autoCrlf).toLowerCase());
    const unknown = !forced && !auto && autoCrlf == null;
    if (!forced && !auto && !unknown) return {bytes};
    const {lf, crlf, binary} = textStats(bytes);
    if (!crlf || (!forced && binary)) return {bytes};
    let length = 0;
    const clean = new Uint8Array(bytes.length - crlf);
    for (let i = 0; i < bytes.length; i++) {
        const byte = bytes[i];
        if (byte === 13 && bytes[i + 1] === 10) continue;
        clean[length++] = byte;
    }
    return {bytes: clean, forced, unknown, lines: lf + crlf};
}

async function compareWorktreeBlob(bytes, before, attributes, autoCrlf) {
    if ((await hashBlob({object: bytes})).oid === before.oid) return null;
    const attrs = await attributes(before.path);
    if (needsContentFilter(attrs, bytes)) return 'contentFilter';
    const clean = cleanLineEndings(bytes, attrs, autoCrlf);
    if (clean.bytes === bytes || (await hashBlob({object: clean.bytes})).oid !== before.oid) return 'modified';
    if (clean.unknown && !(before.size > clean.bytes.length && before.size <= clean.bytes.length + clean.lines)) return 'unknownEol';
    return null;
}

const INDEX_HASH_BYTES = 20;
const indexPathDecoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});

function invalidIndex(detail) {
    throw new Error('Invalid Git index: ' + detail);
}

// The stage walker does not apply the mandatory 'link' extension of split indexes.
// Read the on-disk entries, including their cached working-file sizes, in index order.
async function readIndexFile(disk, path, signal, expectedHash) {
    const file = await disk.readBlob(path, {signal});
    const data = Buffer.from(await file.arrayBuffer());
    const end = data.length - INDEX_HASH_BYTES;
    if (end < 12 || data.toString('ascii', 0, 4) !== 'DIRC') invalidIndex(path);
    const version = data.readUInt32BE(4);
    if (![2, 3, 4].includes(version)) throw new Error('Unsupported Git index version: ' + version);
    const checksum = data.subarray(end);
    if (expectedHash || checksum.some(byte => byte !== 0)) {
        const hash = Buffer.from(await crypto.subtle.digest('SHA-1', data.subarray(0, end)));
        if (!hash.equals(checksum) || (expectedHash && hash.toString('hex') !== expectedHash)) invalidIndex(path + ' checksum');
    }

    const entries = [];
    const count = data.readUInt32BE(8);
    let offset = 12;
    let previous = Buffer.alloc(0);
    for (let i = 0; i < count; i++) {
        const start = offset;
        if (start + 62 > end) invalidIndex('truncated entry');
        const mode = data.readUInt32BE(start + 24);
        const size = data.readUInt32BE(start + 36);
        const oid = data.toString('hex', start + 40, start + 60);
        const flags = data.readUInt16BE(start + 60);
        const extended = Boolean(flags & 0x4000);
        offset = start + (extended ? 64 : 62);
        if (offset >= end || (extended && version === 2)) invalidIndex('entry flags');
        const extra = extended ? data.readUInt16BE(start + 62) : 0;
        if (extra & ~0x6000) invalidIndex('unknown entry flags');
        let prefix = 0;
        if (version === 4) {
            let byte = data[offset++];
            let strip = byte & 127;
            while (byte & 128) {
                if (offset >= end || strip >= previous.length) invalidIndex('compressed pathname');
                byte = data[offset++];
                strip = (strip + 1) * 128 + (byte & 127);
            }
            if (strip > previous.length) invalidIndex('compressed pathname');
            prefix = previous.length - strip;
        }
        const nul = data.indexOf(0, offset);
        if (nul < 0 || nul >= end) invalidIndex('unterminated pathname');
        const suffix = data.subarray(offset, nul);
        previous = prefix ? Buffer.concat([previous.subarray(0, prefix), suffix]) : suffix;
        const name = indexPathDecoder.decode(previous);
        entries.push({path: name, oid, mode, size, stage: (flags >> 12) & 3,
            skip: Boolean((flags & 0x8000) || (extra & 0x4000)), intentToAdd: Boolean(extra & 0x2000)});
        offset = version === 4 ? nul + 1 : start + Math.ceil((nul + 1 - start) / 8) * 8;
        if (offset > end) invalidIndex('entry padding');
    }

    let link;
    let writeIssue = version === 4 || !checksum.some(byte => byte !== 0) ? 'indexReadOnly' : '';
    while (offset < end) {
        if (offset + 8 > end) invalidIndex('extension header');
        const signature = data.toString('ascii', offset, offset + 4);
        const length = data.readUInt32BE(offset + 4);
        offset += 8;
        if (length > end - offset) invalidIndex('extension size');
        if (signature === 'link') link = data.subarray(offset, offset + length);
        else if (signature !== 'sdir' && !/^[A-Z]/.test(signature)) throw new Error('Unsupported Git index extension: ' + signature);
        // The index writer rebuilds entries and discards extensions. Only these
        // optional performance caches can be safely discarded and rebuilt by Git.
        if (!['TREE', 'UNTR', 'EOIE', 'IEOT'].includes(signature)) writeIssue = 'indexReadOnly';
        offset += length;
    }
    return {entries, link, writeIssue, signature: checksum.toString('hex')};
}

// Each EWAH marker counts a run of all-zero/all-one 64-bit words, then literal words.
function readBitmap(link, offset, entryCount) {
    if (offset + 8 > link.length) invalidIndex('split index bitmap header');
    const bits = link.readUInt32BE(offset);
    const words = link.readUInt32BE(offset + 4);
    offset += 8;
    const end = offset + words * 8;
    if (bits > entryCount || end + 4 > link.length) invalidIndex('split index bitmap size');
    const positions = [];
    let position = 0;
    while (offset < end) {
        const marker = link.readBigUInt64BE(offset);
        offset += 8;
        const run = Number((marker >> 1n) & 0xffffffffn) * 64;
        const literals = Number(marker >> 33n);
        if (position + run > Math.ceil(bits / 64) * 64 || offset + literals * 8 > end) invalidIndex('split index bitmap run');
        if (marker & 1n) {
            for (let i = position; i < Math.min(position + run, bits); i++) positions.push(i);
        }
        position += run;
        for (let i = 0; i < literals; i++) {
            let word = link.readBigUInt64BE(offset);
            offset += 8;
            for (let bit = position; word; bit++, word >>= 1n) {
                if (bit >= bits) invalidIndex('split index bitmap position');
                if (word & 1n) positions.push(bit);
            }
            position += 64;
        }
    }
    return {positions, next: end + 4}; // trailing current-running-length-word pointer
}

export async function readIndexEntries(disk, signal) {
    return expandIndex(disk, await readIndexFile(disk, '.git/index', signal), signal);
}

async function expandIndex(disk, {entries, link}, signal) {
    if (!link) return entries;
    if (link.length < INDEX_HASH_BYTES) invalidIndex('split index link');
    const hash = link.toString('hex', 0, INDEX_HASH_BYTES);
    const shared = /^0+$/.test(hash) ? [] : (await readIndexFile(disk, '.git/sharedindex.' + hash, signal, hash)).entries;
    if (link.length === INDEX_HASH_BYTES) return shared.concat(entries);
    const deleted = readBitmap(link, INDEX_HASH_BYTES, shared.length);
    const replaced = readBitmap(link, deleted.next, shared.length);
    if (replaced.next !== link.length || replaced.positions.length > entries.length) invalidIndex('split index entries');
    for (const [i, position] of replaced.positions.entries()) {
        shared[position] = {...entries[i], path: shared[position].path};
    }
    for (const position of deleted.positions) shared[position] = null;
    return shared.filter(Boolean).concat(entries.slice(replaced.positions.length));
}

async function repositoryHead(options, disk, signal) {
    const value = (await (await disk.readBlob('.git/HEAD', {signal})).text()).trim();
    if (/^[\da-f]{40}$/.test(value)) return {ref: 'HEAD', oid: value};
    if (!value.startsWith('ref: ')) throw new Error('Invalid Git HEAD');
    const ref = value.slice(5);
    try {
        return {ref, oid: await resolveRef({...options, ref})};
    } catch (error) {
        if (ref.startsWith('refs/heads/') && error.code === 'NotFoundError' && error.data.what === ref) return {ref, oid: null};
        throw error;
    }
}

async function worktreeIndex(options, disk, signal, head) {
    let file;
    try {
        file = await readIndexFile(disk, '.git/index', signal);
    } catch (error) {
        if (error.code === 'FILE_NOT_FOUND' && !(head ?? await repositoryHead(options, disk, signal)).oid) {
            return {index: new Map(), signature: null, writeIssue: ''};
        }
        throw error;
    }
    const index = new Map();
    let writeIssue = file.writeIssue;
    for (const entry of await expandIndex(disk, file, signal)) {
        const path = entry.mode === 0o040000 && entry.skip ? entry.path.replace(/\/$/, '') : entry.path;
        if (!path || path.split('/').some(part => !part || ['.', '..', '.git'].includes(part.toLowerCase()))) {
            throw new Error('Invalid pathname in Git index');
        }
        if (entry.stage) writeIssue = 'unmerged';
        if (![0o100644, 0o100755, 0o120000, 0o160000].includes(entry.mode) || normalizeFilePath(path) !== path) writeIssue ||= 'indexReadOnly';
        index.set(path, entry);
    }
    return {index, signature: file.signature, writeIssue};
}

async function listUnstaged(options, disk, readObject, index, {signal, onlyPath, onProgress} = {}) {
    const [autoCrlf, caseSetting] = await Promise.all([
        getConfig({...options, path: 'core.autocrlf'}), getConfig({...options, path: 'core.ignorecase'})]);
    const changes = [];
    const unavailable = [];
    const ignoreCase = ['true', 'yes', 'on', '1'].includes(String(caseSetting).toLowerCase());
    const attributes = worktreeAttributes(disk, index, readObject, ignoreCase, signal);
    const paths = onlyPath ? (index.has(onlyPath) ? [[onlyPath, index.get(onlyPath)]] : []) : [...index];
    // Read a bounded number of working files at once. Enumeration can omit a tracked
    // file on Windows, so always probe the indexed path directly.
    onProgress?.({phase: 'scanTracked', done: 0, total: paths.length});
    for (let start = 0; start < paths.length; start += 4) {
        signal?.throwIfAborted();
        await Promise.all(paths.slice(start, start + 4).map(async ([path, before]) => {
            try {
                if (before.skip) return;
                if (before.stage) {
                    unavailable.push({path, change: 'unmerged'});
                    return;
                }
                if (normalizeFilePath(path) !== path || ![0o100644, 0o100755].includes(before.mode)) {
                    unavailable.push({path, change: 'notRegular'});
                    return;
                }
                const blob = await disk.readBlob(path, {signal});
                const change = before.intentToAdd ? 'added' : await compareWorktreeBlob(new Uint8Array(await blob.arrayBuffer()), before, attributes, autoCrlf);
                if (change === 'contentFilter' || change === 'unknownEol') unavailable.push({path, change});
                else if (change) changes.push({path, change});
            } catch (error) {
                signal?.throwIfAborted();
                unavailable.push({path, change: error.code === 'FILE_NOT_FOUND' ? 'missing' : 'unreadable', reason: error.message});
            }
        }));
        onProgress?.({phase: 'scanTracked', done: Math.min(start + 4, paths.length), total: paths.length});
    }
    if (!onlyPath || !index.has(onlyPath)) {
        const folded = ignoreCase ? new Set([...index.keys()].map(path => path.toLowerCase())) : null;
        const complete = await listUntracked(options, disk, path => folded ? folded.has(path.toLowerCase()) : index.has(path),
            changes, unavailable, {signal, onlyPath, ignoreCase, onProgress});
        if (!complete) return null;
    }
    const byPath = (a, b) => a.path.localeCompare(b.path);
    return {changes: changes.sort(byPath), unavailable: unavailable.sort(byPath)};
}

function indexObject(entry) {
    if (!entry || entry.intentToAdd) return;
    return {oid: entry.oid, mode: entry.mode, type: entry.mode === 0o160000 ? 'commit' : 'blob'};
}

function stagedChange(path, before, entry) {
    if (entry?.stage || entry?.mode === 0o040000) return null;
    const after = entry?.intentToAdd ? null : entry;
    if (before?.oid === after?.oid && before?.mode === after?.mode) return null;
    return {path, before, after: after && {...after, ...indexObject(after)}, change: !before ? 'added' : !after ? 'deleted' : 'modified'};
}

async function listStaged(options, head, index, signal) {
    const previous = new Map();
    if (head.oid) {
        await walk({...options, trees: [TREE({ref: head.oid})], map: async (path, [entry]) => {
            signal?.throwIfAborted();
            if (index.get(path)?.mode === 0o040000) return null; // sparse directory
            if (await entry.type() !== 'tree') previous.set(path, await describe(entry));
        }});
    }
    const changes = [];
    for (const path of new Set([...previous.keys(), ...index.keys()])) {
        const change = stagedChange(path, previous.get(path), index.get(path));
        if (change) changes.push(change);
    }
    return changes.sort((a, b) => a.path.localeCompare(b.path));
}

function gitWriteError(reason) {
    return Object.assign(new Error(reason), {gitReason: reason});
}

async function optionalStat(disk, path) {
    try {
        return await disk.stat(path);
    } catch (error) {
        if (error.code === 'FILE_NOT_FOUND') return null;
        throw error;
    }
}

function validRefName(name) {
    return Boolean(name && !/[\x00-\x20\x7f~^:?*\[\\]/.test(name) &&
        !name.includes('..') && normalizeFilePath(name) === name && !name.includes('@{') && !name.endsWith('.') &&
        !name.split('/').some(part => part.startsWith('.') || part.endsWith('.lock')));
}

function checkBranch(name) {
    if (!validRefName(name) || name.startsWith('-') || name === 'HEAD') throw gitWriteError('invalidBranch');
}

async function writeRestriction(options, disk, state) {
    if (state.writeIssue) return state.writeIssue;
    const ref = state.head.ref;
    if (ref !== 'HEAD') {
        if (!ref.startsWith('refs/heads/') || !validRefName(ref)) return 'repoReadOnly';
        const path = '.git/' + ref;
        if (await optionalStat(disk, path) && !/^[\da-f]{40}$/.test((await disk.readText(path)).trim())) return 'repoReadOnly';
    }
    const entries = await disk.list('.git', {withMetadata: false});
    if (entries.some(({name}) => name === 'commondir')) return 'repoReadOnly';
    if (entries.some(({name}) => ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer'].includes(name))) return 'operationInProgress';
    const [format, storage] = await Promise.all(['extensions.objectformat', 'extensions.refstorage']
        .map(path => getConfig({...options, path})));
    return (format && format !== 'sha1') || (storage && storage !== 'files') ? 'repoReadOnly' : '';
}

async function readGitState(options, disk, signal) {
    const head = await repositoryHead(options, disk, signal);
    const state = {...await worktreeIndex(options, disk, signal, head), head};
    try {
        state.writeIssue = await writeRestriction(options, disk, state);
    } catch (error) {
        if (error.code !== 'FILE_PERMISSION_DENIED') throw error;
        state.writeIssue = 'metadataReadOnly';
    }
    return state;
}

async function ensureGitDirectory(disk, path, created) {
    if (!path || await optionalStat(disk, path)) return;
    // Request creation only for missing directories. Browsers can grant access
    // to an existing .git while disallowing creation of .git itself.
    if (path === '.git') throw gitWriteError('stateChanged');
    await ensureGitDirectory(disk, getParentFilePath(path), created);
    await disk.createDirectory(path);
    created?.push(path);
}

async function writeGitFile(disk, path, data, expectedVersion) {
    try {
        return await disk.writeBlob(path, data, {expectedVersion});
    } catch (error) {
        // getFileHandle(create:true) may have created an empty file before the
        // writable stream failed. An empty loose object or ref would shadow Git data.
        if (expectedVersion === null && !error.writeCommitted && error.code !== 'FILE_CONFLICT') {
            const entry = await optionalStat(disk, path);
            if (entry?.kind === 'file' && entry.size === 0) await disk.remove(path, {kind: 'file', expectedVersion: entry.version});
        }
        throw error;
    }
}

function withGitLocks(disk, targets, action) {
    // Web Locks 串行化同源标签页的写入，磁盘锁文件同时与原生 Git 协调。
    const edit = () => withGitLockFiles(disk, targets, action);
    return globalThis.navigator?.locks ? navigator.locks.request('gtools-git-write', edit) : edit();
}

async function withGitLockFiles(disk, targets, action) {
    const owner = crypto.randomUUID();
    const locks = [];
    let published = false;
    let result;
    try {
        for (const target of targets) {
            const path = target + '.lock';
            await ensureGitDirectory(disk, getParentFilePath(path));
            if (await optionalStat(disk, path)) throw gitWriteError('repositoryBusy');
            locks.push(await writeGitFile(disk, path, owner, null));
        }
        result = await action(async () => {
            for (const {path} of locks) {
                if (await disk.readText(path) !== owner) throw gitWriteError('repositoryBusy');
            }
        });
        published = true;
        return result;
    } finally {
        const remaining = [];
        for (const {path, version} of locks.reverse()) {
            try {
                if (await disk.readText(path) === owner) await disk.remove(path, {kind: 'file', expectedVersion: version});
            } catch (error) {
                if (error.code !== 'FILE_NOT_FOUND') remaining.push(path);
            }
        }
        if (remaining.length && published) {
            throw Object.assign(gitWriteError('lockCleanup'), {path: remaining.join(', '), published, result});
        }
    }
}

// Let the library serialize Git objects and index entries. Only immutable loose
// objects reach disk here; the caller publishes one index or ref after revalidation.
function mutationFileSystem(options, disk, pendingIndex) {
    const writeFile = async (path, bytes) => {
        const name = gitPath(path);
        if (name === '.git/index' && pendingIndex) {
            pendingIndex.bytes = bytes;
            return;
        }
        if (!/^\.git\/objects\/[\da-f]{2}\/[\da-f]{38}$/.test(name)) throw gitWriteError('repoReadOnly');
        await ensureGitDirectory(disk, getParentFilePath(name));
        if (!await optionalStat(disk, name)) await writeGitFile(disk, name, bytes, null);
    };
    const fs = options.fs.promises;
    return {promises: {...fs, writeFile,
        // 多选时，后续路径必须读取前一路径已经生成、还没有发布的索引。
        readFile: async (path, opts) => pendingIndex?.bytes && gitPath(path) === '.git/index' ? pendingIndex.bytes : fs.readFile(path, opts),
        // writeFile already creates the parent. Preserve its error if the library retries.
        mkdir: async path => {
            if (!/^\.git\/objects\/[\da-f]{2}$/.test(gitPath(path))) throw gitWriteError('repoReadOnly');
        }}};
}

function assertNoPathConflict(index, path) {
    if (normalizeFilePath(path) !== path || path.split('/').some(name => name.toLowerCase() === '.git') ||
        [...index.keys()].some(other => other.startsWith(path + '/') || path.startsWith(other + '/'))) {
        throw gitWriteError('pathConflict');
    }
}

async function stageBytes(options, disk, readObject, index, path, bytes, eol) {
    const before = index.get(path);
    if (!before) await verifyUntrackedPath(options, disk, path);
    const [autoCrlf, caseSetting] = await Promise.all([
        getConfig({...options, path: 'core.autocrlf'}), getConfig({...options, path: 'core.ignorecase'})]);
    const attributes = worktreeAttributes(disk, index, readObject, /^(true|yes|on|1)$/i.test(caseSetting));
    const attrs = await attributes(path);
    if (needsContentFilter(attrs, bytes)) throw gitWriteError('contentFilter');
    const clean = cleanLineEndings(bytes, attrs, autoCrlf);
    if (clean.bytes === bytes) return bytes;
    // Native Git's automatic text handling preserves CRLF already present in the index.
    if (!clean.forced && before && !before.intentToAdd) {
        const prior = Buffer.from(await (await readObject(before.oid, path)).arrayBuffer());
        if (prior.includes('\r\n')) return bytes;
        if (clean.unknown && before.size > prior.length && before.size <= prior.length + prior.reduce((n, byte) => n + (byte === 10), 0)) return clean.bytes;
    }
    if (clean.unknown && !['lf', 'disk'].includes(eol)) throw gitWriteError('chooseEol');
    return clean.unknown && eol === 'disk' ? bytes : clean.bytes;
}

async function verifyUntrackedPath(options, disk, path) {
    if (await isIgnored({...options, filepath: path})) throw gitWriteError('stateChanged');
    await checkNestedRepository(disk, path);
}

async function checkNestedRepository(disk, path) {
    for (let parent = getParentFilePath(path); parent; parent = getParentFilePath(parent)) {
        if (await optionalStat(disk, parent + '/.git')) throw gitWriteError('nestedRepo');
    }
}

async function checkoutBlob(options, disk, readObject, index, path, fromIndex = false) {
    const entry = index.get(path);
    const [blob, caseSetting, autoSetting, coreEol] = await Promise.all([
        readObject(entry.oid, path), ...['core.ignorecase', 'core.autocrlf', 'core.eol'].map(path => getConfig({...options, path})),
    ]);
    // 单文件恢复优先使用当前工作区属性，快进检出则需要使用目标提交内的属性。
    const attrs = await worktreeAttributes(disk, index, readObject, /^(true|on|yes|1)$/i.test(caseSetting), undefined, fromIndex)(path);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (needsContentFilter(attrs, bytes) || (attrs.ident && Buffer.from(bytes.buffer).includes('$Id$'))) throw gitWriteError('contentFilter');
    if (attrs.text === false || attrs.eol === 'lf' || !bytes.includes(10)) return blob;
    const stats = textStats(bytes);
    const forced = attrs.text === true || (attrs.text !== 'auto' && attrs.eol === 'crlf');
    if (!stats.lf || (!forced && (stats.binary || stats.crlf))) return blob;

    const autoCrlf = String(autoSetting).toLowerCase();
    let eol = attrs.eol;
    if (eol !== 'crlf') {
        if (/^(true|on|yes|1)$/.test(autoCrlf)) eol = 'crlf';
        else if (autoCrlf === 'input' || (!attrs.text && autoSetting != null)) eol = 'lf';
        else if (attrs.text && ['lf', 'crlf'].includes(coreEol)) eol = coreEol;
        // 网页读不到本机的全局 Git 配置。优先用索引记录的工作区字节数判断原有行尾。
        else if (fromIndex || entry.size === bytes.length) eol = 'lf';
        else if (entry.size === bytes.length + stats.lf) eol = 'crlf';
        else {
            const current = textStats(new Uint8Array(await (await disk.readBlob(path)).arrayBuffer()));
            if (!current.binary && current.lf && !current.crlf) eol = 'lf';
            else if (!current.binary && current.crlf && !current.lf) eol = 'crlf';
            else throw gitWriteError('checkoutEol');
        }
    }
    if (eol !== 'crlf') return blob;
    disk.policy.assertMemoryWrite(path, bytes.length + stats.lf);
    const expanded = new Uint8Array(bytes.length + stats.lf);
    let offset = 0;
    for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 10 && bytes[i - 1] !== 13) expanded[offset++] = 13;
        expanded[offset++] = bytes[i];
    }
    return new Blob([expanded]);
}

// 展示和传输都不复用仓库中保存的 HTTP 凭据。SSH 用户名是地址的一部分。
function remoteUrl(raw) {
    if (!raw) return '';
    if (/^[\w+.-]+:\/\//.test(raw)) {
        try {
            const url = new URL(raw);
            if (url.protocol !== 'ssh:') url.username = '';
            url.password = url.search = url.hash = '';
            return url.href;
        } catch {
            return '';
        }
    }
    return raw.split(/[?#]/)[0].replace(/^[^/]*:[^/]*@/, '');
}

// 读取同一份配置快照，操作前核对摘要，避免使用已被外部修改的同步目标。
async function configSnapshot(options, disk) {
    const entry = await optionalStat(disk, '.git/config');
    const bytes = entry ? new Uint8Array(await (await disk.readBlob('.git/config')).arrayBuffer()) : new Uint8Array();
    const version = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex');
    let text;
    try {
        // listRemotes 区分节名大小写，仅在读取时统一节名，保留远程名称的大小写。
        text = indexPathDecoder.decode(bytes).replace(/^\ufeff/, '').replace(/^[ \t]*\[remote(?=[ \t]+")/gim, '[remote');
    } catch {
        throw gitWriteError('configUnreadable');
    }
    const fs = options.fs.promises;
    const config = {...options, fs: {promises: {...fs,
        readFile: async (path, opts) => gitPath(path) === '.git/config' ? text : fs.readFile(path, opts),
    }}};
    const names = new Set((await listRemotes(config)).map(item => item.remote).filter(Boolean));
    const remotes = await Promise.all([...names].map(async name => {
        const [urls, pushUrls] = await Promise.all(['url', 'pushurl'].map(async key => {
            const values = await getConfigAll({...config, path: 'remote.' + name + '.' + key});
            // Git 的空值会清空之前积累的地址。
            return values.slice(values.lastIndexOf('') + 1);
        }));
        const remote = {name, url: remoteUrl(urls[0]), pushurl: remoteUrl(pushUrls[0])};
        // 获取只用第一个地址。推送要么明确指向一个地址，要么停止，不能误发或只更新部分仓库。
        if ((pushUrls.length || urls.length) > 1) remote.pushIssue = 'multiplePushUrls';
        else if (!gitHttpsUrl(pushUrls.length ? remote.pushurl : remote.url)) remote.pushIssue = 'invalidRemote';
        return remote;
    }));
    return {config, version, remotes};
}

async function compareBranches(options, disk, local, remote, signal) {
    const shallow = await optionalStat(disk, '.git/shallow') ? new Set((await disk.readText('.git/shallow')).trim().split('\n')) : new Set();
    const graph = new Map();
    const pending = new Set([local, remote]);
    let reachedRoot = false;
    // 两侧一起向父提交推进。只要没有路径走到根，剩下唯一的节点必然是两侧所有路径的共同祖先。
    // 在这个边界停止，即使中间有合并提交也无需读取更早的共享历史。
    while (pending.size && (pending.size > 1 || reachedRoot)) {
        signal?.throwIfAborted();
        const [oid] = pending;
        pending.delete(oid);
        const entry = await readCommit({...options, oid});
        const parents = shallow.has(oid) ? [] : entry.commit.parent;
        graph.set(oid, {entry, parents});
        if (!parents.length) reachedRoot = true;
        for (const parent of parents) if (!graph.has(parent)) pending.add(parent);
    }
    // 边界本身也应当可读，防止缺失对象被误报为已同步。
    for (const oid of pending) await readCommit({...options, oid});
    function reachable(start) {
        const seen = new Set();
        const queue = [start];
        for (const oid of queue) {
            const node = graph.get(oid);
            if (!node || seen.has(oid)) continue;
            seen.add(oid);
            queue.push(...node.parents);
        }
        return seen;
    }
    const ours = reachable(local);
    const theirs = reachable(remote);
    const unpushed = [...ours].filter(oid => !theirs.has(oid)).map(oid => graph.get(oid).entry);
    const behind = [...theirs].filter(oid => !ours.has(oid)).length;
    return {ahead: unpushed.length, behind, unpushed};
}

async function remoteStatus(options, disk, {remote: selectedRemote, branch, signal} = {}) {
    const [head, snapshot] = await Promise.all([repositoryHead(options, disk, signal), configSnapshot(options, disk)]);
    const {config, version: configVersion, remotes} = snapshot;
    const local = head.ref.startsWith('refs/heads/') ? head.ref.slice(11) : '';
    const [upstreamRemote, merge, branchPush, defaultPush] = local ? await Promise.all([
        'branch.' + local + '.remote', 'branch.' + local + '.merge', 'branch.' + local + '.pushRemote', 'remote.pushDefault',
    ].map(path => getConfig({...config, path}))) : [];
    const upstream = upstreamRemote && merge?.startsWith('refs/heads/') ? {remote: upstreamRemote, branch: merge.slice(11)} : null;
    const names = remotes.map(item => item.name);
    // 只有未指定上游时才选择默认仓库。已失效或指向本地的上游不能静默改用 origin。
    const remote = selectedRemote || upstreamRemote || (names.includes('origin') ? 'origin' : names[0] || '');
    branch ||= remote === upstream?.remote ? upstream.branch : local;
    const pushRemote = selectedRemote || branchPush || defaultPush || remote;
    const pushBranch = pushRemote === remote ? branch : local;
    const destination = remotes.find(item => item.name === pushRemote);
    const pushIssue = destination ? destination.pushIssue : 'invalidRemote';
    const pushUrl = pushIssue ? '' : destination.pushurl || destination.url;
    const prefix = 'refs/remotes/' + remote;
    const branches = names.includes(remote) && validRefName(remote) ? (await listRefs({...options, filepath: 'refs/remotes'}))
        .filter(name => name.startsWith(remote + '/') && name !== remote + '/HEAD' && validRefName(name))
        .map(name => name.slice(remote.length + 1)) : [];
    const trackingRef = branches.includes(branch) ? prefix + '/' + branch : '';
    const status = {head, configVersion, upstream, remotes, selectedRemote, remote, branch, branches, trackingRef,
        pushRemote, pushBranch, pushUrl, pushIssue, ahead: null, behind: null, unpushed: []};
    if (!head.oid || !trackingRef) return status;
    try {
        const oid = await resolveRef({...options, ref: trackingRef});
        return {...status, ...await compareBranches(options, disk, head.oid, oid, signal)};
    } catch {
        signal?.throwIfAborted();
        // 跟踪引用所指的对象可能尚未下载，此时仍需保留远程列表和抓取入口。
        return {...status, comparisonFailed: true};
    }
}

async function createBranch(options, disk, name, oid) {
    checkBranch(name);
    const head = await repositoryHead(options, disk);
    const issue = await writeRestriction(options, disk, {head});
    if (issue) throw gitWriteError(issue);
    oid ??= head.oid;
    if (!/^[\da-f]{40}$/.test(oid)) throw gitWriteError('invalidBranch');
    await readCommit({...options, oid});
    const ref = 'refs/heads/' + name;
    const path = '.git/' + ref;
    await disk.checkAccess('.git', {writable: true, request: true});
    return withGitLocks(disk, [path], async verify => {
        const existing = await listRefs({...options, filepath: 'refs/heads'});
        if (existing.includes(name) || head.ref === ref || await optionalStat(disk, path)) throw gitWriteError('branchExists');
        if (existing.some(other => name.startsWith(other + '/') || other.startsWith(name + '/'))) throw gitWriteError('pathConflict');
        await verify();
        await writeGitFile(disk, path, oid + '\n', null);
        return oid;
    });
}

// 仅接受精确匹配的本地分支。松散引用优先于 packed-refs，不能跟随符号引用跳到其他分支。
async function localBranchOid(disk, ref) {
    const path = '.git/' + ref;
    const entry = await optionalStat(disk, path);
    let oid;
    if (entry?.kind === 'file') {
        oid = (await disk.readText(path)).trim();
    } else if (!entry && await optionalStat(disk, '.git/packed-refs')) {
        const packed = await disk.readText('.git/packed-refs');
        oid = packed.split(/\r?\n/).find(line => line.slice(40) === ' ' + ref)?.slice(0, 40);
    }
    if (oid === undefined) throw gitWriteError('missingLocalBranch');
    if (!/^[\da-f]{40}$/.test(oid)) throw gitWriteError('repoReadOnly');
    return oid;
}

async function checkOtherWorktrees(disk, ref, signal) {
    const directory = '.git/worktrees';
    if (!await optionalStat(disk, directory)) return;
    const worktrees = await disk.list(directory, {withMetadata: false, signal});
    if (worktrees.length >= disk.policy.maxListEntries) throw gitWriteError('repoReadOnly');
    for (const {path, name, kind} of worktrees) {
        if (kind !== 'directory' || path !== directory + '/' + name) throw gitWriteError('repoReadOnly');
        const head = (await disk.readText(path + '/HEAD', {signal})).trim();
        if (head === 'ref: ' + ref) throw gitWriteError('branchInUse');
        if (head.startsWith('ref: refs/heads/') && validRefName(head.slice(5))) continue;
        if (!/^[\da-f]{40}$/.test(head)) throw gitWriteError('repoReadOnly');
        // 变基或二分查找期间 HEAD 可能暂时分离，原分支仍由该工作树占用。
        for (const marker of ['rebase-merge/head-name', 'rebase-apply/head-name', 'BISECT_START']) {
            const file = path + '/' + marker;
            if (!await optionalStat(disk, file)) continue;
            const branch = (await disk.readText(file, {signal})).trim();
            if (branch === ref || branch === ref.slice(11)) throw gitWriteError('branchInUse');
        }
    }
}

// FileSystemFileHandle 返回的 File 在原文件更新后可能失效，回滚前必须已读出原始字节。
async function planWrite(disk, path, data) {
    const entry = await optionalStat(disk, path);
    if (entry && entry.kind !== 'file') throw Object.assign(gitWriteError('pathConflict'), {path});
    const previous = entry ? new Uint8Array(await (await disk.readBlob(path)).arrayBuffer()) : null;
    if (previous) disk.policy.assertMemoryWrite(path, previous.length);
    if (data != null) disk.policy.assertMemoryWrite(path, data.size ?? data.byteLength ?? data.length);
    return {path, data, previous, expectedVersion: entry?.version ?? null};
}

async function applyWrites(disk, writes, beforeWrite) {
    const applied = [];
    const created = [];
    try {
        for (const write of writes) {
            const {path, data, expectedVersion} = write;
            await ensureGitDirectory(disk, getParentFilePath(path), created);
            await beforeWrite?.(write);
            let version = null;
            if (data == null) await disk.remove(path, {kind: 'file', expectedVersion});
            else version = (await writeGitFile(disk, path, data, expectedVersion)).version;
            applied.push({path, previous: write.previous, version});
        }
    } catch (cause) {
        const failed = [];
        const pending = writes[applied.length];
        if (cause.writeCommitted && pending?.path === cause.path && pending?.data != null) {
            // 浏览器已关闭写入流却没取到版本。只在同一份文件快照与本次写入完全一致时回滚。
            const {path, data, previous} = pending;
            try {
                const {blob, version} = await disk.openRead(path);
                const expected = new Blob([data]);
                disk.policy.assertMemoryRead(path, expected.size);
                if (version == null || blob?.size !== expected.size ||
                    !Buffer.from(await blob.arrayBuffer()).equals(Buffer.from(await expected.arrayBuffer()))) {
                    failed.push(path);
                } else {
                    applied.push({path, previous, version});
                }
            } catch {
                failed.push(path);
            }
        }
        // 仅恢复本次写入的版本，避免回滚时覆盖第三方刚保存的内容。
        for (const {path, previous, version} of applied.reverse()) {
            try {
                if (previous) await writeGitFile(disk, path, previous, version);
                else await disk.remove(path, {kind: 'file', expectedVersion: version});
            } catch {
                failed.push(path);
            }
        }
        for (const path of created.reverse()) {
            try {
                await disk.remove(path, {kind: 'directory', recursive: false});
            } catch {
                failed.push(path);
            }
        }
        if (failed.length) throw Object.assign(gitWriteError('rollbackFailed'), {cause, path: failed.join(', ')});
        throw cause;
    }
}

async function savePack(disk, path, data) {
    const checksum = Buffer.from(await crypto.subtle.digest('SHA-1', data.subarray(0, -20)));
    if (!checksum.equals(data.subarray(-20)) || (path.endsWith('.pack') && !path.endsWith(checksum.toString('hex') + '.pack'))) {
        throw gitWriteError('stateChanged');
    }
    await ensureGitDirectory(disk, getParentFilePath(path));
    if (!await optionalStat(disk, path)) await writeGitFile(disk, path, data, null);
}

// isomorphic-git 在下载完成前就写跟踪引用。先收集引用，包及索引全部写入、对象可读后再发布。
async function transfer(options, disk, args, pushState) {
    const {remote, branch, http, onAuth, onAuthFailure, onAuthSuccess, onProgress, signal} = args;
    const phase = pushState ? 'push' : 'fetch';
    signal?.throwIfAborted();
    const snapshot = await configSnapshot(options, disk);
    if (args.configVersion !== undefined && args.configVersion !== snapshot.version) throw gitWriteError('stateChanged');
    const config = snapshot.remotes.find(item => item.name === remote);
    if (!config || !validRefName(remote) || remote.includes('"')) throw gitWriteError('invalidRemote');
    if (pushState && config.pushIssue) throw gitWriteError(config.pushIssue);
    const sourceUrl = (pushState && config.pushurl) || config.url;
    if (args.sourceUrl !== undefined && args.sourceUrl !== sourceUrl) throw gitWriteError('stateChanged');
    const url = gitHttpsUrl(sourceUrl);
    if (!url) throw gitWriteError('invalidRemote');
    if (args.url && args.url !== url) throw gitWriteError('stateChanged');
    const head = await repositoryHead(options, disk, signal);
    const issue = await writeRestriction(options, disk, {head});
    if (issue) throw gitWriteError(issue);
    if (pushState) {
        checkBranch(branch);
        if (!head.oid || !head.ref.startsWith('refs/heads/') || head.ref !== pushState.head.ref || head.oid !== pushState.head.oid) {
            throw gitWriteError('stateChanged');
        }
    }
    await disk.checkAccess('.git', {writable: true, request: true});
    const fs = options.fs.promises;
    const prefix = 'refs/remotes/' + remote + '/';
    const refs = new Map();
    // 本次传输只接受选定 remote 的分支映射，不允许仓库配置额外指定代理、凭据或写入本地分支。
    const configText = '[remote "' + remote + '"]\n\tfetch = +refs/heads/*:' + prefix + '*\n';
    const network = {...options, http, url, remote, corsProxy: '', onAuth, onAuthFailure, onAuthSuccess, signal, cache: {},
        onProgress: ({phase: gitPhase, loaded, total}) => onProgress?.({phase, gitPhase, done: loaded, total}),
        fs: {promises: {...fs,
            readFile: async (path, opts) => gitPath(path) === '.git/config' ? configText : fs.readFile(path, opts),
            mkdir: async () => {},
            unlink: async path => {
                if (gitPath(path) !== '.git/shallow' || await optionalStat(disk, '.git/shallow')) throw gitWriteError('repoReadOnly');
            },
            writeFile: async (path, data) => {
                const name = gitPath(path);
                if (/^\.git\/objects\/pack\/pack-[\da-f]{40}\.(pack|idx)$/.test(name)) return savePack(disk, name, data);
                if (name === '.git/shallow' && data === await disk.readText(name)) return;
                const ref = name.slice(5);
                if (!ref.startsWith(prefix) || !validRefName(ref)) throw gitWriteError('invalidBranch');
                const value = data.trim();
                if (!/^[\da-f]{40}$/.test(value) && !(ref === prefix + 'HEAD' && value.startsWith('ref: ' + prefix) && validRefName(value.slice(5)))) {
                    throw gitWriteError('invalidBranch');
                }
                refs.set(name, data);
            },
        }},
    };
    onProgress?.({phase, done: 0});
    let result;
    if (pushState) {
        try {
            result = await gitPush({...network, ref: head.ref, remoteRef: 'refs/heads/' + branch, force: false,
                onPrePush: ({localRef}) => {
                    if (localRef.oid !== head.oid) throw gitWriteError('stateChanged');
                    return true;
                }});
        } catch (error) {
            if (error.code === 'PushRejectedError') throw gitWriteError('nonFastForward');
            if (error.code === 'GitPushError') throw gitWriteError('pushRejected');
            throw error;
        }
    } else {
        try {
            result = await gitFetch({...network, remoteRef: branch ? 'refs/heads/' + branch : 'HEAD'});
        } catch (error) {
            if (branch && error.code === 'NotFoundError' && error.data.what === 'refs/heads/' + branch) throw gitWriteError('missingRemoteBranch');
            throw error;
        }
        signal?.throwIfAborted();
        options.cache = {};
        const tips = new Set([...refs.values()].map(value => value.trim()).filter(value => !value.startsWith('ref: ')));
        for (const oid of tips) await readCommit({...options, oid});
    }
    if (!refs.size) return result;
    try {
        await withGitLocks(disk, refs.keys(), async verify => {
            const writes = [];
            for (const [path, data] of refs) {
                const write = await planWrite(disk, path, data);
                if (!write.previous || Buffer.from(write.previous).toString() !== data) writes.push(write);
            }
            await verify();
            await applyWrites(disk, writes);
        });
    } catch (cause) {
        if (pushState) throw Object.assign(gitWriteError('pushTrackingFailed'), {cause, published: true, result});
        throw cause;
    }
    return result;
}

export async function openGitRepository(disk) {
    const entry = await disk.stat('.git');
    if (entry.kind !== 'directory') throw new FileNotDirectoryError('.git');
    // Upstream also references Buffer as a browser global when reading pack files.
    globalThis.Buffer ??= Buffer;
    const options = {fs: gitFileSystem(disk), dir: '/', gitdir: '/.git', cache: {}};
    let lastIndexEdit;
    async function readObject(oid, path = oid) {
        const {blob} = await readBlob({...options, oid});
        disk.policy.assertMemoryRead(path, blob.byteLength);
        return new Blob([blob]);
    }
    async function status({signal, onProgress} = {}) {
        onProgress?.({phase: 'checkGit'});
        const state = await readGitState(options, disk, signal);
        const [worktree, staged] = await Promise.all([
            listUnstaged(options, disk, readObject, state.index, {signal, onProgress}).then(result => {
                onProgress?.({phase: 'finishScan'});
                return result;
            }),
            listStaged(options, state.head, state.index, signal),
        ]);
        return {...state, ...worktree, staged};
    }
    // A single-path refresh is valid only for the exact index we published from
    // the displayed snapshot. External index/HEAD changes require a full status.
    async function refreshPath(path, previous, {signal} = {}) {
        const edit = lastIndexEdit;
        if (!edit || edit.path !== path || edit.from !== previous?.signature || /(^|\/)\.git(attributes|ignore)$/i.test(path)) return null;
        const state = await readGitState(options, disk, signal);
        if (state.writeIssue || state.signature !== edit.to || state.head.oid !== previous.head.oid || state.head.ref !== previous.head.ref) return null;
        const partial = await listUnstaged(options, disk, readObject, state.index, {onlyPath: path, signal});
        if (!partial || [...partial.changes, ...partial.unavailable].some(file => file.path !== path)) return null;

        const priorChange = previous.staged.find(row => row.path === path);
        const before = priorChange ? priorChange.before : indexObject(previous.index.get(path));
        const staged = stagedChange(path, before, state.index.get(path));
        function replace(rows, updated) {
            return rows.filter(row => row.path !== path).concat(updated).sort((a, b) => a.path.localeCompare(b.path));
        }
        return {...state, staged: replace(previous.staged, staged ? [staged] : []),
            changes: replace(previous.changes, partial.changes), unavailable: replace(previous.unavailable, partial.unavailable)};
    }
    async function withValidatedGitState(state, committing, onProgress, action, extraLocks = []) {
        if (state.writeIssue) throw gitWriteError(state.writeIssue);
        await disk.checkAccess('.git', {writable: true, request: true});
        async function validate(expectedSignature = state.signature) {
            const fresh = await readGitState(options, disk);
            if (fresh.writeIssue) throw gitWriteError(fresh.writeIssue);
            if (fresh.signature !== expectedSignature || fresh.head.ref !== state.head.ref || fresh.head.oid !== state.head.oid) {
                throw gitWriteError('stateChanged');
            }
            return fresh;
        }
        onProgress?.({phase: 'checkGit'});
        const target = committing ? '.git/' + (await validate()).head.ref : '.git/index';
        const locks = committing ? new Set(['.git/index', '.git/HEAD', target, ...extraLocks]) : ['.git/index'];
        return withGitLocks(disk, locks, async verifyOwnership => {
            const fresh = await validate();
            return action(fresh.index, target, async expectedSignature => {
                await validate(expectedSignature);
                await verifyOwnership();
            });
        });
    }
    async function mutate(state, committing, prepare, {path, onProgress}) {
        return withValidatedGitState(state, committing, onProgress, async (index, target, verify) => {
            const version = (await optionalStat(disk, target))?.version ?? null;
            const pendingIndex = committing ? null : {bytes: null};
            const fs = mutationFileSystem(options, disk, pendingIndex);
            const result = await prepare({...options, fs, cache: {}}, index);
            onProgress?.({phase: committing ? 'writeRef' : 'writeIndex'});
            await verify();
            const data = committing ? result + '\n' : pendingIndex.bytes;
            if (!data) throw gitWriteError('stateChanged');
            await writeGitFile(disk, target, data, version);
            lastIndexEdit = path ? {path, from: state.signature, to: Buffer.from(data.subarray(-INDEX_HASH_BYTES)).toString('hex')} : null;
            return result;
        });
    }
    async function stageIndexPath(write, index, path, eol, progress) {
        assertNoPathConflict(index, path);
        progress('readFile');
        const raw = new Uint8Array(await (await disk.readBlob(path)).arrayBuffer());
        progress('prepareFile');
        const bytes = await stageBytes(options, disk, readObject, index, path, raw, eol);
        const fs = write.fs.promises;
        const mode = index.get(path)?.mode ?? 0o100644;
        // 索引的文件大小来自磁盘，Git 对象则使用按属性处理后的字节。
        const stat = {mode, size: raw.length, ctimeMs: 0, mtimeMs: 0, dev: 0, ino: 0, uid: 0, gid: 0,
            isDirectory: () => false, isSymbolicLink: () => false};
        const oid = await updateIndex({...write, filepath: path, add: true, fs: {promises: {...fs,
            lstat: p => p === '/' + path ? stat : fs.lstat(p),
            readFile: (p, opts) => p === '/' + path ? bytes : fs.readFile(p, opts)}}});
        index.set(path, {path, oid, size: raw.length, mode});
        return oid;
    }
    async function setIndexPath(write, index, path, before, progress) {
        progress?.('prepareIndex');
        if (!before) {
            await updateIndex({...write, filepath: path, remove: true, force: true});
            index.delete(path);
            return;
        }
        assertNoPathConflict(index, path);
        const oid = await updateIndex({...write, filepath: path, oid: before.oid, mode: before.mode, add: true});
        index.set(path, before);
        return oid;
    }
    async function editIndex(paths, state, staging, {onProgress, eolByPath} = {}) {
        const selected = [...new Set(paths)];
        const rows = new Map((staging ? state.changes : state.staged).map(row => [row.path, row]));
        if (!selected.length || selected.some(path => !rows.has(path))) throw gitWriteError('stateChanged');
        // 文件和目录互相替换时，先移出新增路径，再放回 HEAD 中原有的路径。
        if (!staging) selected.sort((a, b) => Number(Boolean(rows.get(a).before)) - Number(Boolean(rows.get(b).before)));
        return mutate(state, false, async (write, index) => {
            let result;
            for (const [i, path] of selected.entries()) {
                const progress = phase => onProgress?.({phase, path, done: i, total: selected.length});
                try {
                    result = staging
                        ? await stageIndexPath(write, index, path, eolByPath?.get(path), progress)
                        : await setIndexPath(write, index, path, rows.get(path).before, progress);
                } catch (error) {
                    error.path ??= path;
                    throw error;
                }
            }
            return result;
        }, {path: selected.length === 1 ? selected[0] : undefined, onProgress});
    }
    async function changeDiskFile(path, state, removing, {expectedVersion, beforeWrite, onProgress} = {}) {
        const change = state.changes.find(row => row.path === path);
        if (expectedVersion == null || change?.change !== (removing ? 'untracked' : 'modified')) throw gitWriteError('stateChanged');
        return withValidatedGitState(state, false, onProgress, async (index, _, verify) => {
            assertNoPathConflict(index, path);
            const entry = index.get(path);
            const observed = await disk.stat(path);
            if (observed.kind !== 'file' || observed.version !== expectedVersion) throw gitWriteError('stateChanged');
            let blob;
            if (removing) {
                const ignoreCase = /^(true|on|yes|1)$/i.test(await getConfig({...options, path: 'core.ignorecase'}));
                if (entry || (ignoreCase && [...index.keys()].some(name => name.toLowerCase() === path.toLowerCase()))) throw gitWriteError('stateChanged');
            } else {
                if (!entry || entry.skip || entry.stage || entry.intentToAdd || ![0o100644, 0o100755].includes(entry.mode)) throw gitWriteError('stateChanged');
                onProgress?.({phase: 'readFile', path});
                blob = await checkoutBlob(options, disk, readObject, index, path);
            }
            await verify();
            if (removing) await verifyUntrackedPath(options, disk, path);
            else await checkNestedRepository(disk, path);
            beforeWrite?.(path);
            return removing ? disk.remove(path, {kind: 'file', expectedVersion}) : disk.writeBlob(path, blob, {expectedVersion});
        });
    }
    async function listFiles({ref = 'HEAD', baseRef} = {}) {
        // Both sides are Git trees. An absent entry here is authoritative.
        const trees = baseRef ? [TREE({ref: baseRef}), TREE({ref})] : [TREE({ref})];
        const rows = await walk({...options, trees, map: async (path, entries) => {
            const [a, b] = await Promise.all((baseRef ? entries : [null, entries[0]]).map(describe));
            if (a && b && a.oid === b.oid && a.mode === b.mode) return null;
            const before = a?.type === 'tree' ? null : a;
            const after = b?.type === 'tree' ? null : b;
            if (before || after) return {path, before, after};
        }});
        return rows || [];
    }
    function requireCleanWorktree(state) {
        if (state.writeIssue) throw gitWriteError(state.writeIssue);
        if (state.changes.length || state.staged.length || state.unavailable.length ||
            [...state.index.values()].some(entry => entry.skip || entry.intentToAdd)) throw gitWriteError('dirtyWorktree');
    }
    async function prepareCheckout(index, files, {signal, onProgress}) {
        const next = new Map(index);
        const pendingEntries = new Map(index);
        const writes = [];
        const pending = {};
        const write = {...options, cache: {}, fs: mutationFileSystem(options, disk, pending)};
        const [autoCrlf, caseSetting] = await Promise.all(['core.autocrlf', 'core.ignorecase'].map(path => getConfig({...options, path})));
        const ignoreCase = /^(true|on|yes|1)$/i.test(caseSetting);
        const attributes = worktreeAttributes(disk, index, readObject, ignoreCase, signal);
        const names = new Set(ignoreCase ? [...index.keys()].map(path => path.toLowerCase()) : index.keys());
        for (const {path, before, after} of files) {
            assertNoPathConflict(index, path);
            // 浏览器文件接口无法安全处理符号链接、子模块、可执行位或文件与目录互换。
            const oldMode = before?.mode ?? 0o100644;
            const newMode = after?.mode ?? 0o100644;
            if (oldMode !== newMode || ![0o100644, 0o100755].includes(newMode)) {
                throw Object.assign(gitWriteError('pathConflict'), {path});
            }
            const key = ignoreCase ? path.toLowerCase() : path;
            if (!before && names.has(key)) throw Object.assign(gitWriteError('pathConflict'), {path});
            names.add(key);
            if (after) next.set(path, after);
            else next.delete(path);
        }
        for (const {path, before, after} of files) {
            signal?.throwIfAborted();
            onProgress?.({phase: 'prepareIndex', path, done: writes.length, total: files.length});
            await checkNestedRepository(disk, path);
            const data = after ? await checkoutBlob(options, disk, readObject, next, path, true) : null;
            const change = await planWrite(disk, path, data);
            // 忽略列表中的文件也不能被新增路径覆盖。原文件在状态扫描后可能已被外部修改。
            if (!before && change.previous) throw Object.assign(gitWriteError('pathConflict'), {path});
            if (before && (!change.previous || await compareWorktreeBlob(change.previous, index.get(path), attributes, autoCrlf))) {
                throw Object.assign(gitWriteError('dirtyWorktree'), {path});
            }
            writes.push(change);
            await setIndexPath(write, pendingEntries, path, after);
        }
        if (writes.length) {
            if (!pending.bytes) throw gitWriteError('stateChanged');
            writes.push(await planWrite(disk, '.git/index', pending.bytes));
        }
        return writes;
    }
    async function pull(state, args) {
        const {branch} = args;
        checkBranch(branch);
        if (!state.head.ref.startsWith('refs/heads/')) throw gitWriteError('invalidBranch');
        requireCleanWorktree(state);
        const {fetchHead: oid} = await transfer(options, disk, args);
        if (!oid) throw gitWriteError('missingRemoteBranch');
        const current = state.head.oid;
        if (current === oid) return {oid: current, paths: [], deleted: []};
        if (current && !await isDescendent({...options, oid, ancestor: current})) {
            if (await isDescendent({...options, oid: current, ancestor: oid})) return {oid: current, paths: [], deleted: []};
            throw gitWriteError('nonFastForward');
        }
        return checkoutCommit(state, args, oid);
    }
    async function switchBranch(state, args) {
        const {branch, signal} = args;
        signal?.throwIfAborted();
        checkBranch(branch);
        if (!state.head.ref.startsWith('refs/heads/') || !state.head.oid) throw gitWriteError('invalidBranch');
        requireCleanWorktree(state);
        const ref = 'refs/heads/' + branch;
        const oid = await localBranchOid(disk, ref);
        if ((await readCommit({...options, oid})).oid !== oid) throw gitWriteError('repoReadOnly');
        return checkoutCommit(state, args, oid, ref);
    }
    async function checkoutCommit(state, args, oid, switchRef) {
        const {signal, onProgress, beforeCheckout, beforeWrite} = args;
        async function verifyDestination() {
            if (!switchRef) return;
            if (await localBranchOid(disk, switchRef) !== oid) throw gitWriteError('stateChanged');
            await checkOtherWorktrees(disk, switchRef, signal);
        }
        return withValidatedGitState(state, true, onProgress, async (index, currentRef, verify) => {
            await verifyDestination();
            requireCleanWorktree(await status({signal, onProgress}));
            if (switchRef === state.head.ref) return {oid, paths: [], deleted: []};
            // 快进移动当前分支，切换分支只修改 HEAD。即使两个分支指向同一提交也要更新 HEAD。
            const target = switchRef ? '.git/HEAD' : currentRef;
            const files = oid === state.head.oid ? [] : await listFiles({ref: oid, baseRef: state.head.oid});
            const paths = files.map(file => file.path);
            const deleted = files.filter(file => !file.after).map(file => file.path);
            const writes = await prepareCheckout(index, files, args);
            const newSignature = files.length ? Buffer.from(writes.at(-1).data.subarray(-INDEX_HASH_BYTES)).toString('hex') : state.signature;
            writes.push(await planWrite(disk, target, (switchRef ? 'ref: ' + switchRef : oid) + '\n'));
            await beforeCheckout?.(paths);
            await verify();
            await verifyDestination();
            let done = 0;
            await applyWrites(disk, writes, async ({path}) => {
                signal?.throwIfAborted();
                const phase = path === target ? 'writeRef' : path === '.git/index' ? 'writeIndex' : 'checkout';
                onProgress?.({phase, path, done, total: paths.length});
                if (phase === 'checkout') done++;
                if (phase === 'writeIndex') await verify();
                if (phase === 'writeRef') {
                    await verify(newSignature);
                    await verifyDestination();
                }
                beforeWrite?.();
            });
            lastIndexEdit = null;
            return {oid, paths, deleted};
        }, switchRef ? ['.git/' + switchRef] : []);
    }
    return {
        status, refreshPath, pull, switchBranch,
        remoteStatus: args => remoteStatus(options, disk, args),
        fetch: args => transfer(options, disk, {...args, branch: undefined}),
        push: (state, args) => transfer(options, disk, args, state),
        createBranch: (name, oid) => createBranch(options, disk, name, oid),
        async author() {
            const [name, email] = await Promise.all(['user.name', 'user.email'].map(path => getConfig({...options, path})));
            return {name: name || '', email: email || ''};
        },
        stage(path, state, {eol, onProgress} = {}) {
            return editIndex([path], state, true, {eolByPath: new Map([[path, eol]]), onProgress});
        },
        unstage: (path, state, options) => editIndex([path], state, false, options),
        stagePaths: (paths, state, options) => editIndex(paths, state, true, options),
        unstagePaths: (paths, state, options) => editIndex(paths, state, false, options),
        discardPath: (path, state, options) => changeDiskFile(path, state, false, options),
        deleteUntrackedPath: (path, state, options) => changeDiskFile(path, state, true, options),
        async commitStaged(state, message, author, {onProgress} = {}) {
            if (!state.staged.length || !message.trim()) throw gitWriteError('nothingToCommit');
            const authorField = ['name', 'email'].find(field => {
                const value = author?.[field];
                return typeof value !== 'string' || !value.trim() || /[<>\r\n\0]/.test(value);
            });
            if (authorField) throw Object.assign(gitWriteError('invalidAuthor'), {authorField});
            if (/^(true|on|yes|1)$/i.test(await getConfig({...options, path: 'commit.gpgsign'}))) throw gitWriteError('signingRequired');
            return mutate(state, true, write => {
                onProgress?.({phase: 'prepareCommit'});
                return commit({...write, author, committer: author, message: message.trim(), noUpdateBranch: true, disallowEmpty: true});
            }, {onProgress});
        },
        async listBranches() {
            const [head, locals, remotes] = await Promise.all([
                currentBranch({...options, fullname: true}),
                listRefs({...options, filepath: 'refs/heads'}),
                listRefs({...options, filepath: 'refs/remotes'}),
            ]);
            const branches = locals.map(name => ({name, ref: 'refs/heads/' + name}));
            if (head && !branches.some(branch => branch.ref === head)) {
                branches.push({ref: head, name: head.replace(/^refs\/heads\//, '')});
            }
            const current = head || 'HEAD';
            if (!head) branches.push({ref: 'HEAD', name: 'HEAD'});
            branches.sort((a, b) => Number(b.ref === current) - Number(a.ref === current) || a.name.localeCompare(b.name));
            branches.push(...remotes.filter(name => !name.endsWith('/HEAD')).map(name => ({name, ref: 'refs/remotes/' + name, remote: true})));
            return {current, branches};
        },
        async listUnstaged({signal} = {}) {
            const {index} = await worktreeIndex(options, disk, signal);
            return {index, ...await listUnstaged(options, disk, readObject, index, {signal})};
        },
        listCommits({ref = 'HEAD', depth} = {}) {
            return log({...options, ref, depth});
        },
        listFiles,
        readBlob: readObject,
    };
}
