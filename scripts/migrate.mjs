import { migrate, openPool } from '../src/database.mjs';

const pool = openPool();
try {
  await migrate(pool);
  console.log('Миграции применены.');
} catch (error) {
  console.error('Сбой миграции.', error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await pool.end();
}
