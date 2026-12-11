import { describe, it, expect } from 'vitest';
import {
  CONSENT_KEY,
  CONSENT_MAX_AGE_MS,
  clearConsentRequest,
  hostOf,
  needsAccountCheck,
  readConsentRequest,
  saveConsentRequest,
} from './oauthConsent';

const fakeStorage = (initial = {}) => {
  const items = { ...initial };
  return {
    getItem: (key) => (key in items ? items[key] : null),
    setItem: (key, value) => {
      items[key] = String(value);
    },
    removeItem: (key) => {
      delete items[key];
    },
    items,
  };
};

const NOW = 1_800_000_000_000;

describe('readConsentRequest', () => {
  it('reads the id from the address', () => {
    expect(readConsentRequest('?authorization_id=abc-123_x', fakeStorage())).toBe('abc-123_x');
    expect(readConsentRequest('?foo=1&authorization_id=abc', fakeStorage())).toBe('abc');
  });

  it('is null on an ordinary page load', () => {
    expect(readConsentRequest('', fakeStorage())).toBeNull();
    expect(readConsentRequest('?code=xyz', fakeStorage())).toBeNull();
    expect(readConsentRequest(undefined, undefined)).toBeNull();
  });

  it('ignores ids that are not plain tokens', () => {
    expect(readConsentRequest('?authorization_id=', fakeStorage())).toBeNull();
    expect(readConsentRequest('?authorization_id=a%20b', fakeStorage())).toBeNull();
    expect(readConsentRequest('?authorization_id=<script>', fakeStorage())).toBeNull();
    expect(readConsentRequest(`?authorization_id=${'a'.repeat(201)}`, fakeStorage())).toBeNull();
  });

  it('picks the request back up after the Google sign-in round trip', () => {
    const storage = fakeStorage();
    saveConsentRequest('abc', storage, NOW);
    expect(readConsentRequest('?code=from-google', storage, NOW + 60_000)).toBe('abc');
  });

  it('prefers the address over a saved request', () => {
    const storage = fakeStorage();
    saveConsentRequest('old', storage, NOW);
    expect(readConsentRequest('?authorization_id=new', storage, NOW)).toBe('new');
  });

  it('drops a saved request once it is stale, from the future, or damaged', () => {
    const stale = fakeStorage();
    saveConsentRequest('abc', stale, NOW);
    expect(readConsentRequest('', stale, NOW + CONSENT_MAX_AGE_MS + 1)).toBeNull();
    expect(stale.items[CONSENT_KEY]).toBeUndefined();

    const future = fakeStorage();
    saveConsentRequest('abc', future, NOW + 5000);
    expect(readConsentRequest('', future, NOW)).toBeNull();

    expect(readConsentRequest('', fakeStorage({ [CONSENT_KEY]: 'not json' }), NOW)).toBeNull();
    expect(
      readConsentRequest('', fakeStorage({ [CONSENT_KEY]: '{"id":"a b","at":1}' }), NOW)
    ).toBeNull();
  });

  it('copes with storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readConsentRequest('', broken)).toBeNull();
    expect(() => saveConsentRequest('abc', broken)).not.toThrow();
    expect(() => clearConsentRequest(broken)).not.toThrow();
  });
});

describe('clearConsentRequest', () => {
  it('forgets the saved request', () => {
    const storage = fakeStorage();
    saveConsentRequest('abc', storage, NOW);
    clearConsentRequest(storage);
    expect(readConsentRequest('', storage, NOW)).toBeNull();
  });
});

describe('needsAccountCheck', () => {
  it('asks which account when the visitor comes straight from the app', () => {
    expect(needsAccountCheck('?authorization_id=abc123')).toBe(true);
    expect(needsAccountCheck('?x=1&authorization_id=abc_DEF-9.~')).toBe(true);
  });

  it('does not ask again after the round trip through Google sign-in', () => {
    // Back on the front page: the id is in the tab's storage, not the address
    expect(needsAccountCheck('')).toBe(false);
    expect(needsAccountCheck(undefined)).toBe(false);
    expect(needsAccountCheck('?code=xyz')).toBe(false);
  });

  it('ignores an id that could not be a real one', () => {
    expect(needsAccountCheck('?authorization_id=')).toBe(false);
    expect(needsAccountCheck('?authorization_id=a%20b')).toBe(false);
    expect(needsAccountCheck(`?authorization_id=${'a'.repeat(201)}`)).toBe(false);
  });
});

describe('hostOf', () => {
  it('gives the site of a web address', () => {
    expect(hostOf('https://claude.ai/api/mcp/auth_callback')).toBe('claude.ai');
    expect(hostOf('http://localhost:6274/oauth/callback')).toBe('localhost:6274');
  });

  it('is empty for anything else', () => {
    expect(hostOf('javascript:alert(1)')).toBe('');
    expect(hostOf('not a url')).toBe('');
    expect(hostOf(undefined)).toBe('');
  });
});
