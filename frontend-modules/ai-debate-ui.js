(function (window, document) {
  'use strict';

  var activeMatchId = null;
  var activeMatch = null;
  var configuration = null;
  var pollTimer = null;
  var pollInFlight = false;
  var matchRequestVersion = 0;
  var navigator = function () {};
  var toastTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  function api() {
    return window.ADAVideoStudioAPI || null;
  }

  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function notify(message) {
    var toast = $('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { toast.classList.remove('show'); }, 2800);
  }

  function money(value) {
    var amount = Number(value);
    return Number.isFinite(amount) ? '$' + amount.toFixed(4) : 'Belum tersedia';
  }

  function statusLabel(status) {
    var labels = {
      queued: 'Dalam antrean',
      running: 'Berjalan',
      moderating: 'Evaluasi moderator',
      final_exchange: 'Final exchange',
      closing: 'Closing statement',
      judging: 'Penilaian lima juri',
      completed: 'Selesai',
      failed: 'Gagal',
      needs_attention: 'Perlu tindakan',
      cancelled: 'Dibatalkan'
    };
    return labels[status] || status || 'Menunggu';
  }

  function isTerminal(status) {
    return ['completed', 'failed', 'needs_attention', 'cancelled'].indexOf(status) >= 0;
  }

  function updateStartButton() {
    var button = $('ai-start-button');
    if (!button) return;
    var client = api();
    var topic = String($('ai-topic').value || '').trim();
    var authReady = Boolean(client && client.isAIReady && client.isAIReady());
    var engineReady = Boolean(configuration && configuration.enabled);
    var topicReady = topic.length >= 8;
    button.disabled = !(authReady && engineReady && topicReady);
    button.textContent = !authReady
      ? 'Backend / login belum terhubung'
      : !engineReady
        ? 'Engine AI belum siap'
        : !topicReady
          ? 'Masukkan mosi minimal 8 karakter'
          : 'Mulai pertandingan Fully AI-Driven →';
  }

  function renderReadiness(config, errorMessage) {
    var status = $('ai-engine-status');
    var client = api();
    var authReady = Boolean(client && client.isAIReady && client.isAIReady());
    var configured = Boolean(client && client.isAIConfigured && client.isAIConfigured());
    var agents = config && config.agents ? config.agents : {};

    $('ai-team-a-status').textContent = agents.teamA ? agents.teamA.model + ' · siap' : 'Belum tersedia';
    $('ai-team-b-status').textContent = agents.teamB ? agents.teamB.model + ' · siap' : 'Belum tersedia';
    $('ai-moderator-status').textContent = agents.moderator ? agents.moderator.model + ' · siap' : 'Belum tersedia';
    $('ai-judges-status').textContent = config ? String(config.finalJudgeCount || 0) + '/5 profil' : 'Belum tersedia';
    $('ai-cost-estimate').textContent = config ? money(config.estimatedMaxCostUsd) : 'Belum tersedia';

    if (!authReady) {
      status.className = 'status-pill status-ai-pending';
      status.innerHTML = '<span></span> LOGIN / BACKEND BELUM SIAP';
      $('ai-readiness-title').textContent = configured ? 'Identity provider belum terhubung' : 'Backend belum dikonfigurasi';
      $('ai-readiness-message').textContent = configured
        ? 'Hubungkan identity provider agar browser dapat memperoleh access token. Token tidak disimpan di localStorage.'
        : 'Konfigurasikan alamat backend AI Debate dan identity provider terlebih dahulu.';
    } else if (config && config.enabled) {
      status.className = 'status-pill status-ai-ready';
      status.innerHTML = '<span></span> ENGINE SIAP';
      $('ai-readiness-title').textContent = 'Semua komponen siap';
      $('ai-readiness-message').textContent = 'Tiga profil agen, lima juri, antrean, dan batas biaya telah lolos pemeriksaan backend. Estimasi maksimum: ' + money(config.estimatedMaxCostUsd) + ' per pertandingan; batas per pertandingan: ' + money(config.maxMatchCostUsd) + '; budget harian global: ' + money(config.dailyBudgetUsd) + '.';
    } else {
      status.className = 'status-pill status-ai-pending';
      status.innerHTML = '<span></span> ENGINE TERKUNCI';
      $('ai-readiness-title').textContent = 'Konfigurasi belum lengkap';
      $('ai-readiness-message').textContent = errorMessage || (config && Array.isArray(config.reasons) ? config.reasons.join('; ') : 'Backend belum mengonfirmasi kesiapan engine.');
    }
    updateStartButton();
  }

  async function refreshConfiguration() {
    var client = api();
    if (!client || !client.isAIReady || !client.isAIReady()) {
      configuration = null;
      renderReadiness(null, '');
      return;
    }
    try {
      var result = await client.getAIDebateConfiguration();
      configuration = result.configuration || null;
      renderReadiness(configuration, '');
    } catch (error) {
      configuration = null;
      renderReadiness(null, error && error.message ? error.message : 'Status engine tidak dapat dimuat.');
    }
  }

  async function refreshHistory() {
    var container = $('ai-match-history');
    var client = api();
    if (!client || !client.isAIReady || !client.isAIReady()) {
      container.innerHTML = '<p class="small-muted">Riwayat AI akan tersedia setelah backend dan login terhubung.</p>';
      return;
    }
    container.innerHTML = '<p class="small-muted">Memuat riwayat pertandingan...</p>';
    try {
      var result = await client.getAIDebates(12);
      var matches = Array.isArray(result.matches) ? result.matches : [];
      if (!matches.length) {
        container.innerHTML = '<p class="small-muted">Belum ada pertandingan Fully AI-Driven.</p>';
        return;
      }
      container.innerHTML = matches.map(function (match) {
        return '<article class="ai-history-card"><div class="ai-history-copy"><strong>' + escapeHTML(match.topic) +
          '</strong><small>' + escapeHTML(statusLabel(match.status)) + ' · ' + Number(match.currentRound || 0) +
          '/' + Number(match.maxRounds || 10) + ' babak · ' + new Date(match.createdAt).toLocaleString('id-ID') +
          '</small></div><div class="ai-history-actions"><button class="button button-secondary" type="button" data-open-ai-match="' +
          escapeHTML(match.matchId) + '">Buka</button></div></article>';
      }).join('');
    } catch (error) {
      container.innerHTML = '<p class="small-muted">' + escapeHTML(error && error.message ? error.message : 'Riwayat tidak dapat dimuat.') + '</p>';
    }
  }

  function renderSetup() {
    void refreshConfiguration();
    void refreshHistory();
    updateStartButton();
  }

  function stopPolling() {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    pollTimer = window.setInterval(function () { void refreshMatch(); }, 4000);
  }

  function renderVerdict(match, completedJudges) {
    var verdict = match.finalVerdict;
    var ready = Boolean(verdict && verdict.status === 'completed' && verdict.judgeCount === 5 && completedJudges === 5);
    if (!ready) {
      return '<section class="ai-verdict-pending"><strong>' + completedJudges + '/5 juri menyelesaikan penilaian.</strong>' +
        '<p>Pemenang belum diumumkan. Verdict hanya tersedia setelah kelima juri independen menyelesaikan penilaian yang valid.</p></section>';
    }
    var teamA = verdict.teamA || {};
    var teamB = verdict.teamB || {};
    return '<section class="ai-verdict-panel"><div class="eyebrow">FINAL VERDICT · FIVE JUDGES COMPLETED</div><h3>' +
      (verdict.winner === 'DRAW' ? 'Hasil akhir: Seri' : 'Pemenang: ' + escapeHTML(verdict.winnerName)) +
      '</h3><div class="ai-verdict-scores"><div><span>TEAM A · ' + escapeHTML(teamA.side) + '</span><strong>' +
      Number(teamA.score).toFixed(2) + '/100</strong></div><div><span>TEAM B · ' + escapeHTML(teamB.side) +
      '</span><strong>' + Number(teamB.score).toFixed(2) + '/100</strong></div></div><div class="ai-verdict-criteria">' +
      (Array.isArray(verdict.criteria) ? verdict.criteria : []).map(function (item) {
        return '<div><span>' + escapeHTML(item.key) + '</span><strong>' + Number(item.scoreA).toFixed(1) +
          ' : ' + Number(item.scoreB).toFixed(1) + '</strong></div>';
      }).join('') + '</div></section>';
  }

  function renderMatchView(match) {
    var container = $('ai-debate-content');
    var turns = Array.isArray(match.turns) ? match.turns : [];
    var reviews = Array.isArray(match.roundReviews) ? match.roundReviews : [];
    var judges = Array.isArray(match.judges) ? match.judges : [];
    var completedJudges = judges.filter(function (judge) { return judge.status === 'completed'; }).length;
    var maxRounds = Number(match.maxRounds || 10);
    var progress = match.status === 'completed' ? 100 : Math.min(100, Math.round((Number(match.currentRound || 0) / Math.max(1, maxRounds)) * 100));
    var active = !isTerminal(match.status);

    var turnHTML = turns.map(function (turn) {
      var claims = Array.isArray(turn.claimsRequiringVerification) ? turn.claimsRequiringVerification : [];
      return '<article class="ai-transcript-entry"><div class="ai-transcript-meta"><strong>R' + Number(turn.round) + ' · ' +
        escapeHTML(String(turn.stage || '').replace(/_/g, ' ')) + '</strong><span>Team ' + escapeHTML(turn.team) +
        ' · ' + escapeHTML(turn.side) + '</span></div><h4>' + escapeHTML(turn.speakerName) + '</h4><p>' +
        escapeHTML(turn.response) + '</p>' +
        (claims.length ? '<div class="ai-claim-note"><strong>Klaim yang perlu diverifikasi</strong><ul>' +
          claims.map(function (item) { return '<li>' + escapeHTML(item) + '</li>'; }).join('') + '</ul></div>' : '') +
        '</article>';
    }).join('');

    var reviewHTML = reviews.map(function (review) {
      return '<article class="ai-review-card"><div class="ai-review-top"><strong>Moderator · Babak ' +
        Number(review.round) + '</strong><span>' + escapeHTML(review.effectiveDecision) +
        (review.decisionOverridden ? ' · guardrail' : '') + '</span></div><p>' + escapeHTML(review.rationale) +
        '</p>' + (review.nextRoundFocus ? '<small>Fokus berikutnya: ' + escapeHTML(review.nextRoundFocus) + '</small>' : '') +
        '</article>';
    }).join('');

    var judgeHTML = judges.map(function (judge, index) {
      var scores = judge.status === 'completed'
        ? '<div class="ai-judge-score">A ' + Number(judge.totalA).toFixed(1) + ' · B ' + Number(judge.totalB).toFixed(1) + '</div><p>' + escapeHTML(judge.rationale || '') + '</p>'
        : judge.error ? '<p class="ai-judge-error">' + escapeHTML(judge.error) + '</p>' : '<p>Menunggu evaluasi independen.</p>';
      return '<article class="ai-judge-card"><div class="ai-judge-top"><strong>Judge ' + (index + 1) +
        '</strong><span>' + escapeHTML(judge.status) + '</span></div><small>' + escapeHTML(judge.model) +
        '</small>' + scores + '</article>';
    }).join('');

    var actions = active
      ? '<button class="button button-ghost" type="button" data-ai-action="cancel">Batalkan pertandingan</button>'
      : ['failed', 'needs_attention'].indexOf(match.status) >= 0
        ? '<button class="button button-primary" type="button" data-ai-action="retry">Coba lanjutkan pertandingan</button>'
        : '';

    container.innerHTML =
      '<div class="match-header ai-match-header"><div class="match-title"><div class="eyebrow">FULLY AI-DRIVEN · ' +
      escapeHTML(statusLabel(match.status).toUpperCase()) + '</div><h2 id="ai-debate-title">' + escapeHTML(match.topic) +
      '</h2><p>Babak ' + Number(match.currentRound || 0) + ' dari ' + maxRounds + ' · ' + turns.length +
      ' respons tersimpan · ' + completedJudges + '/5 juri</p></div><div class="match-actions">' + actions + '</div></div>' +
      '<div class="ai-progress-panel panel"><div class="progress-top"><span>Status pertandingan</span><strong>' +
      escapeHTML(statusLabel(match.status)) + '</strong></div><div class="progress-track"><div class="progress-fill" style="width:' +
      progress + '%"></div></div><small>Estimasi maksimum: ' + money(match.estimatedMaxCostUsd) +
      ' · Estimasi penggunaan: ' + money(match.estimatedCostUsd) +
      (match.actualCostUsd !== null && match.actualCostUsd !== undefined ? ' · Biaya aktual: ' + money(match.actualCostUsd) : '') + '</small>' +
      (match.error ? '<p class="ai-judge-error">' + escapeHTML(match.error) + '</p>' : '') + '</div>' +
      '<div class="ai-match-columns"><section><div class="panel-heading"><div><h3>Transkrip debat</h3><p>Opening, argumentasi, final exchange, dan closing statement.</p></div></div>' +
      (turnHTML || '<div class="panel ai-match-loading"><span class="spinner"></span><p>Menunggu respons pertama dari debater AI...</p></div>') +
      '</section><aside><div class="panel-heading"><div><h3>Keputusan moderator</h3><p>Kontrol babak dan keseimbangan kesempatan.</p></div></div>' +
      (reviewHTML || '<div class="ai-review-card"><p>Moderator akan mulai mengevaluasi setelah kedua tim menyelesaikan babak pertama.</p></div>') +
      '<div class="panel-heading ai-judges-heading"><div><h3>Panel lima juri</h3><p>Penilaian akhir dilakukan secara independen.</p></div></div>' +
      (judgeHTML || '<div class="ai-review-card"><p>Lima juri akan menerima transkrip lengkap setelah closing statement.</p></div>') +
      '</aside></div>' + renderVerdict(match, completedJudges);

    if (isTerminal(match.status)) stopPolling();
  }

  function renderMatch() {
    if (!activeMatch) {
      $('ai-debate-content').innerHTML = '<div class="panel ai-match-loading"><span class="spinner"></span><p>Memuat pertandingan AI...</p></div>';
      if (activeMatchId) void refreshMatch();
      return;
    }
    renderMatchView(activeMatch);
  }

  async function refreshMatch() {
    var client = api();
    if (!activeMatchId || !client || !client.isAIReady || !client.isAIReady() || pollInFlight) return;
    pollInFlight = true;
    var requestedMatchId = activeMatchId;
    var requestedVersion = matchRequestVersion;
    try {
      var result = await client.getAIDebate(requestedMatchId);
      if (activeMatchId !== requestedMatchId || matchRequestVersion !== requestedVersion) return;
      activeMatch = result.match;
      if ($('ai-debate-view') && !$('ai-debate-view').classList.contains('hidden')) renderMatchView(activeMatch);
    } catch (error) {
      if ($('ai-debate-view') && !$('ai-debate-view').classList.contains('hidden')) {
        $('ai-debate-content').innerHTML = '<div class="panel ai-match-loading"><p>' +
          escapeHTML(error && error.message ? error.message : 'Status pertandingan tidak dapat dimuat.') +
          '</p><button class="button button-secondary" type="button" data-ai-action="refresh">Coba lagi</button></div>';
      }
    } finally {
      pollInFlight = false;
    }
  }

  function openMatch(matchId) {
    matchRequestVersion += 1;
    activeMatchId = matchId;
    activeMatch = null;
    navigator('ai-debate');
    startPolling();
  }

  async function startMatch() {
    var client = api();
    if (!client || !client.isAIReady || !client.isAIReady()) {
      notify('Backend AI dan identity provider belum terhubung.');
      updateStartButton();
      return;
    }
    var topic = String($('ai-topic').value || '').trim();
    if (topic.length < 8) {
      notify('Topik debat minimal 8 karakter.');
      return;
    }
    var button = $('ai-start-button');
    button.disabled = true;
    button.textContent = 'Menyiapkan pertandingan...';
    try {
      var nonce = window.crypto && typeof window.crypto.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : String(Date.now()) + '-' + Math.random().toString(36).slice(2, 12);
      var result = await client.startAIDebate({
        topic: topic,
        context: String($('ai-context').value || '').trim(),
        language: $('ai-language').value,
        teamASide: $('ai-team-a-side').value
      }, 'ai-debate-' + nonce);
      activeMatch = result.match;
      activeMatchId = result.match && result.match.matchId;
      matchRequestVersion += 1;
      if (!activeMatchId) throw new Error('Backend tidak mengembalikan ID pertandingan.');
      navigator('ai-debate');
      renderMatch();
      startPolling();
      notify('Pertandingan Fully AI-Driven masuk antrean.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Pertandingan AI gagal dibuat.');
      updateStartButton();
    }
  }

  async function handleAction(action) {
    var client = api();
    if (!client || !client.isAIReady || !client.isAIReady() || !activeMatchId) return;
    try {
      if (action === 'cancel') {
        matchRequestVersion += 1;
        stopPolling();
        var cancelled = await client.cancelAIDebate(activeMatchId);
        activeMatch = cancelled.match;
        renderMatch();
        stopPolling();
        notify('Pertandingan AI dibatalkan.');
      } else if (action === 'retry') {
        matchRequestVersion += 1;
        stopPolling();
        var retried = await client.retryAIDebate(activeMatchId);
        activeMatch = retried.match;
        renderMatch();
        startPolling();
        notify('Pertandingan masuk antrean pemulihan.');
      } else if (action === 'refresh') {
        await refreshMatch();
      }
    } catch (error) {
      notify(error && error.message ? error.message : 'Aksi pertandingan AI gagal.');
    }
  }

  document.addEventListener('click', function (event) {
    var openButton = event.target.closest('[data-open-ai-match]');
    if (openButton) {
      openMatch(openButton.dataset.openAiMatch);
      return;
    }
    var actionButton = event.target.closest('[data-ai-action]');
    if (actionButton) void handleAction(actionButton.dataset.aiAction);
  });

  $('ai-start-button').addEventListener('click', function () { void startMatch(); });
  $('ai-topic').addEventListener('input', updateStartButton);
  $('ai-refresh-history').addEventListener('click', function () { void refreshHistory(); });
  window.addEventListener('ada:auth-state-changed', function () {
    var setup = $('ai-setup-view');
    var matchView = $('ai-debate-view');
    var client = api();
    if (client && client.isAIReady && client.isAIReady()) {
      if (setup && !setup.classList.contains('hidden')) {
        void refreshConfiguration();
        void refreshHistory();
      }
      if (matchView && !matchView.classList.contains('hidden') && activeMatchId) startPolling();
    } else {
      stopPolling();
    }
  });

  window.ADAAIDebateUI = Object.freeze({
    setNavigator: function (callback) { navigator = typeof callback === 'function' ? callback : function () {}; },
    renderSetup: renderSetup,
    renderMatch: renderMatch,
    openMatch: openMatch,
    onViewChange: function (view) {
      if (view !== 'ai-debate') {
        stopPolling();
      } else if (activeMatchId && activeMatch && !isTerminal(activeMatch.status)) {
        startPolling();
      }
    }
  });
})(window, document);
