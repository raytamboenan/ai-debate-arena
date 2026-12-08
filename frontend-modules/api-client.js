(function (window, document) {
  'use strict';

  const config = window.ADA_CONFIG || {};
  const meta = document && document.querySelector ? document.querySelector('meta[name="ada-video-api-base"]') : null;
  const aiMeta = document && document.querySelector ? document.querySelector('meta[name="ada-ai-api-base"]') : null;
  const apiBase = String(config.videoApiBase || (meta && meta.content) || '').replace(/\/$/, '');
  const aiApiBase = String(config.aiApiBase || (aiMeta && aiMeta.content) || apiBase).replace(/\/$/, '');

  function hasTokenProvider() {
    return Boolean(window.ADA_AUTH && typeof window.ADA_AUTH.getAccessToken === 'function');
  }

  function hasActiveSession() {
    return hasTokenProvider() && (
      typeof window.ADA_AUTH.isAuthenticated !== 'function' ||
      window.ADA_AUTH.isAuthenticated()
    );
  }

  async function request(path, options, baseOverride) {
    const baseUrl = baseOverride || apiBase;
    if (!baseUrl) {
      throw new Error(baseOverride === undefined ? 'Backend Video Studio belum dikonfigurasi.' : 'Backend AI Debate belum dikonfigurasi.');
    }
    if (!hasTokenProvider()) {
      throw new Error('Identity provider belum terhubung. Access token tidak boleh disimpan di localStorage.');
    }

    const token = await window.ADA_AUTH.getAccessToken();
    const cookieAuth = Boolean(window.ADA_AUTH && window.ADA_AUTH.usesCookies);
    if (!cookieAuth && (!token || typeof token !== 'string')) {
      throw new Error('Sesi login tidak tersedia. Silakan login kembali.');
    }

    const settings = options || {};
    const authHeaders = token && typeof token === 'string' ? { Authorization: 'Bearer ' + token } : {};
    const headers = Object.assign({ 'Content-Type': 'application/json' }, settings.headers || {}, authHeaders);
    const response = await fetch(baseUrl + path, Object.assign({
      method: 'GET',
      credentials: cookieAuth ? 'include' : 'omit',
      cache: 'no-store',
      headers: headers
    }, settings, { headers: headers, credentials: cookieAuth ? 'include' : 'omit' }));
    const payload = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      const detail = payload && payload.error && payload.error.message;
      throw new Error(detail || 'Permintaan Video Studio gagal (' + response.status + ').');
    }
    return payload;
  }

  window.ADAVideoStudioAPI = Object.freeze({
    isConfigured: function () { return Boolean(apiBase); },
    isReady: function () { return Boolean(apiBase) && hasActiveSession(); },
    isAIConfigured: function () { return Boolean(aiApiBase); },
    isAIReady: function () { return Boolean(aiApiBase) && hasActiveSession(); },
    createProject: function (payload, idempotencyKey) {
      return request('/api/v1/video-projects', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(payload)
      });
    },
    getProject: function (projectId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId));
    },
    updateProject: function (projectId, patch) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId), {
        method: 'PATCH', body: JSON.stringify(patch)
      });
    },
    deleteProject: function (projectId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId), { method: 'DELETE' });
    },
    createUploadUrl: function (projectId, payload) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/assets/upload-url', {
        method: 'POST', body: JSON.stringify(payload)
      });
    },
    uploadAsset: async function (projectId, file, kind, sha256, metadata) {
      const intent = await request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/assets/upload-url', {
        method: 'POST',
        body: JSON.stringify({
          kind: kind,
          filename: file.name,
          contentType: kind === 'music_bed' ? (/\.wav$/i.test(file.name) ? 'audio/wav' : 'audio/mpeg') : (file.type || (kind === 'listener_reaction' ? 'video/mp4' : file.type)),
          sizeBytes: file.size,
          sha256: sha256,
          metadata: metadata
        })
      });
      const uploaded = await fetch(intent.uploadUrl, {
        method: 'PUT',
        headers: intent.headers,
        body: file,
        credentials: 'omit'
      });
      if (!uploaded.ok) throw new Error('Upload media gagal (' + uploaded.status + ').');
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/assets/' + encodeURIComponent(intent.assetId) + '/complete', { method: 'POST' });
    },
    completeUpload: function (projectId, assetId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/assets/' + encodeURIComponent(assetId) + '/complete', { method: 'POST' });
    },
    createDownloadUrl: function (projectId, assetId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/assets/' + encodeURIComponent(assetId) + '/download-url');
    },
    getJob: function (jobId) {
      return request('/api/v1/render-jobs/' + encodeURIComponent(jobId));
    },
    cancelJob: function (jobId) {
      return request('/api/v1/render-jobs/' + encodeURIComponent(jobId) + '/cancel', { method: 'POST' });
    },
    createPreview: function (projectId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/preview', { method: 'POST' });
    },
    startRender: function (projectId) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/render', { method: 'POST' });
    },

    getJudgeConfiguration: function () {
      return request('/api/v1/judge-providers/status');
    },
    requestEvaluations: function (matchId, turnId, matchSnapshot, idempotencyKey) {
      return request('/api/v1/matches/' + encodeURIComponent(matchId) + '/turns/' + encodeURIComponent(turnId) + '/evaluations', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ matchSnapshot: matchSnapshot })
      });
    },
    createManualEvaluation: function (matchId, turnId, matchSnapshot, idempotencyKey) {
      return request('/api/v1/matches/' + encodeURIComponent(matchId) + '/turns/' + encodeURIComponent(turnId) + '/evaluations/manual', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ matchSnapshot: matchSnapshot })
      });
    },
    getTurnEvaluations: function (matchId, turnId, responseHash) {
      const query = responseHash ? '?responseHash=' + encodeURIComponent(responseHash) : '';
      return request('/api/v1/matches/' + encodeURIComponent(matchId) + '/turns/' + encodeURIComponent(turnId) + '/evaluations' + query);
    },
    getEvaluationBatch: function (batchId) {
      return request('/api/v1/evaluation-batches/' + encodeURIComponent(batchId));
    },
    retryJudge: function (batchId, judgeId) {
      return request('/api/v1/evaluation-batches/' + encodeURIComponent(batchId) + '/judges/' + encodeURIComponent(judgeId) + '/retry', { method: 'POST' });
    },
    saveManualJudgeEvaluation: function (batchId, judgeId, scores, rationale) {
      return request('/api/v1/evaluation-batches/' + encodeURIComponent(batchId) + '/judges/' + encodeURIComponent(judgeId) + '/manual', {
        method: 'PUT',
        body: JSON.stringify({ scores: scores, rationale: rationale })
      });
    },
    getAIDebateConfiguration: function () {
      return request('/api/v1/ai-debate-providers/status', null, aiApiBase);
    },
    startAIDebate: function (payload, idempotencyKey) {
      return request('/api/v1/ai-debates', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(payload)
      }, aiApiBase);
    },
    getAIDebates: function (limit) {
      return request('/api/v1/ai-debates?limit=' + encodeURIComponent(limit || 20), null, aiApiBase);
    },
    getAIDebate: function (matchId) {
      return request('/api/v1/ai-debates/' + encodeURIComponent(matchId), null, aiApiBase);
    },
    cancelAIDebate: function (matchId) {
      return request('/api/v1/ai-debates/' + encodeURIComponent(matchId) + '/cancel', { method: 'POST' }, aiApiBase);
    },
    retryAIDebate: function (matchId) {
      return request('/api/v1/ai-debates/' + encodeURIComponent(matchId) + '/retry', { method: 'POST' }, aiApiBase);
    },
    getMediaConfiguration: function () {
      return request('/api/v1/media-providers/status');
    },
    getMediaLibrary: function () {
      return request('/api/v1/media-library');
    },
    previewVoice: function (voiceId) {
      return request('/api/v1/media/voice-preview', {
        method: 'POST',
        body: JSON.stringify({ voiceId: voiceId })
      });
    },
    estimateMediaGeneration: function (projectId, payload) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/media-estimate', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
    },
    generateMedia: function (projectId, payload, confirmedEstimatedCostUsd, idempotencyKey) {
      return request('/api/v1/video-projects/' + encodeURIComponent(projectId) + '/media-generation', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(Object.assign({}, payload, {
          confirmedEstimatedCostUsd: confirmedEstimatedCostUsd
        }))
      });
    },
  });
})(window, document);
