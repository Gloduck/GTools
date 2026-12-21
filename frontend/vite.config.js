import { defineConfig } from 'vite';
import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vue from '@vitejs/plugin-vue';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { fileURLToPath, URL } from 'node:url';

const extensionDirectory = new URL('../plugins/browser-extension/', import.meta.url);
const extensionArchive = 'browser-extension.zip';

// 按 Chrome 的规则从扩展公钥生成 ID，解压安装与 CRX 使用同一连接地址。
function extensionId() {
  const {key} = JSON.parse(readFileSync(new URL('manifest.json', extensionDirectory)));
  const hex = createHash('sha256').update(key, 'base64').digest('hex').slice(0, 32);
  return hex.replace(/./g, digit => 'abcdefghijklmnop'[parseInt(digit, 16)]);
}

function extensionZip() {
  const files = ['manifest.json', 'popup.html', 'popup.js', 'bridge.js', 'worker.js',
    '_locales/en/messages.json', '_locales/zh_CN/messages.json', '_locales/zh_TW/messages.json'];
  return zipSync(Object.fromEntries(files.map(name => [name, readFileSync(new URL(name, extensionDirectory))])));
}

export default defineConfig(() => {
  const backendProxyTarget = process.env.VITE_BACKEND_PROXY_TARGET;

  return {
    base: process.env.VITE_BASE_PATH || '/',
    define: {__GTOOLS_BROWSER_EXTENSION_ID__: JSON.stringify(extensionId())},
    optimizeDeps: { include: ['isomorphic-git', 'picomatch/posix.js'] },
    plugins: [
      vue(),
      {
        name: 'browser-extension-zip',
        generateBundle() {
          this.emitFile({type: 'asset', fileName: extensionArchive, source: extensionZip()});
        },
        configureServer(server) {
          server.middlewares.use(server.config.base + extensionArchive, (_, response) => {
            response.setHeader('Content-Type', 'application/zip');
            response.end(extensionZip());
          });
        },
      },
      {
        // 目标 WebView 没有编辑器的模块环境，单独生成可执行脚本，首次检查网页时再加载。
        name: 'browser-page-script',
        resolveId(id) {
          if (id === 'virtual:browser-page') return '\0' + id;
        },
        async load(id) {
          if (id !== '\0virtual:browser-page') return;
          const entry = fileURLToPath(new URL('./src/shared/browser/page.js', import.meta.url));
          this.addWatchFile(entry);
          const result = await build({
            entryPoints: [entry], bundle: true, format: 'iife', write: false, minify: true, target: 'chrome91',
          });
          return 'export default ' + JSON.stringify(result.outputFiles[0].text);
        },
      },
      viteStaticCopy({
        targets: [
          {
            src: 'node_modules/monaco-editor/min/vs',
            dest: 'vendor/monaco/0.55.1'
          },
          {
            src: 'node_modules/vditor/dist',
            dest: 'vendor/vditor/3.11.2'
          }
        ]
      })
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        // Use the upstream browser build with its bundled Git dependencies.
        'isomorphic-git': fileURLToPath(new URL('./node_modules/isomorphic-git/index.umd.min.js', import.meta.url)),
        vue: 'vue/dist/vue.esm-bundler.js'
      }
    },
    server: backendProxyTarget ? {
      proxy: {
        '/api': {
          target: backendProxyTarget,
          changeOrigin: true,
          ws: true,
          secure: false
        }
      }
    } : undefined
  };
});
