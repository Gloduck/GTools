// 独立窗口、Worker 和页面子资源均通过浏览器上下文拦截，沿用编辑器内原会话的文件端口。
export async function mockSandbox(page) {
    const context = page.context();
    // Chromium 分进程时可能漏掉带 hash 的代理请求，使用同站异源的测试地址，无需另起服务。
    await context.route(url => url.pathname.endsWith('/src/shared/preview/sandbox.js'), async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace('https://unpkg.com/playground-elements@', 'http://127.0.0.1:22081/playground-elements@');
        await route.fulfill({response, body});
    });
    await context.route(url => url.port === '22081' || url.hostname.endsWith('.codesandbox.io') ||
        (url.hostname === 'unpkg.com' && url.pathname.startsWith('/playground-elements@')), async route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/playground-service-worker-proxy.html') || url.pathname === '/__csb_relay/') {
            return route.fulfill({contentType: 'text/html', body: `<script>(${relay})()</script>`});
        }
        const match = url.pathname.match(/\/playground-projects\/([^/]+)\/(.*)$/);
        const frame = page.frames().find(frame => frame.url().startsWith(url.origin + '/') &&
            (match ? frame.url().endsWith('#playground-session-id=' + match[1]) : frame.url().endsWith('/__csb_relay/')));
        if (!frame) return route.abort();
        try {
            const response = await frame.evaluate(async path => {
                const file = await read(path);
                return {
                    body: new Uint8Array(await file.arrayBuffer()).toBase64(),
                    status: file.status, contentType: file.headers.get('Content-Type'),
                };
            }, match ? match[2] : url.href);
            await route.fulfill({...response, body: Buffer.from(response.body, 'base64')});
        } catch (error) {
            if (!frame.isDetached() && !page.isClosed()) throw error;
            await route.abort();
        }
    });
}

// 只替代远端代理与 SW，跨域 iframe、端口转移和二进制数据仍由浏览器处理。
export function relay() {
    const $channel = '$CSB_RELAY';
    function request(port, message) {
        const id = crypto.randomUUID();
        return new Promise(resolve => {
            function receive({data}) {
                if (data.id !== id) return;
                port.removeEventListener('message', receive);
                resolve(data);
            }
            port.addEventListener('message', receive);
            port.start();
            port.postMessage({...message, id});
        });
    }
    window.onmessage = ({data, ports}) => {
        if (data.$channel === $channel && data.$type === 'preview/init') {
            const [port] = ports;
            window.read = async path => {
                const url = new URL(path, location.origin).href;
                const reply = await request(port, {$channel, $type: 'preview/request', method: 'GET', url});
                if (reply.$channel !== $channel || reply.$type !== 'preview/response') throw new Error('Invalid reply');
                return new Response(reply.body, {headers: reply.headers, status: reply.status});
            };
            port.postMessage({$channel, $type: 'preview/ready'});
        } else if (data.type === 1) {
            window.restartWorker = () => {
                delete window.read;
                window.onmessage({data});
            };
            const {port1, port2} = new MessageChannel();
            data.port.postMessage({type: 3, port: port2}, [port2]);
            port1.onmessage = ({data: call}) => {
                if (call.type !== 'APPLY' || call.path[0] !== 'setFileAPI') return;
                const [api, session] = call.argumentList;
                const expected = new URLSearchParams(location.hash.slice(1)).get('playground-session-id');
                if (session.value !== expected || api.name !== 'proxy') throw new Error('Invalid session');
                window.read = async path => {
                    const reply = await request(api.value, {
                        type: 'APPLY', path: ['getFile'], argumentList: [{type: 'RAW', value: path}],
                    });
                    const file = reply.value;
                    return file.status ? new Response(file.body, {status: file.status})
                        : new Response(file.content, {headers: {'Content-Type': file.contentType}});
                };
                port1.postMessage({id: call.id, type: 'RAW'});
            };
            port1.postMessage({type: 4, version: location.pathname.includes('/old/') ? 'old' : '09cd6a4e'});
        }
    };
}
