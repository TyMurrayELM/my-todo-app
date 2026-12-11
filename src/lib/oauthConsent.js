// "Connect an app" requests (for example Claude's to-do connector).
//
// When an outside app asks to connect, Supabase sends the browser to this site
// with ?authorization_id=... in the address. If the visitor first has to sign
// in with Google, they come back on the front page without it, so the id is
// kept in the tab's own storage for that round trip, and only for a few minutes.

export const CONSENT_KEY = 'tabsConnectRequest';
export const CONSENT_MAX_AGE_MS = 10 * 60 * 1000;

const isAuthorizationId = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9._~-]{1,200}$/.test(value);

// The pending request's id for this page load, or null.
export const readConsentRequest = (search, storage, now = Date.now()) => {
  const fromAddress = new URLSearchParams(search || '').get('authorization_id');
  if (isAuthorizationId(fromAddress)) return fromAddress;

  try {
    const saved = JSON.parse(storage?.getItem(CONSENT_KEY) || 'null');
    if (
      saved &&
      isAuthorizationId(saved.id) &&
      typeof saved.at === 'number' &&
      now - saved.at >= 0 &&
      now - saved.at <= CONSENT_MAX_AGE_MS
    ) {
      return saved.id;
    }
    if (saved) storage.removeItem(CONSENT_KEY);
  } catch {
    // unreadable or blocked storage: there is no pending request
  }
  return null;
};

// True when the visitor arrived straight from the outside app, already signed
// in here from some earlier visit. They have not picked an account for this
// request, and with more than one tabs.day account (work and personal) the
// one this browser happens to be signed in to may be the wrong one, so the
// page asks before going on. False after the round trip through Google's
// sign-in, where they have just picked the account.
export const needsAccountCheck = (search) =>
  isAuthorizationId(new URLSearchParams(search || '').get('authorization_id'));

// Remember the request while the visitor signs in.
export const saveConsentRequest = (id, storage, now = Date.now()) => {
  try {
    storage.setItem(CONSENT_KEY, JSON.stringify({ id, at: now }));
  } catch {
    // storage blocked: the visitor will have to start again from the app
  }
};

export const clearConsentRequest = (storage) => {
  try {
    storage.removeItem(CONSENT_KEY);
  } catch {
    // nothing to clear
  }
};

// The site an address belongs to ("claude.ai"), for showing where the visitor
// will be sent. Empty when the address is not a web address.
export const hostOf = (address) => {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.host : '';
  } catch {
    return '';
  }
};
