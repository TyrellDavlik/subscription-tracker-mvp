import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import test from 'node:test';
import { openPool } from '../src/database.mjs';

async function startApp(databaseUrl) {
  const child = spawn(process.execPath, ['src/server.mjs'], {
    env: { ...process.env, DATABASE_URL: databaseUrl, RENDER_DATABASE_OWNER_URL: '', PORT: '0',
      HOST: '127.0.0.1', NODE_ENV: 'test', ACCESS_USER: '', ACCESS_PASSWORD: '' },
  });
  const exited = once(child, 'exit');
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Истекло время запуска.')); }, 10000);
    child.stdout.on('data', chunk => {
      const address = /http:\/\/127\.0\.0\.1:\d+/.exec(chunk.toString());
      if (address) { clearTimeout(timer); resolve(address[0]); }
    });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Код выхода: ' + code)); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
  });
  return { url, async close() { child.kill(); await exited; } };
}

function send(url, method, fields) {
  return fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(fields) });
}

test('preserves a subscription in PostgreSQL after restarting the process', { timeout: 25000 }, async () => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Укажите TEST_DATABASE_URL.');
  if (process.env.DATABASE_URL) {
    const target = new URL(url);
    const appDatabase = new URL(process.env.DATABASE_URL);
    assert.notDeepEqual([target.host, target.pathname], [appDatabase.host, appDatabase.pathname],
      'Интеграционный тест требует отдельную БД.');
  }
  let app;
  let id;
  const initial = { name: 'Книжная подписка', amount: '1750.00', frequency: 'monthly', nextPaymentDate: '2027-01-30' };
  const updated = { name: 'Книжная подписка плюс', amount: '2240.30', frequency: 'yearly', nextPaymentDate: '2027-02-28' };
  try {
    app = await startApp(url);
    const collection = '/api/subscriptions';
    const created = await send(app.url + collection, 'POST', initial);
    assert.equal(created.status, 201);
    const row = await created.json();
    ({ id } = row);
    assert.ok(Number.isInteger(id));
    assert.deepEqual(row, { id, ...initial });
    const path = collection + '/' + id;
    const saved = await send(app.url + path, 'PUT', updated);
    assert.equal(saved.status, 200);
    assert.deepEqual(await saved.json(), { id, ...updated });
    await app.close();
    app = await startApp(url);
    const response = await fetch(app.url + path);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { id, ...updated });
  } finally {
    await app?.close();
    if (id) {
      const pool = openPool(url);
      try { await pool.query('DELETE FROM public.subscriptions WHERE id = $1', [id]); }
      finally { await pool.end(); }
    }
  }
});
