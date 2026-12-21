// 用户在扩展弹窗中选定的编辑器主文档才会加载此脚本。
(() => {
    const key = 'gtools-browser';
    if (globalThis.gtoolsListening) return;
    globalThis.gtoolsListening = true;
    const listen = event => {
        const request = JSON.parse(event.detail);
        chrome.runtime.sendMessage(request).catch(error => ({error: error.message})).then(result => {
            window.dispatchEvent(new CustomEvent(key + '-reply', {
                detail: JSON.stringify({...result, id: request.id}),
            }));
        });
    };
    window.addEventListener(key + '-request', listen);
    function disconnect(message) {
        if (message !== 'disconnect' || !globalThis.gtoolsListening) return;
        chrome.runtime.onMessage.removeListener(disconnect);
        globalThis.gtoolsListening = false;
        window.removeEventListener(key + '-request', listen);
        window.dispatchEvent(new CustomEvent(key + '-disconnected'));
    }
    chrome.runtime.onMessage.addListener(disconnect);
})();
