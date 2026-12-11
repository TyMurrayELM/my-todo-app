import { describe, it, expect } from 'vitest';
import {
  bearerToken,
  challenge,
  isAllowedUser,
  metadataDocument,
  metadataUrl,
  readSettings,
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
