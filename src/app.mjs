import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';

const assets = fileURLToPath(new URL('../public/', import.meta.url));
const collection = '/api/subscriptions';
const frequencies = new Set(['weekly', 'monthly', 'yearly']);
const maxId = 2147483647;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    return false;
  }
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value + 'T');
}

function validate(body) {
  const { name, amount, frequency, nextPaymentDate } = body ?? {};
  const fields = {};
  const trimmedName = typeof name === 'string' ? name.trim() : '';
  if (!trimmedName || [...trimmedName].length > 120 || /[\u0000-\u001f\u007f]/.test(trimmedName)) {
    fields.name = 'Введите название длиной от 1 до 120 символов без управляющих знаков.';
  }
  if (typeof amount !== 'string' || !/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
    fields.amount = 'Введите сумму от 0,01 до 99 999 999,99 с точностью до двух знаков.';
  }
  if (!frequencies.has(frequency)) fields.frequency = 'Выберите период платежа.';
  if (!validDate(nextPaymentDate)) fields.nextPaymentDate = 'Укажите действительную дату платежа.';

  if (Object.keys(fields).length) return { fields };
  const [whole, fraction = ''] = amount.split('.');
  return {
    value: {
      name: trimmedName,
      amount: whole + '.' + fraction.padEnd(2, '0'),
      frequency,
      nextPaymentDate,
    },
  };
}

function parseId(value) {
  const id = Number(value);
  return /^[1-9]\d*$/.test(value) && Number.isInteger(id) && id <= maxId ? id : null;
}

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function auth({ username, password }) {
  if (!username || !password || username.includes(':')) {
    throw new Error('HTTP Basic requires a username without colons and a password.');
  }
  const expected = digest(Buffer.from(username + ':' + password, 'utf8').toString('base64'));
  return (req, res, next) => {
    const encoded = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(req.get('authorization') ?? '')?.[1];
    if (encoded && timingSafeEqual(digest(encoded), expected)) return next();
    return res
      .set('WWW-Authenticate', 'Basic realm="Subscription tracker", charset="UTF-8"')
      .status(401).json({ error: 'Требуется вход.' });
  };
}

function jsonFromSameOrigin(req, res, next) {
  const site = req.get('sec-fetch-site');
  const origin = req.get('origin');
  const host = req.get('host');
  if (site === 'cross-site' || site === 'same-site'
      || (origin && origin !== 'https://' + host && origin !== 'http://' + host)) {
    return res.status(403).json({ error: 'Запрос с другого сайта отклонён.' });
  }
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'Отправьте данные в формате JSON.' });
  }
  return next();
}

function invalid(res, fields) {
  return res.status(400).json({ error: 'Проверьте поля формы.', fields });
}

function missing(res) {
  return res.status(404).json({ error: 'Подписка не найдена.' });
}

export function createApp({ repository, access }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'Referrer-Policy': 'same-origin',
    });
    next();
  });
  app.get('/healthz', (_req, res) => res.type('text/plain').send('ok'));
  if (access) app.use(auth(access));

  const parseJson = express.json({ limit: '8kb' });
  app.get(collection, async (_req, res) => res.json(await repository.list()));
  app.post(collection, jsonFromSameOrigin, parseJson, async (req, res) => {
    const { value, fields } = validate(req.body);
    if (fields) return invalid(res, fields);
    const item = await repository.create(value);
    return res.status(201).location(collection + '/' + item.id).json(item);
  });
  app.get(collection + '/:id', async (req, res) => {
    const id = parseId(req.params.id);
    const item = id && await repository.get(id);
    return item ? res.json(item) : missing(res);
  });
  app.put(collection + '/:id', jsonFromSameOrigin, parseJson, async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return missing(res);
    const { value, fields } = validate(req.body);
    if (fields) return invalid(res, fields);
    const item = await repository.update(id, value);
    return item ? res.json(item) : missing(res);
  });

  app.use(express.static(assets, { cacheControl: false, dotfiles: 'ignore' }));
  app.use((_req, res) => res.status(404).json({ error: 'Страница не найдена.' }));
  app.use((error, _req, res, _next) => {
    const status = [400, 413, 415].includes(error.status) ? error.status : 500;
    const messages = {
      400: 'Некорректный JSON.',
      413: 'Запрос слишком большой.',
      415: 'Формат запроса не поддерживается.',
      500: 'Не удалось выполнить запрос. Повторите попытку.',
    };
    return res.status(status).json({ error: messages[status] });
  });
  return app;
}
