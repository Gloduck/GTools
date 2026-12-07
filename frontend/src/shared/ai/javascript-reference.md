Run a complete program in an isolated browser Worker with a subset of Node.js. Supply `code` or `entry_file`. For generated programs set `format` explicitly and export the result with `module.exports = main()` (CommonJS) or `export default await main()` (ESM). UMD returns `module.exports` or its detected global export. Global scripts expose results on `globalThis`.

Throw unrecoverable errors or set a nonzero exit code. Check `ok` before using the result, logs or staged files. ESM exports appear by name in `result`, including `result.default`. String values carry `text` and `truncated`.

**Modules and dependencies**

- Use string literals for `require()` and imports. Local modules such as `require("./helper.js")` or `import config from "./config.json"` resolve from the importing module, or from `resolve_from` for inline code. Workspace modules include unsaved edits.
- Bare imports such as `require("lodash")` search ancestor `node_modules` directories. For a missing package, pass `"dependencies":["jpeg-js@0.4.4"]` and use `require("jpeg-js")` or `import jpeg from "jpeg-js"`. For `@scope/pkg/subpath`, declare the root `@scope/pkg@1.2.3`.
- Prefer relative or bare imports in workspace files. Inline code also accepts `require("npm:jpeg-js@0.4.4")`, `npm:@scope/pkg@1.2.3/subpath`, and HTTP(S) modules. Use `npm:` or URL imports in workspace files only when requested.
- Choose pinned browser builds such as `require("https://cdnjs.cloudflare.com/ajax/libs/dayjs/1.11.13/dayjs.min.js")`, `import { nanoid } from "https://cdn.jsdelivr.net/npm/nanoid@5.1.5/index.browser.js"`, or `await import("https://esm.sh/dayjs@1.11.13")`. Relative imports in remote modules resolve against their URL. Dynamic imports require ESM and a string literal. For `UNSUPPORTED_ESM_CYCLE`, use CommonJS and `require()` if the package offers a CommonJS export.

**Workspace files**

The virtual workspace root is `/`. Relative filesystem paths use `cwd`. JS and JSON imports load automatically. Declare ordinary data in `input_files` before reading it. On success, only changed files declared in `output_files` or under `output_directories` are staged for the user to save. Temporary files are discarded. Deletions and empty directories cannot be exported.

- `fs` supports `promises`, `readFileSync`, `writeFileSync`, `statSync`, `existsSync`, `readdirSync`, `readFile`, `writeFile`, `createWriteStream` and recursive `mkdirSync`. Writes create missing parents.
- `fs/promises` supports `access`, `readFile`, `writeFile`, `stat`, `readdir`, `mkdir`, `unlink` and `rm`. File descriptors, rename, permission changes, watchers and `createReadStream` are unsupported.

**Node.js and network support**

- Built-ins accept the `node:` prefix. Other core modules include `assert`, `assert/strict`, `buffer`, `events`, `path`, `path/posix`, `punycode`, `querystring`, `string_decoder`, `url`, `util`, `util/types`, `stream`, `stream/promises`, `stream/web`, `timers` and `timers/promises`.
- `process` provides `argv`, `env`, `cwd()`, `exit()`, `exitCode` and `nextTick()`. `cluster` exposes single-process primary metadata and events. `tty.isatty()` returns false. Native extensions, `child_process`, `os`, `worker_threads`, `net`, `tls`, `dns`, cluster workers and IPC are unsupported.
- `zlib` supports buffered deflate/inflate, raw variants, gzip/gunzip and unzip. Brotli and full native streaming semantics are unsupported.
- `crypto` provides Web Crypto (`webcrypto`, `subtle`, `getRandomValues`), `randomBytes`, `randomFill`, `randomFillSync`, `randomInt`, `randomUUID`, `createHash`, `createHmac`, `timingSafeEqual`, PBKDF2, HKDF, scrypt (64 MiB maximum `maxmem`), `createCipheriv`, `createDecipheriv` and `createECDH`.
- Hash names include sha224, sha256, sha384, sha512, sha512-224, sha512-256, sha3-224/256/384/512, shake128, shake256, ripemd160, blake2b512 and blake2s256. Use md5 and sha1 only for compatibility. AES-128/192/256 support CBC, CTR, CFB, ECB and GCM. ChaCha20-Poly1305 is also supported. `update()` buffers input until `final()`. AEAD requires tags of at least 16 bytes. ECDH supports prime256v1, secp256k1, secp384r1 and secp521r1. Symmetric CryptoKey/KeyObject inputs and RSA/DSA signing, PEM, KeyObject and certificate APIs are unsupported.
- Prefer `fetch` for HTTP. `XMLHttpRequest`, `http` and `https` share its execution request and download budgets. With the backend enabled requests use RequestProxy, otherwise browser network restrictions apply. Set target-derived Origin or Referer headers only when explicitly requested. For a long request, raise both `request_timeout_ms` and `timeout_ms`.
- `http` and `https` implement minimal `get` and `request`. `http` also exposes `METHODS`, `STATUS_CODES` and header validation. Agents, sockets, connection pools and response `setEncoding`/`resume` are unsupported.
