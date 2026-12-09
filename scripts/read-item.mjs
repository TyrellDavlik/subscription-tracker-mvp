import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const id = Number(process.argv[2]);
if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new Error('Укажите корректный ID подписки.');
const root = fileURLToPath(new URL('../', import.meta.url));
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['scripts/mcp.mjs'],
  cwd: root,
  env: process.env.MCP_DATABASE_URL ? { MCP_DATABASE_URL: process.env.MCP_DATABASE_URL } : undefined,
  stderr: 'inherit',
});
const client = new Client({ name: 'subscriptions-check', version: '1.0.0' });
try {
  await client.connect(transport);
  const result = await client.callTool({ name: 'read_subscription', arguments: { id } });
  if (result.isError) throw new Error('Сервер MCP сообщил об ошибке.');
  console.log(result.content[0].text);
} finally {
  await client.close();
}
