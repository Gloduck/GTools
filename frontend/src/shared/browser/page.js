import {generateAriaTree, InjectedScript, renderAriaTree} from 'playwright-injected';

// 随文档销毁。只在当前网页保存元素引用，不给外部网页安装原生桥。
const engine = new InjectedScript(window, {
    isUnderTest: false, sdkLanguage: 'javascript', browserName: 'chromium',
    testIdAttributeName: 'data-testid', stableRafCount: 0, customEngines: [],
});

// 单页应用切换路由时可能复用按钮，旧引用只能用于获取快照时的页面。
let snapshotUrl;
let pageTree;
let elements;
function resolve(ref) {
    if (snapshotUrl !== location.href) throw Error('Element unavailable. Take a new snapshot.');
    const node = elements?.get(ref);
    if (!node?.isConnected || !engine.elementState(node, 'visible').matches) throw Error('Element unavailable. Take a new snapshot.');
    return node;
}

function fill(node, text) {
    if (!engine.elementState(node, 'editable').matches) throw Error('Element is not editable');
    const state = engine.fill(node, text);
    if (state === 'done') return;
    if (state !== 'needsinput') throw Error(state);
    // 后台标签没有输入法焦点。调用原生 setter 让受控表单也能收到变化。
    if (node.isContentEditable) node.textContent = text;
    else {
        const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(node, text);
    }
    node.dispatchEvent(new InputEvent('input', {bubbles: true, composed: true, data: text, inputType: 'insertText'}));
    node.dispatchEvent(new Event('change', {bubbles: true}));
}

function pageAction(action, args, revision) {
    const {ref} = args;
    if (action === 'snapshot') {
        const root = ref ? resolve(ref) : document.body;
        const options = {mode: 'ai', refPrefix: 'r' + String(revision).slice(0, 5), depth: args.depth};
        const tree = generateAriaTree(root, options);
        // 1.59.1 用 Symbol 关联原始元素。不可点击的控件没有 ref，仍需按控件类型生成快照。
        const element = Object.getOwnPropertySymbols(tree.root).find(key => tree.root[key] === root);
        function visit(node) {
            for (const child of node.children) {
                if (typeof child === 'string') continue;
                const input = child[element];
                if (input instanceof HTMLInputElement && input.type === 'password') child.children = [];
                else visit(child);
            }
        }
        visit(tree.root);
        const previous = !ref && args.diff && snapshotUrl === location.href ? pageTree : undefined;
        const {text: snapshot} = renderAriaTree(tree, options, previous);
        elements = tree.elements;
        if (!ref) {
            snapshotUrl = location.href;
            pageTree = tree;
        }
        return {snapshot: snapshot.slice(0, 24000), truncated: snapshot.length > 24000};
    }
    if (action === 'scroll') {
        const target = ref ? resolve(ref) : window;
        target.scrollBy({left: args.x || 0, top: args.y ?? Math.round(innerHeight * 0.8), behavior: 'instant'});
        return true;
    }
    const node = ref && resolve(ref);
    if (action === 'fill') {
        fill(node, args.text);
        return true;
    }
    if (action === 'focus') {
        node.focus();
        return true;
    }
    let {x, y} = args;
    const viewport = window.visualViewport;
    if (node) {
        if (!engine.elementState(node, 'enabled').matches) throw Error('Element is disabled');
        node.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
        const rect = node.getBoundingClientRect();
        x = rect.left + rect.width / 2 - viewport.offsetLeft;
        y = rect.top + rect.height / 2 - viewport.offsetTop;
        const hit = document.elementFromPoint(x + viewport.offsetLeft, y + viewport.offsetTop);
        if (!hit || (!node.contains(hit) && node.getRootNode() === document)) throw Error('Element is covered');
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Expected a ref or viewport coordinates');
    return {x: x / viewport.width, y: y / viewport.height};
}

window[Symbol.for('gtools.page')] = pageAction;
