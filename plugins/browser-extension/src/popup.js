const t = chrome.i18n.getMessage;
const state = document.querySelector('#state');
const title = document.querySelector('h1');
const addressLine = document.querySelector('#address');
const hint = document.querySelector('#hint');
const actions = document.querySelector('#actions');
const error = document.querySelector('#error');
const trustedList = document.querySelector('#trusted');
const approval = new URLSearchParams(location.search).has('approval');
const scope = t('scope');

document.documentElement.lang = chrome.i18n.getUILanguage();
document.title = t('extensionName');
document.querySelector('#name').textContent = t('popupName');
state.textContent = t('checking');

async function update(action = 'status', site) {
    error.textContent = '';
    const buttons = document.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    try {
        const result = await chrome.runtime.sendMessage({action, site});
        if (result.error) throw Error(result.error);
        if (result.done) return window.close();
        actions.replaceChildren();
        addressLine.textContent = result.address || '';
        if (approval) showApproval();
        else showStatus(result);
    } catch (failure) {
        error.textContent = failure.message;
        if (action === 'status') state.textContent = t('unavailable');
        for (const button of buttons) button.disabled = false;
    }
}

function showApproval() {
    state.textContent = t('pending');
    state.className = 'pending';
    title.textContent = t('approvalTitle');
    hint.textContent = scope + ' ' + t('rememberHint');
    button(t('deny'), 'deny').className = 'secondary';
    button(t('allow'), 'allow');
}

function showStatus({connected, trusted, address}) {
    state.textContent = connected ? t('connected') : t('disconnected');
    state.className = connected ? 'connected' : '';
    title.textContent = connected ? t('currentEditor') : t('connectTitle');
    hint.textContent = connected ? t('connectedHint') : scope;
    if (!connected) button(t('connect'), 'connect');

    if (trusted.includes(address)) button(t('revokeAccess'), 'revoke', addressLine, address);
    const otherSites = trusted.filter(site => site !== address);
    trustedList.textContent = otherSites.length ? t('trustedEditors') : '';
    for (const site of otherSites) {
        const row = document.createElement('div');
        row.className = 'site';
        const label = document.createElement('span');
        label.textContent = site;
        row.append(label);
        button(t('revoke'), 'revoke', row, site);
        trustedList.append(row);
    }
}

function button(text, action, parent = actions, site) {
    const item = document.createElement('button');
    item.textContent = text;
    item.addEventListener('click', () => update(action, site));
    parent.append(item);
    return item;
}

update();
