// The HTTP front door: sign-in discovery, the token check, then MCP
// (Streamable HTTP). index.ts plugs in the real Supabase pieces; tests plug in
// stand-ins.

import { createMcpHandler } from 'npm:@modelcontextprotocol/server@2.5.0';
import {
  type Settings,
  accountLabel,
  bearerToken,
  challenge,
  isAllowedUser,
  metadataDocument,
  readRoute,
} from './auth.ts';
import { buildServer } from './server.ts';

export type Deps = {
  // Read once per request, so a missing setting is reported, not crashed on
  settings: () => { settings: Settings } | { problem: string };
  // The signed-in user's id (and email, when the token carries it) for a valid
  // token, or null
  verifyToken: (token: string) => Promise<{ userId: string; email?: unknown } | null>;
  // A database client that acts as that user
  // deno-lint-ignore no-explicit-any
  makeDb: (token: string) => any;
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
  'Access-Control-Expose-Headers': 'www-authenticate, mcp-session-id',
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS, ...headers },
  });

export const createFetchHandler =
  (deps: Deps) =>
  async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    // The plain address, or one list name under it (.../todo-mcp/work)
    const route = readRoute(new URL(req.url).pathname);
    if (!route) {
      return json(404, {
        error: 'not_found',
        message:
          'No connector at this address. Use the function address, or one short name after it, such as /work.',
      });
    }
    const { list, isMetadata } = route;

    const read = deps.settings();
    if ('problem' in read) {
      console.error(`todo-mcp: not set up: ${read.problem}`);
      return json(500, { error: 'not_configured', message: read.problem });
    }
    const { settings } = read;

    // Public: tells a caller which sign-in server to use. Holds no secrets.
    if (isMetadata) {
      if (req.method !== 'GET') return json(405, { error: 'method_not_allowed' }, { Allow: 'GET' });
      return json(200, metadataDocument(settings, list));
    }

    const token = bearerToken(req.headers.get('authorization'));
    if (!token) {
      return json(
        401,
        { error: 'unauthorized', message: 'Sign in to use this connector.' },
        { 'WWW-Authenticate': challenge(settings, false, list) }
      );
    }

    let user: { userId: string; email?: unknown } | null = null;
    try {
      user = await deps.verifyToken(token);
    } catch (error) {
      console.error('todo-mcp: token check failed', error);
    }
    if (!user) {
      return json(
        401,
        { error: 'unauthorized', message: 'The sign-in is missing, expired or not valid.' },
        { 'WWW-Authenticate': challenge(settings, true, list) }
      );
    }
    if (!isAllowedUser(settings, user.userId)) {
      return json(403, {
        error: 'forbidden',
        message: 'This connector is private. The signed-in account is not allowed to use it.',
      });
    }

    // A fresh server per request: Edge Functions keep nothing between calls.
    // The account's email and the list name go along so Claude can tell two
    // connections apart; neither decides what a call may touch.
    const mcp = createMcpHandler(
      () =>
        buildServer({
          db: deps.makeDb(token),
          userId: user.userId,
          timeZone: settings.timeZone,
          account: accountLabel(user.email),
          list,
        }),
      { onerror: (error) => console.error('todo-mcp: request failed', error) }
    );
    const response = await mcp.fetch(req);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
