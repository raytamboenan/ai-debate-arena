(function (window) {
  'use strict';

  const config = window.ADA_CONFIG || {};
  const apiBase = String(config.videoApiBase || '').replace(/\/$/, '');

  async function request(path, options) {
    if (!apiBase) {
      throw new Error('Backend Video Studio belum dikonfigurasi. Mode Phase 1 hanya menyimpan draft lokal.');
    }
    const response = await fetch(apiBase + path, Object.assign({
      method: 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' }
    }, options || {}));
    const payload = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      throw new Error(payload.message || 'Permintaan Video Studio gagal (' + response.status + ').');
    }
    return payload;
  }

  window.ADAVideoStudioAPI = Object.freeze({
    isConfigured: function () { return Boolean(apiBase); },
    createProject: function (payload) {
      return request('/api/v1/video-projects', { method: 'POST', body: JSON.stringify(payload) });
    },
    getProject: function (projectId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId));
    },
    updateProject: function (projectId, patch) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId), {
        method: 'PATCH', body: JSON.stringify(patch)
      });
    },
    createPreview: function (projectId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/preview', { method: 'POST' });
    },
    startRender: function (projectId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/render', { method: 'POST' });
    }
  });
})(window);
