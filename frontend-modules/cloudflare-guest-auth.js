(function (window, document) {
  'use strict';

  var apiMeta = document.querySelector('meta[name="ada-ai-api-base"]');
  var apiBase = apiMeta ? String(apiMeta.content || '').replace(/\/$/, '') : '';
  var ready = false;
  var pending = null;

  function updateUI() {
    var button = document.getElementById('auth-login-button');
    var status = document.getElementById('auth-session-status');
    if (button) {
      button.disabled = !apiBase;
      button.textContent = ready ? 'Keluar' : 'Sesi Tamu';
    }
    if (status) {
      status.innerHTML = ready ? '<i></i> GUEST SESSION AKTIF' : '<i></i> MENYIAPKAN SESI';
      status.classList.toggle('auth-session-active', ready);
    }
  }

  function dispatchState() {
    updateUI();
    window.dispatchEvent(new Event('ada:auth-state-changed'));
  }

  async function initialize() {
    if (!apiBase) throw new Error('Alamat backend AI belum dikonfigurasi.');
    if (ready) return true;
    if (pending) return pending;
    pending = fetch(apiBase + '/api/v1/session', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    }).then(async function (response) {
      var payload = await response.json().catch(function () { return {}; });
      if (!response.ok) {
        var detail = payload && payload.error && payload.error.message;
        throw new Error(detail || 'Sesi tamu gagal dibuat (' + response.status + ').');
      }
      ready = true;
      dispatchState();
      return true;
    }).catch(function (error) {
      ready = false;
      dispatchState();
      throw error;
    }).finally(function () {
      pending = null;
    });
    return pending;
  }

  async function logout() {
    if (apiBase) {
      await fetch(apiBase + '/api/v1/session', {
        method: 'DELETE',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }
      }).catch(function () {});
    }
    ready = false;
    dispatchState();
    return true;
  }

  function getAccessToken() {
    if (!ready) throw new Error('Sesi tamu belum aktif. Silakan aktifkan sesi kembali.');
    return null;
  }

  document.getElementById('auth-login-button').addEventListener('click', function () {
    var action = ready ? logout() : initialize();
    Promise.resolve(action).catch(function (error) {
      var toast = document.getElementById('toast');
      if (toast) {
        toast.textContent = error && error.message ? error.message : 'Sesi tamu gagal disiapkan.';
        toast.classList.add('show');
      }
    });
  });

  window.ADA_AUTH = Object.freeze({
    usesCookies: true,
    getAccessToken: getAccessToken,
    isAuthenticated: function () { return ready; },
    isConfigured: function () { return Boolean(apiBase); },
    login: initialize,
    logout: logout,
    initialize: initialize
  });

  updateUI();
  void initialize().catch(function (error) {
    var status = document.getElementById('auth-session-status');
    if (status) {
      status.innerHTML = '<i></i> BACKEND BELUM TERHUBUNG';
      status.classList.remove('auth-session-active');
    }
    var toast = document.getElementById('toast');
    if (toast) {
      toast.textContent = error && error.message ? error.message : 'Backend AI belum dapat dihubungi.';
      toast.classList.add('show');
    }
  });
})(window, document);
