// 在沙箱来源的空白页中清理原生存储，不加载项目脚本。
function storagePage() {
    addEventListener('message', async event => {
        if (event.source !== parent || !event.ports[0]) return;
        const port = event.ports[0];
        try {
            localStorage.clear();
            sessionStorage.clear();
            const databases = await indexedDB.databases();
            await Promise.all(databases.map(({name}) => new Promise((resolve, reject) => {
                const request = indexedDB.deleteDatabase(name);
                request.onerror = () => reject(request.error);
                request.onsuccess = () => resolve();
            })));
            port.postMessage({ok: true});
        } catch (error) {
            port.postMessage({error: error.message});
        }
    }, {once: true});
}

export async function disposeSandbox(sandbox) {
    // 立即撤销工作区读取权限，退出期间只响应清理页请求。
    sandbox.read = null;
    const frame = document.createElement('iframe');
    const {port1, port2} = new MessageChannel();
    let timer;
    try {
        const path = crypto.randomUUID() + '.html';
        const url = new URL(path, sandbox.root);
        if (url.origin === location.origin) throw new Error('Invalid sandbox origin');
        sandbox.read = file => file === path ? {
            content: `<!doctype html><script>(${storagePage.toString()})()</script>`,
            mimeType: 'text/html',
        } : null;
        frame.hidden = true;
        frame.sandbox = 'allow-scripts allow-same-origin';
        frame.referrerPolicy = 'no-referrer';
        frame.src = url.href;
        await new Promise((resolve, reject) => {
            // 其他窗口占用数据库时也要有界退出，避免代理和隐藏页面一直存活。
            timer = setTimeout(() => reject(new Error('Preview storage cleanup timed out')), 5000);
            port1.onmessage = ({data}) => data?.ok ? resolve() : reject(new Error(data?.error));
            frame.onload = () => frame.contentWindow.postMessage(null, url.origin, [port2]);
            document.body.append(frame);
        });
    } catch (error) {
        console.warn('Could not clear preview storage', error);
    } finally {
        clearTimeout(timer);
        port1.close();
        port2.close();
        frame.remove();
        sandbox.destroy();
    }
}
