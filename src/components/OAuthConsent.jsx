import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { logError } from '../lib/log';
import {
  clearConsentRequest,
  hostOf,
  needsAccountCheck,
  saveConsentRequest,
} from '../lib/oauthConsent';

// Sends the visitor back to the app that asked. False when it gave no usable
// address to go back to.
const goBack = (address) => {
  clearConsentRequest(sessionStorage);
  if (!hostOf(address)) return false;
  window.location.assign(address);
  return true;
};

const NO_WAY_BACK = 'The app did not say where to send you back to. You can close this page.';

// Shown instead of the app when an outside app (for example Claude's to-do
// connector) asks to connect to this account. The visitor signs in if needed,
// sees which app is asking and which account it would get, and allows it or not.
//
// Someone already signed in is first asked whether this is the account to
// connect. Reading the request is what answers it for an app the account has
// allowed before, so without that question a second tabs.day account could
// never be chosen: the app was sent straight back, connected to whichever
// account the browser was in (seen 2026-12-11).
export default function OAuthConsent({ authorizationId }) {
  // 'loading' | 'signed-out' | 'confirm' | 'ready' | 'working' | 'error'
  const [status, setStatus] = useState('loading');
  const [details, setDetails] = useState(null);
  const [account, setAccount] = useState('');
  const [message, setMessage] = useState('');

  // Reads the request as the signed-in account. For an app this account has
  // allowed before, this is also what sends the visitor back, connected.
  const proceed = useCallback(async () => {
    try {
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
      if (error) throw error;
      if (!('authorization_id' in data)) {
        // Already allowed earlier: straight back to the app
        if (!goBack(data.redirect_url)) {
          setMessage(NO_WAY_BACK);
          setStatus('error');
        }
        return;
      }
      setDetails(data);
      setStatus('ready');
    } catch (error) {
      logError('Error loading the connect request:', error);
      clearConsentRequest(sessionStorage);
      setMessage(
        'This request could not be loaded. It may have expired. Go back to the app that sent you here and try connecting again.'
      );
      setStatus('error');
    }
  }, [authorizationId]);

  const load = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) {
        setStatus('signed-out');
        return;
      }
      if (needsAccountCheck(window.location.search)) {
        setAccount(session.user?.email || 'this account');
        setStatus('confirm');
        return;
      }
    } catch (error) {
      logError('Error reading the sign-in:', error);
      setStatus('signed-out');
      return;
    }
    // Back from Google's sign-in: the account was picked a moment ago
    await proceed();
  }, [proceed]);

  const continueAsAccount = async () => {
    setStatus('working');
    await proceed();
  };

  useEffect(() => {
    // Loads the request once the page knows who is signed in
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const signIn = async () => {
    // Google sends the visitor back to the front page; keep the request for then
    saveConsentRequest(authorizationId, sessionStorage);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        queryParams: { prompt: 'select_account' },
        redirectTo: window.location.origin,
      },
    });
    if (error) {
      logError('Error signing in:', error);
      setMessage('Signing in did not work. Please try again.');
      setStatus('error');
    }
  };

  const switchAccount = async () => {
    setStatus('working');
    // This browser only: the account being left may have its own connection
    // to Claude, which a full sign-out would end
    await supabase.auth.signOut({ scope: 'local' });
    setDetails(null);
    setStatus('signed-out');
  };

  const decide = async (allow) => {
    setStatus('working');
    try {
      const { data, error } = allow
        ? await supabase.auth.oauth.approveAuthorization(authorizationId, {
            skipBrowserRedirect: true,
          })
        : await supabase.auth.oauth.denyAuthorization(authorizationId, {
            skipBrowserRedirect: true,
          });
      if (error) throw error;
      if (!goBack(data.redirect_url)) {
        setMessage(NO_WAY_BACK);
        setStatus('error');
      }
    } catch (error) {
      logError('Error answering the connect request:', error);
      setMessage('That did not go through. Go back to the app and try connecting again.');
      setStatus('error');
    }
  };

  const appName = details?.client?.name || 'An app';
  const backTo = hostOf(details?.redirect_uri);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-sm p-8 rounded-2xl bg-white border-2 border-gray-200 shadow-lg">
        <h1 className="text-2xl font-bold text-center mb-2 text-gray-800">tabs.day</h1>

        {status === 'loading' && <p className="text-center text-gray-600">Loading…</p>}

        {status === 'signed-out' && (
          <>
            <p className="text-center text-gray-600 mb-6">
              An app is asking to connect to your tabs.day account. Sign in to see the request.
            </p>
            <button
              onClick={signIn}
              className="w-full flex items-center justify-center px-6 py-3 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors shadow-sm"
            >
              <img src="https://www.google.com/favicon.ico" alt="Google" className="w-5 h-5 mr-3" />
              <span className="text-gray-600 font-medium">Continue with Google</span>
            </button>
          </>
        )}

        {(status === 'confirm' || (status === 'working' && !details)) && (
          <>
            <p className="text-center text-gray-800 text-lg font-semibold mb-4">
              Connect this account?
            </p>
            <div className="text-sm text-gray-600 space-y-3 mb-6">
              <p>
                An app is asking to connect to tabs.day. You are signed in as{' '}
                <span className="font-medium text-gray-800 break-all">{account}</span>.
              </p>
              <p>
                The app gets this account&apos;s to-dos. If you meant another account, switch first.
              </p>
            </div>
            <div className="space-y-2">
              <button
                onClick={continueAsAccount}
                disabled={status === 'working'}
                className="w-full px-6 py-3 bg-gray-800 text-white font-medium rounded-lg hover:bg-gray-700 transition-colors disabled:opacity-50"
              >
                Continue with this account
              </button>
              <button
                onClick={switchAccount}
                disabled={status === 'working'}
                className="w-full px-6 py-3 bg-white border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                Use a different account
              </button>
            </div>
          </>
        )}

        {(status === 'ready' || status === 'working') && details && (
          <>
            <p className="text-center text-gray-800 text-lg font-semibold mb-4">
              Let {appName} use your to-dos?
            </p>
            <div className="text-sm text-gray-600 space-y-3 mb-6">
              <p>
                Account: <span className="font-medium text-gray-800">{details.user?.email}</span>
              </p>
              <p>
                {appName} will be able to see and change this account&apos;s tabs.day data, as if it
                were signed in as you.
              </p>
              {backTo && (
                <p>
                  After you choose, you go back to{' '}
                  <span className="font-medium text-gray-800">{backTo}</span>.
                </p>
              )}
            </div>
            <div className="space-y-2">
              <button
                onClick={() => decide(true)}
                disabled={status === 'working'}
                className="w-full px-6 py-3 bg-gray-800 text-white font-medium rounded-lg hover:bg-gray-700 transition-colors disabled:opacity-50"
              >
                Allow
              </button>
              <button
                onClick={() => decide(false)}
                disabled={status === 'working'}
                className="w-full px-6 py-3 bg-white border border-gray-300 text-gray-700 font-medium rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                Don&apos;t allow
              </button>
              <button
                onClick={switchAccount}
                disabled={status === 'working'}
                className="w-full px-6 py-2 text-sm text-gray-500 hover:text-gray-700 disabled:opacity-50"
              >
                Use a different account
              </button>
            </div>
          </>
        )}

        {status === 'error' && <p className="text-center text-gray-600">{message}</p>}
      </div>
    </div>
  );
}
