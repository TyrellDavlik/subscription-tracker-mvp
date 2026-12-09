'use strict';

const endpoint = '/api/subscriptions';
const periodNames = { weekly: 'Раз в неделю', monthly: 'Раз в месяц', yearly: 'Раз в год' };
const money = new Intl.NumberFormat('ru-KZ', { style: 'currency', currency: 'KZT', currencyDisplay: 'narrowSymbol' });
const day = new Intl.DateTimeFormat('ru-KZ', { dateStyle: 'medium', timeZone: 'UTC' });
const form = document.querySelector('#subscription-form');
const formTitle = document.querySelector('#form-title');
const save = document.querySelector('#save');
const cancel = document.querySelector('#cancel');
const list = document.querySelector('#subscriptions');
const retry = document.querySelector('#retry');
const listMessage = document.querySelector('#list-message');
const formMessage = document.querySelector('#form-message');
const fields = ['name', 'amount', 'frequency', 'nextPaymentDate'];
let editingId = null;
let operation = false;
let refreshId = 0;

function field(name) {
  return form.elements.namedItem(name);
}

function showMessage(output, text, error = false) {
  output.textContent = text;
  output.toggleAttribute('data-error', error);
}

function showFields(errors = {}) {
  for (const name of fields) {
    const invalid = Object.hasOwn(errors, name);
    if (invalid) field(name).setAttribute('aria-invalid', 'true');
    else field(name).removeAttribute('aria-invalid');
    document.getElementById(name + '-error').textContent = invalid ? errors[name] : '';
  }
}

function resetForm() {
  editingId = null;
  form.reset();
  formTitle.textContent = 'Новая подписка';
  save.textContent = 'Добавить';
  cancel.hidden = true;
  showFields();
}

async function request(path, options) {
  let response;
  try {
    response = await fetch(path, { mode: 'same-origin', ...options });
  } catch {
    throw new Error('Нет связи с сервером. Повторите попытку.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    const error = new Error(data?.error || 'Не удалось получить ответ сервера.');
    error.fields = data?.fields;
    throw error;
  }
  return data;
}

function render(items) {
  const rows = [];
  for (const item of items) {
    const row = document.createElement('li');
    row.className = 'subscription';
    const info = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = item.name;
    const terms = document.createElement('p');
    const date = document.createElement('time');
    date.dateTime = item.nextPaymentDate;
    date.textContent = day.format(new Date(item.nextPaymentDate + 'T00:00:00Z'));
    terms.append(periodNames[item.frequency] + ', ', date);
    info.append(title, terms);

    const amount = document.createElement('p');
    amount.className = 'amount';
    amount.textContent = money.format(Number(item.amount));

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'secondary';
    edit.textContent = 'Изменить';
    edit.setAttribute('aria-label', 'Изменить: ' + item.name);
    edit.addEventListener('click', () => editItem(item.id));
    row.append(info, amount, edit);
    rows.push(row);
  }
  list.replaceChildren(...rows);
  showMessage(listMessage, items.length ? '' : 'Подписок пока нет. Добавьте первую.');
}

async function refresh() {
  const id = ++refreshId;
  retry.hidden = true;
  const previousRows = list.childElementCount > 0;
  if (!previousRows) showMessage(listMessage, 'Загружаем подписки…');
  try {
    const items = await request(endpoint);
    if (id === refreshId) render(items);
  } catch (error) {
    if (id !== refreshId) return;
    showMessage(listMessage, error.message, true);
    retry.hidden = false;
  }
}

function setBusy(busy) {
  operation = busy;
  save.disabled = busy;
  cancel.disabled = busy;
}

async function editItem(id) {
  if (operation) return;
  setBusy(true);
  showMessage(formMessage, '');
  try {
    const item = await request(endpoint + '/' + id);
    editingId = id;
    showFields();
    for (const name of fields) field(name).value = item[name];
    formTitle.textContent = 'Редактирование подписки';
    save.textContent = 'Сохранить';
    cancel.hidden = false;
    field('name').focus();
  } catch (error) {
    showMessage(listMessage, error.message, true);
    retry.hidden = false;
  } finally {
    setBusy(false);
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (operation) return;
  const data = Object.fromEntries(new FormData(form));
  data.amount = data.amount.trim().replace(',', '.');
  const id = editingId;
  setBusy(true);
  showMessage(formMessage, '');
  showFields();
  try {
    await request(id ? endpoint + '/' + id : endpoint, {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    resetForm();
    showMessage(formMessage, id ? 'Изменения сохранены.' : 'Подписка добавлена.');
    await refresh();
    field('name').focus();
  } catch (error) {
    showMessage(formMessage, error.message, true);
    showFields(error.fields);
    const firstError = fields.find(name => Object.hasOwn(error.fields ?? {}, name));
    if (firstError) field(firstError).focus();
  } finally {
    setBusy(false);
  }
});

form.addEventListener('input', event => {
  const { name } = event.target;
  if (fields.includes(name) && event.target.hasAttribute('aria-invalid')) {
    event.target.removeAttribute('aria-invalid');
    document.getElementById(name + '-error').textContent = '';
  }
});
cancel.addEventListener('click', () => {
  resetForm();
  showMessage(formMessage, '');
  field('name').focus();
});
retry.addEventListener('click', refresh);
refresh();
