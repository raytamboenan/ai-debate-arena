(function (window, document) {
  'use strict';

  const MATCH_KEY = 'ai-debate-arena-v1';
  const API = window.ADAVideoStudioAPI;
  const RUBRIC = [
    { key: 'logic', label: 'Logika & konsistensi' },
    { key: 'evidence', label: 'Bukti & akurasi' },
    { key: 'rebuttal', label: 'Responsiveness & sanggahan' },
    { key: 'depth', label: 'Strategi & pengembangan' },
    { key: 'clarity', label: 'Dampak & persuasi' }
  ];

  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function readStore() {
    try {
      const value = JSON.parse(window.localStorage.getItem(MATCH_KEY) || '{}');
      return { matches: Array.isArray(value.matches) ? value.matches : [], currentMatchId: value.currentMatchId || null };
    } catch (_) {
      return { matches: [], currentMatchId: null };
    }
  }

  function writeStore(store) {
    try {
      window.localStorage.setItem(MATCH_KEY, JSON.stringify(store));
      return true;
    } catch (_) {
      notify('Penyimpanan lokal penuh. Evaluasi tidak dapat disimpan di browser ini.');
      return false;
    }
  }

  function currentMatch(store) {
    return store.matches.find(function (match) { return match.id === store.currentMatchId; }) || null;
  }

  function findTurn(match, turnId) {
    return match && Array.isArray(match.turns)
      ? match.turns.find(function (turn) { return turn.id === turnId; }) || null
      : null;
  }

  function notify(message) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    window.clearTimeout(notify.timer);
    notify.timer = window.setTimeout(function () { toast.classList.remove('show'); }, 3200);
  }

  function persistEvaluation(match, turn, evaluation) {
    turn.judgeEvaluations = evaluation;
    match.updatedAt = new Date().toISOString();
    const store = readStore();
    const index = store.matches.findIndex(function (item) { return item.id === match.id; });
    if (index < 0) return false;
    store.matches[index] = match;
    return writeStore(store);
  }

  function makeIdempotencyKey(match, turn, mode) {
    const matchPart = String(match.id || 'match').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28);
    const turnPart = String(turn.id || 'turn').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 28);
    const nonce = window.crypto && typeof window.crypto.randomUUID === 'function'
      ? window.crypto.randomUUID().slice(0, 12)
      : String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8);
    return 'ada-' + mode + '-' + matchPart + '-' + turnPart + '-v' + Number(turn.responseVersion || 1) + '-' + nonce;
  }

  function statusLabel(status) {
    const labels = {
      'not-requested': 'Belum diminta',
      submitting: 'Mengirim permintaan',
      queued: 'Dalam antrean',
      running: 'Sedang dinilai',
      partial: 'Sebagian selesai',
      completed: 'Lima juri selesai',
      failed: 'Evaluasi gagal',
      needs_manual: 'Menunggu input manual'
    };
    return labels[status] || status || 'Belum diminta';
  }

  function judgeStatusLabel(status) {
    const labels = { pending: 'Menunggu', running: 'Menilai', completed: 'Selesai', failed: 'Gagal', unavailable: 'Tidak tersedia' };
    return labels[status] || status || 'Menunggu';
  }

  function renderJudgeCards(judges, batchId, mode, turnId) {
    return judges.map(function (judge, index) {
      const source = judge.source === 'manual' || mode === 'manual-local' ? 'MANUAL' : 'AI';
      const score = judge.total == null ? '—' : String(judge.total) + '/100';
      const retry = mode === 'automated' && batchId && (judge.status === 'failed' || judge.status === 'unavailable')
        ? '<button type="button" class="response-judge-retry" data-response-judge-action="retry" data-judge-id="' + escapeHTML(judge.judgeId) + '" data-turn-id="' + escapeHTML(turnId) + '">Retry this judge</button>'
        : '';
      return '<article class="response-judge-card">' +
        '<div class="response-judge-card-top"><strong>' + escapeHTML(judge.name || ('Judge ' + (index + 1))) + '</strong><span>' + escapeHTML(source) + '</span></div>' +
        '<div class="response-judge-card-score">' + score + '</div>' +
        '<div class="response-judge-card-meta">' + escapeHTML(judge.model || judge.provider || 'Manual entry') + ' · ' + escapeHTML(judgeStatusLabel(judge.status)) + '</div>' +
        (judge.rationale ? '<p>' + escapeHTML(judge.rationale) + '</p>' : '') +
        (judge.error ? '<p class="response-judge-error">' + escapeHTML(judge.error) + '</p>' : '') +
        retry +
      '</article>';
    }).join('');
  }

  function renderManualForm(evaluation, turn) {
    const judges = Array.isArray(evaluation.judges) ? evaluation.judges : [];
    const pending = judges.filter(function (item) { return item.status !== 'completed'; });
    const selected = pending[0] || judges[0] || { judgeId: 'manual-judge-1' };
    const options = Array.from({ length: 5 }, function (_item, index) {
      const id = 'manual-judge-' + (index + 1);
      const existing = judges.find(function (item) { return item.judgeId === id; });
      const label = 'Judge ' + (index + 1) + (existing && existing.status === 'completed' ? ' · saved' : '');
      return '<option value="' + id + '"' + (selected.judgeId === id ? ' selected' : '') + '>' + label + '</option>';
    }).join('');
    const fields = RUBRIC.map(function (item) {
      return '<label><span>' + escapeHTML(item.label) + '</span><input type="number" min="0" max="20" step="1" inputmode="numeric" data-manual-score="' + item.key + '" placeholder="0–20"></label>';
    }).join('');
    return '<details class="response-manual-entry"><summary>Input manual / import skor juri</summary>' +
      '<div class="response-manual-note">Setiap kriteria bernilai 0–20. Entri manual ditandai jelas dan tidak pernah dilabeli sebagai hasil AI.</div>' +
      '<label class="response-manual-select"><span>Juri</span><select data-manual-judge>' + options + '</select></label>' +
      '<div class="response-manual-scores">' + fields + '</div>' +
      '<label class="response-manual-rationale"><span>Alasan penilaian</span><textarea data-manual-rationale rows="3" maxlength="3000" placeholder="Tuliskan alasan juri, minimal 8 karakter."></textarea></label>' +
      '<button type="button" class="button button-secondary" data-response-judge-action="save-manual" data-turn-id="' + escapeHTML(turn.id) + '">Save manual judge entry</button>' +
      '</details>';
  }

  function render(turn) {
    if (!turn || !String(turn.response || '').trim()) return '';
    const evaluation = turn.judgeEvaluations || { status: 'not-requested', rubricVersion: 'arena-rubric-v1', judges: [] };
    const judges = Array.isArray(evaluation.judges) ? evaluation.judges : [];
    const completed = judges.filter(function (item) { return item.status === 'completed'; });
    const average = completed.length
      ? completed.reduce(function (sum, item) { return sum + Number(item.total || 0); }, 0) / completed.length
      : null;
    const hasBatch = Boolean(evaluation.batchId);
    const apiReady = Boolean(API && API.isReady());
    const summary = average == null
      ? completed.length + '/5 juri selesai'
      : (completed.length === 5 ? 'Rata-rata lima juri: ' : 'Rata-rata sementara (' + completed.length + '/5): ') + average.toFixed(1) + '/100';
    const cards = judges.length ? '<div class="response-judge-grid">' + renderJudgeCards(judges, evaluation.batchId, evaluation.mode, turn.id) + '</div>' : '';
    const controls = evaluation.mode === 'manual' || evaluation.mode === 'manual-local'
      ? renderManualForm(evaluation, turn)
      : '<div class="response-judge-actions">' +
        '<button type="button" class="button button-primary" data-response-judge-action="request-ai" data-turn-id="' + escapeHTML(turn.id) + '"' + (!apiReady ? ' disabled title="Backend dan login belum terhubung."' : '') + '>Evaluate with 5 AI judges</button>' +
        '<button type="button" class="button button-secondary" data-response-judge-action="start-manual" data-turn-id="' + escapeHTML(turn.id) + '">Manual score entry</button>' +
        (hasBatch ? '<button type="button" class="button button-ghost" data-response-judge-action="refresh" data-turn-id="' + escapeHTML(turn.id) + '">Refresh status</button>' : '') +
        '</div>';
    const warning = !apiReady && !hasBatch
      ? '<p class="response-judge-hint">Automated judges need a configured backend and identity provider. Manual entry remains available offline.</p>'
      : '';
    return '<section class="response-evaluation" data-turn-evaluation="' + escapeHTML(turn.id) + '">' +
      '<div class="response-evaluation-head"><div><span class="eyebrow">RESPONSE-LEVEL REVIEW</span><strong>Five independent judges</strong></div>' +
      '<span class="response-evaluation-status">' + escapeHTML(statusLabel(evaluation.status)) + '</span></div>' +
      '<div class="response-evaluation-summary"><strong>' + escapeHTML(summary) + '</strong><small>Five criteria · 0–20 each · total 0–100</small></div>' +
      (evaluation.error ? '<p class="response-judge-error">' + escapeHTML(evaluation.error) + '</p>' : '') + cards + warning + controls +
      '</section>';
  }

  function refreshPanel(match, turn) {
    const panels = document.querySelectorAll('[data-turn-evaluation]');
    for (let index = 0; index < panels.length; index += 1) {
      const panel = panels[index];
      if (panel && panel.getAttribute('data-turn-evaluation') === turn.id) {
        panel.outerHTML = render(turn);
        return;
      }
    }
  }

  function syncBatch(match, turn, batch) {
    const current = turn.judgeEvaluations || {};
    const judges = (batch.judges || []).map(function (item) {
      return Object.assign({}, item, {
        name: item.judgeId && item.judgeId.indexOf('manual-judge-') === 0
          ? 'Judge ' + item.judgeId.slice('manual-judge-'.length)
          : item.judgeId && item.judgeId.indexOf('judge-') === 0
            ? 'Judge ' + item.judgeId.slice('judge-'.length)
            : item.judgeId
      });
    });
    const evaluation = Object.assign({}, current, {
      batchId: batch.batchId,
      responseHash: batch.responseHash,
      rubricVersion: batch.rubricVersion || 'arena-rubric-v1',
      mode: batch.mode,
      status: batch.status,
      estimatedCostUsd: batch.estimatedCostUsd,
      actualCostUsd: batch.actualCostUsd,
      judges: judges
    });
    persistEvaluation(match, turn, evaluation);
    refreshPanel(match, turn);
  }

  function buildEvaluationSnapshot(match, turn) {
    const turnIndex = match.turns.findIndex(function (item) { return item.id === turn.id; });
    if (turnIndex < 0) throw new Error('Turn ini tidak ditemukan di pertandingan aktif.');
    const compactTurn = function (item) {
      return {
        id: item.id,
        round: item.round,
        stage: item.stage,
        team: item.team,
        response: String(item.response || '').trim(),
        responseVersion: Number(item.responseVersion || 1)
      };
    };
    const previous = match.turns.slice(0, turnIndex)
      .filter(function (item) { return String(item.response || '').trim(); })
      .map(compactTurn);
    return {
      id: match.id,
      topic: match.topic,
      context: match.context || '',
      teamA: match.teamA,
      teamB: match.teamB,
      turns: previous.concat([compactTurn(turn)]),
      judges: []
    };
  }

  async function requestAI(match, turn) {
    if (!API || !API.isReady()) {
      notify('Backend URL atau identity provider belum dikonfigurasi. Gunakan input manual atau hubungkan backend terlebih dahulu.');
      return;
    }
    persistEvaluation(match, turn, {
      status: 'submitting', mode: 'automated', rubricVersion: 'arena-rubric-v1', judges: []
    });
    refreshPanel(match, turn);
    try {
      const result = await API.requestEvaluations(
        match.id, turn.id, buildEvaluationSnapshot(match, turn), makeIdempotencyKey(match, turn, 'ai')
      );
      syncBatch(match, turn, result.batch);
      notify('Lima evaluasi independen masuk antrean. Skor akan muncul saat worker selesai.');
    } catch (error) {
      const evaluation = turn.judgeEvaluations || {};
      evaluation.status = 'failed';
      evaluation.error = error && error.message ? error.message : 'Permintaan evaluasi gagal.';
      persistEvaluation(match, turn, evaluation);
      refreshPanel(match, turn);
      notify(evaluation.error);
    }
  }

  async function startManual(match, turn) {
    if (API && API.isReady()) {
      try {
        const result = await API.createManualEvaluation(
          match.id, turn.id, buildEvaluationSnapshot(match, turn), makeIdempotencyKey(match, turn, 'manual')
        );
        syncBatch(match, turn, result.batch);
        notify('Panel input manual lima juri siap digunakan.');
        return;
      } catch (error) {
        notify(error && error.message ? error.message : 'Panel manual tidak dapat dibuat di backend.');
        return;
      }
    }
    const judges = Array.from({ length: 5 }, function (_item, index) {
      return {
        judgeId: 'manual-judge-' + (index + 1),
        name: 'Judge ' + (index + 1),
        provider: 'manual',
        model: 'manual-entry',
        source: 'manual',
        status: 'pending',
        scores: null,
        total: null,
        rationale: null
      };
    });
    persistEvaluation(match, turn, {
      status: 'needs_manual', mode: 'manual-local', rubricVersion: 'arena-rubric-v1', judges: judges
    });
    refreshPanel(match, turn);
    notify('Panel manual dibuat secara lokal. Lima juri dapat diisi satu per satu.');
  }

  async function saveManual(match, turn, panel) {
    const select = panel.querySelector('[data-manual-judge]');
    const rationaleInput = panel.querySelector('[data-manual-rationale]');
    if (!select || !rationaleInput) return;
    const judgeId = select.value;
    const scores = {};
    for (const item of RUBRIC) {
      const input = panel.querySelector('[data-manual-score="' + item.key + '"]');
      const value = input ? input.value : '';
      const number = Number(value);
      if (value === '' || !Number.isInteger(number) || number < 0 || number > 20) {
        notify('Lengkapi lima skor bilangan bulat antara 0 dan 20.');
        return;
      }
      scores[item.key] = number;
    }
    const rationale = rationaleInput.value.trim();
    if (rationale.length < 8) {
      notify('Alasan penilaian minimal 8 karakter.');
      return;
    }

    const evaluation = turn.judgeEvaluations || {};
    if (evaluation.mode === 'manual' && evaluation.batchId && API && API.isReady()) {
      try {
        const result = await API.saveManualJudgeEvaluation(evaluation.batchId, judgeId, scores, rationale);
        syncBatch(match, turn, result.batch);
        notify('Entri manual tersimpan di backend.');
      } catch (error) {
        notify(error && error.message ? error.message : 'Entri manual gagal disimpan.');
      }
      return;
    }

    const judges = Array.isArray(evaluation.judges) ? evaluation.judges.slice() : [];
    const existingIndex = judges.findIndex(function (item) { return item.judgeId === judgeId; });
    const judge = {
      judgeId: judgeId,
      name: 'Judge ' + judgeId.slice(-1),
      provider: 'manual',
      model: 'manual-entry',
      source: 'manual',
      status: 'completed',
      scores: scores,
      total: Object.keys(scores).reduce(function (sum, key) { return sum + scores[key]; }, 0),
      rationale: rationale,
      completedAt: new Date().toISOString()
    };
    if (existingIndex >= 0) judges[existingIndex] = judge;
    else judges.push(judge);
    judges.sort(function (left, right) { return left.judgeId.localeCompare(right.judgeId); });
    const completed = judges.filter(function (item) { return item.status === 'completed'; }).length;
    persistEvaluation(match, turn, {
      mode: 'manual-local',
      status: completed === 5 ? 'completed' : 'needs_manual',
      rubricVersion: 'arena-rubric-v1',
      judges: judges
    });
    refreshPanel(match, turn);
    notify('Skor manual tersimpan secara lokal (' + completed + '/5 juri).');
  }

  async function refreshBatch(match, turn) {
    const evaluation = turn.judgeEvaluations || {};
    if (!API || !API.isReady() || !evaluation.batchId) return;
    try {
      const result = await API.getEvaluationBatch(evaluation.batchId);
      syncBatch(match, turn, result.batch);
      notify('Status evaluasi diperbarui.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Status evaluasi tidak dapat dimuat.');
    }
  }

  async function retryJudge(match, turn, judgeId) {
    const evaluation = turn.judgeEvaluations || {};
    if (!API || !API.isReady() || !evaluation.batchId) return;
    try {
      const result = await API.retryJudge(evaluation.batchId, judgeId);
      syncBatch(match, turn, result.batch);
      notify('Retry hanya dijalankan untuk ' + judgeId + '.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Retry juri gagal dijalankan.');
    }
  }

  document.addEventListener('click', function (event) {
    const button = event.target.closest('[data-response-judge-action]');
    if (!button) return;
    event.preventDefault();
    const store = readStore();
    const match = currentMatch(store);
    const turnId = button.getAttribute('data-turn-id');
    const turn = findTurn(match, turnId);
    if (!match || !turn) return;
    const action = button.getAttribute('data-response-judge-action');
    if (action === 'request-ai') void requestAI(match, turn);
    else if (action === 'start-manual') void startManual(match, turn);
    else if (action === 'refresh') void refreshBatch(match, turn);
    else if (action === 'retry') void retryJudge(match, turn, button.getAttribute('data-judge-id'));
    else if (action === 'save-manual') {
      const panel = button.closest('[data-turn-evaluation]');
      if (panel) void saveManual(match, turn, panel);
    }
  });

  window.ADAJudgeEvaluations = Object.freeze({ render: render });
})(window, document);
