import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SUB_PATHS, TAB_PATHS, pagePath, parsePath, tabFromPath } from '../src/lib/routing';
import { MainTab } from '../src/types/accounting';

test('every page address reads back as the same page', () => {
  for (const tab of Object.keys(TAB_PATHS) as MainTab[]) {
    for (const page of ['', ...Object.keys(SUB_PATHS[tab] ?? {})]) {
      assert.deepEqual(parsePath(pagePath(tab, page)), { tab, page });
    }
  }
});

test('nested pages, trailing slash and capitals', () => {
  assert.deepEqual(parsePath('/reports/trial-balance'), { tab: 'reports', page: 'trial_balance' });
  assert.deepEqual(parsePath('/More/Settings/Backup/'), { tab: 'more', page: 'backup' });
  assert.deepEqual(parsePath('/more/settings/workspace/team'), { tab: 'more', page: 'workspace:team' });
});

test('an unknown sub-address falls back to the section', () => {
  assert.deepEqual(parsePath('/reports/nothing'), { tab: 'reports', page: '' });
  assert.deepEqual(parsePath('/accounts/abc123'), { tab: 'accounts', page: '' });
  assert.equal(pagePath('reports', 'nothing'), '/reports');
});

test('other addresses are not app sections', () => {
  for (const path of ['/', '/privacy', '/delete-account', '/portal/abc', '/reportsx']) assert.equal(tabFromPath(path), null);
});
