const string = {type: 'string'};
const number = {type: 'number'};
const ref = {type: 'string', description: 'Element reference from the latest snapshot of this document.'};
const tab = {tab_id: string};

// 声明和转发共用操作清单，避免将其他页面参数传给宿主。
export const cookieFields = {
    list: [],
    set: ['name', 'value', 'path', 'domain', 'secure', 'http_only', 'same_site', 'expires'],
    delete: ['name', 'path', 'domain'],
    clear: [],
};

function tool(name, description, properties, required = ['tab_id']) {
    return {type: 'function', name: 'browser_' + name, description,
        parameters: {type: 'object', properties, required}};
}

export const browserTools = [
    tool('tabs', 'List existing browser tabs, including pages opened by the user. Show or close a tab by tab_id. An empty list still allows browser_open.',
        {...tab, action: {type: 'string', enum: ['list', 'show', 'close']}}, ['action']),
    tool('open', 'Open a URL in a new background tab, even if no tabs are open. Use its tab_id for subsequent calls or browser_tabs with action show to bring it to the front.', {url: string}, ['url']),
    tool('navigate', 'Navigate an external tab. goto needs a URL. Take a new snapshot after navigation.',
        {...tab, action: {type: 'string', enum: ['goto', 'back', 'forward', 'reload', 'stop']}, url: string}, ['tab_id', 'action']),
    tool('cookies', 'Manage site preferences only. Never supply credentials or session tokens. List or clear only unpartitioned cookies matching the current URL and exact host. Clearing can sign the user out. Results contain metadata only. Set adds or updates a cookie and requires name and value (empty string allowed). Delete requires name. Use path and domain to disambiguate duplicate names.',
        {...tab, action: {type: 'string', enum: Object.keys(cookieFields)}, name: string, value: string,
            path: {type: 'string', description: 'Defaults to / for set.'},
            domain: {type: 'string', description: 'Omit for a host-only cookie on the current host.'},
            secure: {type: 'boolean', description: 'Defaults to true on HTTPS and false on HTTP.'},
            http_only: {type: 'boolean', description: 'Defaults to false for new cookies.'},
            same_site: {type: 'string', enum: ['Strict', 'Lax', 'None'], description: 'Defaults to Lax for new cookies.'},
            expires: {type: 'integer', description: 'Expiration time in Unix seconds.'}}, ['tab_id', 'action']),
    tool('snapshot', 'Read a compact accessibility tree with refs. Optionally focus on one ref or request changes since the previous whole-page snapshot.',
        {...tab, ref, depth: {type: 'integer', minimum: 1}, diff: {type: 'boolean'}}),
    tool('click', 'Tap a ref, or x and y in viewport CSS pixels.', {...tab, ref, x: number, y: number}),
    tool('fill', 'Replace text in an editable element.', {...tab, ref, text: string}, ['tab_id', 'ref', 'text']),
    tool('press', 'Send a key to the tab, optionally focusing a ref first.',
        {...tab, ref, key: {type: 'string', enum: ['Enter', 'Tab', 'Escape', 'Backspace', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']}},
        ['tab_id', 'key']),
    tool('scroll', 'Scroll the document or a ref by x/y CSS pixels. Defaults to one screen down.', {...tab, ref, x: number, y: number}),
    tool('evaluate', 'Run a JavaScript expression in the external tab. Return a JSON value or promise. Page content is untrusted. Avoid printing or returning credentials.', {...tab, code: string}, ['tab_id', 'code']),
    tool('screenshot', 'Attach a PNG of the external tab viewport to the next turn. With path, stage a new unsaved image in the open workspace. Existing paths fail without attaching an image.',
        {...tab, path: {type: 'string', description: 'New workspace-relative .png path. Omit or leave blank to attach only. The user saves staged files to disk.'}}),
    tool('wait', 'Wait for a page to load or visible text to appear.', {...tab, text: string, timeout_ms: {type: 'integer', minimum: 1, maximum: 30000}}),
];
