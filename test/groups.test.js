import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeGroups } from '../lib/groups.js';

/** Minimal chrome.tabs fake for one window */
function fakeChrome(tabs) {
  const log = [];
  globalThis.chrome = {
    tabs: {
      query: async ({ windowId }) => tabs.filter((t) => t.windowId === windowId),
      create: async (props) => {
        log.push(['create', props]);
        return { id: 999, ...props };
      },
      remove: async (ids) => {
        log.push(['remove', ids]);
      },
    },
  };
  return log;
}

test('closeGroups closes only the tabs in the chosen groups', async () => {
  const log = fakeChrome([
    { id: 1, windowId: 7, groupId: 10, index: 0 },
    { id: 2, windowId: 7, groupId: 10, index: 1 },
    { id: 3, windowId: 7, groupId: 20, index: 2 },
    { id: 4, windowId: 7, groupId: -1, index: 3 },
    { id: 5, windowId: 8, groupId: 10, index: 0 },
  ]);
  const res = await closeGroups(7, [10]);
  assert.deepEqual(res, { groups: 1, tabs: 2 });
  assert.deepEqual(log, [['remove', [1, 2]]]);
});

test('closeGroups keeps the window open when every tab would close', async () => {
  const log = fakeChrome([
    { id: 1, windowId: 7, groupId: 10, index: 0 },
    { id: 2, windowId: 7, groupId: 20, index: 1 },
  ]);
  const res = await closeGroups(7, [10, 20]);
  assert.deepEqual(res, { groups: 2, tabs: 2 });
  assert.deepEqual(log, [
    ['create', { windowId: 7, active: true }],
    ['remove', [1, 2]],
  ]);
});

test('closeGroups with no matching groups does nothing', async () => {
  const log = fakeChrome([{ id: 1, windowId: 7, groupId: -1, index: 0 }]);
  assert.deepEqual(await closeGroups(7, [10]), { groups: 0, tabs: 0 });
  assert.deepEqual(await closeGroups(7, []), { groups: 0, tabs: 0 });
  assert.deepEqual(log, []);
});
