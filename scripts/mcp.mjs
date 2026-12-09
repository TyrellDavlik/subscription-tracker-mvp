import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createRepository, openPool } from '../src/database.mjs';

if (!process.env.MCP_DATABASE_URL) throw new Error('Укажите MCP_DATABASE_URL для роли чтения.');
const pool = openPool(process.env.MCP_DATABASE_URL);
const repository = createRepository(pool);
const server = new McpServer({ name: 'subscriptions-postgres', version: '1.0.0' });
server.registerTool('read_subscription', {
  description: 'Прочитать подписку или регулярный платёж из учебной PostgreSQL по её ID.',
  inputSchema: { id: z.number().int().min(1).max(2147483647) },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
}, async ({ id }) => {
  try {
    const subscription = await repository.get(id);
    return { content: [{ type: 'text', text: JSON.stringify({ subscription }) }] };
  } catch {
    return { isError: true, content: [{ type: 'text', text: 'Ошибка чтения учебной БД.' }] };
  }
});

server.server.onclose = () => { void pool.end(); };
await server.connect(new StdioServerTransport());
