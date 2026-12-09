import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const env = new URL('../.env', import.meta.url);
const { MCP_DATABASE_URL: readerUrl } = parseEnv(await readFile(env, 'utf8'));
if (!readerUrl) throw new Error('Укажите MCP_DATABASE_URL для роли чтения.');
const privateDirectory = new URL('../.local/', import.meta.url);
const readerEnv = new URL('cursor-mcp.env', privateDirectory);
await mkdir(privateDirectory, { recursive: true });
await writeFile(readerEnv, 'MCP_DATABASE_URL=' + JSON.stringify(readerUrl) + String.fromCharCode(10), { mode: 0o600 });
const directory = new URL('../.cursor/', import.meta.url);
await mkdir(directory, { recursive: true });
const configuration = {
  mcpServers: {
    'subscriptions-read-only': {
      command: process.execPath,
      args: ['--env-file=' + fileURLToPath(readerEnv), fileURLToPath(new URL('./mcp.mjs', import.meta.url))],
    },
  },
};
try {
  await writeFile(new URL('mcp.json', directory), JSON.stringify(configuration, null, 2) + '\n', { flag: 'wx' });
  console.log('Создан файл .cursor/mcp.json');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('Файл .cursor/mcp.json уже есть. Используйте существующую конфигурацию.');
}
