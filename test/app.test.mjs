import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.mjs';

function memoryRepository() {
  const items = new Map();
  let nextId = 1;
  return {
    list: async () => Array.from(items.values()),
    get: async (id) => items.get(id) ?? null,
    create: async (value) => {
      const item = { id: nextId++, ...value };
      items.set(item.id, item);
      return item;
    },
    update: async (id, value) => {
      if (!items.has(id)) return null;
      const item = { id, ...value };
      items.set(id, item);
      return item;
    },
  };
}

async function start(t, access) {
  const server = createApp({ repository: memoryRepository(), access }).listen(0, '127.0.0.1');
  const closed = once(server, 'close');
  t.after(async () => {
    server.close();
    await closed;
  });
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

const example = {
  name: 'Домашний интернет',
  amount: '6990.00',
  frequency: 'monthly',
  nextPaymentDate: '2027-02-05',
};
const path = '/api/subscriptions';

function post(origin, item, options = {}) {
  const { method = 'POST', suffix = '', headers = {} } = options;
  return fetch(origin + path + suffix, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(item),
  });
}

test('serves the HTML, CSS, and vanilla JS and creates, views, and edits a subscription', async (t) => {
  const origin = await start(t);
  const home = await fetch(origin);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Учёт подписок и регулярных платежей/);
  const [script, style] = await Promise.all([fetch(origin + '/app.js'), fetch(origin + '/styles.css')]);
  assert.equal(script.status, 200);
  assert.equal(style.status, 200);
  assert.match(await script.text(), /\/api\/subscriptions/);
  assert.match(await style.text(), /\.subscription/);

  const empty = await fetch(origin + path);
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), []);
  const created = await post(origin, { ...example, name: '  ' + example.name + '  ', amount: '6990' }, {
    headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.headers.get('location'), path + '/1');
  assert.deepEqual(await created.json(), { id: 1, ...example });

  const read = await fetch(origin + path + '/1');
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), { id: 1, ...example });
  const changed = { name: 'Домашний интернет и ТВ', amount: '7990.05', frequency: 'yearly', nextPaymentDate: '2028-02-29' };
  const updated = await post(origin, changed, { method: 'PUT', suffix: '/1' });
  assert.equal(updated.status, 200);
  assert.deepEqual(await updated.json(), { id: 1, ...changed });
  const list = await fetch(origin + path);
  assert.deepEqual(await list.json(), [{ id: 1, ...changed }]);
});

test('invalid fields produce 400 and an invalid edit leaves stored data unchanged', async (t) => {
  const origin = await start(t);
  const examples = [
    ['name', '  '],
    ['name', 'x'.repeat(121)],
    ['name', 'abc\0def'],
    ['amount', '0.00'],
    ['amount', '1.234'],
    ['amount', '100000000.00'],
    ['amount', 19.50],
    ['amount', '1e3'],
    ['frequency', 'daily'],
    ['nextPaymentDate', '2027-02-29'],
    ['nextPaymentDate', '2028-02-30'],
    ['nextPaymentDate', '2028-2-29'],
    ['nextPaymentDate', '0000-01-01'],
  ];
  for (const [field, value] of examples) {
    const response = await post(origin, { ...example, [field]: value });
    assert.equal(response.status, 400, field + ': ' + JSON.stringify(value));
    const { error, fields } = await response.json();
    assert.equal(typeof error, 'string');
    assert.deepEqual(Object.keys(fields), [field]);
  }
  const created = await post(origin, example);
  assert.equal(created.status, 201);
  await created.json();

  const invalid = await post(origin, { ...example, name: 'Другой тариф', nextPaymentDate: '2027-04-31' }, {
    method: 'PUT',
    suffix: '/1',
  });
  assert.equal(invalid.status, 400);
  assert.ok((await invalid.json()).fields.nextPaymentDate);

  const good = await fetch(origin + path + '/1');
  assert.deepEqual(await good.json(), { id: 1, ...example });
});

test('missing and invalid identifiers return 404', async (t) => {
  const origin = await start(t);
  for (const id of ['999', '0', 'one', '2147483648']) {
    const fetched = await fetch(origin + path + '/' + id);
    assert.equal(fetched.status, 404, id);
    assert.equal(typeof (await fetched.json()).error, 'string');

    const updated = await post(origin, example, { method: 'PUT', suffix: '/' + id });
    assert.equal(updated.status, 404, id);
    assert.equal(typeof (await updated.json()).error, 'string');
  }
});

test('production auth protects the UI and subscribed data while health remains public', async (t) => {
  const username = 'reviewer';
  const password = randomBytes(24).toString('hex');
  const origin = await start(t, { username, password });
  const authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');

  const health = await fetch(origin + '/healthz');
  assert.equal(health.status, 200);
  assert.equal(await health.text(), 'ok');

  for (const route of ['/', '/styles.css', '/app.js', path, path + '/1']) {
    const denied = await fetch(origin + route);
    assert.equal(denied.status, 401, route);
    assert.match(denied.headers.get('www-authenticate'), /^Basic /);
    await denied.json();
  }
  const wrong = await fetch(origin + path, { headers: { Authorization: 'Basic d3Jvbmc6d3Jvbmc=' } });
  assert.equal(wrong.status, 401);
  await wrong.json();
  const deniedWrite = await post(origin, example);
  assert.equal(deniedWrite.status, 401);
  await deniedWrite.json();

  const allowed = await fetch(origin + path, { headers: { Authorization: authorization } });
  assert.equal(allowed.status, 200);
  assert.deepEqual(await allowed.json(), []);
  const created = await post(origin, example, { headers: { Authorization: authorization } });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).id, 1);
});

test('writes require same-origin JSON and reject malformed or oversized bodies', async (t) => {
  const origin = await start(t);
  const foreign = await post(origin, example, { headers: { Origin: 'https://elsewhere.example' } });
  assert.equal(foreign.status, 403);
  await foreign.json();

  const foreignSite = await post(origin, example, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(foreignSite.status, 403);
  await foreignSite.json();

  const body = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
  const form = await fetch(origin + path, { method: 'POST', body: new URLSearchParams(example) });
  assert.equal(form.status, 415);
  await form.json();
  const malformed = await fetch(origin + path, { ...body, body: '{' });
  assert.equal(malformed.status, 400);
  await malformed.json();
  const huge = await fetch(origin + path, { ...body, body: JSON.stringify({ name: 'a'.repeat(8192) }) });
  assert.equal(huge.status, 413);
  await huge.json();
  assert.deepEqual(await (await fetch(origin + path)).json(), []);
});
