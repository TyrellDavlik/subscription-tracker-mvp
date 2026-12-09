import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const migrations = new URL('../migrations/', import.meta.url);
const columns = 'id, name, amount::text AS amount, frequency, next_payment_date::text AS "nextPaymentDate"';

export function openPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('Укажите DATABASE_URL.');
  return new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
}

export async function prepareRenderDatabase(ownerUrl) {
  const pool = openPool(ownerUrl);
  try {
    const client = await pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock(661532210)');
      const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', ['subscriptions_training']);
      if (!rowCount) await client.query('CREATE DATABASE subscriptions_training');
    } finally {
      client.release(true);
    }
  } finally {
    await pool.end();
  }
  const target = new URL(ownerUrl);
  target.pathname = '/subscriptions_training';
  return target.toString();
}

export async function migrate(pool) {
  const files = (await readdir(migrations)).filter((file) => /^\d+_.+\.sql$/.test(file)).sort();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(661532211)');
    await client.query('CREATE TABLE IF NOT EXISTS public.subscription_migrations (filename text PRIMARY KEY)');
    const applied = await client.query('SELECT filename FROM public.subscription_migrations');
    const filenames = new Set(applied.rows.map(({ filename }) => filename));
    for (const filename of files) {
      if (filenames.has(filename)) continue;
      await client.query(await readFile(new URL(filename, migrations), 'utf8'));
      await client.query('INSERT INTO public.subscription_migrations (filename) VALUES ($1)', [filename]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function createRepository(pool) {
  return {
    async list() {
      return (await pool.query(`SELECT ${columns} FROM public.subscriptions ORDER BY next_payment_date, id`)).rows;
    },
    async get(id) {
      const { rows } = await pool.query(`SELECT ${columns} FROM public.subscriptions WHERE id = $1`, [id]);
      return rows[0] ?? null;
    },
    async create({ name, amount, frequency, nextPaymentDate }) {
      const { rows } = await pool.query(
        `INSERT INTO public.subscriptions (name, amount, frequency, next_payment_date)
         VALUES ($1, $2, $3, $4) RETURNING ${columns}`, [name, amount, frequency, nextPaymentDate],
      );
      return rows[0];
    },
    async update(id, { name, amount, frequency, nextPaymentDate }) {
      const { rows } = await pool.query(
        `UPDATE public.subscriptions SET name = $2, amount = $3, frequency = $4, next_payment_date = $5
         WHERE id = $1 RETURNING ${columns}`, [id, name, amount, frequency, nextPaymentDate],
      );
      return rows[0] ?? null;
    },
  };
}
