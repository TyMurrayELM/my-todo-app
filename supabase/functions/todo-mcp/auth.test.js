import { describe, it, expect } from 'vitest';
import {
  accountLabel,
  bearerToken,
  challenge,
  isAllowedUser,
  metadataDocument,
  metadataUrl,
  readRoute,
  readSettings,
  resourceUrl,
  whichAccount,
} from './auth.ts';
import { isTimeZone } from './lib/dates.ts';

const ME = '11111111-1111-4111-8111-111111111111';
const ALSO_ME = '33333333-3333-4333-8333-333333333333';

const env = (values) => (name) => values[name];
const base = { SUPABASE_URL: 'https://abcd.supabase.co/', MCP_ALLOWED_USER_IDS: ME };

describe('settings', () => {
  it('reads the project address, the allowed accounts and the time zone', () => {
    const { settings } = readSettings(
      env({ ...base, MCP_ALLOWED_USER_IDS: ` ${ME.toUpperCase()}, ${ALSO_ME} ` }),
      isTimeZone
    );
    expect(settings).toEqual({
      projectUrl: 'https://abcd.supabase.co',
      resourceUrl: 'https://abcd.supabase.co/functions/v1/todo-mcp',
      allowedUserIds: [ME, ALSO_ME],
      timeZone: 'America/Phoenix',
    });
  });

  it('lets nobody in until the allowed accounts are set', () => {
    expect(readSettings(env({ SUPABASE_URL: base.SUPABASE_URL }), isTimeZone).problem).toMatch(
      /MCP_ALLOWED_USER_IDS is not set/
    );
    expect(readSettings(env({ ...base, MCP_ALLOWED_USER_IDS: ' , ' }), isTimeZone).problem).toMatch(
      /not set/
    );
    expect(readSettings(env({ ...base, MCP_ALLOWED_USER_IDS: '*' }), isTimeZone).problem).toMatch(
      /must be user ids/
    );
  });

  it('reports a missing address or an unknown time zone', () => {
    expect(readSettings(env({ MCP_ALLOWED_USER_IDS: ME }), isTimeZone).problem).toMatch(
      /SUPABASE_URL/
    );
    expect(
      readSettings(env({ ...base, MCP_TIMEZONE: 'Mars/Olympus' }), isTimeZone).problem
    ).toMatch(/time zone/);
    expect(
      readSettings(env({ ...base, MCP_TIMEZONE: 'America/Denver' }), isTimeZone).settings.timeZone
    ).toBe('America/Denver');
  });
});

describe('sign-in discovery', () => {
  const { settings } = readSettings(env(base), isTimeZone);

  it('points callers at the project sign-in server and nothing else', () => {
    expect(metadataUrl(settings)).toBe(
      'https://abcd.supabase.co/functions/v1/todo-mcp/oauth-protected-resource'
    );
    expect(metadataDocument(settings)).toEqual({
      resource: 'https://abcd.supabase.co/functions/v1/todo-mcp',
      authorization_servers: ['https://abcd.supabase.co/auth/v1'],
      bearer_methods_supported: ['header'],
      scopes_supported: ['email'],
    });
  });

  it('builds the 401 challenge', () => {
    expect(challenge(settings, false)).toBe(
      'Bearer resource_metadata="https://abcd.supabase.co/functions/v1/todo-mcp/oauth-protected-resource", scope="email"'
    );
    expect(challenge(settings, true)).toMatch(/, error="invalid_token"$/);
  });

  it('only the allowed accounts pass', () => {
    expect(isAllowedUser(settings, ME)).toBe(true);
    expect(isAllowedUser(settings, ME.toUpperCase())).toBe(true);
    expect(isAllowedUser(settings, ALSO_ME)).toBe(false);
    expect(isAllowedUser(settings, '')).toBe(false);
  });
});

describe('a second address for a second account', () => {
  const { settings } = readSettings(env(base), isTimeZone);
  const PLAIN = 'https://abcd.supabase.co/functions/v1/todo-mcp';

  it('reads the plain address and one list name under it', () => {
    // Inside the function the path starts at its own name; tolerate the full one too
    expect(readRoute('/todo-mcp')).toEqual({ list: null, isMetadata: false });
    expect(readRoute('/todo-mcp/')).toEqual({ list: null, isMetadata: false });
    expect(readRoute('/functions/v1/todo-mcp')).toEqual({ list: null, isMetadata: false });
    expect(readRoute('/todo-mcp/work')).toEqual({ list: 'work', isMetadata: false });
    expect(readRoute('/functions/v1/todo-mcp/personal-2')).toEqual({
      list: 'personal-2',
      isMetadata: false,
    });
  });

  it('reads the sign-in question at either address', () => {
    expect(readRoute('/todo-mcp/oauth-protected-resource')).toEqual({
      list: null,
      isMetadata: true,
    });
    expect(readRoute('/todo-mcp/work/oauth-protected-resource')).toEqual({
      list: 'work',
      isMetadata: true,
    });
  });

  it('refuses anything else', () => {
    for (const path of [
      '/todo-mcp/work/extra',
      '/todo-mcp/Work',
      '/todo-mcp/a b',
      '/todo-mcp/-work',
      `/todo-mcp/${'a'.repeat(31)}`,
      '/todo-mcp/work/more/oauth-protected-resource',
      '/todo-mcp/oauth-protected-resource/oauth-protected-resource',
      '/todo-mcp/..%2Fother',
    ]) {
      expect(readRoute(path), path).toBeNull();
    }
  });

  it('each address names itself when a caller asks where to sign in', () => {
    expect(resourceUrl(settings)).toBe(PLAIN);
    expect(resourceUrl(settings, 'work')).toBe(`${PLAIN}/work`);
    expect(metadataUrl(settings, 'work')).toBe(`${PLAIN}/work/oauth-protected-resource`);
    expect(metadataDocument(settings, 'work')).toEqual({
      resource: `${PLAIN}/work`,
      authorization_servers: ['https://abcd.supabase.co/auth/v1'],
      bearer_methods_supported: ['header'],
      scopes_supported: ['email'],
    });
    expect(challenge(settings, false, 'work')).toBe(
      `Bearer resource_metadata="${PLAIN}/work/oauth-protected-resource", scope="email"`
    );
    expect(challenge(settings, true, 'work')).toMatch(
      /work\/oauth-protected-resource".*invalid_token"$/
    );
  });

  it('the name lets nobody in: the allowed accounts are the same at every address', () => {
    // readRoute returns a label and nothing else; the account check takes no list
    expect(isAllowedUser(settings, ALSO_ME)).toBe(false);
    expect(isAllowedUser.length).toBe(2);
  });

  it('tells Claude which account a connection is', () => {
    expect(accountLabel('Me@Example.com')).toBe('me@example.com');
    for (const odd of [
      undefined,
      null,
      42,
      '',
      'no-at-sign',
      'a@b',
      'a b@c.com',
      'a"@c.com',
      `${'a'.repeat(250)}@c.com`,
    ]) {
      expect(accountLabel(odd), String(odd)).toBeNull();
    }
    expect(whichAccount(null, null)).toBe('');
    expect(whichAccount('me@example.com', null)).toMatch(
      /^ This connection is signed in to the tabs\.day account me@example\.com\. /
    );
    expect(whichAccount('me@example.com', 'work')).toMatch(
      /account me@example\.com and added under the name "work"\. /
    );
    expect(whichAccount(null, 'work')).toMatch(
      /^ This connection is added under the name "work"\. /
    );
  });
});

describe('bearer token', () => {
  it('reads the token from the Authorization header', () => {
    expect(bearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
    expect(bearerToken('bearer   abc ')).toBe('abc');
  });

  it('returns null for anything else', () => {
    for (const header of [null, '', 'Bearer', 'Bearer ', 'Basic abc', 'abc', 'Bearer a b']) {
      expect(bearerToken(header), String(header)).toBeNull();
    }
  });
});
