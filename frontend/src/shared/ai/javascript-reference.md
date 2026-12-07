# run_javascript runtime reference

## Programs and modules

Supply either inline `code` or a workspace `entry_file`. For generated async code, call the entry function and export its result. Use `module.exports = main()` in CommonJS and `export default await main()` in ESM. UMD returns `module.exports` or its detected global export. Global scripts expose results on `globalThis`.

Use string literals for `require()`, static imports and ESM dynamic imports. If a package reports `UNSUPPORTED_ESM_CYCLE` and provides a CommonJS export, retry it with `commonjs` and `require()`. Propagate unrecoverable errors or set a nonzero exit code via `process.exitCode` or `process.exit(code)`.

Use relative paths and bare package names in workspace source. Declare missing registry packages with pinned versions. Reserve `npm:` and URL imports for inline code unless the user requests them in workspace files. Choose browser-compatible packages. A versioned single-file build is sufficient for small tasks.

### Dependency examples

**1. Workspace relative modules**

CommonJS
```js
const helper = require("./helper.js"); const config = require("./config.json"); module.exports = helper(config);
```
ESM
```js
import helper from "./helper.js"; import config from "./config.json"; export default helper(config);
```
Relative paths resolve from the importing module. For inline code, they resolve from resolve_from.

**2. Packages already present in workspace node_modules**

CommonJS
```js
const lodash = require("lodash"); module.exports = lodash.chunk(input.values, 2);
```
ESM
```js
import lodash from "lodash"; export default lodash.chunk(input.values, 2);
```
The runtime searches parent directories for workspace `node_modules`. Declare only missing packages in `dependencies`.

**3. Download a missing npm Registry package by using a bare import in source and passing a pinned package root through dependencies**

CommonJS arguments
```json
{"reason":"Check whether jpeg-js exports an encoder","format":"commonjs","code":"const jpeg = require(\"jpeg-js\"); module.exports = typeof jpeg.encode;","dependencies":["jpeg-js@0.4.4"]}
```
ESM arguments
```json
{"reason":"Check whether jpeg-js exports an encoder","format":"module","code":"import jpeg from \"jpeg-js\"; export default typeof jpeg.encode;","dependencies":["jpeg-js@0.4.4"]}
```
Scoped subpath arguments
```json
{"reason":"Inspect the package subpath export","format":"module","code":"import value from \"@scope/package/subpath\"; export default value;","dependencies":["@scope/package@1.2.3"]}
```
`dependencies` accepts package roots. Put subpaths in the source import.

**4. Inline code may use an npm: specifier directly**

CommonJS
```js
const jpeg = require("npm:jpeg-js@0.4.4"); module.exports = typeof jpeg.encode;
```
ESM
```js
import jpeg from "npm:jpeg-js@0.4.4"; export default typeof jpeg.encode;
```
Scoped subpath
```js
const feature = require("npm:@scope/package@1.2.3/subpath");
```

**5. CommonJS loading a pinned cdnjs single-file build**

```js
const dayjs = require("https://cdnjs.cloudflare.com/ajax/libs/dayjs/1.11.13/dayjs.min.js"); module.exports = dayjs("2026-07-26").format("YYYY/MM/DD");
```
cdnjs commonly serves UMD or global browser builds whose exports the runtime attempts to detect. Use a concrete versioned file URL, not latest.

**6. ESM loading a pinned jsDelivr npm file**

```js
import { nanoid } from "https://cdn.jsdelivr.net/npm/nanoid@5.1.5/index.browser.js"; export default nanoid(12);
```
Prefer an entry explicitly intended for ESM or browsers.

**7. ESM loading esm.sh**

```js
import dayjs from "https://esm.sh/dayjs@1.11.13"; export default dayjs("2026-07-26").format("YYYY/MM/DD");
```

**8. HTTP modules**

CommonJS
```js
const library = require("https://example.com/library/index.js"); module.exports = library.run(input);
```
ESM
```js
import library from "https://example.com/library/index.mjs"; export default await library.run(input);
```
A remote module's relative dependencies resolve recursively against that module's URL.

**9. ESM string-literal dynamic import**

```js
const module = await import("https://cdn.jsdelivr.net/npm/nanoid@5.1.5/index.browser.js"); export default module.nanoid(12);
```
Dynamic imports require ESM and a string literal.

## Workspace files

Module-relative paths resolve from the importing module. Inline imports use `resolve_from`. Relative filesystem paths use `cwd`. The workspace root is `/`. The entry file and imported workspace modules include unsaved editor changes.

Imports load JS and JSON modules automatically. Declare data files read via `node:fs` in `input_files`. Unlisted data files are absent from the virtual filesystem. After a successful run, changed files declared in `output_files` or under `output_directories` are staged in the editor. The user saves them to disk. Other temporary files are discarded. Deletions and empty directories cannot be exported.

- `node:fs` supports `promises`, `readFileSync`, `writeFileSync`, `statSync`, `existsSync`, `readdirSync`, `readFile`, `writeFile`, `createWriteStream` and recursive `mkdirSync`. Writes create missing parents.
- `node:fs/promises` supports `access`, `readFile`, `writeFile`, `stat`, `readdir`, `mkdir`, `unlink` and `rm` inside the virtual filesystem.
- File descriptors, rename, permission changes, watchers and `createReadStream` are unsupported.

## Node.js compatibility

The following built-ins also accept the `node:` prefix.

- Core and data modules include `assert`, `assert/strict`, `buffer`, `cluster`, `events`, `path`, `path/posix`, `process`, `punycode`, `querystring`, `string_decoder`, `tty`, `url`, `util` and `util/types`.
- Files, network and streams include `fs`, `fs/promises`, `http`, `https`, `stream`, `stream/promises`, `stream/web`, `timers`, `timers/promises` and `zlib`.
- `process` supports `argv`, `env`, `cwd()`, `exit()`, `exitCode` and `nextTick()`. `cluster` offers single-process primary metadata and events. `tty.isatty()` returns false.
- Both HTTP modules support minimal `get` and `request`. `http` also exposes `METHODS`, `STATUS_CODES` and header validation. Prefer `fetch`. Agents, sockets, connection pools and response `setEncoding`/`resume` are unsupported.
- `zlib` supports buffered deflate/inflate, raw deflate/inflate, gzip/gunzip and unzip. Brotli and full native streaming semantics are unsupported.

`node:crypto` supports `webcrypto`, `subtle`, `getRandomValues`, `randomBytes`, `randomFill`, `randomFillSync`, `randomInt`, `randomUUID`, `createHash`, `createHmac`, `timingSafeEqual`, PBKDF2, HKDF, scrypt, `createCipheriv`, `createDecipheriv` and `createECDH`.

- Hashes include md5, sha1, sha224, sha256, sha384, sha512, sha512-224, sha512-256, sha3-224/256/384/512, shake128, shake256, ripemd160, blake2b512 and blake2s256. Reserve MD5 and SHA-1 for compatibility.
- Ciphers include AES-128/192/256 in CBC, CTR, CFB, ECB and GCM modes, and ChaCha20-Poly1305. `update()` buffers input and `final()` returns the result. Authenticated ciphers require 16-byte tags. AES-GCM IVs must be at least 8 bytes.
- ECDH supports prime256v1, secp256k1, secp384r1 and secp521r1. Scrypt `maxmem` is capped at 64 MiB. Symmetric CryptoKey/KeyObject inputs, RSA/DSA signing and PEM/KeyObject/certificate APIs are unsupported.

Unsupported runtimes and module features include `child_process`, `os`, `worker_threads`, `net`, `tls`, `dns`, native extensions, cluster worker creation and IPC, CommonJS dynamic import, variable module specifiers and cyclic ESM dependencies.

## Network and limits

`fetch`, `XMLHttpRequest`, `node:http` and `node:https` share execution request and download budgets. With the backend enabled, requests use RequestProxy. Browser-direct requests are subject to browser security policy and network availability. Set target-derived Origin or Referer headers only when the user explicitly requests them.

The `limits` object accompanying this guide reports the current budgets.

| Field | Applies to |
|---|---|
| `preparation_requests`, `execution_requests` | Separate request counts during dependency preparation and script execution. |
| `read_bytes` | Each input or response, the entire prepared filesystem, and each phase's cumulative downloads. Preparation and execution have separate download budgets. |
| `write_bytes` | Each output file and the sum of all extracted outputs. |
| `log_entries` | Console entries returned. |
| `result_collection_entries`, `result_depth` | Each returned collection and the nesting depth of structured results. |

For a long HTTP request, set both `request_timeout_ms` and `timeout_ms`. On success the tool returns the result, logs and staged files. On failure inspect `ok` and the structured error.
