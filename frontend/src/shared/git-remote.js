import { RequestProxy } from './request-proxy.js';

function isHttpRemote(url) {
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
}

// 仅为网络请求转换常见 SSH 地址，不修改仓库配置。
export function gitHttpUrl(raw) {
    let value = (raw || '').trim();
    if (!value || /[\\?#\s]/.test(value)) return '';
    if (!value.includes('://')) {
        const scp = /^(?:[^@/:]+@)?([^@/:]+):(.+)$/.exec(value);
        if (!scp || scp[1].length === 1) return '';
        value = 'ssh://' + scp[1] + '/' + scp[2];
    }
    try {
        const url = new URL(value);
        if (url.pathname === '/') return '';
        if (url.protocol === 'ssh:' && !url.password && (!url.port || url.port === '22')) {
            return new URL('https://' + url.hostname + url.pathname).href.replace(/\/+$/, '');
        }
        if (!isHttpRemote(url)) return '';
        return url.href.replace(/\/+$/, '');
    } catch {
        return '';
    }
}

export function gitCredentialHost(value, protocol = 'https:') {
    const host = value.trim().toLowerCase();
    if (!host || /[\\/?#@\s]/.test(host)) return '';
    try {
        return new URL(protocol + '//' + host).host;
    } catch {
        return '';
    }
}

export function createGitTransport({ url, backendUrl = '', credential, fetch, signal }) {
    const target = new URL(url);
    const proxy = new RequestProxy(backendUrl, { fetch });
    const invalid = () => Object.assign(new Error('Invalid Git remote'), { gitReason: 'invalidRemote' });
    if (!isHttpRemote(target)) throw invalid();
    const auth = credential?.host === target.host && credential.token
        ? { username: credential.username || 'git', password: credential.token } : null;

    async function request({ url: endpoint, method = 'GET', headers, body, signal: requestSignal }) {
        const destination = new URL(endpoint);
        // 防止仓库配置、重定向或站点 Cookie 将凭据带到其他主机。
        if (destination.origin !== target.origin || destination.username || destination.password) throw invalid();
        const chunks = [];
        if (body) {
            for await (const chunk of body) chunks.push(chunk);
        }
        const response = await proxy.fetch(endpoint, {
            method, headers, body: body ? new Blob(chunks) : undefined,
            signal: requestSignal ?? signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
        });
        return {
            url: endpoint, method, statusCode: response.status, statusMessage: response.statusText,
            headers: Object.fromEntries(response.headers),
            body: response.body?.[Symbol.asyncIterator] ? response.body : [new Uint8Array(await response.arrayBuffer())],
        };
    }
    return {
        url, http: { request }, corsProxy: '', signal,
        onAuth: () => auth || undefined,
        onAuthFailure: () => undefined,
    };
}
