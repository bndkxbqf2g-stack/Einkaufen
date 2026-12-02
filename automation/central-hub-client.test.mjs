import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = await readFile(resolve(process.cwd(), 'central-hub-client.js'), 'utf8');

function harness({ base = '', token = 'jwt-test' } = {}) {
  const calls = [];
  const context = {
    window: {
      CENTRAL_HUB_API_BASE: base,
      angebotskuecheSupabaseSync: { getAccessToken: async () => token },
      fetch: async (url, init) => {
        calls.push({ url, init });
        return { ok: true, status: 200, text: async () => '{"ok":true}' };
      },
    },
    fetch: async (...args) => context.window.fetch(...args),
  };
  vm.runInNewContext(source, context);
  return { client: context.window.centralHubClient, calls };
}

test('stays dormant without an explicitly configured VPS API base', async () => {
  const { client } = harness();
  assert.equal(client.isConfigured(), false);
  await assert.rejects(() => client.getStatus(), /nicht konfiguriert/);
});
test('adds the Supabase bearer token and JSON body only at request time', async () => {
  const { client, calls } = harness({ base: 'https://api.example.test/' });
  assert.equal(client.isConfigured(), true);
  await client.createTask({ kind: 'inventory.e2e_test' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example.test/api/tasks');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer jwt-test');
  assert.equal(calls[0].init.headers['content-type'], 'application/json');
  assert.equal(calls[0].init.body, '{"kind":"inventory.e2e_test"}');
});

test('encodes task ids and keeps the response contract JSON based', async () => {
  const { client, calls } = harness({ base: 'https://api.example.test', token: 'session-token' });
  const result = await client.getTask('task/with spaces');
  assert.equal(JSON.stringify(result), JSON.stringify({ ok: true }));
  assert.equal(calls[0].url, 'https://api.example.test/api/tasks/task%2Fwith%20spaces');
});

test('uses the separate approval and rejection routes from the API contract', async () => {
  const { client, calls } = harness({ base: 'https://api.example.test' });
  await client.approveTask('task-1', { decided_by: 'test-user', reason: 'ok' });
  await client.rejectTask('task-2', { decided_by: 'test-user', reason: 'needs review' });
  assert.equal(calls[0].url, 'https://api.example.test/api/tasks/task-1/approve');
  assert.equal(calls[1].url, 'https://api.example.test/api/tasks/task-2/reject');
  assert.equal(calls[0].init.body, '{"decided_by":"test-user","reason":"ok"}');
});

