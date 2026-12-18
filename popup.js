import { getSettings, saveSettings, activeProvider } from './lib/settings.js';

const statusEl = document.getElementById('status');
const providerLabelEl = document.getElementById('providerLabel');
const runModeEl = document.getElementById('runMode');
const sortBtn = document.getElementById('sortBtn');
const resultEl = document.getElementById('result');
const quickGroupEl = document.getElementById('quickGroup');
const addGroupBtn = document.getElementById('addGroupBtn');
const customPreviewEl = document.getElementById('customPreview');
const groupListEl = document.getElementById('groupList');
const closeSelectedBtn = document.getElementById('closeSelectedBtn');
const closeAllBtn = document.getElementById('closeAllBtn');

/** Chrome tab-group color names → swatch colors */
const GROUP_COLORS = {
  grey: '#9aa0a6',
  blue: '#8ab4f8',
  red: '#f28b82',
  yellow: '#fdd663',
  green: '#81c995',
  pink: '#ff8bcb',
  purple: '#c58af9',
  cyan: '#78d9ec',
  orange: '#fcad70',
};

/** @type {number|null} */
let windowId = null;
/** @type {Array<{ id: number, title: string, color: string, tabCount: number }>} in tab-strip order */
let groups = [];
/** @type {Set<number>} */
const selected = new Set();

function showResult(text) {
  resultEl.hidden = false;
  resultEl.textContent = text;
}

async function refreshStatus() {
  const settings = await getSettings();
  const provider = activeProvider(settings);
  runModeEl.value = settings.runMode || 'manual';
  providerLabelEl.textContent =
    provider.id === 'openrouter'
      ? `Auto-named groups via OpenRouter (${provider.model.split('/').pop()})`
      : 'Auto-named groups via TypeSafe Jev';
  const customs = settings.customGroups || [];
  customPreviewEl.textContent = customs.length
    ? `Custom: ${customs.join(' · ')}`
    : 'No custom groups yet — add one above or in Settings.';

  if (!provider.apiKey) {
    statusEl.textContent = `Add your ${provider.label} API key in Settings before sorting.`;
    statusEl.className = 'status err';
    sortBtn.disabled = true;
  } else {
    statusEl.textContent =
      settings.runMode === 'automatic'
        ? 'Automatic — new tabs are sorted after load.'
        : 'Manual — click Sort or press ⌘⇧G.';
    statusEl.className = 'status ok';
    sortBtn.disabled = false;
  }
}

runModeEl.addEventListener('change', async () => {
  await saveSettings({ runMode: runModeEl.value });
  await refreshStatus();
});

async function addCustomGroup() {
  const name = quickGroupEl.value.trim();
  if (!name) return;
  addGroupBtn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'ADD_CUSTOM_GROUP', name });
    if (!res?.ok) throw new Error(res?.error || 'Failed to add group');
    quickGroupEl.value = '';
    await refreshStatus();
  } catch (err) {
    showResult(String(err?.message || err));
  } finally {
    addGroupBtn.disabled = false;
  }
}

addGroupBtn.addEventListener('click', addCustomGroup);
quickGroupEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    addCustomGroup();
  }
});

sortBtn.addEventListener('click', async () => {
  sortBtn.disabled = true;
  sortBtn.textContent = 'Sorting…';
  resultEl.hidden = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'SORT_WINDOW' });
    if (!res?.ok) throw new Error(res?.error || 'Sort failed');
    const lines = Object.entries(res.counts || {})
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `${k}: ${v}`);
    showResult(
      (lines.length ? lines.join('\n') : 'No tabs sorted') +
        (res.errors ? `\nerrors: ${res.errors}` : '') +
        (res.skipped ? `\nleft in place: ${res.skipped}` : '') +
        (res.notice ? `\n\n${res.notice}\nSort again later to finish.` : ''),
    );
  } catch (err) {
    showResult(String(err?.message || err));
  } finally {
    sortBtn.textContent = 'Sort this window';
    await Promise.all([refreshStatus(), refreshGroups()]);
  }
});

async function refreshGroups() {
  const win = await chrome.windows.getCurrent();
  windowId = win.id ?? null;
  if (windowId == null) return;

  const [tabGroups, tabs] = await Promise.all([
    chrome.tabGroups.query({ windowId }),
    chrome.tabs.query({ windowId }),
  ]);
  /** @type {Map<number, number>} */
  const counts = new Map();
  /** @type {Map<number, number>} */
  const firstIndex = new Map();
  for (const t of tabs) {
    if (t.groupId === -1) continue;
    counts.set(t.groupId, (counts.get(t.groupId) || 0) + 1);
    firstIndex.set(t.groupId, Math.min(firstIndex.get(t.groupId) ?? t.index, t.index));
  }

  groups = tabGroups
    .map((g) => ({ id: g.id, title: g.title || '', color: g.color, tabCount: counts.get(g.id) || 0 }))
    .sort((a, b) => (firstIndex.get(a.id) ?? 0) - (firstIndex.get(b.id) ?? 0));
  for (const id of [...selected]) {
    if (!groups.some((g) => g.id === id)) selected.delete(id);
  }
  renderGroups();
}

function renderGroups() {
  groupListEl.replaceChildren();
  if (!groups.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = 'No tab groups in this window.';
    groupListEl.append(empty);
  }
  for (const g of groups) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = selected.has(g.id);
    box.addEventListener('change', () => {
      if (box.checked) selected.add(g.id);
      else selected.delete(g.id);
      disarm();
    });
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = GROUP_COLORS[g.color] || GROUP_COLORS.grey;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = g.title || '(untitled)';
    name.title = name.textContent;
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = `${g.tabCount} tab${g.tabCount === 1 ? '' : 's'}`;
    label.append(box, dot, name, count);
    li.append(label);
    groupListEl.append(li);
  }
  updateGroupActions();
}

/** Closing tabs can't be undone from here, so each close button needs a second click */
/** @type {HTMLButtonElement|null} */
let armed = null;
let armTimer;

function updateGroupActions() {
  closeSelectedBtn.disabled = !selected.size;
  closeAllBtn.disabled = !groups.length;
  if (armed !== closeSelectedBtn) {
    closeSelectedBtn.textContent = selected.size ? `Close selected (${selected.size})` : 'Close selected';
  }
  if (armed !== closeAllBtn) closeAllBtn.textContent = 'Close all';
}

function arm(btn, text) {
  disarm();
  armed = btn;
  btn.classList.add('armed');
  btn.textContent = text;
  armTimer = setTimeout(disarm, 4000);
}

function disarm() {
  clearTimeout(armTimer);
  armed?.classList.remove('armed');
  armed = null;
  updateGroupActions();
}

/**
 * @param {number[]} ids
 * @param {HTMLButtonElement} btn
 */
async function closeGroups(ids, btn) {
  if (!ids.length || windowId == null) return;
  if (armed !== btn) {
    const tabCount = groups.filter((g) => ids.includes(g.id)).reduce((n, g) => n + g.tabCount, 0);
    arm(btn, `Click again to close ${tabCount} tab${tabCount === 1 ? '' : 's'}`);
    return;
  }

  disarm();
  closeSelectedBtn.disabled = true;
  closeAllBtn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CLOSE_GROUPS', windowId, groupIds: ids });
    if (!res?.ok) throw new Error(res?.error || 'Close failed');
    showResult(
      `Closed ${res.groups} group${res.groups === 1 ? '' : 's'} (${res.tabs} tab${res.tabs === 1 ? '' : 's'})`,
    );
  } catch (err) {
    showResult(String(err?.message || err));
  } finally {
    await refreshGroups();
  }
}

closeSelectedBtn.addEventListener('click', () => closeGroups([...selected], closeSelectedBtn));
closeAllBtn.addEventListener('click', () => closeGroups(groups.map((g) => g.id), closeAllBtn));

refreshStatus();
refreshGroups();
