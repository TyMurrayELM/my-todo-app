import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import OAuthConsent from './components/OAuthConsent.jsx';
import { readConsentRequest } from './lib/oauthConsent';
import './index.css';

// An outside app asking to connect (see OAuthConsent) takes over the page
const connectRequest = readConsentRequest(window.location.search, sessionStorage);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {connectRequest ? <OAuthConsent authorizationId={connectRequest} /> : <App />}
  </React.StrictMode>
);
