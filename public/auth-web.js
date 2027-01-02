// Shared web-auth helpers for the static pages (landing, dashboard, reset, verify).
// Plain <script> (no modules) → exposes window.MMAuth.
(function (global) {
  var unavailableMessage = 'Web accounts are unavailable because the hosted account service is not configured for this deployment.';
  var TOKEN_ORIGIN_KEY = 'mm-jwt-origin';
  function isLoopbackOrigin(value) {
    return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/?$/i.test(value);
  }
  function safeOrigin(raw, allowLoopback) {
    var value = String(raw || '').trim();
    if (allowLoopback && isLoopbackOrigin(value)) {
      try { return new URL(value).origin; } catch (e) { return ''; }
    }
    if (!/^https:\/\/[^/?#@\\\s]+\/?$/i.test(value)) return '';
    try {
      var url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash
          || /^(?:localhost\.?|.*\.localhost\.?|127\.|0\.0\.0\.0$|\[::1\]$)/i.test(url.hostname)) return '';
      return url.origin;
    } catch (e) { return ''; }
  }
  function resolveApiBase() {
    var origin = global.location && global.location.origin || '';
    var local = isLoopbackOrigin(origin);
    var explicit = global.MOCKMATE_API_BASE;
    if (!explicit && global.document) {
      var meta = global.document.querySelector('meta[name="mockmate-api-base"]');
      explicit = meta && meta.content;
    }
    if (explicit) return safeOrigin(explicit, local);

    // Local static pages use the companion auth backend on :4000 even when the
    // same public output was built with a hosted web origin. A hosted static site
    // MUST name an API explicitly: Vercel's static origin is not an auth backend.
    if (local) {
      return (global.location.protocol || 'http:') + '//' + global.location.hostname + ':4000';
    }
    return safeOrigin(global.MOCKMATE_WEB_AUTH_API_BASE, false);
  }
  var API = resolveApiBase();

  // Static web auth is tab-scoped, not persistent-at-rest. Electron/mobile use their
  // native secure stores. sessionStorage also prevents stale bearer tokens surviving
  // browser restarts on shared machines.
  // Bind a token to the issuing API. Unbound legacy tokens and tokens from a
  // different endpoint are not forwarded after the deployment is reconfigured.
  function token() { try { return API && sessionStorage.getItem(TOKEN_ORIGIN_KEY) === API ? sessionStorage.getItem('mm-jwt') : null; } catch (e) { return null; } }
  function setToken(t) {
    try {
      if (!t || !API) { clearToken(); return false; }
      sessionStorage.setItem('mm-jwt', t);
      sessionStorage.setItem(TOKEN_ORIGIN_KEY, API);
      return token() === t;
    } catch (e) { clearToken(); return false; }
  }
  function clearToken() { try { sessionStorage.removeItem('mm-jwt'); sessionStorage.removeItem(TOKEN_ORIGIN_KEY); } catch (e) {} }

  var onUnauthorized = null;
  function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

  async function api(path, opts) {
    opts = opts || {};
    if (!API) throw Object.assign(new Error(unavailableMessage), { code: 'auth_not_configured' });
    var headers = { 'Content-Type': 'application/json' };
    var credential = opts.auth ? opts.candidateToken || token() : null;
    if (credential) headers.Authorization = 'Bearer ' + credential;
    var res;
    try {
      res = await fetch(API + path, {
        method: opts.method || 'GET', headers: headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        credentials: 'include', referrerPolicy: 'no-referrer', redirect: 'error'
      });
    } catch (e) { throw Object.assign(new Error('Can’t reach the account service. Try again in a moment.'), { network: true }); }
    var data = null; try { data = await res.json(); } catch (e) {}
    if (res.status === 401 && opts.auth) {
      // A rejected candidate sign-in or a late response for an older session
      // must not revoke a different current credential.
      if (!opts.candidateToken && credential === token()) { clearToken(); if (onUnauthorized) onUnauthorized(); }
      throw Object.assign(new Error('Your session expired. Please sign in again.'), { status: 401 });
    }
    if (!res.ok) {
      var message = (data && data.error) || (res.status === 404 ? 'The configured account service could not be found.' : 'The account service could not complete the request. Try again.');
      throw Object.assign(new Error(message), { status: res.status });
    }
    if (!data || typeof data !== 'object') throw new Error('The account service returned an invalid response. Try again.');
    return data;
  }

  async function verifySession(candidate) {
    if (typeof candidate !== 'string' || !candidate) throw new Error('Sign-in did not return a session. Please try again.');
    var me = await api('/auth/me', { auth: true, candidateToken: candidate });
    if (!me.user || !me.user.id) throw new Error('The account service did not return an account. Please try again.');
    return me;
  }
  function errorMessage(error, fallback) { return error && error.message || fallback || 'Could not reach the account service.'; }

  async function consumeOAuthRedirectToken(options) {
    options = options || {};
    var canCommit = typeof options.canCommit === 'function' ? options.canCommit : function () { return true; };
    if (!API || !global.location || !global.location.search) return null;
    var params = new URLSearchParams(global.location.search);
    var code = params.get('code');
    if (!code) return null;
    params.delete('code');
    var query = params.toString();
    var cleanUrl = (global.location.pathname || '/') + (query ? '?' + query : '') + (global.location.hash || '');
    if (!global.history || typeof global.history.replaceState !== 'function') {
      throw new Error('This browser could not remove the sign-in code from the address bar. Please try again.');
    }
    // Scrub before exchange so a transient network failure cannot leave the
    // one-time code in history. Never put the resulting JWT in a URL.
    global.history.replaceState({}, '', cleanUrl);
    var data = await api('/auth/google/exchange', { method: 'POST', body: { code: code } });
    if (!canCommit()) return null;
    if (!data || typeof data.token !== 'string' || !data.token) throw new Error('Sign-in did not return a session. Please try again.');
    // Verify the candidate before replacing any existing browser credential.
    var me = await verifySession(data.token);
    // A password login or closed auth dialog may have won while either request
    // was in flight. Do not publish the callback's token into that newer state.
    if (!canCommit()) return null;
    if (!setToken(data.token)) throw new Error('This browser could not save your session. Check storage settings and try again.');
    return me;
  }

  function initials(name, email) {
    var s = (name || email || '?').trim(); var p = s.split(/[\s@.]+/).filter(Boolean);
    return ((p[0] && p[0][0] || '') + (p[1] && p[1][0] || '')).toUpperCase() || '?';
  }
  function planLabel(plan) { return plan === 'max' ? 'Max ✦' : plan === 'pro' ? 'Pro ✦' : 'Free'; }
  function greeting() { var h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }

  global.MMAuth = {
    API: API, available: Boolean(API), unavailableMessage: unavailableMessage, errorMessage: errorMessage,
    token: token, setToken: setToken, clearToken: clearToken, verifySession: verifySession,
    consumeOAuthRedirectToken: consumeOAuthRedirectToken,
    setUnauthorizedHandler: setUnauthorizedHandler, api: api,
    initials: initials, planLabel: planLabel, greeting: greeting,
  };
})(window);
