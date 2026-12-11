// Who may call this function, and how a caller finds the sign-in page.
//
// Callers sign in through the project's own Supabase sign-in (OAuth), so the
// function holds no password, no service role key and no Google key. A request
// must carry a sign-in token for one of the accounts named in
// MCP_ALLOWED_USER_IDS; every other caller is turned away.

export const FUNCTION_NAME = 'todo-mcp';
export const DEFAULT_TIME_ZONE = 'America/Phoenix';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Settings = {
  // Project address, e.g. https://abcd.supabase.co
  projectUrl: string;
  // Public address of this function, the one pasted into Claude
  resourceUrl: string;
  allowedUserIds: string[];
  timeZone: string;
};

type GetEnv = (name: string) => string | undefined;

const trimSlash = (value: string) => value.replace(/\/+$/, '');

export const readSettings = (
  getEnv: GetEnv,
  isTimeZone: (value: string) => boolean
): { settings: Settings } | { problem: string } => {
  const projectUrl = trimSlash(getEnv('MCP_PUBLIC_URL') || getEnv('SUPABASE_URL') || '');
  if (!/^https?:\/\//.test(projectUrl)) return { problem: 'SUPABASE_URL is not set.' };

  const allowedUserIds = (getEnv('MCP_ALLOWED_USER_IDS') || '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean);
  if (allowedUserIds.length === 0) {
    return { problem: 'MCP_ALLOWED_USER_IDS is not set, so no account may use this connector.' };
  }
  if (allowedUserIds.some((id) => !UUID.test(id))) {
    return { problem: 'MCP_ALLOWED_USER_IDS must be user ids separated by commas.' };
  }

  const timeZone = (getEnv('MCP_TIMEZONE') || DEFAULT_TIME_ZONE).trim();
  if (!isTimeZone(timeZone)) return { problem: 'MCP_TIMEZONE is not a known time zone.' };

  const slug = getEnv('SUPABASE_FUNCTION_SLUG') || FUNCTION_NAME;
  return {
    settings: {
      projectUrl,
      resourceUrl: `${projectUrl}/functions/v1/${slug}`,
      allowedUserIds,
      timeZone,
    },
  };
};

// The token from "Authorization: Bearer <token>", or null.
export const bearerToken = (header: string | null): string | null => {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
};

export const metadataUrl = (settings: Settings) =>
  `${settings.resourceUrl}/oauth-protected-resource`;

// Tells a caller (RFC 9728) which sign-in server guards this function. Only
// the "email" permission is asked for: it is all the sign-in needs.
export const metadataDocument = (settings: Settings) => ({
  resource: settings.resourceUrl,
  authorization_servers: [`${settings.projectUrl}/auth/v1`],
  bearer_methods_supported: ['header'],
  scopes_supported: ['email'],
});

// Sent with a 401 so the caller knows where to start signing in.
export const challenge = (settings: Settings, tokenWasRejected: boolean) =>
  `Bearer resource_metadata="${metadataUrl(settings)}", scope="email"` +
  (tokenWasRejected ? ', error="invalid_token"' : '');

export const isAllowedUser = (settings: Settings, userId: string) =>
  settings.allowedUserIds.includes(userId.toLowerCase());
