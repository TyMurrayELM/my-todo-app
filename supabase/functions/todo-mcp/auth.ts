// Who may call this function, and how a caller finds the sign-in page.
//
// Callers sign in through the project's own Supabase sign-in (OAuth), so the
// function holds no password, no service role key and no Google key. A request
// must carry a sign-in token for one of the accounts named in
// MCP_ALLOWED_USER_IDS; every other caller is turned away.
//
// A connection lasts until that account's sign-in is ended. The app's Sign out
// button ends only the browser's own sign-in (scope "local"), on purpose: a
// plain signOut() ends every sign-in the account has, Claude's included, and
// Claude then has to be connected again (seen 2026-12-11).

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

// The connector answers at its plain address and at one name under it
// (.../todo-mcp/work, .../todo-mcp/personal). Claude keeps one sign-in per
// address, so two addresses let it hold two tabs.day accounts side by side.
// The name is only a label: which account a connection reads is decided by who
// signed in, never by the name.
export const METADATA_SEGMENT = 'oauth-protected-resource';
const LIST_NAME = /^[a-z0-9][a-z0-9-]{0,29}$/;

export type Route = {
  // The name after the function's address, or null at the plain address
  list: string | null;
  // True when the caller is asking where to sign in
  isMetadata: boolean;
};

// What a request path is asking for, or null when it is no address of ours.
export const readRoute = (pathname: string, slug: string = FUNCTION_NAME): Route | null => {
  const segments = pathname.split('/').filter(Boolean);
  const at = segments.indexOf(slug);
  const rest = at === -1 ? segments : segments.slice(at + 1);
  const isMetadata = rest[rest.length - 1] === METADATA_SEGMENT;
  if (isMetadata) rest.pop();
  if (rest.length === 0) return { list: null, isMetadata };
  if (rest.length === 1 && LIST_NAME.test(rest[0]) && rest[0] !== METADATA_SEGMENT) {
    return { list: rest[0], isMetadata };
  }
  return null;
};

// The address Claude was given: the plain one, or the one with a list name.
export const resourceUrl = (settings: Settings, list: string | null = null) =>
  list ? `${settings.resourceUrl}/${list}` : settings.resourceUrl;

// The signed-in account's email when it looks like one, for telling Claude
// which account a connection is. Anything odd is left out.
export const accountLabel = (email: unknown): string | null =>
  typeof email === 'string' &&
  email.length <= 254 &&
  /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email)
    ? email.toLowerCase()
    : null;

// Which account a connection is, in words for Claude, added to the server's
// instructions. Empty when neither the email nor a list name is known.
export const whichAccount = (account?: string | null, list?: string | null): string => {
  if (!account && !list) return '';
  const parts = [
    account ? `signed in to the tabs.day account ${account}` : '',
    list ? `added under the name "${list}"` : '',
  ].filter(Boolean);
  return ` This connection is ${parts.join(' and ')}. The owner may have another tabs.day account with its own to-dos and its own connection (for example work and personal): use the connection for the account they mean, and say which account you used when it could be unclear. list_todos repeats the account in its answer.`;
};

// The token from "Authorization: Bearer <token>", or null.
export const bearerToken = (header: string | null): string | null => {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
};

export const metadataUrl = (settings: Settings, list: string | null = null) =>
  `${resourceUrl(settings, list)}/${METADATA_SEGMENT}`;

// Tells a caller (RFC 9728) which sign-in server guards this function. Only
// the "email" permission is asked for: it is all the sign-in needs. The
// address in it is the one the caller used, list name included, because a
// caller checks that the two match.
export const metadataDocument = (settings: Settings, list: string | null = null) => ({
  resource: resourceUrl(settings, list),
  authorization_servers: [`${settings.projectUrl}/auth/v1`],
  bearer_methods_supported: ['header'],
  scopes_supported: ['email'],
});

// Sent with a 401 so the caller knows where to start signing in.
export const challenge = (
  settings: Settings,
  tokenWasRejected: boolean,
  list: string | null = null
) =>
  `Bearer resource_metadata="${metadataUrl(settings, list)}", scope="email"` +
  (tokenWasRejected ? ', error="invalid_token"' : '');

export const isAllowedUser = (settings: Settings, userId: string) =>
  settings.allowedUserIds.includes(userId.toLowerCase());
