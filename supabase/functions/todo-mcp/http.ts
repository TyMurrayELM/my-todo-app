// The HTTP front door: sign-in discovery, the token check, then MCP
// (Streamable HTTP). index.ts plugs in the real Supabase pieces; tests plug in
// stand-ins.

import { createMcpHandler } from 'npm:@modelcontextprotocol/server@2.5.0';
import { type Settings, bearerToken, challenge, isAllowedUser, metadataDocument } from './auth.ts';
import { buildServer } from './server.ts';

export type Deps = {
  // Read once per request, so a missing setting is reported, not crashed on
  settings: () => { settings: Settings } | { problem: string };
  // The signed-in user's id for a valid token, or null
  verifyToken: (token: string) => Promise<{ userId: string } | null>;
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
    const { pathname } = new URL(req.url);
    const isMetadata = pathname.endsWith('/oauth-protected-resource');

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const read = deps.settings();
    if ('problem' in read) {
      console.error(`todo-mcp: not set up: ${read.problem}`);
      return json(500, { error: 'not_configured', message: read.problem });
    }
    const { settings } = read;

    // Public: tells a caller which sign-in server to use. Holds no secrets.
    if (isMetadata) {
      if (req.method !== 'GET') return json(405, { error: 'method_not_allowed' }, { Allow: 'GET' });
      return json(200, metadataDocument(settings));
    }

    const token = bearerToken(req.headers.get('authorization'));
    if (!token) {
      return json(
        401,
        { error: 'unauthorized', message: 'Sign in to use this connector.' },
        { 'WWW-Authenticate': challenge(settings, false) }
      );
    }

    let user: { userId: string } | null = null;
    try {
      user = await deps.verifyToken(token);
    } catch (error) {
      console.error('todo-mcp: token check failed', error);
    }
    if (!user) {
      return json(
        401,
        { error: 'unauthorized', message: 'The sign-in is missing, expired or not valid.' },
        { 'WWW-Authenticate': challenge(settings, true) }
      );
    }
    if (!isAllowedUser(settings, user.userId)) {
      return json(403, {
        error: 'forbidden',
        message: 'This connector is private. The signed-in account is not allowed to use it.',
      });
    }

    // A fresh server per request: Edge Functions keep nothing between calls
    const mcp = createMcpHandler(
      () =>
        buildServer({ db: deps.makeDb(token), userId: user.userId, timeZone: settings.timeZone }),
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
