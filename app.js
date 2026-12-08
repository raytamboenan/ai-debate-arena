(() => {
  'use strict';

  const STORAGE_KEY = 'ai-debate-arena-v1';
  const RUBRIC = [
    { key: 'logic', label: 'Logika & konsistensi', detail: 'Apakah penalaran runtut, konsisten, dan bebas kontradiksi?' },
    { key: 'evidence', label: 'Bukti & akurasi', detail: 'Apakah klaim didukung bukti relevan dan tidak mengada-ada?' },
    { key: 'rebuttal', label: 'Responsiveness & sanggahan', detail: 'Apakah tim menjawab klaim spesifik lawan, termasuk poin terkuat dan argumen yang belum terjawab?' },
    { key: 'depth', label: 'Strategi & pengembangan', detail: 'Apakah tim mengembangkan argumen baru yang relevan tanpa menghindari benturan utama atau mengulang poin?' },
    { key: 'clarity', label: 'Dampak & persuasi', detail: 'Seberapa besar dampak argumen terhadap mosi, dengan penyampaian yang jelas dan meyakinkan?' }
  ];

  // One round is one response from each team. The first release enforces 5–10 rounds.
  const MIN_ROUNDS = 5;
  const MAX_ROUNDS = 10;
  const MIN_TURNS_PER_TEAM = MIN_ROUNDS;
  const MAX_TURNS_PER_TEAM = MAX_ROUNDS;
  const MAX_TURNS = MAX_ROUNDS * 2;

  const $ = (id) => document.getElementById(id);
  const VIDEO_STUDIO_ENABLED = document.querySelector('meta[name="ada-video-studio"]')?.content === 'enabled';
  const views = ['mode-select', 'setup', 'ai-setup', 'ai-debate', 'debate', 'judging', 'results', 'history'].concat(VIDEO_STUDIO_ENABLED ? ['video-studio'] : []);
  // Must be initialized before loadData(), which may migrate legacy matches.
  let migrationNeeded = false;
  let data = loadData();
  let activeView = 'mode-select';
  let activeMode = null;
  let activeJudgeIndex = 0;
  let toastTimer = null;
  let activeAIDebateId = null;
  let activeAIDebate = null;
  let aiDebateConfig = null;
  let aiDebatePollTimer = null;
  let aiDebatePollInFlight = false;

  function migrateMatch(match) {
    if (!match || typeof match !== 'object') return false;
    let changed = false;
    if (!['manual', 'ai'].includes(match.mode)) { match.mode = 'manual'; changed = true; }
    ['teamA', 'teamB'].forEach((key) => {
      const team = match[key];
      if (!team || typeof team !== 'object') return;
      if (!['ai', 'human', 'hybrid', 'custom'].includes(team.participantType)) {
        team.participantType = String(team.model || '').trim() ? 'ai' : 'human';
        changed = true;
      }
      if (typeof team.participantTypeDetail !== 'string') { team.participantTypeDetail = ''; changed = true; }
    });
    if (!Number.isInteger(match.schemaVersion) || match.schemaVersion < 1) {
      match.schemaVersion = 1;
      changed = true;
    }
    if (!Array.isArray(match.turns)) return changed;
    match.turns.forEach((turn, index) => {
      if (!turn.id) {
        turn.id = 'turn-' + String(match.id || 'legacy') + '-' + (index + 1);
        changed = true;
      }
      if (!Number.isInteger(turn.responseVersion)) {
        turn.responseVersion = String(turn.response || '').trim() ? 1 : 0;
        changed = true;
      }
      if (!turn.judgeEvaluations || typeof turn.judgeEvaluations !== 'object') {
        turn.judgeEvaluations = { status: 'not-requested', rubricVersion: 'arena-rubric-v1', judges: [] };
        changed = true;
      } else {
        if (!Array.isArray(turn.judgeEvaluations.judges)) {
          turn.judgeEvaluations.judges = [];
          changed = true;
        }
        if (!turn.judgeEvaluations.rubricVersion) {
          turn.judgeEvaluations.rubricVersion = 'arena-rubric-v1';
          changed = true;
        }
        if (!turn.judgeEvaluations.status) {
          turn.judgeEvaluations.status = 'not-requested';
          changed = true;
        }
      }
    });
    return changed;
  }

  function loadData() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      const matches = Array.isArray(parsed.matches) ? parsed.matches : [];
      matches.forEach((match) => { if (migrateMatch(match)) migrationNeeded = true; });
      return { matches, currentMatchId: parsed.currentMatchId || null };
    } catch (_) {
      return { matches: [], currentMatchId: null };
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      $('history-count').textContent = String(data.matches.length);
      return true;
    } catch (error) {
      showToast('Penyimpanan browser penuh. Ekspor cadangan lalu hapus riwayat lama.');
      return false;
    }
  }

  function uid() {
    return 'match-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function createTurn(round, stage, team) {
    return {
      id: 'turn-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      round, stage, team, response: '', responseVersion: 0,
      judgeEvaluations: { status: 'not-requested', rubricVersion: 'arena-rubric-v1', judges: [] }
    };
  }

  function currentMatch() {
    return data.matches.find((match) => match.id === data.currentMatchId) || null;
  }

  function matchMode(match) {
    return match && match.mode === 'ai' ? 'ai' : 'manual';
  }

  function participantTypeLabel(team) {
    const labels = { ai: 'AI eksternal', human: 'Manusia', hybrid: 'Tim campuran', custom: 'Jenis lainnya' };
    const base = labels[team && team.participantType] || 'Jenis khusus';
    const detail = String(team && team.participantTypeDetail || '').trim();
    return detail ? `${base} · ${detail}` : base;
  }

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  }

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }

  function setView(view) {
    activeView = view;
    if (view === 'setup') activeMode = 'manual';
    if (view === 'ai-setup' || view === 'ai-debate') activeMode = 'ai';
    const modeSelection = view === 'mode-select';
    views.forEach((name) => $(name + '-view').classList.toggle('hidden', name !== view));
    $('hero-strip').classList.toggle('hidden', !['setup', 'history'].includes(view));
    $('hero-stats').classList.toggle('hidden', !['setup', 'history'].includes(view));
    $('main-nav').classList.toggle('hidden', modeSelection);
    $('topbar-right').classList.toggle('hidden', modeSelection);
    $('app-footer').classList.toggle('hidden', modeSelection);
    $('nav-arena').classList.toggle('active', ['setup', 'ai-setup', 'ai-debate', 'debate', 'judging', 'results'].includes(view));
    $('nav-history').classList.toggle('active', view === 'history');
    if ($('nav-video-studio')) $('nav-video-studio').classList.toggle('active', view === 'video-studio');
    $('nav-mode-select').classList.toggle('active', modeSelection);
    if (view === 'setup') renderSetup();
    if (view === 'ai-setup') renderAIDebateSetup();
    if (view === 'ai-debate') renderAIDebate();
    if (view === 'debate') renderDebate();
    if (view === 'judging') renderJudging();
    if (view === 'results') renderResults();
    if (view === 'history') renderHistory();
    if (view === 'video-studio' && window.ADAVideoStudio) window.ADAVideoStudio.render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function chooseMode(mode) {
    if (!['manual', 'ai'].includes(mode)) return;
    activeMode = mode;
    const selected = currentMatch();
    if (!selected || matchMode(selected) !== mode) {
      const latest = data.matches.find((match) => matchMode(match) === mode);
      data.currentMatchId = latest ? latest.id : null;
      persist();
    }
    setView(mode === 'manual' ? 'setup' : 'ai-setup');
  }


  function aiAPI() {
    return window.ADAVideoStudioAPI || null;
  }

  function aiMoney(value) {
    const amount = Number(value);
    return Number.isFinite(amount) ? '
    $('setup-view').classList.remove('hidden');
    const match = currentMatch();
    const card = $('resume-card');
    if (!match) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    $('resume-match-topic').textContent = match.topic || 'Untitled debate';
    const answered = answeredCount(match);
    const state = match.status === 'completed' ? 'RESULT READY' : match.status === 'judging' ? 'JURY SESSION' : 'DEBATE IN PROGRESS';
    $('resume-match-meta').textContent = `${match.teamA.name} vs ${match.teamB.name} · ${answered} turns answered · ${state}`;
    $('resume-match-button').textContent = match.status === 'completed' ? 'View final results ↗' : match.status === 'judging' ? 'Continue jury panel ↗' : 'Resume debate ↗';
  }

  function resumeCurrentMatch() {
    const match = currentMatch();
    if (!match) return;
    activeMode = matchMode(match);
    if (match.status === 'completed') setView('results');
    else if (match.status === 'judging') {
      activeJudgeIndex = Math.max(0, match.judges.findIndex((judge) => !judge.completed));
      setView('judging');
    } else setView('debate');
  }

  function createMatch(form) {
    const formData = new FormData(form);
    const teamASide = $('team-a-side').value;
    const teamBSide = $('team-b-side').value;
    if (teamASide === teamBSide) {
      showToast('Team A dan Team B harus memiliki posisi yang berlawanan.');
      return;
    }
    const firstSpeaker = $('first-speaker').value;
    const turns = [createTurn(1, 'Opening statement', firstSpeaker)];
    const judges = [
      { name: 'Judge 1', model: 'ChatGPT', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 2', model: 'Gemini', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 3', model: 'ChatGPT · sesi baru', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 4', model: 'Gemini · sesi baru', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 5', model: 'Model lain / isi sendiri', scores: blankScores(), notes: '', completed: false }
    ];
    const match = {
      id: uid(), schemaVersion: 1, mode: 'manual', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      topic: String(formData.get('topic') || '').trim(), context: String(formData.get('context') || '').trim(),
      rounds: 'dynamic', firstSpeaker, finalExchange: false,
      teamA: { name: $('team-a-name').value.trim(), model: $('team-a-model').value.trim(), participantType: $('team-a-type').value, participantTypeDetail: $('team-a-type-detail').value.trim(), side: teamASide },
      teamB: { name: $('team-b-name').value.trim(), model: $('team-b-model').value.trim(), participantType: $('team-b-type').value, participantTypeDetail: $('team-b-type-detail').value.trim(), side: teamBSide },
      turns, judges, status: 'debate'
    };
    data.matches.unshift(match);
    data.currentMatchId = match.id;
    persist();
    setView('debate');
    showToast('Pertandingan baru berhasil dibuat.');
  }

  function blankScores() {
    const scores = {};
    RUBRIC.forEach((item) => { scores[item.key] = { a: '', b: '' }; });
    return scores;
  }

  function teamFor(match, key) {
    return key === 'A' ? match.teamA : match.teamB;
  }

  function sideFor(match, key) {
    return teamFor(match, key).side;
  }

  function answeredCount(match) {
    return match.turns.filter((turn) => String(turn.response || '').trim()).length;
  }

  function nextUnansweredIndex(match) {
    return match.turns.findIndex((turn) => !String(turn.response || '').trim());
  }

  function stageDescription(stage) {
    const descriptions = {
      'Opening statement': 'Bangun posisi utama tim. Paparkan definisi, tesis, dan dua hingga tiga argumen terkuat tanpa bergantung pada sanggahan lawan.',
      'Opening argument': 'Bangun posisi utama tim. Paparkan definisi, tesis, dan dua hingga tiga argumen terkuat tanpa bergantung pada sanggahan lawan.',
      'Argument exchange': 'Tanggapi secara langsung argumen lawan. Pilih poin paling penting, jawab dengan alasan atau bukti, lalu kembangkan posisi tim.',
      'Final exchange': 'Berikan respons terakhir terhadap benturan paling menentukan. Jawab poin penting lawan yang masih terbuka dan timbang dampaknya terhadap mosi.',
      'First rebuttal': 'Tanggapi klaim terpenting lawan dari ronde pembuka, tunjukkan kelemahan logika atau asumsi, lalu perkuat posisi tim.',
      'Evidence & reasoning': 'Perdalam argumen dengan bukti, contoh, mekanisme sebab-akibat, dan batasan klaim. Jangan mengarang sumber atau statistik.',
      'Final rebuttal': 'Pilih titik paling menentukan dari debat sejauh ini. Jawab secara langsung dan jelaskan mengapa posisi tim tetap lebih kuat.',
      'Closing statement': 'Rangkum benturan utama, timbang dampak kedua posisi, dan berikan alasan akhir mengapa juri seharusnya memilih timmu.',
      'Cross-examination': 'Identifikasi asumsi lemah atau celah penting dari lawan. Ajukan pertanyaan tajam, lalu jelaskan relevansinya terhadap mosi.',
      'Evidence challenge': 'Uji kualitas bukti, definisi, dan hubungan sebab-akibat yang digunakan kedua pihak. Bedakan fakta, interpretasi, dan spekulasi.',
      'Deep rebuttal': 'Jawab argumen terkuat lawan, termasuk sanggahan yang sudah diberikan. Hindari mengulang poin tanpa perkembangan baru.'
    };
    return descriptions[stage] || 'Berikan argumen yang relevan, jelas, dan terstruktur.';
  }

  function buildDebatePrompt(match, turnIndex) {
    const turn = match.turns[turnIndex];
    const team = teamFor(match, turn.team);
    const opponentKey = turn.team === 'A' ? 'B' : 'A';
    const previous = match.turns.slice(0, turnIndex).filter(t => String(t.response || '').trim());
    const isOpening = previous.length === 0;
    const transcript = previous.map(t => `GILIRAN ${t.round} · TEAM ${t.team} (${sideFor(match,t.team)}):\\n${t.response.trim()}`).join('\\n\\n' + '─'.repeat(30) + '\\n\\n') || 'Belum ada argumen sebelumnya.';
    const wordLimit = isOpening ? '250–400' : '180–350';
    return `KAMU ADALAH PESERTA DEBAT AI DEBATE ARENA 2.0.

IDENTITAS
- Tim: TEAM ${turn.team} (${team.name})
- Posisi: ${team.side}
- Mosi: ${match.topic}
- Lawan: TEAM ${opponentKey}
- Giliran: ${turnIndex + 1}
- Tahap: ${isOpening ? 'OPENING STATEMENT' : match.finalExchange ? 'FINAL EXCHANGE' : 'ARGUMENT EXCHANGE'}

ATURAN DEBAT
1. ${isOpening ? 'Ini pernyataan pembuka. Belum ada argumen lawan yang perlu dijawab. Bangun kasus utama tim: definisikan istilah penting, nyatakan tesis, dan berikan 2–3 argumen terkuat.' : 'Tanggapi secara langsung setidaknya satu argumen spesifik dari tim lawan. Identifikasi klaim lawan secara akurat sebelum membantah atau mengakuinya.'}
2. Kamu boleh memperkenalkan argumen baru yang relevan dengan mosi. Namun, argumen baru TIDAK menghapus argumen lawan yang belum dijawab.
3. Jangan mengabaikan poin terkuat lawan. Jika memilih tidak menjawab poin tertentu, jangan mengklaim telah membantahnya.
4. Uji asumsi, bukti, definisi, hubungan sebab-akibat, dan kontradiksi.
5. Jangan mengulang argumen tanpa perkembangan, alasan, bukti, atau dampak baru.
6. Pertahankan posisi PRO/CONTRA. Jangan mengarang angka, kutipan, penelitian, atau sumber.
7. Bedakan fakta, asumsi, prediksi, dan opini. Bersikap tegas dan profesional.
8. ${match.finalExchange ? 'Ini kesempatan terakhir. Jawab benturan paling menentukan yang masih terbuka dan jangan menghindari argumen penting yang belum dijawab.' : isOpening ? 'Bangun kasus sendiri terlebih dahulu. Jangan mengasumsikan harus membalas argumen yang belum disampaikan.' : 'Debat masih berlangsung. Bangun respons langsung dan kembangkan pertukaran argumen secara substantif.'}
9. Jawab sekitar ${wordLimit} kata. Berikan hanya respons debat siap dibacakan.

TRANSKRIP SEBELUMNYA
${transcript}

Sekarang berikan respons TEAM ${turn.team}.`;
  }

  function buildModeratorPrompt(match) {
    const countA = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
    const countB = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
    const transcript = match.turns.filter(t => String(t.response || '').trim()).map(t => `GILIRAN ${t.round} · TEAM ${t.team} (${sideFor(match,t.team)}):\\n${t.response}`).join('\\n\\n');
    return `KAMU ADALAH MODERATOR NETRAL AI DEBATE ARENA 2.0.
MOSI: ${match.topic}
TEAM A: ${match.teamA.name} · respons terjawab: ${countA}
TEAM B: ${match.teamB.name} · respons terjawab: ${countB}

TUGAS
Tentukan apakah debat dilanjutkan (CONTINUE), masuk final exchange (FINAL_EXCHANGE), atau ditutup (CLOSE). Jangan menilai pemenang, memberi skor, atau memihak tim.

ATURAN MODERATOR
- Setiap tim harus memiliki minimal 5 respons (5 babak berpasangan) sebelum FINAL_EXCHANGE atau CLOSE dapat dipilih.
- Kedua tim harus memiliki jumlah respons yang sama sebelum FINAL_EXCHANGE atau CLOSE. Jika jumlahnya berbeda, pilih CONTINUE agar kesempatan tetap seimbang.
- Maksimal 10 respons utama per tim (10 babak). Setelah itu, pilih FINAL_EXCHANGE atau CLOSE.
- Pilih CONTINUE jika masih ada argumen penting yang baru diajukan dan belum mendapat kesempatan wajar untuk dijawab, atau debat masih berkembang secara substantif.
- Pilih FINAL_EXCHANGE jika kedua tim telah mendapat kesempatan seimbang dan masih ada benturan penting yang layak diberi satu respons terakhir dari masing-masing tim.
- Pilih CLOSE hanya jika kesempatan seimbang, kedua tim sudah mendapat minimal 5 respons, tidak ada argumen inti yang masih membutuhkan kesempatan balasan yang wajar, dan pertukaran berikutnya kemungkinan hanya mengulang poin.
- Jangan memilih CLOSE hanya karena satu tim menghindari argumen lawan. Catat argumen tersebut sebagai unanswered/dropped dan pertimbangkan apakah tim lawan sudah memperoleh kesempatan menjawabnya.
- Argumen baru tidak menghapus argumen lama yang belum dijawab. Lacak status tiap argumen penting: ANSWERED, PARTIALLY ANSWERED, atau DROPPED.
- Moderator hanya mengatur alur debat. Penilaian dan penentuan pemenang sepenuhnya tugas panel juri.

FORMAT OUTPUT WAJIB
STATUS: CONTINUE / FINAL_EXCHANGE / CLOSE
ALASAN:
ARGUMEN PENTING YANG BELUM TERJAWAB:
ARGUMEN YANG PERLU DIBALAS PADA FINAL EXCHANGE:
PENGULANGAN TANPA PERKEMBANGAN:
KESEIMBANGAN KESEMPATAN:
LANGKAH BERIKUTNYA:

TRANSKRIP:
${transcript}`;
  }

  function renderDebate() {
    const match = currentMatch();
    if (!match) { setView('setup'); return; }
    const total = match.turns.length;
    const done = answeredCount(match);
    const countA = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
    const countB = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
    const progressTotal = match.finalExchange ? total : MAX_TURNS;
    const canStartFinal = !match.finalExchange && countA === countB && countA >= MIN_TURNS_PER_TEAM;
    const canCloseEarly = canStartFinal;
    let index = nextUnansweredIndex(match);
    if (index < 0) index = total;
    const progress = match.status === 'debate_closed' ? 100 : Math.min(100, Math.round((done / Math.max(1, progressTotal)) * 100));
    const isComplete = match.status === 'debate_closed' || (done === total && (match.finalExchange || done >= MAX_TURNS));
    const activeTurn = isComplete ? null : match.turns[index];
    const currentTeam = activeTurn ? teamFor(match, activeTurn.team) : null;
    const prompt = activeTurn ? buildDebatePrompt(match, index) : '';
    const currentResponse = activeTurn ? activeTurn.response : '';
    const sideChip = (side) => `<span class="side-chip ${side === 'PRO' ? 'side-pro' : 'side-contra'}">${side}</span>`;
    const turnsList = match.turns.map((turn, i) => {
      const team = teamFor(match, turn.team);
      const isDone = Boolean(String(turn.response || '').trim());
      const isCurrent = i === index && !isComplete;
      return `<div class="turn-list-item ${isDone ? 'done' : ''} ${isCurrent ? 'current' : ''}"><span class="turn-number">${isDone ? '✓' : String(i + 1).padStart(2, '0')}</span><div class="turn-list-copy"><strong>R${turn.round} · ${escapeHTML(turn.stage)}</strong><small>Team ${turn.team} · ${escapeHTML(team.name)} ${isDone ? '· Selesai' : ''}</small></div>${isDone ? `<button type="button" data-edit-turn="${i}" title="Edit respons">Edit</button>` : ''}</div>`;
    }).join('');
    const transcript = match.turns.map((turn, i) => {
      const team = teamFor(match, turn.team);
      const text = String(turn.response || '').trim();
      // Manual mode stays API-free. Automated response judges belong to the future AI mode only.
      const evaluationPanel = text && matchMode(match) === 'ai' && window.ADAJudgeEvaluations ? window.ADAJudgeEvaluations.render(turn) : '';
      return `<article class="transcript-entry"><div class="transcript-entry-top"><span class="participant-symbol ${turn.team === 'A' ? 'a' : 'b'}">${turn.team}</span><strong>Ronde ${turn.round} · ${escapeHTML(turn.stage)}</strong><small>${escapeHTML(team.name)} · ${team.side} · ${escapeHTML(participantTypeLabel(team))}</small>${text ? `<button class="transcript-edit" type="button" data-edit-turn="${i}">Edit</button>` : ''}</div><p class="${text ? '' : 'empty-transcript'}">${text ? escapeHTML(text.length > 520 ? text.slice(0, 520) + '…' : text) : 'Menunggu respons peserta.'}</p>${evaluationPanel}</article>`;
    }).join('');

    $('debate-view').innerHTML = `
      <div class="match-header"><div class="match-title"><div class="eyebrow">02 / LIVE DEBATE</div><h2>${escapeHTML(match.topic)}</h2><p>Debat dinamis · ${done} giliran terjawab · ${MIN_ROUNDS}–${MAX_ROUNDS} babak</p></div><div class="match-actions"><button class="button button-ghost" type="button" data-action="export-md">↓ Transkrip .md</button><button class="button button-ghost" type="button" data-action="new-match">+ Pertandingan baru</button></div></div>
      <div class="match-meta"><div class="meta-card"><div class="meta-label">Mosi debat</div><div class="meta-value">${escapeHTML(match.topic)}</div></div><div class="meta-card"><div class="meta-label">Team A · ${escapeHTML(match.teamA.name)}</div><div class="meta-value">${escapeHTML(participantTypeLabel(match.teamA))} · ${escapeHTML(match.teamA.model || 'Identitas belum dicatat')} ${sideChip(match.teamA.side)}</div></div><div class="meta-card"><div class="meta-label">Team B · ${escapeHTML(match.teamB.name)}</div><div class="meta-value">${escapeHTML(participantTypeLabel(match.teamB))} · ${escapeHTML(match.teamB.model || 'Identitas belum dicatat')} ${sideChip(match.teamB.side)}</div></div></div>
      <div class="progress-card"><div class="progress-top"><span>Progres pertandingan</span><strong>${done} / ${progressTotal} giliran · ${progress}%</strong></div><div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div></div>
      <div class="debate-layout"><div class="panel turn-panel">${isComplete ? `<div class="complete-card"><div class="complete-icon">✓</div><h3>${match.status === 'debate_closed' ? 'Debat resmi ditutup' : match.finalExchange ? 'Final exchange selesai' : 'Batas giliran utama tercapai'}</h3><p>${match.status === 'debate_closed' ? 'Transkrip siap dinilai oleh panel lima juri.' : match.finalExchange ? 'Kedua tim telah menyampaikan respons terakhir. Tutup debat untuk memulai penilaian.' : 'Batas ' + MAX_ROUNDS + ' babak utama tercapai. Moderator dapat menutup debat atau meminta final exchange.'}</p>${match.status === 'debate_closed' ? '<button class="button button-primary" type="button" data-action="start-judging">Mulai penilaian juri →</button>' : match.finalExchange ? '<button class="button button-primary" type="button" data-action="close-debate">Tutup debat & serahkan ke juri →</button>' : '<button class="button button-secondary" type="button" data-action="copy-moderator-prompt">Evaluasi moderator</button><button class="button button-ghost" type="button" data-action="close-debate-early">Moderator memilih CLOSE</button><button class="button button-primary" type="button" data-action="start-final-exchange">Mulai final exchange</button>'}</div>` : `
        <div class="turn-topline"><span class="round-label">ROUND ${String(activeTurn.round).padStart(2, '0')}</span><span class="small-muted">GILIRAN ${index + 1} DARI ${progressTotal}</span></div>
        <h3 class="turn-stage">${escapeHTML(activeTurn.stage)}</h3><p class="turn-description">${escapeHTML(stageDescription(activeTurn.stage))}</p>
        <div class="speaker-card"><span class="speaker-avatar ${activeTurn.team.toLowerCase()}">${activeTurn.team}</span><div class="speaker-info"><strong>${escapeHTML(currentTeam.name)}</strong><small>${escapeHTML(participantTypeLabel(currentTeam))} · ${escapeHTML(currentTeam.model || 'Identitas belum dicatat')} · Team ${activeTurn.team} · ${currentTeam.side}</small></div>${sideChip(currentTeam.side)}</div>
        <div class="prompt-box"><div class="prompt-box-head"><strong>✦ PROMPT UNTUK ${escapeHTML(currentTeam.name.toUpperCase())}</strong><button class="button button-secondary" type="button" data-action="copy-debate-prompt">Copy prompt</button></div><pre class="prompt-preview">${escapeHTML(prompt)}</pre></div>
        <div class="response-label"><label for="debate-response">Respons dari ${escapeHTML(currentTeam.name)}</label><span id="response-count">${currentResponse.length} karakter</span></div>
        <textarea id="debate-response" class="text-area response-input" placeholder="Paste jawaban asli dari ${escapeHTML(currentTeam.name)} di sini...">${escapeHTML(currentResponse)}</textarea>
        <div class="turn-submit-row"><small>Tempel seluruh jawaban, termasuk poin dan referensi yang diberikan AI.</small><button class="button button-primary" type="button" data-action="save-turn">Simpan respons & lanjut →</button></div>`}</div>
        <aside class="panel side-panel"><h3>Urutan debat <span class="small-muted">(${done}/${progressTotal})</span></h3><div class="turn-list">${turnsList}</div><div class="notice notice-blue" style="margin-top:14px"><span class="notice-icon">ⓘ</span><div><strong>Catatan</strong><p>Jika mengedit respons ronde sebelumnya, respons setelahnya akan dihapus agar alur debat tetap konsisten.</p></div></div></aside></div>
      <div class="panel transcript-panel"><h3>Transkrip pertandingan</h3>${transcript}</div>
      ${!match.finalExchange && !isComplete && countA >= MIN_TURNS_PER_TEAM && countB >= MIN_TURNS_PER_TEAM ? `<div class="moderator-bar panel"><div><div class="eyebrow">MODERATOR CHECKPOINT</div><strong>Minimum ${MIN_ROUNDS} babak per pertandingan tercapai.</strong><p>${canStartFinal ? 'Kesempatan kedua tim seimbang. Moderator dapat memilih CONTINUE, FINAL_EXCHANGE, atau CLOSE.' : 'Jumlah respons kedua tim belum seimbang. Selesaikan giliran yang tertunda sebelum menutup debat atau memulai final exchange.'}</p></div><div class="match-actions"><button class="button button-secondary" type="button" data-action="copy-moderator-prompt">Copy prompt moderator</button>${canCloseEarly ? '<button class="button button-ghost" type="button" data-action="close-debate-early">Moderator memilih CLOSE</button>' : ''}${canStartFinal ? '<button class="button button-primary" type="button" data-action="start-final-exchange">Mulai final exchange</button>' : ''}</div></div>` : ''}
      
      ${match.status === 'debate_closed' ? `<div class="moderator-bar panel"><strong>Debat resmi ditutup.</strong><p>Transkrip siap dinilai oleh panel juri.</p></div>` : ''}`;
  }

  function buildJudgePrompt(match, judgeIndex) {
    const judge = match.judges[judgeIndex];
    const transcript = match.turns.map((turn) => {
      const side = sideFor(match, turn.team);
      return `RONDE ${turn.round} · ${turn.stage}\nTEAM ${turn.team} (${side}):\n${String(turn.response || '').trim()}`;
    }).join('\n\n' + '─'.repeat(34) + '\n\n');
    const rubricText = RUBRIC.map((item, i) => `${i + 1}. ${item.label} (0–20): ${item.detail}`).join('\n');
    return `KAMU BERTINDAK SEBAGAI JURI INDEPENDEN DALAM AI DEBATE ARENA.\n\nTUGAS\nNilai debat antara TEAM A dan TEAM B berdasarkan transkrip lengkap. Jangan menilai berdasarkan nama merek atau dugaan identitas model. Kedua tim harus dinilai dengan standar yang sama. Jangan mengasumsikan klaim benar hanya karena disampaikan dengan percaya diri.\n\nMOSI: ${match.topic}\nKONTEKS: ${match.context || 'Tidak ada konteks tambahan.'}\nPOSISI: TEAM A = ${match.teamA.side}; TEAM B = ${match.teamB.side}.\n\nRUBRIK PENILAIAN (masing-masing 0–20, total maksimal 100 per tim)\n${rubricText}\n\nATURAN PENILAIAN\n- Nilai setiap kriteria untuk kedua tim secara terpisah.\n- Berikan skor bilangan bulat 0 sampai 20.\n- Jangan memberi skor sama hanya demi terlihat netral; bedakan jika kualitasnya berbeda.\n- Jangan menghukum tim hanya karena mengambil posisi PRO atau CONTRA.\n- Perhatikan konsistensi sepanjang semua ronde, bukan hanya closing statement.\n- Jika ada fakta yang tidak dapat diverifikasi dari transkrip, tandai sebagai klaim yang belum terbukti, bukan otomatis benar.\n- Jelaskan kekuatan dan kelemahan utama kedua tim.
- Terapkan Unanswered Argument Rule: lacak setiap argumen penting, klasifikasikan sebagai dijawab, dijawab sebagian, atau dropped.
- Argumen baru tidak menghapus argumen lawan yang belum dijawab. Nilai argumen baru secara terpisah berdasarkan relevansi dan kualitas.
- Dropped argument tidak otomatis menentukan pemenang. Periksa validitas, signifikansi, dan relevansinya terhadap mosi.
- Jangan memberi penalti otomatis hanya karena tidak semua kalimat dijawab; fokus pada argumen inti yang berdampak.
- Nilai siapa yang memenangkan pertukaran argumen, bukan siapa yang menghasilkan argumen paling banyak.
- Sertakan tabel ringkas argumen penting: klaim, status respons (answered/partial/dropped), dan dampaknya.\n\nFORMAT OUTPUT WAJIB\n1. Ringkasan singkat kualitas debat.\n2. Tabel skor TEAM A dan TEAM B untuk lima kriteria.\n3. Total skor masing-masing tim dari 100.\n4. Pemenang pilihanmu atau SERI.\n5. Alasan keputusan dalam 3–5 poin.\n6. Satu hal yang paling perlu diperbaiki oleh masing-masing tim.\n\nTRANSKRIP ANONIM\n${transcript}\n\nBerikan penilaian independen sekarang. Jangan berkoordinasi dengan juri lain dan jangan menebak penilaian mereka.`;
  }

  function renderJudging() {
    const match = currentMatch();
    if (!match) { setView('setup'); return; }
    const completed = match.judges.filter((judge) => judge.completed).length;
    if (activeJudgeIndex >= match.judges.length || activeJudgeIndex < 0) activeJudgeIndex = 0;
    const judge = match.judges[activeJudgeIndex];
    const roster = match.judges.map((item, index) => `<button class="judge-tab ${index === activeJudgeIndex ? 'active' : ''} ${item.completed ? 'done' : ''}" type="button" data-judge-tab="${index}"><span class="judge-tab-number">${item.completed ? '✓' : index + 1}</span><span class="judge-tab-copy"><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.model || 'Model belum dipilih')}</small></span>${item.completed ? '<span class="judge-check">✓</span>' : ''}</button>`).join('');
    const scoreRows = RUBRIC.map((item) => `<tr><td>${escapeHTML(item.label)}<div class="small-muted">${escapeHTML(item.detail)}</div></td><td><input class="score-input" type="number" min="0" max="20" step="1" inputmode="numeric" aria-label="Skor Team A ${escapeHTML(item.label)}" data-score="${item.key}" data-team="a" value="${escapeHTML(judge.scores[item.key]?.a ?? '')}" placeholder="0–20"></td><td><input class="score-input" type="number" min="0" max="20" step="1" inputmode="numeric" aria-label="Skor Team B ${escapeHTML(item.label)}" data-score="${item.key}" data-team="b" value="${escapeHTML(judge.scores[item.key]?.b ?? '')}" placeholder="0–20"></td></tr>`).join('');
    const allComplete = completed === match.judges.length;
    $('judging-view').innerHTML = `
      <div class="match-header"><div class="match-title"><div class="eyebrow">03 / JUDGE PANEL</div><h2>Penilaian independen</h2><p>${escapeHTML(match.topic)} · ${completed} dari ${match.judges.length} juri selesai</p></div><div class="match-actions"><button class="button button-ghost" type="button" data-action="back-debate">← Kembali ke debat</button><button class="button button-ghost" type="button" data-action="export-md">↓ Transkrip .md</button></div></div>
      <div class="progress-card"><div class="progress-top"><span>Progres panel juri</span><strong>${completed} / ${match.judges.length} juri</strong></div><div class="progress-track"><div class="progress-fill" style="width:${completed / match.judges.length * 100}%"></div></div></div>
      ${allComplete ? `<div class="notice notice-blue" style="margin-bottom:16px"><span class="notice-icon">✓</span><div><strong>Semua juri telah menyelesaikan penilaian.</strong><p>Periksa kembali skor atau buka hasil akhir pertandingan.</p></div><button class="button button-primary" type="button" data-action="show-results">Lihat hasil →</button></div>` : ''}
      <div class="judge-layout"><aside class="panel judge-roster"><h3>Panel juri · 5 kursi</h3><div class="judge-progress">${match.judges.map((item) => `<span class="${item.completed ? 'done' : ''}"></span>`).join('')}</div>${roster}<div class="judge-warning">Gunakan percakapan baru untuk setiap juri. Jika model yang sama dengan debater menjadi juri, penilaiannya tidak sepenuhnya independen.</div></aside>
      <div class="panel judge-panel"><div class="judge-panel-top"><div><div class="eyebrow">JUDGE ${activeJudgeIndex + 1} / 05</div><h3>${escapeHTML(judge.name)}</h3><p>Salin prompt di bawah ke AI juri, lalu masukkan skor hasil penilaiannya.</p></div><span class="status-pill ${judge.completed ? 'status-free' : ''}">${judge.completed ? '✓ Tersimpan' : 'Menunggu penilaian'}</span></div>
        <div class="judge-config"><div><label class="field-label" for="judge-name">Nama juri</label><input id="judge-name" class="text-input" maxlength="50" value="${escapeHTML(judge.name)}"></div><div><label class="field-label" for="judge-model">Model AI yang digunakan</label><input id="judge-model" class="text-input" maxlength="100" value="${escapeHTML(judge.model)}" placeholder="Contoh: Gemini, ChatGPT, Claude..."></div></div>
        <div class="prompt-box judge-prompt"><div class="prompt-box-head"><strong>⚖ PROMPT PENILAIAN JURI</strong><button class="button button-secondary" type="button" data-action="copy-judge-prompt">Copy judge prompt</button></div><pre class="prompt-preview">${escapeHTML(buildJudgePrompt(match, activeJudgeIndex))}</pre></div>
        <p class="score-intro">Masukkan nilai dari output AI juri. Setiap kriteria bernilai 0–20. Total maksimal 100 poin per tim.</p>
        <div class="score-table-wrap"><table class="score-table"><thead><tr><th>KRITERIA</th><th>TEAM A</th><th>TEAM B</th></tr></thead><tbody>${scoreRows}<tr><td><strong>TOTAL NILAI</strong></td><td class="score-total" id="judge-total-a">— / 100</td><td class="score-total" id="judge-total-b">— / 100</td></tr></tbody></table></div>
        <label class="field-label field-label-spaced" for="judge-notes">Alasan keputusan / catatan juri</label><textarea id="judge-notes" class="text-area judge-notes" placeholder="Paste ringkasan alasan dari AI juri, termasuk pemenang pilihannya...">${escapeHTML(judge.notes || '')}</textarea>
        <div class="judge-footer"><small>Skor disimpan lokal. Kamu bisa kembali dan mengubahnya sebelum final.</small><button class="button button-primary" type="button" data-action="save-judge">Simpan penilaian juri →</button></div>
      </div></div>`;
    updateLiveJudgeTotals();
  }

  function updateLiveJudgeTotals() {
    const match = currentMatch();
    if (!match) return;
    const totals = { a: 0, b: 0, filledA: 0, filledB: 0 };
    RUBRIC.forEach((item) => {
      const a = document.querySelector(`[data-score="${item.key}"][data-team="a"]`);
      const b = document.querySelector(`[data-score="${item.key}"][data-team="b"]`);
      if (a && a.value !== '') { totals.a += Number(a.value) || 0; totals.filledA++; }
      if (b && b.value !== '') { totals.b += Number(b.value) || 0; totals.filledB++; }
    });
    const aEl = $('judge-total-a'); const bEl = $('judge-total-b');
    if (aEl) aEl.textContent = `${totals.a} / 100${totals.filledA < 5 ? ' · sementara' : ''}`;
    if (bEl) bEl.textContent = `${totals.b} / 100${totals.filledB < 5 ? ' · sementara' : ''}`;
  }

  function saveJudge() {
    const match = currentMatch();
    if (!match) return;
    const judge = match.judges[activeJudgeIndex];
    const scores = blankScores();
    for (const item of RUBRIC) {
      const a = document.querySelector(`[data-score="${item.key}"][data-team="a"]`);
      const b = document.querySelector(`[data-score="${item.key}"][data-team="b"]`);
      if (!a || !b || a.value === '' || b.value === '') { showToast('Lengkapi semua skor Team A dan Team B.'); return; }
      const av = Number(a.value); const bv = Number(b.value);
      if (!Number.isInteger(av) || !Number.isInteger(bv) || av < 0 || av > 20 || bv < 0 || bv > 20) { showToast('Skor harus berupa bilangan bulat 0–20.'); return; }
      scores[item.key] = { a: av, b: bv };
    }
    const notes = $('judge-notes').value.trim();
    if (notes.length < 8) { showToast('Tambahkan alasan keputusan juri (minimal 8 karakter).'); return; }
    judge.name = $('judge-name').value.trim() || `Judge ${activeJudgeIndex + 1}`;
    judge.model = $('judge-model').value.trim() || 'Model tidak dicatat';
    judge.scores = scores;
    judge.notes = notes;
    judge.completed = true;
    match.updatedAt = new Date().toISOString();
    const next = match.judges.findIndex((item) => !item.completed);
    activeJudgeIndex = next >= 0 ? next : 0;
    persist();
    renderJudging();
    if (next < 0) showToast('Kelima juri selesai. Hasil akhir siap dilihat.');
    else showToast('Penilaian tersimpan. Lanjut ke juri berikutnya.');
  }

  function scoreTotal(judge, team) {
    return RUBRIC.reduce((sum, item) => sum + Number(judge.scores[item.key]?.[team] || 0), 0);
  }

  function averages(match) {
    const completed = match.judges.filter((judge) => judge.completed);
    if (!completed.length) return { a: 0, b: 0, count: 0 };
    return {
      a: completed.reduce((sum, judge) => sum + scoreTotal(judge, 'a'), 0) / completed.length,
      b: completed.reduce((sum, judge) => sum + scoreTotal(judge, 'b'), 0) / completed.length,
      count: completed.length
    };
  }

  function renderResults() {
    const match = currentMatch();
    if (!match) { setView('setup'); return; }
    const avg = averages(match);
    const winner = Math.abs(avg.a - avg.b) < 0.001 ? 'DRAW' : avg.a > avg.b ? 'A' : 'B';
    const winnerName = winner === 'DRAW' ? 'Hasil imbang' : `${teamFor(match, winner).name} · Team ${winner}`;
    const teamAScore = avg.a.toFixed(1); const teamBScore = avg.b.toFixed(1);
    const rows = match.judges.map((judge, index) => `<tr><td>${escapeHTML(judge.name)}</td><td>${escapeHTML(judge.model)}</td><td>${judge.completed ? scoreTotal(judge, 'a') : '—'}</td><td>${judge.completed ? scoreTotal(judge, 'b') : '—'}</td><td>${judge.completed ? (scoreTotal(judge, 'a') > scoreTotal(judge, 'b') ? 'Team A' : scoreTotal(judge, 'b') > scoreTotal(judge, 'a') ? 'Team B' : 'Seri') : 'Belum selesai'}</td></tr>`).join('');
    const criterionRows = RUBRIC.map((item) => {
      const completed = match.judges.filter((judge) => judge.completed);
      const a = completed.length ? completed.reduce((sum, judge) => sum + Number(judge.scores[item.key].a), 0) / completed.length : 0;
      const b = completed.length ? completed.reduce((sum, judge) => sum + Number(judge.scores[item.key].b), 0) / completed.length : 0;
      return `<tr><td>${escapeHTML(item.label)}</td><td>${a.toFixed(1)}</td><td>${b.toFixed(1)}</td></tr>`;
    }).join('');
    $('results-view').innerHTML = `
      <div class="match-header"><div class="match-title"><div class="eyebrow">04 / FINAL VERDICT</div><h2>Hasil pertandingan</h2><p>${escapeHTML(match.topic)} · ${new Date(match.updatedAt).toLocaleString('id-ID')}</p></div><div class="match-actions"><button class="button button-ghost" type="button" data-action="back-judges">← Kembali ke juri</button><button class="button button-ghost" type="button" data-action="export-md">↓ Transkrip .md</button></div></div>
      <div class="results-hero"><div class="trophy">🏆</div><div class="eyebrow" style="justify-content:center">FINAL RESULT · ${avg.count} JUDGES</div><h2>${escapeHTML(winnerName)}</h2><p>${winner === 'DRAW' ? 'Kedua tim memperoleh nilai rata-rata yang sama.' : 'Pemenang berdasarkan rata-rata skor dari lima juri independen yang kamu input.'}</p><div class="winner-score">${winner === 'DRAW' ? 'DRAW' : `WINNER · TEAM ${winner}`}</div></div>
      <div class="score-comparison"><div class="team-score-card ${winner === 'A' ? 'winner' : ''}"><div class="score-team">TEAM A · ${escapeHTML(match.teamA.name)}</div><div class="big-score">${teamAScore}<span class="small-muted"> / 100</span></div><div class="score-caption">${escapeHTML(match.teamA.side)} · ${escapeHTML(match.teamA.model || 'Model tidak dicatat')}</div><div class="score-bar"><span style="width:${Math.min(100, avg.a)}%"></span></div></div><div class="team-score-card ${winner === 'B' ? 'winner' : ''}"><div class="score-team">TEAM B · ${escapeHTML(match.teamB.name)}</div><div class="big-score">${teamBScore}<span class="small-muted"> / 100</span></div><div class="score-caption">${escapeHTML(match.teamB.side)} · ${escapeHTML(match.teamB.model || 'Model tidak dicatat')}</div><div class="score-bar"><span style="width:${Math.min(100, avg.b)}%"></span></div></div></div>
      <div class="panel" style="margin-bottom:15px"><h3 style="font-size:13px;margin:0 0 12px">Rata-rata per kriteria</h3><div class="score-table-wrap"><table class="result-table"><thead><tr><th>KRITERIA</th><th>TEAM A</th><th>TEAM B</th></tr></thead><tbody>${criterionRows}</tbody></table></div></div>
      <div class="panel" style="margin-bottom:15px"><h3 style="font-size:13px;margin:0 0 12px">Rekapitulasi lima juri</h3><div class="score-table-wrap"><table class="result-table"><thead><tr><th>JURI</th><th>MODEL</th><th>TEAM A</th><th>TEAM B</th><th>PILIHAN</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="match-actions"><button class="button button-primary" type="button" data-action="export-md">Download transkrip & hasil (.md) ↓</button><button class="button button-secondary" type="button" data-action="new-match">Buat pertandingan baru +</button></div>`;
    match.status = 'completed';
    match.result = { winner, averageA: avg.a, averageB: avg.b, judgeCount: avg.count };
    match.updatedAt = new Date().toISOString();
    persist();
  }

  function renderHistory() {
    const matches = data.matches;
    const content = matches.length ? `<div class="history-list">${matches.map((match) => {
      const avg = averages(match);
      const status = match.status === 'completed' ? 'Selesai' : match.status === 'judging' ? 'Penilaian juri' : 'Debat berlangsung';
      const score = match.status === 'completed' ? `${avg.a.toFixed(1)} : ${avg.b.toFixed(1)}` : `${answeredCount(match)}/${match.turns.length} giliran`;
      return `<article class="history-card"><div class="history-icon">⚔</div><div class="history-copy"><strong>${escapeHTML(match.topic)}</strong><small>${new Date(match.createdAt).toLocaleString('id-ID')} · ${matchMode(match) === 'ai' ? 'Fully AI-Driven' : 'Debat Manual'} · ${escapeHTML(match.teamA.name)} vs ${escapeHTML(match.teamB.name)} · ${status}</small></div><div class="history-score">${score}</div><div class="history-actions"><button class="button button-secondary" type="button" data-open-match="${escapeHTML(match.id)}">Buka</button><button class="button button-ghost" type="button" data-delete-match="${escapeHTML(match.id)}" aria-label="Hapus pertandingan">×</button></div></article>`;
    }).join('')}</div>` : `<div class="empty-state"><div class="empty-symbol">◷</div><h3>Belum ada pertandingan</h3><p>Setelah kamu membuat pertandingan pertama, riwayatnya akan muncul di sini.</p><button class="button button-primary" type="button" data-action="new-match">Buat pertandingan pertama →</button></div>`;
    $('history-view').innerHTML = `<div class="section-heading"><div><div class="eyebrow">MATCH ARCHIVE</div><h2>Riwayat pertandingan</h2><p>Semua pertandingan tersimpan secara lokal di browser ini.</p></div><button class="button button-primary" type="button" data-action="new-match">+ Pertandingan baru</button></div>${content}<div class="notice notice-blue" style="margin-top:16px"><span class="notice-icon">ⓘ</span><div><strong>Catatan penyimpanan</strong><p>Data berada di local storage browser. Ekspor cadangan JSON secara berkala, terutama sebelum membersihkan data browser atau berpindah perangkat.</p></div></div>`;
  }

  function buildMarkdown(match) {
    const lines = [
      `# AI Debate Arena · ${match.topic}`,
      '',
      `- Tanggal: ${new Date(match.createdAt).toLocaleString('id-ID')}`,
      `- Mode: ${matchMode(match) === 'ai' ? 'Fully AI-Driven' : 'Debat Manual'}`,
      `- Team A: ${match.teamA.name} (${participantTypeLabel(match.teamA)}; ${match.teamA.model || 'identitas tidak dicatat'}) · ${match.teamA.side}`,
      `- Team B: ${match.teamB.name} (${participantTypeLabel(match.teamB)}; ${match.teamB.model || 'identitas tidak dicatat'}) · ${match.teamB.side}`,
      `- Format debat: Dinamis · ${MIN_ROUNDS}–${MAX_ROUNDS} babak (${MIN_TURNS_PER_TEAM}–${MAX_TURNS_PER_TEAM} respons per tim)${match.finalExchange ? ' + final exchange' : ''}`,
      '',
      '## Konteks tambahan',
      match.context || 'Tidak ada.',
      '',
      '## Keputusan moderator',
      `- Keputusan: ${match.moderatorDecision || 'Belum dicatat'}`,
      `- Catatan: ${match.moderatorNote || 'Tidak ada.'}`,
      '',
      '## Transkrip debat', ''
    ];
    match.turns.forEach((turn) => {
      const team = teamFor(match, turn.team);
      lines.push(`### Ronde ${turn.round} · ${turn.stage} · Team ${turn.team} (${team.name}, ${team.side})`, '', turn.response || '_Belum ada respons._', '');
    });
    lines.push('## Penilaian juri', '');
    match.judges.forEach((judge) => {
      lines.push(`### ${judge.name} · ${judge.model}`, '');
      if (!judge.completed) { lines.push('_Belum menyelesaikan penilaian._', ''); return; }
      lines.push('| Kriteria | Team A | Team B |', '|---|---:|---:|');
      RUBRIC.forEach((item) => lines.push(`| ${item.label} | ${judge.scores[item.key].a} | ${judge.scores[item.key].b} |`));
      lines.push(`| **Total** | **${scoreTotal(judge, 'a')}** | **${scoreTotal(judge, 'b')}** |`, '', '**Alasan / catatan:**', judge.notes || 'Tidak ada.', '');
    });
    if (match.judges.every((judge) => judge.completed)) {
      const avg = averages(match);
      const winner = Math.abs(avg.a - avg.b) < .001 ? 'Seri' : avg.a > avg.b ? `Team A (${match.teamA.name})` : `Team B (${match.teamB.name})`;
      lines.push('## Hasil akhir', '', `- Pemenang: ${winner}`, `- Rata-rata Team A: ${avg.a.toFixed(1)} / 100`, `- Rata-rata Team B: ${avg.b.toFixed(1)} / 100`, '');
    }
    lines.push('---', 'Dibuat dengan AI Debate Arena Free Edition v2.0.');
    return lines.join('\n');
  }

  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportMarkdown() {
    const match = currentMatch();
    if (!match) return;
    const safeName = match.topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'debat';
    downloadFile(`ai-debate-${safeName}.md`, buildMarkdown(match), 'text/markdown;charset=utf-8');
    showToast('Transkrip berhasil diekspor.');
  }

  function exportBackup() {
    const backup = { app: 'AI Debate Arena', version: 3, exportedAt: new Date().toISOString(), matches: data.matches };
    downloadFile(`ai-debate-arena-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2), 'application/json');
    showToast('Cadangan JSON berhasil dibuat.');
  }

  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || !Array.isArray(parsed.matches)) throw new Error('Format cadangan tidak valid.');
        let imported = 0;
        parsed.matches.forEach((match) => {
          if (match && match.id && match.topic && Array.isArray(match.turns) && Array.isArray(match.judges) && !data.matches.some((item) => item.id === match.id)) {
            migrateMatch(match);
            data.matches.push(match); imported++;
          }
        });
        data.matches.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        persist(); setView('history'); showToast(`${imported} pertandingan berhasil diimpor.`);
      } catch (error) { showToast(error.message || 'Gagal membaca file cadangan.'); }
      $('import-file').value = '';
    };
    reader.readAsText(file);
  }

  async function copyText(text, successMessage) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const temp = document.createElement('textarea');
        temp.value = text; temp.style.position = 'fixed'; temp.style.opacity = '0';
        document.body.appendChild(temp); temp.select();
        const ok = document.execCommand('copy'); temp.remove();
        if (!ok) throw new Error('Clipboard tidak tersedia.');
      }
      showToast(successMessage || 'Berhasil disalin ke clipboard.');
    } catch (_) {
      showToast('Gagal menyalin otomatis. Pilih teks prompt lalu salin secara manual.');
    }
  }

  function openMatch(id) {
    const match = data.matches.find((item) => item.id === id);
    if (!match) return;
    data.currentMatchId = id; activeMode = matchMode(match); persist();
    if (match.status === 'completed') setView('results');
    else if (match.status === 'judging') { activeJudgeIndex = Math.max(0, match.judges.findIndex((judge) => !judge.completed)); setView('judging'); }
    else setView('debate');
  }

  function deleteMatch(id) {
    const match = data.matches.find((item) => item.id === id);
    if (!match) return;
    showConfirm('Hapus pertandingan?', `Pertandingan “${match.topic}” dan seluruh transkripnya akan dihapus dari browser ini.`, () => {
      data.matches = data.matches.filter((item) => item.id !== id);
      if (data.currentMatchId === id) data.currentMatchId = null;
      persist(); renderHistory(); showToast('Pertandingan dihapus.');
    });
  }

  function showConfirm(title, message, onConfirm) {
    const root = $('modal-root');
    root.innerHTML = `<div class="modal-backdrop"><div class="modal-card" role="dialog" aria-modal="true"><h3>${escapeHTML(title)}</h3><p>${escapeHTML(message)}</p><div class="modal-actions"><button class="button button-ghost" type="button" data-modal-cancel>Batal</button><button class="button button-danger" type="button" data-modal-confirm>Hapus</button></div></div></div>`;
    root.querySelector('[data-modal-cancel]').addEventListener('click', () => { root.innerHTML = ''; });
    root.querySelector('[data-modal-confirm]').addEventListener('click', () => { root.innerHTML = ''; onConfirm(); });
  }

  function handleAction(action) {
    const match = currentMatch();
    if (action === 'new-match') { data.currentMatchId = null; persist(); setView(activeMode === 'ai' ? 'ai-setup' : 'setup'); return; }
    if (!match && action !== 'new-match') return;
    if (action === 'copy-debate-prompt') {
      const index = nextUnansweredIndex(match);
      if (index < 0) return;
      copyText(buildDebatePrompt(match, index), 'Prompt debat disalin. Tempel ke AI peserta.');
    } else if (action === 'save-turn') {
      const index = nextUnansweredIndex(match);
      if (index < 0) return;
      const response = $('debate-response').value.trim();
      if (!response) { showToast('Tempel respons AI sebelum menyimpan.'); return; }
      const turn = match.turns[index];
      turn.response = response;
      turn.responseVersion = Number(turn.responseVersion || 0) + 1;
      turn.judgeEvaluations = { status: 'not-requested', rubricVersion: 'arena-rubric-v1', judges: [] };
      const countA = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
      const countB = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
      const nextTeam = turn.team === 'A' ? 'B' : 'A';
      const nextTeamCount = nextTeam === 'A' ? countA : countB;
      if (match.finalExchange) {
        const finalAnswered = match.turns.filter(t => t.stage === 'Final exchange' && String(t.response || '').trim()).length;
        const hasPending = match.turns.some(t => !String(t.response || '').trim());
        if (!hasPending && finalAnswered < 2) {
          match.turns.push(createTurn(turn.round, 'Final exchange', nextTeam));
        }
      } else if (nextTeamCount < MAX_TURNS_PER_TEAM) {
        match.turns.push(createTurn(Math.ceil((match.turns.length + 1) / 2), 'Argument exchange', nextTeam));
      }
      match.updatedAt = new Date().toISOString();
      persist(); renderDebate();
      showToast('Respons tersimpan. Giliran berikutnya siap.');
    } else if (action === 'start-judging') {
      if (match.status !== 'debate_closed') { showToast('Tutup debat melalui moderator dan selesaikan final exchange terlebih dahulu.'); return; }
      match.status = 'judging'; match.updatedAt = new Date().toISOString();
      activeJudgeIndex = Math.max(0, match.judges.findIndex((judge) => !judge.completed));
      persist(); setView('judging');
    } else if (action === 'copy-moderator-prompt') {
      copyText(buildModeratorPrompt(match), 'Prompt moderator disalin. Tempel ke AI moderator.');
    } else if (action === 'close-debate-early') {
      const aCount = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
      const bCount = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
      if (match.finalExchange || aCount < MIN_TURNS_PER_TEAM || bCount < MIN_TURNS_PER_TEAM || aCount !== bCount) {
        showToast(`CLOSE hanya dapat dilakukan setelah minimal ${MIN_ROUNDS} babak yang seimbang dan sebelum final exchange.`);
        return;
      }
      match.turns = match.turns.filter(t => String(t.response || '').trim());
      match.status = 'debate_closed';
      match.moderatorDecision = 'CLOSE';
      match.moderatorNote = 'Keputusan CLOSE dikonfirmasi oleh operator setelah membaca evaluasi moderator.';
      match.updatedAt = new Date().toISOString();
      persist(); renderDebate(); showToast('Debat ditutup berdasarkan keputusan moderator.');
    } else if (action === 'start-final-exchange') {
      const aCount = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
      const bCount = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
      if (aCount < MIN_TURNS_PER_TEAM || bCount < MIN_TURNS_PER_TEAM || aCount !== bCount) {
        showToast(`Setiap tim harus menyelesaikan minimal ${MIN_ROUNDS} babak dengan jumlah respons seimbang sebelum final exchange.`);
        return;
      }
      if (!match.finalExchange) {
        match.finalExchange = true;
        const pending = match.turns.find(t => !String(t.response || '').trim());
        const lastAnswered = [...match.turns].reverse().find(t => String(t.response || '').trim());
        const nextTeam = lastAnswered ? (lastAnswered.team === 'A' ? 'B' : 'A') : match.firstSpeaker;
        if (pending) { pending.stage = 'Final exchange'; }
        else { match.turns.push(createTurn(Math.ceil((match.turns.length + 1) / 2), 'Final exchange', nextTeam)); }
        const firstFinal = match.turns.find(t => t.stage === 'Final exchange');
        const otherTeam = firstFinal.team === 'A' ? 'B' : 'A';
        if (!match.turns.some(t => t.stage === 'Final exchange' && t.team === otherTeam)) {
          match.turns.push(createTurn(Math.ceil((match.turns.length + 1) / 2), 'Final exchange', otherTeam));
        }
        persist(); renderDebate(); showToast('Final exchange dimulai.');
      }
    } else if (action === 'close-debate') {
      if (!match.finalExchange || answeredCount(match) !== match.turns.length) { showToast('Selesaikan final exchange terlebih dahulu.'); return; }
      match.status = 'debate_closed';
      match.moderatorDecision = 'FINAL_EXCHANGE_COMPLETED';
      match.moderatorNote = 'Kedua tim telah menyelesaikan satu respons final exchange.';
      match.updatedAt = new Date().toISOString();
      persist(); renderDebate(); showToast('Debat resmi ditutup.');
    } else if (action === 'copy-judge-prompt') {
      copyText(buildJudgePrompt(match, activeJudgeIndex), 'Prompt juri disalin. Tempel ke AI juri.');
    } else if (action === 'save-judge') saveJudge();
    else if (action === 'show-results') {
      if (!match.judges.every((judge) => judge.completed)) { showToast('Semua lima juri harus menyelesaikan penilaian.'); return; }
      setView('results');
    } else if (action === 'back-debate') setView('debate');
    else if (action === 'back-judges') setView('judging');
    else if (action === 'export-md') exportMarkdown();
  }

  document.addEventListener('click', (event) => {
    const modeButton = event.target.closest('[data-mode-select]');
    if (modeButton) { chooseMode(modeButton.dataset.modeSelect); return; }
    const actionButton = event.target.closest('[data-action]');
    if (actionButton) { handleAction(actionButton.dataset.action); return; }
    const judgeTab = event.target.closest('[data-judge-tab]');
    if (judgeTab) { activeJudgeIndex = Number(judgeTab.dataset.judgeTab); renderJudging(); return; }
    const editButton = event.target.closest('[data-edit-turn]');
    if (editButton) {
      const match = currentMatch(); const index = Number(editButton.dataset.editTurn);
      if (!match || !Number.isInteger(index) || !match.turns[index]) return;
      const wasFinalExchange = match.turns[index].stage === 'Final exchange';
      showConfirm('Edit respons ronde ini?', 'Giliran ini dan seluruh giliran setelahnya akan dibuat ulang. Penilaian juri akan direset karena transkrip berubah.', () => {
        match.turns = match.turns.slice(0, index + 1);
        match.turns[index].response = '';
        match.finalExchange = wasFinalExchange;
        match.turns[index].stage = wasFinalExchange ? 'Final exchange' : index === 0 ? 'Opening statement' : 'Argument exchange';
        match.judges.forEach((judge) => { judge.scores = blankScores(); judge.notes = ''; judge.completed = false; });
        match.status = 'debate';
        delete match.moderatorDecision;
        delete match.moderatorNote;
        match.updatedAt = new Date().toISOString(); activeJudgeIndex = 0; persist(); setView('debate');
        showToast('Giliran dipilih untuk diedit. Giliran setelahnya akan dibuat ulang otomatis.');
      });
      return;
    }
    const openButton = event.target.closest('[data-open-match]');
    if (openButton) { openMatch(openButton.dataset.openMatch); return; }
    const deleteButton = event.target.closest('[data-delete-match]');
    if (deleteButton) { deleteMatch(deleteButton.dataset.deleteMatch); }
  });

  ['a', 'b'].forEach((key) => {
    const participantType = $('team-' + key + '-type');
    const identityInput = $('team-' + key + '-model');
    participantType.addEventListener('change', () => {
      if (participantType.value === 'human') {
        identityInput.value = '';
        identityInput.placeholder = 'Tidak diperlukan untuk peserta manusia';
      } else if (participantType.value === 'hybrid') {
        identityInput.placeholder = 'Identitas AI dan anggota manusia';
      } else if (participantType.value === 'custom') {
        identityInput.placeholder = 'Identitas atau model peserta';
      } else {
        identityInput.placeholder = 'Contoh: nama model dan versi';
      }
    });
  });
  $('setup-form').addEventListener('submit', (event) => { event.preventDefault(); createMatch(event.currentTarget); });
  $('nav-arena').addEventListener('click', () => {
    if (activeMode === 'ai') setView('ai-setup');
    else if (activeMode === 'manual') setView('setup');
    else setView('mode-select');
  });
  $('nav-mode-select').addEventListener('click', () => setView('mode-select'));
  $('ai-back-to-mode').addEventListener('click', () => setView('mode-select'));
  $('resume-match-button').addEventListener('click', resumeCurrentMatch);
  $('brand-home').addEventListener('click', (event) => { event.preventDefault(); setView('mode-select'); });
  $('nav-history').addEventListener('click', () => setView('history'));
  if (VIDEO_STUDIO_ENABLED && $('nav-video-studio')) $('nav-video-studio').addEventListener('click', () => setView('video-studio'));
  $('backup-button').addEventListener('click', exportBackup);
  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', (event) => importBackup(event.target.files[0]));
  $('judging-view').addEventListener('input', (event) => { if (event.target.matches('[data-score]')) updateLiveJudgeTotals(); });
  $('debate-view').addEventListener('input', (event) => {
    if (event.target.id === 'debate-response') $('response-count').textContent = `${event.target.value.length} karakter`;
  });

  // Keep a compact, safe local draft when the tab is closed unexpectedly.
  window.addEventListener('beforeunload', () => { if (data.matches.length) persist(); });

  $('history-count').textContent = String(data.matches.length);
  if (!VIDEO_STUDIO_ENABLED && $('nav-video-studio')) $('nav-video-studio').classList.add('hidden');
  if (!currentMatch()) data.currentMatchId = null;
  if (migrationNeeded) persist();
  // The mode selector is the product entry point. Existing matches remain saved by mode.
  setView('mode-select');
})();
 + amount.toFixed(4) : 'Belum tersedia';
  }

  function aiStatusLabel(status) {
    const labels = {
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

  function aiTerminalStatus(status) {
    return ['completed', 'failed', 'needs_attention', 'cancelled'].includes(status);
  }

  function updateAIStartButton() {
    const button = $('ai-start-button');
    if (!button) return;
    const api = aiAPI();
    const topicReady = String($('ai-topic').value || '').trim().length >= 8;
    const authReady = Boolean(api && api.isAIReady());
    const engineReady = Boolean(aiDebateConfig && aiDebateConfig.enabled);
    button.disabled = !(authReady && engineReady && topicReady);
    button.textContent = !authReady
      ? 'Backend / login belum terhubung'
      : !engineReady
        ? 'Engine AI belum siap'
        : !topicReady
          ? 'Masukkan mosi minimal 8 karakter'
          : 'Mulai pertandingan Fully AI-Driven →';
  }

  function renderAIReadiness(configuration, errorMessage) {
    const status = $('ai-engine-status');
    const api = aiAPI();
    const authReady = Boolean(api && api.isAIReady());
    const configured = Boolean(api && api.isAIConfigured());
    const agents = configuration && configuration.agents ? configuration.agents : {};
    const profileLabel = (profile) => profile ? escapeHTML(profile.model) + ' · siap' : 'Belum tersedia';
    $('ai-team-a-status').innerHTML = profileLabel(agents.teamA);
    $('ai-team-b-status').innerHTML = profileLabel(agents.teamB);
    $('ai-moderator-status').innerHTML = profileLabel(agents.moderator);
    $('ai-judges-status').textContent = configuration
      ? String(configuration.finalJudgeCount || 0) + '/5 profil'
      : 'Belum tersedia';
    $('ai-cost-estimate').textContent = configuration ? aiMoney(configuration.estimatedMaxCostUsd) : 'Belum tersedia';

    if (!authReady) {
      status.className = 'status-pill status-ai-pending';
      status.innerHTML = '<span></span> LOGIN / BACKEND BELUM SIAP';
      $('ai-readiness-title').textContent = configured ? 'Identity provider belum terhubung' : 'Backend belum dikonfigurasi';
      $('ai-readiness-message').textContent = configured
        ? 'Hubungkan identity provider agar browser dapat memperoleh access token. Token tidak disimpan di localStorage.'
        : 'Konfigurasikan alamat backend AI Debate dan identity provider terlebih dahulu.';
    } else if (configuration && configuration.enabled) {
      status.className = 'status-pill status-ai-ready';
      status.innerHTML = '<span></span> ENGINE SIAP';
      $('ai-readiness-title').textContent = 'Semua komponen siap';
      $('ai-readiness-message').textContent = 'Tiga profil agen, lima juri, antrean, dan batas biaya telah lolos pemeriksaan backend. Estimasi maksimum: ' + aiMoney(configuration.estimatedMaxCostUsd) + ' per pertandingan.';
    } else {
      status.className = 'status-pill status-ai-pending';
      status.innerHTML = '<span></span> ENGINE TERKUNCI';
      $('ai-readiness-title').textContent = 'Konfigurasi belum lengkap';
      const reasons = configuration && Array.isArray(configuration.reasons) ? configuration.reasons : [];
      $('ai-readiness-message').textContent = errorMessage || reasons.join('; ') || 'Backend belum mengonfirmasi kesiapan engine.';
    }
    updateAIStartButton();
  }

  async function refreshAIDebateConfiguration() {
    const api = aiAPI();
    if (!api || !api.isAIReady()) {
      aiDebateConfig = null;
      renderAIReadiness(null, '');
      return;
    }
    try {
      const result = await api.getAIDebateConfiguration();
      aiDebateConfig = result.configuration || null;
      renderAIReadiness(aiDebateConfig, '');
    } catch (error) {
      aiDebateConfig = null;
      renderAIReadiness(null, error && error.message ? error.message : 'Status engine tidak dapat dimuat.');
    }
  }

  async function renderAIHistory() {
    const container = $('ai-match-history');
    const api = aiAPI();
    if (!api || !api.isAIReady()) {
      container.innerHTML = '<p class="small-muted">Riwayat AI akan tersedia setelah backend dan login terhubung.</p>';
      return;
    }
    container.innerHTML = '<p class="small-muted">Memuat riwayat pertandingan...</p>';
    try {
      const result = await api.getAIDebates(12);
      const matches = Array.isArray(result.matches) ? result.matches : [];
      if (!matches.length) {
        container.innerHTML = '<p class="small-muted">Belum ada pertandingan Fully AI-Driven.</p>';
        return;
      }
      container.innerHTML = matches.map((match) =>
        '<article class="ai-history-card"><div class="ai-history-copy"><strong>' + escapeHTML(match.topic) + '</strong><small>' +
        escapeHTML(aiStatusLabel(match.status)) + ' · ' + Number(match.currentRound || 0) + '/' + Number(match.maxRounds || 10) +
        ' babak · ' + new Date(match.createdAt).toLocaleString('id-ID') + '</small></div><div class="ai-history-actions"><button class="button button-secondary" type="button" data-open-ai-match="' +
        escapeHTML(match.matchId) + '">Buka</button></div></article>'
      ).join('');
    } catch (error) {
      container.innerHTML = '<p class="small-muted">' + escapeHTML(error && error.message ? error.message : 'Riwayat tidak dapat dimuat.') + '</p>';
    }
  }

  function renderAIDebateSetup() {
    void refreshAIDebateConfiguration();
    void renderAIHistory();
    updateAIStartButton();
  }

  function stopAIDebatePolling() {
    if (aiDebatePollTimer) {
      clearInterval(aiDebatePollTimer);
      aiDebatePollTimer = null;
    }
  }

  function startAIDebatePolling() {
    stopAIDebatePolling();
    aiDebatePollTimer = setInterval(() => { void refreshAIDebate(); }, 4000);
  }

  function renderAIDebate(match) {
    const container = $('ai-debate-content');
    if (match) activeAIDebate = match;
    const current = activeAIDebate;
    if (!current) {
      container.innerHTML = '<div class="panel ai-match-loading"><span class="spinner"></span><p>Memuat pertandingan AI...</p></div>';
      if (activeAIDebateId) void refreshAIDebate();
      return;
    }

    const turns = Array.isArray(current.turns) ? current.turns : [];
    const reviews = Array.isArray(current.roundReviews) ? current.roundReviews : [];
    const judges = Array.isArray(current.judges) ? current.judges : [];
    const completedJudges = judges.filter((judge) => judge.status === 'completed').length;
    const progress = Math.min(100, Math.round((Number(current.currentRound || 0) / Math.max(1, Number(current.maxRounds || 10))) * 100));
    const active = !aiTerminalStatus(current.status);
    const verdict = current.finalVerdict;
    const verdictReady = Boolean(verdict && verdict.status === 'completed' && completedJudges === 5 && verdict.judgeCount === 5);
    const teamAScore = verdictReady ? Number(verdict.teamA.score).toFixed(2) : '—';
    const teamBScore = verdictReady ? Number(verdict.teamB.score).toFixed(2) : '—';

    const turnHTML = turns.map((turn) =>
      '<article class="ai-transcript-entry"><div class="ai-transcript-meta"><strong>R' + Number(turn.round) + ' · ' +
      escapeHTML(String(turn.stage || '').replace(/_/g, ' ')) + '</strong><span>Team ' + escapeHTML(turn.team) +
      ' · ' + escapeHTML(turn.side) + '</span></div><h4>' + escapeHTML(turn.speakerName) + '</h4><p>' +
      escapeHTML(turn.response) + '</p>' +
      (Array.isArray(turn.claimsRequiringVerification) && turn.claimsRequiringVerification.length
        ? '<div class="ai-claim-note"><strong>Klaim yang perlu diverifikasi</strong><ul>' + turn.claimsRequiringVerification.map((item) => '<li>' + escapeHTML(item) + '</li>').join('') + '</ul></div>'
        : '') +
      '</article>'
    ).join('');

    const reviewHTML = reviews.map((review) =>
      '<article class="ai-review-card"><div class="ai-review-top"><strong>Moderator · Babak ' + Number(review.round) +
      '</strong><span>' + escapeHTML(review.effectiveDecision) + (review.decisionOverridden ? ' · guardrail' : '') +
      '</span></div><p>' + escapeHTML(review.rationale) + '</p>' +
      (review.nextRoundFocus ? '<small>Fokus berikutnya: ' + escapeHTML(review.nextRoundFocus) + '</small>' : '') +
      '</article>'
    ).join('');

    const judgeHTML = judges.map((judge, index) =>
      '<article class="ai-judge-card"><div class="ai-judge-top"><strong>Judge ' + (index + 1) + '</strong><span>' +
      escapeHTML(judge.status) + '</span></div><small>' + escapeHTML(judge.model) + '</small>' +
      (judge.status === 'completed'
        ? '<div class="ai-judge-score">A ' + Number(judge.totalA).toFixed(1) + ' · B ' + Number(judge.totalB).toFixed(1) + '</div><p>' + escapeHTML(judge.rationale || '') + '</p>'
        : judge.error ? '<p class="ai-judge-error">' + escapeHTML(judge.error) + '</p>' : '<p>Menunggu evaluasi independen.</p>') +
      '</article>'
    ).join('');

    const verdictHTML = verdictReady
      ? '<section class="ai-verdict-panel"><div class="eyebrow">FINAL VERDICT · FIVE JUDGES COMPLETED</div><h3>' +
        (verdict.winner === 'DRAW' ? 'Hasil akhir: Seri' : 'Pemenang: ' + escapeHTML(verdict.winnerName)) +
        '</h3><div class="ai-verdict-scores"><div><span>TEAM A · ' + escapeHTML(verdict.teamA.side) + '</span><strong>' + teamAScore + '/100</strong></div><div><span>TEAM B · ' + escapeHTML(verdict.teamB.side) + '</span><strong>' + teamBScore + '/100</strong></div></div>' +
        '<div class="ai-verdict-criteria">' + verdict.criteria.map((item) => '<div><span>' + escapeHTML(item.key) + '</span><strong>' + Number(item.scoreA).toFixed(1) + ' : ' + Number(item.scoreB).toFixed(1) + '</strong></div>').join('') + '</div></section>'
      : '<section class="ai-verdict-pending"><strong>' + completedJudges + '/5 juri menyelesaikan penilaian.</strong><p>Pemenang belum diumumkan. Verdict hanya tersedia setelah kelima juri independen menyelesaikan penilaian yang valid.</p></section>';

    const actions = active
      ? '<button class="button button-ghost" type="button" data-ai-action="cancel">Batalkan pertandingan</button>'
      : ['failed', 'needs_attention'].includes(current.status)
        ? '<button class="button button-primary" type="button" data-ai-action="retry">Coba lanjutkan pertandingan</button>'
        : '';
    container.innerHTML =
      '<div class="match-header ai-match-header"><div class="match-title"><div class="eyebrow">FULLY AI-DRIVEN · ' + escapeHTML(aiStatusLabel(current.status).toUpperCase()) +
      '</div><h2 id="ai-debate-title">' + escapeHTML(current.topic) + '</h2><p>Babak ' + Number(current.currentRound || 0) +
      ' dari ' + Number(current.maxRounds || 10) + ' · ' + turns.length + ' respons tersimpan · ' + completedJudges + '/5 juri</p></div>' +
      '<div class="match-actions">' + actions + '</div></div>' +
      '<div class="ai-progress-panel panel"><div class="progress-top"><span>Status pertandingan</span><strong>' + escapeHTML(aiStatusLabel(current.status)) +
      '</strong></div><div class="progress-track"><div class="progress-fill" style="width:' + progress + '%"></div></div><small>Estimasi maksimum: ' +
      aiMoney(current.estimatedMaxCostUsd) + ' · Estimasi penggunaan: ' + aiMoney(current.estimatedCostUsd) + '</small>' +
      (current.error ? '<p class="ai-judge-error">' + escapeHTML(current.error) + '</p>' : '') + '</div>' +
      (verdictReady ? verdictHTML : verdictHTML) +
      '<div class="ai-match-columns"><section><div class="panel-heading"><div><h3>Transkrip debat</h3><p>Opening, argumentasi, final exchange, dan closing statement.</p></div></div>' +
      (turnHTML || '<div class="panel ai-match-loading"><span class="spinner"></span><p>Menunggu respons pertama dari debater AI...</p></div>') +
      '</section><aside><div class="panel-heading"><div><h3>Keputusan moderator</h3><p>Kontrol babak dan keseimbangan kesempatan.</p></div></div>' +
      (reviewHTML || '<div class="ai-review-card"><p>Moderator akan mulai mengevaluasi setelah kedua tim menyelesaikan babak pertama.</p></div>') +
      '<div class="panel-heading ai-judges-heading"><div><h3>Panel lima juri</h3><p>Penilaian akhir dilakukan secara independen.</p></div></div>' +
      (judgeHTML || '<div class="ai-review-card"><p>Lima juri akan menerima transkrip lengkap setelah closing statement.</p></div>') +
      '</aside></div>' + verdictHTML;
    if (aiTerminalStatus(current.status)) stopAIDebatePolling();
  }

  async function refreshAIDebate() {
    const api = aiAPI();
    if (!activeAIDebateId || !api || !api.isAIReady() || aiDebatePollInFlight) return;
    aiDebatePollInFlight = true;
    try {
      const result = await api.getAIDebate(activeAIDebateId);
      renderAIDebate(result.match);
    } catch (error) {
      if (activeView === 'ai-debate') {
        $('ai-debate-content').innerHTML = '<div class="panel ai-match-loading"><p>' +
          escapeHTML(error && error.message ? error.message : 'Status pertandingan tidak dapat dimuat.') + '</p><button class="button button-secondary" type="button" data-ai-action="refresh">Coba lagi</button></div>';
      }
    } finally {
      aiDebatePollInFlight = false;
    }
  }

  async function startAIDebate() {
    const api = aiAPI();
    if (!api || !api.isAIReady()) {
      showToast('Backend AI dan identity provider belum terhubung.');
      updateAIStartButton();
      return;
    }
    const topic = String($('ai-topic').value || '').trim();
    if (topic.length < 8) {
      showToast('Topik debat minimal 8 karakter.');
      return;
    }
    const button = $('ai-start-button');
    button.disabled = true;
    button.textContent = 'Menyiapkan pertandingan...';
    try {
      const nonce = window.crypto && typeof window.crypto.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : String(Date.now()) + '-' + Math.random().toString(36).slice(2, 12);
      const result = await api.startAIDebate({
        topic,
        context: String($('ai-context').value || '').trim(),
        language: $('ai-language').value,
        teamASide: $('ai-team-a-side').value
      }, 'ai-debate-' + nonce);
      activeAIDebate = result.match;
      activeAIDebateId = result.match && result.match.matchId;
      if (!activeAIDebateId) throw new Error('Backend tidak mengembalikan ID pertandingan.');
      setView('ai-debate');
      renderAIDebate(activeAIDebate);
      startAIDebatePolling();
      showToast('Pertandingan Fully AI-Driven masuk antrean.');
    } catch (error) {
      showToast(error && error.message ? error.message : 'Pertandingan AI gagal dibuat.');
      updateAIStartButton();
    }
  }

  async function openAIDebate(matchId) {
    activeAIDebateId = matchId;
    activeAIDebate = null;
    setView('ai-debate');
    await refreshAIDebate();
    if (activeAIDebate && !aiTerminalStatus(activeAIDebate.status)) startAIDebatePolling();
  }

  async function handleAIDebateAction(action) {
    const api = aiAPI();
    if (!api || !api.isAIReady() || !activeAIDebateId) return;
    try {
      if (action === 'cancel') {
        const result = await api.cancelAIDebate(activeAIDebateId);
        renderAIDebate(result.match);
        stopAIDebatePolling();
        showToast('Pertandingan AI dibatalkan.');
      } else if (action === 'retry') {
        const result = await api.retryAIDebate(activeAIDebateId);
        renderAIDebate(result.match);
        startAIDebatePolling();
        showToast('Pertandingan masuk antrean pemulihan.');
      } else if (action === 'refresh') {
        await refreshAIDebate();
      }
    } catch (error) {
      showToast(error && error.message ? error.message : 'Aksi pertandingan AI gagal.');
    }
  }

  function renderSetup() {
    $('setup-view').classList.remove('hidden');
    const match = currentMatch();
    const card = $('resume-card');
    if (!match) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');
    $('resume-match-topic').textContent = match.topic || 'Untitled debate';
    const answered = answeredCount(match);
    const state = match.status === 'completed' ? 'RESULT READY' : match.status === 'judging' ? 'JURY SESSION' : 'DEBATE IN PROGRESS';
    $('resume-match-meta').textContent = `${match.teamA.name} vs ${match.teamB.name} · ${answered} turns answered · ${state}`;
    $('resume-match-button').textContent = match.status === 'completed' ? 'View final results ↗' : match.status === 'judging' ? 'Continue jury panel ↗' : 'Resume debate ↗';
  }

  function resumeCurrentMatch() {
    const match = currentMatch();
    if (!match) return;
    activeMode = matchMode(match);
    if (match.status === 'completed') setView('results');
    else if (match.status === 'judging') {
      activeJudgeIndex = Math.max(0, match.judges.findIndex((judge) => !judge.completed));
      setView('judging');
    } else setView('debate');
  }

  function createMatch(form) {
    const formData = new FormData(form);
    const teamASide = $('team-a-side').value;
    const teamBSide = $('team-b-side').value;
    if (teamASide === teamBSide) {
      showToast('Team A dan Team B harus memiliki posisi yang berlawanan.');
      return;
    }
    const firstSpeaker = $('first-speaker').value;
    const turns = [createTurn(1, 'Opening statement', firstSpeaker)];
    const judges = [
      { name: 'Judge 1', model: 'ChatGPT', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 2', model: 'Gemini', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 3', model: 'ChatGPT · sesi baru', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 4', model: 'Gemini · sesi baru', scores: blankScores(), notes: '', completed: false },
      { name: 'Judge 5', model: 'Model lain / isi sendiri', scores: blankScores(), notes: '', completed: false }
    ];
    const match = {
      id: uid(), schemaVersion: 1, mode: 'manual', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      topic: String(formData.get('topic') || '').trim(), context: String(formData.get('context') || '').trim(),
      rounds: 'dynamic', firstSpeaker, finalExchange: false,
      teamA: { name: $('team-a-name').value.trim(), model: $('team-a-model').value.trim(), participantType: $('team-a-type').value, participantTypeDetail: $('team-a-type-detail').value.trim(), side: teamASide },
      teamB: { name: $('team-b-name').value.trim(), model: $('team-b-model').value.trim(), participantType: $('team-b-type').value, participantTypeDetail: $('team-b-type-detail').value.trim(), side: teamBSide },
      turns, judges, status: 'debate'
    };
    data.matches.unshift(match);
    data.currentMatchId = match.id;
    persist();
    setView('debate');
    showToast('Pertandingan baru berhasil dibuat.');
  }

  function blankScores() {
    const scores = {};
    RUBRIC.forEach((item) => { scores[item.key] = { a: '', b: '' }; });
    return scores;
  }

  function teamFor(match, key) {
    return key === 'A' ? match.teamA : match.teamB;
  }

  function sideFor(match, key) {
    return teamFor(match, key).side;
  }

  function answeredCount(match) {
    return match.turns.filter((turn) => String(turn.response || '').trim()).length;
  }

  function nextUnansweredIndex(match) {
    return match.turns.findIndex((turn) => !String(turn.response || '').trim());
  }

  function stageDescription(stage) {
    const descriptions = {
      'Opening statement': 'Bangun posisi utama tim. Paparkan definisi, tesis, dan dua hingga tiga argumen terkuat tanpa bergantung pada sanggahan lawan.',
      'Opening argument': 'Bangun posisi utama tim. Paparkan definisi, tesis, dan dua hingga tiga argumen terkuat tanpa bergantung pada sanggahan lawan.',
      'Argument exchange': 'Tanggapi secara langsung argumen lawan. Pilih poin paling penting, jawab dengan alasan atau bukti, lalu kembangkan posisi tim.',
      'Final exchange': 'Berikan respons terakhir terhadap benturan paling menentukan. Jawab poin penting lawan yang masih terbuka dan timbang dampaknya terhadap mosi.',
      'First rebuttal': 'Tanggapi klaim terpenting lawan dari ronde pembuka, tunjukkan kelemahan logika atau asumsi, lalu perkuat posisi tim.',
      'Evidence & reasoning': 'Perdalam argumen dengan bukti, contoh, mekanisme sebab-akibat, dan batasan klaim. Jangan mengarang sumber atau statistik.',
      'Final rebuttal': 'Pilih titik paling menentukan dari debat sejauh ini. Jawab secara langsung dan jelaskan mengapa posisi tim tetap lebih kuat.',
      'Closing statement': 'Rangkum benturan utama, timbang dampak kedua posisi, dan berikan alasan akhir mengapa juri seharusnya memilih timmu.',
      'Cross-examination': 'Identifikasi asumsi lemah atau celah penting dari lawan. Ajukan pertanyaan tajam, lalu jelaskan relevansinya terhadap mosi.',
      'Evidence challenge': 'Uji kualitas bukti, definisi, dan hubungan sebab-akibat yang digunakan kedua pihak. Bedakan fakta, interpretasi, dan spekulasi.',
      'Deep rebuttal': 'Jawab argumen terkuat lawan, termasuk sanggahan yang sudah diberikan. Hindari mengulang poin tanpa perkembangan baru.'
    };
    return descriptions[stage] || 'Berikan argumen yang relevan, jelas, dan terstruktur.';
  }

  function buildDebatePrompt(match, turnIndex) {
    const turn = match.turns[turnIndex];
    const team = teamFor(match, turn.team);
    const opponentKey = turn.team === 'A' ? 'B' : 'A';
    const previous = match.turns.slice(0, turnIndex).filter(t => String(t.response || '').trim());
    const isOpening = previous.length === 0;
    const transcript = previous.map(t => `GILIRAN ${t.round} · TEAM ${t.team} (${sideFor(match,t.team)}):\\n${t.response.trim()}`).join('\\n\\n' + '─'.repeat(30) + '\\n\\n') || 'Belum ada argumen sebelumnya.';
    const wordLimit = isOpening ? '250–400' : '180–350';
    return `KAMU ADALAH PESERTA DEBAT AI DEBATE ARENA 2.0.

IDENTITAS
- Tim: TEAM ${turn.team} (${team.name})
- Posisi: ${team.side}
- Mosi: ${match.topic}
- Lawan: TEAM ${opponentKey}
- Giliran: ${turnIndex + 1}
- Tahap: ${isOpening ? 'OPENING STATEMENT' : match.finalExchange ? 'FINAL EXCHANGE' : 'ARGUMENT EXCHANGE'}

ATURAN DEBAT
1. ${isOpening ? 'Ini pernyataan pembuka. Belum ada argumen lawan yang perlu dijawab. Bangun kasus utama tim: definisikan istilah penting, nyatakan tesis, dan berikan 2–3 argumen terkuat.' : 'Tanggapi secara langsung setidaknya satu argumen spesifik dari tim lawan. Identifikasi klaim lawan secara akurat sebelum membantah atau mengakuinya.'}
2. Kamu boleh memperkenalkan argumen baru yang relevan dengan mosi. Namun, argumen baru TIDAK menghapus argumen lawan yang belum dijawab.
3. Jangan mengabaikan poin terkuat lawan. Jika memilih tidak menjawab poin tertentu, jangan mengklaim telah membantahnya.
4. Uji asumsi, bukti, definisi, hubungan sebab-akibat, dan kontradiksi.
5. Jangan mengulang argumen tanpa perkembangan, alasan, bukti, atau dampak baru.
6. Pertahankan posisi PRO/CONTRA. Jangan mengarang angka, kutipan, penelitian, atau sumber.
7. Bedakan fakta, asumsi, prediksi, dan opini. Bersikap tegas dan profesional.
8. ${match.finalExchange ? 'Ini kesempatan terakhir. Jawab benturan paling menentukan yang masih terbuka dan jangan menghindari argumen penting yang belum dijawab.' : isOpening ? 'Bangun kasus sendiri terlebih dahulu. Jangan mengasumsikan harus membalas argumen yang belum disampaikan.' : 'Debat masih berlangsung. Bangun respons langsung dan kembangkan pertukaran argumen secara substantif.'}
9. Jawab sekitar ${wordLimit} kata. Berikan hanya respons debat siap dibacakan.

TRANSKRIP SEBELUMNYA
${transcript}

Sekarang berikan respons TEAM ${turn.team}.`;
  }

  function buildModeratorPrompt(match) {
    const countA = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
    const countB = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
    const transcript = match.turns.filter(t => String(t.response || '').trim()).map(t => `GILIRAN ${t.round} · TEAM ${t.team} (${sideFor(match,t.team)}):\\n${t.response}`).join('\\n\\n');
    return `KAMU ADALAH MODERATOR NETRAL AI DEBATE ARENA 2.0.
MOSI: ${match.topic}
TEAM A: ${match.teamA.name} · respons terjawab: ${countA}
TEAM B: ${match.teamB.name} · respons terjawab: ${countB}

TUGAS
Tentukan apakah debat dilanjutkan (CONTINUE), masuk final exchange (FINAL_EXCHANGE), atau ditutup (CLOSE). Jangan menilai pemenang, memberi skor, atau memihak tim.

ATURAN MODERATOR
- Setiap tim harus memiliki minimal 5 respons (5 babak berpasangan) sebelum FINAL_EXCHANGE atau CLOSE dapat dipilih.
- Kedua tim harus memiliki jumlah respons yang sama sebelum FINAL_EXCHANGE atau CLOSE. Jika jumlahnya berbeda, pilih CONTINUE agar kesempatan tetap seimbang.
- Maksimal 10 respons utama per tim (10 babak). Setelah itu, pilih FINAL_EXCHANGE atau CLOSE.
- Pilih CONTINUE jika masih ada argumen penting yang baru diajukan dan belum mendapat kesempatan wajar untuk dijawab, atau debat masih berkembang secara substantif.
- Pilih FINAL_EXCHANGE jika kedua tim telah mendapat kesempatan seimbang dan masih ada benturan penting yang layak diberi satu respons terakhir dari masing-masing tim.
- Pilih CLOSE hanya jika kesempatan seimbang, kedua tim sudah mendapat minimal 5 respons, tidak ada argumen inti yang masih membutuhkan kesempatan balasan yang wajar, dan pertukaran berikutnya kemungkinan hanya mengulang poin.
- Jangan memilih CLOSE hanya karena satu tim menghindari argumen lawan. Catat argumen tersebut sebagai unanswered/dropped dan pertimbangkan apakah tim lawan sudah memperoleh kesempatan menjawabnya.
- Argumen baru tidak menghapus argumen lama yang belum dijawab. Lacak status tiap argumen penting: ANSWERED, PARTIALLY ANSWERED, atau DROPPED.
- Moderator hanya mengatur alur debat. Penilaian dan penentuan pemenang sepenuhnya tugas panel juri.

FORMAT OUTPUT WAJIB
STATUS: CONTINUE / FINAL_EXCHANGE / CLOSE
ALASAN:
ARGUMEN PENTING YANG BELUM TERJAWAB:
ARGUMEN YANG PERLU DIBALAS PADA FINAL EXCHANGE:
PENGULANGAN TANPA PERKEMBANGAN:
KESEIMBANGAN KESEMPATAN:
LANGKAH BERIKUTNYA:

TRANSKRIP:
${transcript}`;
  }

  function renderDebate() {
    const match = currentMatch();
    if (!match) { setView('setup'); return; }
    const total = match.turns.length;
    const done = answeredCount(match);
    const countA = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
    const countB = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
    const progressTotal = match.finalExchange ? total : MAX_TURNS;
    const canStartFinal = !match.finalExchange && countA === countB && countA >= MIN_TURNS_PER_TEAM;
    const canCloseEarly = canStartFinal;
    let index = nextUnansweredIndex(match);
    if (index < 0) index = total;
    const progress = match.status === 'debate_closed' ? 100 : Math.min(100, Math.round((done / Math.max(1, progressTotal)) * 100));
    const isComplete = match.status === 'debate_closed' || (done === total && (match.finalExchange || done >= MAX_TURNS));
    const activeTurn = isComplete ? null : match.turns[index];
    const currentTeam = activeTurn ? teamFor(match, activeTurn.team) : null;
    const prompt = activeTurn ? buildDebatePrompt(match, index) : '';
    const currentResponse = activeTurn ? activeTurn.response : '';
    const sideChip = (side) => `<span class="side-chip ${side === 'PRO' ? 'side-pro' : 'side-contra'}">${side}</span>`;
    const turnsList = match.turns.map((turn, i) => {
      const team = teamFor(match, turn.team);
      const isDone = Boolean(String(turn.response || '').trim());
      const isCurrent = i === index && !isComplete;
      return `<div class="turn-list-item ${isDone ? 'done' : ''} ${isCurrent ? 'current' : ''}"><span class="turn-number">${isDone ? '✓' : String(i + 1).padStart(2, '0')}</span><div class="turn-list-copy"><strong>R${turn.round} · ${escapeHTML(turn.stage)}</strong><small>Team ${turn.team} · ${escapeHTML(team.name)} ${isDone ? '· Selesai' : ''}</small></div>${isDone ? `<button type="button" data-edit-turn="${i}" title="Edit respons">Edit</button>` : ''}</div>`;
    }).join('');
    const transcript = match.turns.map((turn, i) => {
      const team = teamFor(match, turn.team);
      const text = String(turn.response || '').trim();
      // Manual mode stays API-free. Automated response judges belong to the future AI mode only.
      const evaluationPanel = text && matchMode(match) === 'ai' && window.ADAJudgeEvaluations ? window.ADAJudgeEvaluations.render(turn) : '';
      return `<article class="transcript-entry"><div class="transcript-entry-top"><span class="participant-symbol ${turn.team === 'A' ? 'a' : 'b'}">${turn.team}</span><strong>Ronde ${turn.round} · ${escapeHTML(turn.stage)}</strong><small>${escapeHTML(team.name)} · ${team.side} · ${escapeHTML(participantTypeLabel(team))}</small>${text ? `<button class="transcript-edit" type="button" data-edit-turn="${i}">Edit</button>` : ''}</div><p class="${text ? '' : 'empty-transcript'}">${text ? escapeHTML(text.length > 520 ? text.slice(0, 520) + '…' : text) : 'Menunggu respons peserta.'}</p>${evaluationPanel}</article>`;
    }).join('');

    $('debate-view').innerHTML = `
      <div class="match-header"><div class="match-title"><div class="eyebrow">02 / LIVE DEBATE</div><h2>${escapeHTML(match.topic)}</h2><p>Debat dinamis · ${done} giliran terjawab · ${MIN_ROUNDS}–${MAX_ROUNDS} babak</p></div><div class="match-actions"><button class="button button-ghost" type="button" data-action="export-md">↓ Transkrip .md</button><button class="button button-ghost" type="button" data-action="new-match">+ Pertandingan baru</button></div></div>
      <div class="match-meta"><div class="meta-card"><div class="meta-label">Mosi debat</div><div class="meta-value">${escapeHTML(match.topic)}</div></div><div class="meta-card"><div class="meta-label">Team A · ${escapeHTML(match.teamA.name)}</div><div class="meta-value">${escapeHTML(participantTypeLabel(match.teamA))} · ${escapeHTML(match.teamA.model || 'Identitas belum dicatat')} ${sideChip(match.teamA.side)}</div></div><div class="meta-card"><div class="meta-label">Team B · ${escapeHTML(match.teamB.name)}</div><div class="meta-value">${escapeHTML(participantTypeLabel(match.teamB))} · ${escapeHTML(match.teamB.model || 'Identitas belum dicatat')} ${sideChip(match.teamB.side)}</div></div></div>
      <div class="progress-card"><div class="progress-top"><span>Progres pertandingan</span><strong>${done} / ${progressTotal} giliran · ${progress}%</strong></div><div class="progress-track"><div class="progress-fill" style="width:${progress}%"></div></div></div>
      <div class="debate-layout"><div class="panel turn-panel">${isComplete ? `<div class="complete-card"><div class="complete-icon">✓</div><h3>${match.status === 'debate_closed' ? 'Debat resmi ditutup' : match.finalExchange ? 'Final exchange selesai' : 'Batas giliran utama tercapai'}</h3><p>${match.status === 'debate_closed' ? 'Transkrip siap dinilai oleh panel lima juri.' : match.finalExchange ? 'Kedua tim telah menyampaikan respons terakhir. Tutup debat untuk memulai penilaian.' : 'Batas ' + MAX_ROUNDS + ' babak utama tercapai. Moderator dapat menutup debat atau meminta final exchange.'}</p>${match.status === 'debate_closed' ? '<button class="button button-primary" type="button" data-action="start-judging">Mulai penilaian juri →</button>' : match.finalExchange ? '<button class="button button-primary" type="button" data-action="close-debate">Tutup debat & serahkan ke juri →</button>' : '<button class="button button-secondary" type="button" data-action="copy-moderator-prompt">Evaluasi moderator</button><button class="button button-ghost" type="button" data-action="close-debate-early">Moderator memilih CLOSE</button><button class="button button-primary" type="button" data-action="start-final-exchange">Mulai final exchange</button>'}</div>` : `
        <div class="turn-topline"><span class="round-label">ROUND ${String(activeTurn.round).padStart(2, '0')}</span><span class="small-muted">GILIRAN ${index + 1} DARI ${progressTotal}</span></div>
        <h3 class="turn-stage">${escapeHTML(activeTurn.stage)}</h3><p class="turn-description">${escapeHTML(stageDescription(activeTurn.stage))}</p>
        <div class="speaker-card"><span class="speaker-avatar ${activeTurn.team.toLowerCase()}">${activeTurn.team}</span><div class="speaker-info"><strong>${escapeHTML(currentTeam.name)}</strong><small>${escapeHTML(participantTypeLabel(currentTeam))} · ${escapeHTML(currentTeam.model || 'Identitas belum dicatat')} · Team ${activeTurn.team} · ${currentTeam.side}</small></div>${sideChip(currentTeam.side)}</div>
        <div class="prompt-box"><div class="prompt-box-head"><strong>✦ PROMPT UNTUK ${escapeHTML(currentTeam.name.toUpperCase())}</strong><button class="button button-secondary" type="button" data-action="copy-debate-prompt">Copy prompt</button></div><pre class="prompt-preview">${escapeHTML(prompt)}</pre></div>
        <div class="response-label"><label for="debate-response">Respons dari ${escapeHTML(currentTeam.name)}</label><span id="response-count">${currentResponse.length} karakter</span></div>
        <textarea id="debate-response" class="text-area response-input" placeholder="Paste jawaban asli dari ${escapeHTML(currentTeam.name)} di sini...">${escapeHTML(currentResponse)}</textarea>
        <div class="turn-submit-row"><small>Tempel seluruh jawaban, termasuk poin dan referensi yang diberikan AI.</small><button class="button button-primary" type="button" data-action="save-turn">Simpan respons & lanjut →</button></div>`}</div>
        <aside class="panel side-panel"><h3>Urutan debat <span class="small-muted">(${done}/${progressTotal})</span></h3><div class="turn-list">${turnsList}</div><div class="notice notice-blue" style="margin-top:14px"><span class="notice-icon">ⓘ</span><div><strong>Catatan</strong><p>Jika mengedit respons ronde sebelumnya, respons setelahnya akan dihapus agar alur debat tetap konsisten.</p></div></div></aside></div>
      <div class="panel transcript-panel"><h3>Transkrip pertandingan</h3>${transcript}</div>
      ${!match.finalExchange && !isComplete && countA >= MIN_TURNS_PER_TEAM && countB >= MIN_TURNS_PER_TEAM ? `<div class="moderator-bar panel"><div><div class="eyebrow">MODERATOR CHECKPOINT</div><strong>Minimum ${MIN_ROUNDS} babak per pertandingan tercapai.</strong><p>${canStartFinal ? 'Kesempatan kedua tim seimbang. Moderator dapat memilih CONTINUE, FINAL_EXCHANGE, atau CLOSE.' : 'Jumlah respons kedua tim belum seimbang. Selesaikan giliran yang tertunda sebelum menutup debat atau memulai final exchange.'}</p></div><div class="match-actions"><button class="button button-secondary" type="button" data-action="copy-moderator-prompt">Copy prompt moderator</button>${canCloseEarly ? '<button class="button button-ghost" type="button" data-action="close-debate-early">Moderator memilih CLOSE</button>' : ''}${canStartFinal ? '<button class="button button-primary" type="button" data-action="start-final-exchange">Mulai final exchange</button>' : ''}</div></div>` : ''}
      
      ${match.status === 'debate_closed' ? `<div class="moderator-bar panel"><strong>Debat resmi ditutup.</strong><p>Transkrip siap dinilai oleh panel juri.</p></div>` : ''}`;
  }

  function buildJudgePrompt(match, judgeIndex) {
    const judge = match.judges[judgeIndex];
    const transcript = match.turns.map((turn) => {
      const side = sideFor(match, turn.team);
      return `RONDE ${turn.round} · ${turn.stage}\nTEAM ${turn.team} (${side}):\n${String(turn.response || '').trim()}`;
    }).join('\n\n' + '─'.repeat(34) + '\n\n');
    const rubricText = RUBRIC.map((item, i) => `${i + 1}. ${item.label} (0–20): ${item.detail}`).join('\n');
    return `KAMU BERTINDAK SEBAGAI JURI INDEPENDEN DALAM AI DEBATE ARENA.\n\nTUGAS\nNilai debat antara TEAM A dan TEAM B berdasarkan transkrip lengkap. Jangan menilai berdasarkan nama merek atau dugaan identitas model. Kedua tim harus dinilai dengan standar yang sama. Jangan mengasumsikan klaim benar hanya karena disampaikan dengan percaya diri.\n\nMOSI: ${match.topic}\nKONTEKS: ${match.context || 'Tidak ada konteks tambahan.'}\nPOSISI: TEAM A = ${match.teamA.side}; TEAM B = ${match.teamB.side}.\n\nRUBRIK PENILAIAN (masing-masing 0–20, total maksimal 100 per tim)\n${rubricText}\n\nATURAN PENILAIAN\n- Nilai setiap kriteria untuk kedua tim secara terpisah.\n- Berikan skor bilangan bulat 0 sampai 20.\n- Jangan memberi skor sama hanya demi terlihat netral; bedakan jika kualitasnya berbeda.\n- Jangan menghukum tim hanya karena mengambil posisi PRO atau CONTRA.\n- Perhatikan konsistensi sepanjang semua ronde, bukan hanya closing statement.\n- Jika ada fakta yang tidak dapat diverifikasi dari transkrip, tandai sebagai klaim yang belum terbukti, bukan otomatis benar.\n- Jelaskan kekuatan dan kelemahan utama kedua tim.
- Terapkan Unanswered Argument Rule: lacak setiap argumen penting, klasifikasikan sebagai dijawab, dijawab sebagian, atau dropped.
- Argumen baru tidak menghapus argumen lawan yang belum dijawab. Nilai argumen baru secara terpisah berdasarkan relevansi dan kualitas.
- Dropped argument tidak otomatis menentukan pemenang. Periksa validitas, signifikansi, dan relevansinya terhadap mosi.
- Jangan memberi penalti otomatis hanya karena tidak semua kalimat dijawab; fokus pada argumen inti yang berdampak.
- Nilai siapa yang memenangkan pertukaran argumen, bukan siapa yang menghasilkan argumen paling banyak.
- Sertakan tabel ringkas argumen penting: klaim, status respons (answered/partial/dropped), dan dampaknya.\n\nFORMAT OUTPUT WAJIB\n1. Ringkasan singkat kualitas debat.\n2. Tabel skor TEAM A dan TEAM B untuk lima kriteria.\n3. Total skor masing-masing tim dari 100.\n4. Pemenang pilihanmu atau SERI.\n5. Alasan keputusan dalam 3–5 poin.\n6. Satu hal yang paling perlu diperbaiki oleh masing-masing tim.\n\nTRANSKRIP ANONIM\n${transcript}\n\nBerikan penilaian independen sekarang. Jangan berkoordinasi dengan juri lain dan jangan menebak penilaian mereka.`;
  }

  function renderJudging() {
    const match = currentMatch();
    if (!match) { setView('setup'); return; }
    const completed = match.judges.filter((judge) => judge.completed).length;
    if (activeJudgeIndex >= match.judges.length || activeJudgeIndex < 0) activeJudgeIndex = 0;
    const judge = match.judges[activeJudgeIndex];
    const roster = match.judges.map((item, index) => `<button class="judge-tab ${index === activeJudgeIndex ? 'active' : ''} ${item.completed ? 'done' : ''}" type="button" data-judge-tab="${index}"><span class="judge-tab-number">${item.completed ? '✓' : index + 1}</span><span class="judge-tab-copy"><strong>${escapeHTML(item.name)}</strong><small>${escapeHTML(item.model || 'Model belum dipilih')}</small></span>${item.completed ? '<span class="judge-check">✓</span>' : ''}</button>`).join('');
    const scoreRows = RUBRIC.map((item) => `<tr><td>${escapeHTML(item.label)}<div class="small-muted">${escapeHTML(item.detail)}</div></td><td><input class="score-input" type="number" min="0" max="20" step="1" inputmode="numeric" aria-label="Skor Team A ${escapeHTML(item.label)}" data-score="${item.key}" data-team="a" value="${escapeHTML(judge.scores[item.key]?.a ?? '')}" placeholder="0–20"></td><td><input class="score-input" type="number" min="0" max="20" step="1" inputmode="numeric" aria-label="Skor Team B ${escapeHTML(item.label)}" data-score="${item.key}" data-team="b" value="${escapeHTML(judge.scores[item.key]?.b ?? '')}" placeholder="0–20"></td></tr>`).join('');
    const allComplete = completed === match.judges.length;
    $('judging-view').innerHTML = `
      <div class="match-header"><div class="match-title"><div class="eyebrow">03 / JUDGE PANEL</div><h2>Penilaian independen</h2><p>${escapeHTML(match.topic)} · ${completed} dari ${match.judges.length} juri selesai</p></div><div class="match-actions"><button class="button button-ghost" type="button" data-action="back-debate">← Kembali ke debat</button><button class="button button-ghost" type="button" data-action="export-md">↓ Transkrip .md</button></div></div>
      <div class="progress-card"><div class="progress-top"><span>Progres panel juri</span><strong>${completed} / ${match.judges.length} juri</strong></div><div class="progress-track"><div class="progress-fill" style="width:${completed / match.judges.length * 100}%"></div></div></div>
      ${allComplete ? `<div class="notice notice-blue" style="margin-bottom:16px"><span class="notice-icon">✓</span><div><strong>Semua juri telah menyelesaikan penilaian.</strong><p>Periksa kembali skor atau buka hasil akhir pertandingan.</p></div><button class="button button-primary" type="button" data-action="show-results">Lihat hasil →</button></div>` : ''}
      <div class="judge-layout"><aside class="panel judge-roster"><h3>Panel juri · 5 kursi</h3><div class="judge-progress">${match.judges.map((item) => `<span class="${item.completed ? 'done' : ''}"></span>`).join('')}</div>${roster}<div class="judge-warning">Gunakan percakapan baru untuk setiap juri. Jika model yang sama dengan debater menjadi juri, penilaiannya tidak sepenuhnya independen.</div></aside>
      <div class="panel judge-panel"><div class="judge-panel-top"><div><div class="eyebrow">JUDGE ${activeJudgeIndex + 1} / 05</div><h3>${escapeHTML(judge.name)}</h3><p>Salin prompt di bawah ke AI juri, lalu masukkan skor hasil penilaiannya.</p></div><span class="status-pill ${judge.completed ? 'status-free' : ''}">${judge.completed ? '✓ Tersimpan' : 'Menunggu penilaian'}</span></div>
        <div class="judge-config"><div><label class="field-label" for="judge-name">Nama juri</label><input id="judge-name" class="text-input" maxlength="50" value="${escapeHTML(judge.name)}"></div><div><label class="field-label" for="judge-model">Model AI yang digunakan</label><input id="judge-model" class="text-input" maxlength="100" value="${escapeHTML(judge.model)}" placeholder="Contoh: Gemini, ChatGPT, Claude..."></div></div>
        <div class="prompt-box judge-prompt"><div class="prompt-box-head"><strong>⚖ PROMPT PENILAIAN JURI</strong><button class="button button-secondary" type="button" data-action="copy-judge-prompt">Copy judge prompt</button></div><pre class="prompt-preview">${escapeHTML(buildJudgePrompt(match, activeJudgeIndex))}</pre></div>
        <p class="score-intro">Masukkan nilai dari output AI juri. Setiap kriteria bernilai 0–20. Total maksimal 100 poin per tim.</p>
        <div class="score-table-wrap"><table class="score-table"><thead><tr><th>KRITERIA</th><th>TEAM A</th><th>TEAM B</th></tr></thead><tbody>${scoreRows}<tr><td><strong>TOTAL NILAI</strong></td><td class="score-total" id="judge-total-a">— / 100</td><td class="score-total" id="judge-total-b">— / 100</td></tr></tbody></table></div>
        <label class="field-label field-label-spaced" for="judge-notes">Alasan keputusan / catatan juri</label><textarea id="judge-notes" class="text-area judge-notes" placeholder="Paste ringkasan alasan dari AI juri, termasuk pemenang pilihannya...">${escapeHTML(judge.notes || '')}</textarea>
        <div class="judge-footer"><small>Skor disimpan lokal. Kamu bisa kembali dan mengubahnya sebelum final.</small><button class="button button-primary" type="button" data-action="save-judge">Simpan penilaian juri →</button></div>
      </div></div>`;
    updateLiveJudgeTotals();
  }

  function updateLiveJudgeTotals() {
    const match = currentMatch();
    if (!match) return;
    const totals = { a: 0, b: 0, filledA: 0, filledB: 0 };
    RUBRIC.forEach((item) => {
      const a = document.querySelector(`[data-score="${item.key}"][data-team="a"]`);
      const b = document.querySelector(`[data-score="${item.key}"][data-team="b"]`);
      if (a && a.value !== '') { totals.a += Number(a.value) || 0; totals.filledA++; }
      if (b && b.value !== '') { totals.b += Number(b.value) || 0; totals.filledB++; }
    });
    const aEl = $('judge-total-a'); const bEl = $('judge-total-b');
    if (aEl) aEl.textContent = `${totals.a} / 100${totals.filledA < 5 ? ' · sementara' : ''}`;
    if (bEl) bEl.textContent = `${totals.b} / 100${totals.filledB < 5 ? ' · sementara' : ''}`;
  }

  function saveJudge() {
    const match = currentMatch();
    if (!match) return;
    const judge = match.judges[activeJudgeIndex];
    const scores = blankScores();
    for (const item of RUBRIC) {
      const a = document.querySelector(`[data-score="${item.key}"][data-team="a"]`);
      const b = document.querySelector(`[data-score="${item.key}"][data-team="b"]`);
      if (!a || !b || a.value === '' || b.value === '') { showToast('Lengkapi semua skor Team A dan Team B.'); return; }
      const av = Number(a.value); const bv = Number(b.value);
      if (!Number.isInteger(av) || !Number.isInteger(bv) || av < 0 || av > 20 || bv < 0 || bv > 20) { showToast('Skor harus berupa bilangan bulat 0–20.'); return; }
      scores[item.key] = { a: av, b: bv };
    }
    const notes = $('judge-notes').value.trim();
    if (notes.length < 8) { showToast('Tambahkan alasan keputusan juri (minimal 8 karakter).'); return; }
    judge.name = $('judge-name').value.trim() || `Judge ${activeJudgeIndex + 1}`;
    judge.model = $('judge-model').value.trim() || 'Model tidak dicatat';
    judge.scores = scores;
    judge.notes = notes;
    judge.completed = true;
    match.updatedAt = new Date().toISOString();
    const next = match.judges.findIndex((item) => !item.completed);
    activeJudgeIndex = next >= 0 ? next : 0;
    persist();
    renderJudging();
    if (next < 0) showToast('Kelima juri selesai. Hasil akhir siap dilihat.');
    else showToast('Penilaian tersimpan. Lanjut ke juri berikutnya.');
  }

  function scoreTotal(judge, team) {
    return RUBRIC.reduce((sum, item) => sum + Number(judge.scores[item.key]?.[team] || 0), 0);
  }

  function averages(match) {
    const completed = match.judges.filter((judge) => judge.completed);
    if (!completed.length) return { a: 0, b: 0, count: 0 };
    return {
      a: completed.reduce((sum, judge) => sum + scoreTotal(judge, 'a'), 0) / completed.length,
      b: completed.reduce((sum, judge) => sum + scoreTotal(judge, 'b'), 0) / completed.length,
      count: completed.length
    };
  }

  function renderResults() {
    const match = currentMatch();
    if (!match) { setView('setup'); return; }
    const avg = averages(match);
    const winner = Math.abs(avg.a - avg.b) < 0.001 ? 'DRAW' : avg.a > avg.b ? 'A' : 'B';
    const winnerName = winner === 'DRAW' ? 'Hasil imbang' : `${teamFor(match, winner).name} · Team ${winner}`;
    const teamAScore = avg.a.toFixed(1); const teamBScore = avg.b.toFixed(1);
    const rows = match.judges.map((judge, index) => `<tr><td>${escapeHTML(judge.name)}</td><td>${escapeHTML(judge.model)}</td><td>${judge.completed ? scoreTotal(judge, 'a') : '—'}</td><td>${judge.completed ? scoreTotal(judge, 'b') : '—'}</td><td>${judge.completed ? (scoreTotal(judge, 'a') > scoreTotal(judge, 'b') ? 'Team A' : scoreTotal(judge, 'b') > scoreTotal(judge, 'a') ? 'Team B' : 'Seri') : 'Belum selesai'}</td></tr>`).join('');
    const criterionRows = RUBRIC.map((item) => {
      const completed = match.judges.filter((judge) => judge.completed);
      const a = completed.length ? completed.reduce((sum, judge) => sum + Number(judge.scores[item.key].a), 0) / completed.length : 0;
      const b = completed.length ? completed.reduce((sum, judge) => sum + Number(judge.scores[item.key].b), 0) / completed.length : 0;
      return `<tr><td>${escapeHTML(item.label)}</td><td>${a.toFixed(1)}</td><td>${b.toFixed(1)}</td></tr>`;
    }).join('');
    $('results-view').innerHTML = `
      <div class="match-header"><div class="match-title"><div class="eyebrow">04 / FINAL VERDICT</div><h2>Hasil pertandingan</h2><p>${escapeHTML(match.topic)} · ${new Date(match.updatedAt).toLocaleString('id-ID')}</p></div><div class="match-actions"><button class="button button-ghost" type="button" data-action="back-judges">← Kembali ke juri</button><button class="button button-ghost" type="button" data-action="export-md">↓ Transkrip .md</button></div></div>
      <div class="results-hero"><div class="trophy">🏆</div><div class="eyebrow" style="justify-content:center">FINAL RESULT · ${avg.count} JUDGES</div><h2>${escapeHTML(winnerName)}</h2><p>${winner === 'DRAW' ? 'Kedua tim memperoleh nilai rata-rata yang sama.' : 'Pemenang berdasarkan rata-rata skor dari lima juri independen yang kamu input.'}</p><div class="winner-score">${winner === 'DRAW' ? 'DRAW' : `WINNER · TEAM ${winner}`}</div></div>
      <div class="score-comparison"><div class="team-score-card ${winner === 'A' ? 'winner' : ''}"><div class="score-team">TEAM A · ${escapeHTML(match.teamA.name)}</div><div class="big-score">${teamAScore}<span class="small-muted"> / 100</span></div><div class="score-caption">${escapeHTML(match.teamA.side)} · ${escapeHTML(match.teamA.model || 'Model tidak dicatat')}</div><div class="score-bar"><span style="width:${Math.min(100, avg.a)}%"></span></div></div><div class="team-score-card ${winner === 'B' ? 'winner' : ''}"><div class="score-team">TEAM B · ${escapeHTML(match.teamB.name)}</div><div class="big-score">${teamBScore}<span class="small-muted"> / 100</span></div><div class="score-caption">${escapeHTML(match.teamB.side)} · ${escapeHTML(match.teamB.model || 'Model tidak dicatat')}</div><div class="score-bar"><span style="width:${Math.min(100, avg.b)}%"></span></div></div></div>
      <div class="panel" style="margin-bottom:15px"><h3 style="font-size:13px;margin:0 0 12px">Rata-rata per kriteria</h3><div class="score-table-wrap"><table class="result-table"><thead><tr><th>KRITERIA</th><th>TEAM A</th><th>TEAM B</th></tr></thead><tbody>${criterionRows}</tbody></table></div></div>
      <div class="panel" style="margin-bottom:15px"><h3 style="font-size:13px;margin:0 0 12px">Rekapitulasi lima juri</h3><div class="score-table-wrap"><table class="result-table"><thead><tr><th>JURI</th><th>MODEL</th><th>TEAM A</th><th>TEAM B</th><th>PILIHAN</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="match-actions"><button class="button button-primary" type="button" data-action="export-md">Download transkrip & hasil (.md) ↓</button><button class="button button-secondary" type="button" data-action="new-match">Buat pertandingan baru +</button></div>`;
    match.status = 'completed';
    match.result = { winner, averageA: avg.a, averageB: avg.b, judgeCount: avg.count };
    match.updatedAt = new Date().toISOString();
    persist();
  }

  function renderHistory() {
    const matches = data.matches;
    const content = matches.length ? `<div class="history-list">${matches.map((match) => {
      const avg = averages(match);
      const status = match.status === 'completed' ? 'Selesai' : match.status === 'judging' ? 'Penilaian juri' : 'Debat berlangsung';
      const score = match.status === 'completed' ? `${avg.a.toFixed(1)} : ${avg.b.toFixed(1)}` : `${answeredCount(match)}/${match.turns.length} giliran`;
      return `<article class="history-card"><div class="history-icon">⚔</div><div class="history-copy"><strong>${escapeHTML(match.topic)}</strong><small>${new Date(match.createdAt).toLocaleString('id-ID')} · ${matchMode(match) === 'ai' ? 'Fully AI-Driven' : 'Debat Manual'} · ${escapeHTML(match.teamA.name)} vs ${escapeHTML(match.teamB.name)} · ${status}</small></div><div class="history-score">${score}</div><div class="history-actions"><button class="button button-secondary" type="button" data-open-match="${escapeHTML(match.id)}">Buka</button><button class="button button-ghost" type="button" data-delete-match="${escapeHTML(match.id)}" aria-label="Hapus pertandingan">×</button></div></article>`;
    }).join('')}</div>` : `<div class="empty-state"><div class="empty-symbol">◷</div><h3>Belum ada pertandingan</h3><p>Setelah kamu membuat pertandingan pertama, riwayatnya akan muncul di sini.</p><button class="button button-primary" type="button" data-action="new-match">Buat pertandingan pertama →</button></div>`;
    $('history-view').innerHTML = `<div class="section-heading"><div><div class="eyebrow">MATCH ARCHIVE</div><h2>Riwayat pertandingan</h2><p>Semua pertandingan tersimpan secara lokal di browser ini.</p></div><button class="button button-primary" type="button" data-action="new-match">+ Pertandingan baru</button></div>${content}<div class="notice notice-blue" style="margin-top:16px"><span class="notice-icon">ⓘ</span><div><strong>Catatan penyimpanan</strong><p>Data berada di local storage browser. Ekspor cadangan JSON secara berkala, terutama sebelum membersihkan data browser atau berpindah perangkat.</p></div></div>`;
  }

  function buildMarkdown(match) {
    const lines = [
      `# AI Debate Arena · ${match.topic}`,
      '',
      `- Tanggal: ${new Date(match.createdAt).toLocaleString('id-ID')}`,
      `- Mode: ${matchMode(match) === 'ai' ? 'Fully AI-Driven' : 'Debat Manual'}`,
      `- Team A: ${match.teamA.name} (${participantTypeLabel(match.teamA)}; ${match.teamA.model || 'identitas tidak dicatat'}) · ${match.teamA.side}`,
      `- Team B: ${match.teamB.name} (${participantTypeLabel(match.teamB)}; ${match.teamB.model || 'identitas tidak dicatat'}) · ${match.teamB.side}`,
      `- Format debat: Dinamis · ${MIN_ROUNDS}–${MAX_ROUNDS} babak (${MIN_TURNS_PER_TEAM}–${MAX_TURNS_PER_TEAM} respons per tim)${match.finalExchange ? ' + final exchange' : ''}`,
      '',
      '## Konteks tambahan',
      match.context || 'Tidak ada.',
      '',
      '## Keputusan moderator',
      `- Keputusan: ${match.moderatorDecision || 'Belum dicatat'}`,
      `- Catatan: ${match.moderatorNote || 'Tidak ada.'}`,
      '',
      '## Transkrip debat', ''
    ];
    match.turns.forEach((turn) => {
      const team = teamFor(match, turn.team);
      lines.push(`### Ronde ${turn.round} · ${turn.stage} · Team ${turn.team} (${team.name}, ${team.side})`, '', turn.response || '_Belum ada respons._', '');
    });
    lines.push('## Penilaian juri', '');
    match.judges.forEach((judge) => {
      lines.push(`### ${judge.name} · ${judge.model}`, '');
      if (!judge.completed) { lines.push('_Belum menyelesaikan penilaian._', ''); return; }
      lines.push('| Kriteria | Team A | Team B |', '|---|---:|---:|');
      RUBRIC.forEach((item) => lines.push(`| ${item.label} | ${judge.scores[item.key].a} | ${judge.scores[item.key].b} |`));
      lines.push(`| **Total** | **${scoreTotal(judge, 'a')}** | **${scoreTotal(judge, 'b')}** |`, '', '**Alasan / catatan:**', judge.notes || 'Tidak ada.', '');
    });
    if (match.judges.every((judge) => judge.completed)) {
      const avg = averages(match);
      const winner = Math.abs(avg.a - avg.b) < .001 ? 'Seri' : avg.a > avg.b ? `Team A (${match.teamA.name})` : `Team B (${match.teamB.name})`;
      lines.push('## Hasil akhir', '', `- Pemenang: ${winner}`, `- Rata-rata Team A: ${avg.a.toFixed(1)} / 100`, `- Rata-rata Team B: ${avg.b.toFixed(1)} / 100`, '');
    }
    lines.push('---', 'Dibuat dengan AI Debate Arena Free Edition v2.0.');
    return lines.join('\n');
  }

  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportMarkdown() {
    const match = currentMatch();
    if (!match) return;
    const safeName = match.topic.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'debat';
    downloadFile(`ai-debate-${safeName}.md`, buildMarkdown(match), 'text/markdown;charset=utf-8');
    showToast('Transkrip berhasil diekspor.');
  }

  function exportBackup() {
    const backup = { app: 'AI Debate Arena', version: 3, exportedAt: new Date().toISOString(), matches: data.matches };
    downloadFile(`ai-debate-arena-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2), 'application/json');
    showToast('Cadangan JSON berhasil dibuat.');
  }

  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || !Array.isArray(parsed.matches)) throw new Error('Format cadangan tidak valid.');
        let imported = 0;
        parsed.matches.forEach((match) => {
          if (match && match.id && match.topic && Array.isArray(match.turns) && Array.isArray(match.judges) && !data.matches.some((item) => item.id === match.id)) {
            migrateMatch(match);
            data.matches.push(match); imported++;
          }
        });
        data.matches.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        persist(); setView('history'); showToast(`${imported} pertandingan berhasil diimpor.`);
      } catch (error) { showToast(error.message || 'Gagal membaca file cadangan.'); }
      $('import-file').value = '';
    };
    reader.readAsText(file);
  }

  async function copyText(text, successMessage) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const temp = document.createElement('textarea');
        temp.value = text; temp.style.position = 'fixed'; temp.style.opacity = '0';
        document.body.appendChild(temp); temp.select();
        const ok = document.execCommand('copy'); temp.remove();
        if (!ok) throw new Error('Clipboard tidak tersedia.');
      }
      showToast(successMessage || 'Berhasil disalin ke clipboard.');
    } catch (_) {
      showToast('Gagal menyalin otomatis. Pilih teks prompt lalu salin secara manual.');
    }
  }

  function openMatch(id) {
    const match = data.matches.find((item) => item.id === id);
    if (!match) return;
    data.currentMatchId = id; activeMode = matchMode(match); persist();
    if (match.status === 'completed') setView('results');
    else if (match.status === 'judging') { activeJudgeIndex = Math.max(0, match.judges.findIndex((judge) => !judge.completed)); setView('judging'); }
    else setView('debate');
  }

  function deleteMatch(id) {
    const match = data.matches.find((item) => item.id === id);
    if (!match) return;
    showConfirm('Hapus pertandingan?', `Pertandingan “${match.topic}” dan seluruh transkripnya akan dihapus dari browser ini.`, () => {
      data.matches = data.matches.filter((item) => item.id !== id);
      if (data.currentMatchId === id) data.currentMatchId = null;
      persist(); renderHistory(); showToast('Pertandingan dihapus.');
    });
  }

  function showConfirm(title, message, onConfirm) {
    const root = $('modal-root');
    root.innerHTML = `<div class="modal-backdrop"><div class="modal-card" role="dialog" aria-modal="true"><h3>${escapeHTML(title)}</h3><p>${escapeHTML(message)}</p><div class="modal-actions"><button class="button button-ghost" type="button" data-modal-cancel>Batal</button><button class="button button-danger" type="button" data-modal-confirm>Hapus</button></div></div></div>`;
    root.querySelector('[data-modal-cancel]').addEventListener('click', () => { root.innerHTML = ''; });
    root.querySelector('[data-modal-confirm]').addEventListener('click', () => { root.innerHTML = ''; onConfirm(); });
  }

  function handleAction(action) {
    const match = currentMatch();
    if (action === 'new-match') { data.currentMatchId = null; persist(); setView(activeMode === 'ai' ? 'ai-setup' : 'setup'); return; }
    if (!match && action !== 'new-match') return;
    if (action === 'copy-debate-prompt') {
      const index = nextUnansweredIndex(match);
      if (index < 0) return;
      copyText(buildDebatePrompt(match, index), 'Prompt debat disalin. Tempel ke AI peserta.');
    } else if (action === 'save-turn') {
      const index = nextUnansweredIndex(match);
      if (index < 0) return;
      const response = $('debate-response').value.trim();
      if (!response) { showToast('Tempel respons AI sebelum menyimpan.'); return; }
      const turn = match.turns[index];
      turn.response = response;
      turn.responseVersion = Number(turn.responseVersion || 0) + 1;
      turn.judgeEvaluations = { status: 'not-requested', rubricVersion: 'arena-rubric-v1', judges: [] };
      const countA = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
      const countB = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
      const nextTeam = turn.team === 'A' ? 'B' : 'A';
      const nextTeamCount = nextTeam === 'A' ? countA : countB;
      if (match.finalExchange) {
        const finalAnswered = match.turns.filter(t => t.stage === 'Final exchange' && String(t.response || '').trim()).length;
        const hasPending = match.turns.some(t => !String(t.response || '').trim());
        if (!hasPending && finalAnswered < 2) {
          match.turns.push(createTurn(turn.round, 'Final exchange', nextTeam));
        }
      } else if (nextTeamCount < MAX_TURNS_PER_TEAM) {
        match.turns.push(createTurn(Math.ceil((match.turns.length + 1) / 2), 'Argument exchange', nextTeam));
      }
      match.updatedAt = new Date().toISOString();
      persist(); renderDebate();
      showToast('Respons tersimpan. Giliran berikutnya siap.');
    } else if (action === 'start-judging') {
      if (match.status !== 'debate_closed') { showToast('Tutup debat melalui moderator dan selesaikan final exchange terlebih dahulu.'); return; }
      match.status = 'judging'; match.updatedAt = new Date().toISOString();
      activeJudgeIndex = Math.max(0, match.judges.findIndex((judge) => !judge.completed));
      persist(); setView('judging');
    } else if (action === 'copy-moderator-prompt') {
      copyText(buildModeratorPrompt(match), 'Prompt moderator disalin. Tempel ke AI moderator.');
    } else if (action === 'close-debate-early') {
      const aCount = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
      const bCount = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
      if (match.finalExchange || aCount < MIN_TURNS_PER_TEAM || bCount < MIN_TURNS_PER_TEAM || aCount !== bCount) {
        showToast(`CLOSE hanya dapat dilakukan setelah minimal ${MIN_ROUNDS} babak yang seimbang dan sebelum final exchange.`);
        return;
      }
      match.turns = match.turns.filter(t => String(t.response || '').trim());
      match.status = 'debate_closed';
      match.moderatorDecision = 'CLOSE';
      match.moderatorNote = 'Keputusan CLOSE dikonfirmasi oleh operator setelah membaca evaluasi moderator.';
      match.updatedAt = new Date().toISOString();
      persist(); renderDebate(); showToast('Debat ditutup berdasarkan keputusan moderator.');
    } else if (action === 'start-final-exchange') {
      const aCount = match.turns.filter(t => t.team === 'A' && String(t.response || '').trim()).length;
      const bCount = match.turns.filter(t => t.team === 'B' && String(t.response || '').trim()).length;
      if (aCount < MIN_TURNS_PER_TEAM || bCount < MIN_TURNS_PER_TEAM || aCount !== bCount) {
        showToast(`Setiap tim harus menyelesaikan minimal ${MIN_ROUNDS} babak dengan jumlah respons seimbang sebelum final exchange.`);
        return;
      }
      if (!match.finalExchange) {
        match.finalExchange = true;
        const pending = match.turns.find(t => !String(t.response || '').trim());
        const lastAnswered = [...match.turns].reverse().find(t => String(t.response || '').trim());
        const nextTeam = lastAnswered ? (lastAnswered.team === 'A' ? 'B' : 'A') : match.firstSpeaker;
        if (pending) { pending.stage = 'Final exchange'; }
        else { match.turns.push(createTurn(Math.ceil((match.turns.length + 1) / 2), 'Final exchange', nextTeam)); }
        const firstFinal = match.turns.find(t => t.stage === 'Final exchange');
        const otherTeam = firstFinal.team === 'A' ? 'B' : 'A';
        if (!match.turns.some(t => t.stage === 'Final exchange' && t.team === otherTeam)) {
          match.turns.push(createTurn(Math.ceil((match.turns.length + 1) / 2), 'Final exchange', otherTeam));
        }
        persist(); renderDebate(); showToast('Final exchange dimulai.');
      }
    } else if (action === 'close-debate') {
      if (!match.finalExchange || answeredCount(match) !== match.turns.length) { showToast('Selesaikan final exchange terlebih dahulu.'); return; }
      match.status = 'debate_closed';
      match.moderatorDecision = 'FINAL_EXCHANGE_COMPLETED';
      match.moderatorNote = 'Kedua tim telah menyelesaikan satu respons final exchange.';
      match.updatedAt = new Date().toISOString();
      persist(); renderDebate(); showToast('Debat resmi ditutup.');
    } else if (action === 'copy-judge-prompt') {
      copyText(buildJudgePrompt(match, activeJudgeIndex), 'Prompt juri disalin. Tempel ke AI juri.');
    } else if (action === 'save-judge') saveJudge();
    else if (action === 'show-results') {
      if (!match.judges.every((judge) => judge.completed)) { showToast('Semua lima juri harus menyelesaikan penilaian.'); return; }
      setView('results');
    } else if (action === 'back-debate') setView('debate');
    else if (action === 'back-judges') setView('judging');
    else if (action === 'export-md') exportMarkdown();
  }

  document.addEventListener('click', (event) => {
    const modeButton = event.target.closest('[data-mode-select]');
    if (modeButton) { chooseMode(modeButton.dataset.modeSelect); return; }
    const actionButton = event.target.closest('[data-action]');
    if (actionButton) { handleAction(actionButton.dataset.action); return; }
    const judgeTab = event.target.closest('[data-judge-tab]');
    if (judgeTab) { activeJudgeIndex = Number(judgeTab.dataset.judgeTab); renderJudging(); return; }
    const editButton = event.target.closest('[data-edit-turn]');
    if (editButton) {
      const match = currentMatch(); const index = Number(editButton.dataset.editTurn);
      if (!match || !Number.isInteger(index) || !match.turns[index]) return;
      const wasFinalExchange = match.turns[index].stage === 'Final exchange';
      showConfirm('Edit respons ronde ini?', 'Giliran ini dan seluruh giliran setelahnya akan dibuat ulang. Penilaian juri akan direset karena transkrip berubah.', () => {
        match.turns = match.turns.slice(0, index + 1);
        match.turns[index].response = '';
        match.finalExchange = wasFinalExchange;
        match.turns[index].stage = wasFinalExchange ? 'Final exchange' : index === 0 ? 'Opening statement' : 'Argument exchange';
        match.judges.forEach((judge) => { judge.scores = blankScores(); judge.notes = ''; judge.completed = false; });
        match.status = 'debate';
        delete match.moderatorDecision;
        delete match.moderatorNote;
        match.updatedAt = new Date().toISOString(); activeJudgeIndex = 0; persist(); setView('debate');
        showToast('Giliran dipilih untuk diedit. Giliran setelahnya akan dibuat ulang otomatis.');
      });
      return;
    }
    const openButton = event.target.closest('[data-open-match]');
    if (openButton) { openMatch(openButton.dataset.openMatch); return; }
    const deleteButton = event.target.closest('[data-delete-match]');
    if (deleteButton) { deleteMatch(deleteButton.dataset.deleteMatch); }
  });

  ['a', 'b'].forEach((key) => {
    const participantType = $('team-' + key + '-type');
    const identityInput = $('team-' + key + '-model');
    participantType.addEventListener('change', () => {
      if (participantType.value === 'human') {
        identityInput.value = '';
        identityInput.placeholder = 'Tidak diperlukan untuk peserta manusia';
      } else if (participantType.value === 'hybrid') {
        identityInput.placeholder = 'Identitas AI dan anggota manusia';
      } else if (participantType.value === 'custom') {
        identityInput.placeholder = 'Identitas atau model peserta';
      } else {
        identityInput.placeholder = 'Contoh: nama model dan versi';
      }
    });
  });
  $('setup-form').addEventListener('submit', (event) => { event.preventDefault(); createMatch(event.currentTarget); });
  $('nav-arena').addEventListener('click', () => {
    if (activeMode === 'ai') setView('ai-setup');
    else if (activeMode === 'manual') setView('setup');
    else setView('mode-select');
  });
  $('nav-mode-select').addEventListener('click', () => setView('mode-select'));
  $('ai-back-to-mode').addEventListener('click', () => setView('mode-select'));
  $('resume-match-button').addEventListener('click', resumeCurrentMatch);
  $('brand-home').addEventListener('click', (event) => { event.preventDefault(); setView('mode-select'); });
  $('nav-history').addEventListener('click', () => setView('history'));
  if (VIDEO_STUDIO_ENABLED && $('nav-video-studio')) $('nav-video-studio').addEventListener('click', () => setView('video-studio'));
  $('backup-button').addEventListener('click', exportBackup);
  $('import-button').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', (event) => importBackup(event.target.files[0]));
  $('judging-view').addEventListener('input', (event) => { if (event.target.matches('[data-score]')) updateLiveJudgeTotals(); });
  $('debate-view').addEventListener('input', (event) => {
    if (event.target.id === 'debate-response') $('response-count').textContent = `${event.target.value.length} karakter`;
  });

  // Keep a compact, safe local draft when the tab is closed unexpectedly.
  window.addEventListener('beforeunload', () => { if (data.matches.length) persist(); });

  $('history-count').textContent = String(data.matches.length);
  if (!VIDEO_STUDIO_ENABLED && $('nav-video-studio')) $('nav-video-studio').classList.add('hidden');
  if (!currentMatch()) data.currentMatchId = null;
  if (migrationNeeded) persist();
  // The mode selector is the product entry point. Existing matches remain saved by mode.
  setView('mode-select');
})();
