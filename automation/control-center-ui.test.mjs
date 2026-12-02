import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = await readFile(resolve(process.cwd(), 'index.html'), 'utf8');
const published = await readFile(resolve(process.cwd(), 'dist/index.html'), 'utf8');

test('exposes a passive control-center page with status, tasks and approvals', () => {
  for (const id of ['page-control', 'controlApiStatus', 'controlServices', 'controlIntegrations', 'controlTasks', 'controlApprovals', 'controlNotifications', 'controlAudit', 'refreshControlCenter', 'controlTaskKind', 'controlTaskPayload', 'createControlTask']) {
    assert.match(root, new RegExp(`id="${id}"`));
  }
  assert.match(root, /VPS-API noch nicht konfiguriert/);
  assert.match(root, /window\.confirm\(/);
  assert.match(root, /loadControlTask/);
  assert.match(root, /requestControlApproval/);
  assert.match(root, /createControlTask/);
  assert.match(root, /renderControlIntegrations/);
  assert.match(root, /renderControlNotifications/);
  assert.match(root, /warten auf deine Freigabe/);
  assert.equal(published, root);
});
