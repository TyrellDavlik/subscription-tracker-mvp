import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { migrate, openPool } from '../src/database.mjs';

const directory = resolve('.local');
const dataDir = resolve(directory, 'pgdata');
const port = Number(process.env.LOCAL_PG_PORT || 55439);
const connection = (role, password, db) => `postgresql://${role}:${password}@127.0.0.1:${port}/${db}`;
const randomPassword = () => randomBytes(24).toString('hex');
await mkdir(directory, { recursive: true });

const localConfig = resolve(directory, 'credentials.json');
if (!existsSync(localConfig)) {
  if (existsSync('.env')) throw new Error('.env уже существует. Для собственной БД используйте npm run migrate.');
  const credentials = { admin: randomPassword(), app: randomPassword(), reader: randomPassword() };
  await writeFile(localConfig, JSON.stringify(credentials), { flag: 'wx', mode: 0o600 });
}
const { admin, app, reader } = JSON.parse(await readFile(localConfig, 'utf8'));
if (![admin, app, reader].every((password) => typeof password === 'string' && /^[0-9a-f]{48}$/.test(password))) {
  throw new Error('Некорректный файл .local/credentials.json.');
}
const appUrl = connection('subscriptions_app', app, 'subscriptions');
const testUrl = connection('subscriptions_app', app, 'subscriptions_test');
const readerUrl = connection('subscriptions_reader', reader, 'subscriptions');
const postgres = new EmbeddedPostgres({
  databaseDir: dataDir, port, user: 'postgres', password: admin,
  authMethod: 'scram-sha-256', initdbFlags: ['--encoding=UTF8', '--locale=C'],
  postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
  onLog: () => {},
});

let started = false;
try {
  if (!existsSync(resolve(dataDir, 'PG_VERSION'))) await postgres.initialise();
  await postgres.start();
  started = true;
  const client = postgres.getPgClient();
  await client.connect();
  try {
    const roles = await client.query("SELECT rolname FROM pg_roles WHERE rolname IN ('subscriptions_app', 'subscriptions_reader')");
    const existing = new Set(roles.rows.map(({ rolname }) => rolname));
    if (!existing.has('subscriptions_app')) await client.query(`CREATE ROLE subscriptions_app LOGIN PASSWORD '${app}'`);
    if (!existing.has('subscriptions_reader')) await client.query(`CREATE ROLE subscriptions_reader LOGIN PASSWORD '${reader}'`);
    const databases = await client.query("SELECT datname FROM pg_database WHERE datname IN ('subscriptions', 'subscriptions_test')");
    const names = new Set(databases.rows.map(({ datname }) => datname));
    if (!names.has('subscriptions')) await client.query('CREATE DATABASE subscriptions OWNER subscriptions_app');
    if (!names.has('subscriptions_test')) await client.query('CREATE DATABASE subscriptions_test OWNER subscriptions_app');
    await client.query('REVOKE TEMPORARY ON DATABASE subscriptions FROM PUBLIC');
    await client.query('REVOKE CONNECT ON DATABASE subscriptions_test FROM PUBLIC');
    await client.query('ALTER ROLE subscriptions_reader SET default_transaction_read_only = on');
  } finally {
    await client.end();
  }
  const pool = openPool(appUrl);
  try {
    await migrate(pool);
    await pool.query('GRANT USAGE ON SCHEMA public TO subscriptions_reader');
    await pool.query('GRANT SELECT ON public.subscriptions TO subscriptions_reader');
  } finally {
    await pool.end();
  }
  if (!existsSync('.env')) {
    const env = `DATABASE_URL=${appUrl}\nMCP_DATABASE_URL=${readerUrl}\nTEST_DATABASE_URL=${testUrl}\nPORT=3000\n`;
    await writeFile('.env', env, { flag: 'wx', mode: 0o600 });
  }
  console.log(`PostgreSQL запущен на 127.0.0.1:${port}. Для остановки нажмите Ctrl+C.`);
  await new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} catch (error) {
  console.error('Сбой локального PostgreSQL.', error.code ?? error.message);
  process.exitCode = 1;
} finally {
  if (started) await postgres.stop();
}
