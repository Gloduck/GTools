import { defineConfig } from 'vite';
import { build } from 'esbuild';
import vue from '@vitejs/plugin-vue';
import { viteStaticCopy } from 'vite-plugin-static-copy';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(() => {
  const backendProxyTarget = process.env.VITE_BACKEND_PROXY_TARGET;

  return {
    base: process.env.VITE_BASE_PATH || '/',
    optimizeDeps: { include: ['isomorphic-git', 'picomatch/posix.js'] },
    plugins: [
      vue(),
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
