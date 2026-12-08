(function (window, document) {
  'use strict';

  var authMode = document.querySelector('meta[name="ada-auth-mode"]');
  if (authMode && authMode.content === 'cloudflare-guest') return;

  var accessToken = null;
  var expiresAt = 0;
  var tokenExpiryTimer = null;
  var config = readConfig();
  var keys = {
    state: 'ada.oidc.state',
    verifier: 'ada.oidc.verifier',
    nonce: 'ada.oidc.nonce'
  };

  function meta(name) {
    var element = document.querySelector('meta[name="' + name + '"]');
    return element ? String(element.content || '').trim() : '';
  }

  function readConfig() {
    return {
      issuer: meta('ada-auth-issuer'),
      clientId: meta('ada-auth-client-id'),
      audience: meta('ada-auth-audience'),
      authorizationEndpoint: meta('ada-auth-authorization-endpoint'),
      tokenEndpoint: meta('ada-auth-token-endpoint'),
      redirectUri: meta('ada-auth-redirect-uri') || (window.location.origin + window.location.pathname),
      scope: meta('ada-auth-scope') || 'openid profile email'
    };
  }

  function configured() {
    return Boolean(config.issuer && config.clientId && config.authorizationEndpoint && config.tokenEndpoint && config.redirectUri);
  }

  function randomString(byteLength) {
    var bytes = new Uint8Array(byteLength);
    window.crypto.getRandomValues(bytes);
    return base64Url(bytes);
  }

  function base64Url(bytes) {
    var binary = '';
    for (var index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
    return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  async function challengeFor(verifier) {
    var digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return base64Url(new Uint8Array(digest));
  }

  function decodeJwtPayload(token) {
    try {
      var segment = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (segment.length % 4) segment += '=';
      return JSON.parse(window.atob(segment));
    } catch (_) {
      return null;
    }
  }

  function cleanCallbackUrl() {
    var url = new URL(window.location.href);
    url.searchParams.delete('code');
    url.searchParams.delete('state');
    url.searchParams.delete('session_state');
    url.searchParams.delete('iss');
    url.searchParams.delete('error');
    url.searchParams.delete('error_description');
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
  }

  function dispatchState() {
    updateUI();
    window.dispatchEvent(new Event('ada:auth-state-changed'));
  }

  function updateUI() {
    var button = document.getElementById('auth-login-button');
    var status = document.getElementById('auth-session-status');
    var authenticated = Boolean(accessToken && Date.now() < expiresAt);
    if (status) {
      status.innerHTML = authenticated ? '<i></i> AUTHENTICATED' : '<i></i> LOGIN DIPERLUKAN';
      status.classList.toggle('auth-session-active', authenticated);
    }
    if (button) {
      button.disabled = !configured();
      button.textContent = authenticated ? 'Logout' : 'Login';
      button.title = configured() ? (authenticated ? 'Akhiri sesi pada tab ini' : 'Login melalui identity provider') : 'Konfigurasi OIDC belum diisi';
    }
  }

  async function login() {
    if (!configured()) throw new Error('Konfigurasi identity provider OIDC belum diisi pada halaman deployment.');
    if (!window.crypto || !window.crypto.subtle || !window.crypto.getRandomValues) {
      throw new Error('Browser ini tidak mendukung PKCE yang dibutuhkan untuk login aman.');
    }
    var verifier = randomString(64);
    var state = randomString(32);
    var nonce = randomString(32);
    var challenge = await challengeFor(verifier);
    window.sessionStorage.setItem(keys.state, state);
    window.sessionStorage.setItem(keys.verifier, verifier);
    window.sessionStorage.setItem(keys.nonce, nonce);

    var url = new URL(config.authorizationEndpoint);
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', config.redirectUri);
    url.searchParams.set('scope', config.scope);
    if (config.audience) url.searchParams.set('audience', config.audience);
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    window.location.assign(url.toString());
  }

  async function exchangeCode(code, returnedState) {
    var expectedState = window.sessionStorage.getItem(keys.state);
    var verifier = window.sessionStorage.getItem(keys.verifier);
    var expectedNonce = window.sessionStorage.getItem(keys.nonce);
    if (!expectedState || !verifier || returnedState !== expectedState) {
      throw new Error('Validasi state login gagal. Silakan mulai login kembali.');
    }

    var body = new URLSearchParams();
    body.set('grant_type', 'authorization_code');
    body.set('client_id', config.clientId);
    body.set('code', code);
    body.set('redirect_uri', config.redirectUri);
    body.set('code_verifier', verifier);

    var response = await window.fetch(config.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      credentials: 'omit',
      cache: 'no-store'
    });
    var payload = await response.json().catch(function () { return {}; });
    if (!response.ok || !payload.access_token) {
      throw new Error('Identity provider menolak pertukaran authorization code (' + response.status + ').');
    }
    if (payload.id_token && expectedNonce) {
      var idClaims = decodeJwtPayload(payload.id_token);
      if (!idClaims || idClaims.nonce !== expectedNonce) {
        throw new Error('Validasi nonce OIDC gagal. Silakan mulai login kembali.');
      }
      if (config.issuer && idClaims.iss !== config.issuer) {
        throw new Error('Issuer pada ID token tidak sesuai dengan konfigurasi.');
      }
      var audiences = Array.isArray(idClaims.aud) ? idClaims.aud : [idClaims.aud];
      if (audiences.indexOf(config.clientId) < 0) {
        throw new Error('Audience pada ID token tidak sesuai dengan client ID.');
      }
    }

    accessToken = String(payload.access_token);
    var lifetime = Math.max(60, Number(payload.expires_in || 300));
    expiresAt = Date.now() + lifetime * 1000 - 15000;
    window.clearTimeout(tokenExpiryTimer);
    tokenExpiryTimer = window.setTimeout(function () {
      accessToken = null;
      expiresAt = 0;
      dispatchState();
    }, Math.max(0, expiresAt - Date.now()));
    window.sessionStorage.removeItem(keys.state);
    window.sessionStorage.removeItem(keys.verifier);
    window.sessionStorage.removeItem(keys.nonce);
    cleanCallbackUrl();
    dispatchState();
  }

  async function initialize() {
    var url = new URL(window.location.href);
    var code = url.searchParams.get('code');
    var state = url.searchParams.get('state');
    var error = url.searchParams.get('error');
    if (error) {
      var description = url.searchParams.get('error_description') || error;
      cleanCallbackUrl();
      updateUI();
      throw new Error('Login dibatalkan oleh identity provider: ' + description);
    }
    if (code) {
      try {
        await exchangeCode(code, state);
      } catch (failure) {
        window.sessionStorage.removeItem(keys.state);
        window.sessionStorage.removeItem(keys.verifier);
        window.sessionStorage.removeItem(keys.nonce);
        cleanCallbackUrl();
        updateUI();
        throw failure;
      }
    } else {
      updateUI();
    }
  }

  function getAccessToken() {
    if (!accessToken || Date.now() >= expiresAt) {
      accessToken = null;
      expiresAt = 0;
      window.clearTimeout(tokenExpiryTimer);
      tokenExpiryTimer = null;
      dispatchState();
      throw new Error('Sesi login tidak tersedia atau sudah berakhir. Silakan login kembali.');
    }
    return accessToken;
  }

  function isAuthenticated() {
    return Boolean(accessToken && Date.now() < expiresAt);
  }

  function logout() {
    accessToken = null;
    expiresAt = 0;
    window.clearTimeout(tokenExpiryTimer);
    tokenExpiryTimer = null;
    dispatchState();
  }

  document.getElementById('auth-login-button').addEventListener('click', function () {
    if (isAuthenticated()) {
      logout();
      return;
    }
    void login().catch(function (error) {
      var toast = document.getElementById('toast');
      if (toast) {
        toast.textContent = error.message || 'Login gagal.';
        toast.classList.add('show');
      }
    });
  });

  window.ADA_AUTH = Object.freeze({
    getAccessToken: getAccessToken,
    isAuthenticated: isAuthenticated,
    isConfigured: configured,
    login: login,
    logout: logout,
    initialize: initialize
  });

  void initialize().catch(function (error) {
    var toast = document.getElementById('toast');
    if (toast) {
      toast.textContent = error.message || 'Identity provider gagal diinisialisasi.';
      toast.classList.add('show');
    }
  });
})(window, document);
