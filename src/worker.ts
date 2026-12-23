import type { KitMcpTool, NonClientMcpHandlerConfig } from '@semanticgate/mcp-kit/runtime';
import { z } from 'zod';
import { createOAuth, type ActiveEnv, type Env, OAuthState, instance, stampToolName } from './oauth';
import { sourceSha } from './source-sha.generated';

export { OAuthState };

const stampTool = {
  name: stampToolName,
  description: 'Read the TEST estate stamp and its D1 row count.',
  annotations: { readOnlyHint: true },
};
const inputSchema = z.strictObject({});

export default {
  async fetch(request: Request, env: Env, context: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/stamp' && request.method === 'GET') return Response.json(await readStamp(env.DB), { headers: { 'Cache-Control': 'no-store' } });
    const mailAvailable = !!(env.EMAIL?.send && env.MAIL_FROM && env.MAIL_RECIPIENT);
    if (pathname === '/authorize' && !mailAvailable) {
      return error(503, 'mail_binding_absent', 'mail binding absent');
    }
    if (pathname === '/mcp' && !request.headers.has('Authorization')) {
      const inventory = await publicInventory(request);
      if (inventory) return inventory;
      if (!ready(env)) return unauthorized();
    }
    if (!ready(env)) {
      if (pathname === '/mcp') return unauthorized();
      if (pathname === '/authorize' || pathname === '/token') return error(503, 'oauth_binding_absent', 'OAuth binding absent');
      return new Response('Not found', { status: 404 });
    }
    const tool: KitMcpTool<NonClientMcpHandlerConfig> = {
      ...stampTool,
      inputSchema,
      authority: { effect: 'read' },
      async invoke() {
        const stamp = await readStamp(env.DB);
        return { content: [{ type: 'text', text: JSON.stringify(stamp) }], structuredContent: stamp };
      },
    };
    return createOAuth(env, tool).fetch(request, env, context);
  },
};

async function readStamp(db: D1Database) {
  const count = await db.prepare('SELECT COUNT(*) AS rows FROM estate_stamp').first<{ rows: number }>();
  if (!count) throw new Error('D1 returned no row count');
  return { estate: 'test', project: instance.id, tier: instance.tier, source_sha: sourceSha, rows: count.rows };
}

function ready(env: Env): env is ActiveEnv {
  return !!(env.EMAIL?.send && env.MAIL_FROM && env.MAIL_RECIPIENT && env.MCP_HOST &&
    env.KIT_STORE && env.OAUTH_SIGNING_KEY && env.OAUTH_AUTH_EPOCH);
}

async function publicInventory(request: Request): Promise<Response | undefined> {
  if (request.method !== 'POST' || !request.headers.get('Content-Type')?.startsWith('application/json')) return;
  const call = await request.clone().json().catch(() => null) as Record<string, unknown> | null;
  if (call?.jsonrpc !== '2.0' || call.method !== 'tools/list' ||
      (typeof call.id !== 'number' && typeof call.id !== 'string')) return;
  return Response.json({
    jsonrpc: '2.0',
    id: call.id,
    result: { tools: [{ ...stampTool, inputSchema: z.toJSONSchema(inputSchema, { target: 'draft-07' }) }] },
  });
}

function error(status: number, code: string, description: string): Response {
  return Response.json({ error: code, error_description: description }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function unauthorized(): Response {
  return new Response('Unauthorized', { status: 401, headers: { 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Bearer' } });
}
