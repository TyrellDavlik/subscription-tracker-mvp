import { createApp } from './app.mjs';
import { createRepository, migrate, openPool, prepareRenderDatabase } from './database.mjs';

const { ACCESS_USER, ACCESS_PASSWORD, NODE_ENV, PORT = '3000', HOST } = process.env;
const access = ACCESS_USER && ACCESS_PASSWORD ? { username: ACCESS_USER, password: ACCESS_PASSWORD } : undefined;
if ((!access && (ACCESS_USER || ACCESS_PASSWORD || NODE_ENV === 'production')) || ACCESS_USER?.includes(':')) {
  throw new Error('Укажите ACCESS_USER (без двоеточия) и ACCESS_PASSWORD.');
}

const host = HOST || (NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
const databaseUrl = process.env.RENDER_DATABASE_OWNER_URL
  ? await prepareRenderDatabase(process.env.RENDER_DATABASE_OWNER_URL)
  : process.env.DATABASE_URL;
const pool = openPool(databaseUrl);

try {
  await migrate(pool);
  const app = createApp({ repository: createRepository(pool), access });
  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(Number(PORT), host, () => resolve(listener));
    listener.once('error', reject);
  });
  console.log(`Учёт подписок доступен на http://${host}:${server.address().port}`);
  const stop = () => server.close(async () => { await pool.end(); });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error('Сбой запуска приложения.', error.code ?? error.name);
  process.exitCode = 1;
  await pool.end();
}
