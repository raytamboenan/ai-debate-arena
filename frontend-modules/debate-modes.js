(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ADAdebateModes = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const MIN_ROUNDS = 5;
  const MAX_ROUNDS = 9;

  const CORE_ROUNDS = [
    {
      key: 'opening',
      title: 'Opening Statements',
      stage: 'Opening Statements',
      description: 'Kedua peserta menetapkan posisi, definisi, tesis, dan kerangka argumen utama.'
    },
    {
      key: 'main-arguments',
      title: 'Main Arguments',
      stage: 'Main Arguments',
      description: 'Kedua peserta mengembangkan alasan utama dan mekanisme yang mendukung posisi masing-masing.'
    },
    {
      key: 'evidence-analysis',
      title: 'Evidence & Analysis',
      stage: 'Evidence & Analysis',
      description: 'Kedua peserta menguji kualitas bukti, sumber, asumsi, dan hubungan sebab-akibat.'
    },
    {
      key: 'rebuttal',
      title: 'Rebuttal',
      stage: 'Rebuttal',
      description: 'Kedua peserta menanggapi argumen terkuat lawan dan menjawab benturan yang belum terselesaikan.'
    },
    {
      key: 'closing',
      title: 'Closing Statements',
      stage: 'Closing Statements',
      description: 'Kedua peserta merangkum benturan utama dan menjelaskan alasan akhir untuk memenangkan mosi.'
    }
  ];

  const ADDITIONAL_ROUNDS = [
    {
      key: 'cross-examination',
      title: 'Cross-Examination',
      stage: 'Cross-Examination',
      description: 'Kedua peserta menguji asumsi, definisi, dan celah penting melalui pertanyaan kritis.'
    },
    {
      key: 'impact-analysis',
      title: 'Impact & Trade-offs',
      stage: 'Impact & Trade-offs',
      description: 'Kedua peserta membandingkan dampak, risiko, konsekuensi, dan trade-off dari posisi masing-masing.'
    },
    {
      key: 'feasibility',
      title: 'Feasibility & Implementation',
      stage: 'Feasibility & Implementation',
      description: 'Kedua peserta menguji kelayakan, sumber daya, implementasi, dan kondisi keberhasilan usulan.'
    },
    {
      key: 'deep-rebuttal',
      title: 'Deep Rebuttal',
      stage: 'Deep Rebuttal',
      description: 'Kedua peserta menjawab benturan paling kuat secara mendalam tanpa mengulang argumen yang sama.'
    }
  ];

  const DOMAIN_PATTERNS = [
    /\b(ekonomi|economic|keuangan|fiskal|pasar|pekerjaan|tenaga kerja)\b/,
    /\b(teknologi|technology|artificial intelligence|kecerdasan buatan|digital|otomasi|data)\b/,
    /\b(kesehatan|health|healthcare|medical|medis|hospital|rumah sakit|pandemi|pandemic|vaksin|vaccine)\b/,
    /\b(pendidikan|education|sekolah|universitas|kurikulum)\b/,
    /\b(lingkungan|environment|iklim|energi|emisi|keberlanjutan)\b/,
    /\b(hukum|law|legal|konstitusi|constitution|regulasi|regulation|peraturan|hak asasi|human rights)\b/,
    /\b(politik|political|pemerintah|government|kebijakan publik|public policy|policy|demokrasi|democracy|pemilu|election)\b/,
    /\b(sosial|social|budaya|masyarakat|kesetaraan|kemiskinan)\b/,
    /\b(etika|ethical|moral|privasi|keamanan|keselamatan)\b/,
    /\b(internasional|global|geopolitik|lintas negara|perdagangan dunia)\b/
  ];

  function clampRoundCount(value) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return MIN_ROUNDS;
    return Math.max(MIN_ROUNDS, Math.min(MAX_ROUNDS, parsed));
  }

  function recommendRoundCount(topic, context) {
    const text = (String(topic || '') + ' ' + String(context || '')).toLocaleLowerCase('id-ID');
    const domainCount = DOMAIN_PATTERNS.reduce((count, pattern) => count + (pattern.test(text) ? 1 : 0), 0);
    let rounds = MIN_ROUNDS;
    if (domainCount >= 2) rounds = 6;
    if (domainCount >= 4) rounds = 7;
    if (/\b(kebijakan|policy|regulasi|regulation|implementasi|implementation|trade.?off|dampak|impact|anggaran|budget|reformasi|reform)\b/.test(text)) rounds = Math.max(rounds, 7);
    if (/\b(internasional|global|geopolitik|lintas negara|multinasional)\b/.test(text)) rounds = Math.max(rounds, 8);
    if (/\b(multidimensi|multidimensional|multi.?sektor|sistemik|systemic|komprehensif|comprehensive|sangat kompleks|highly complex)\b/.test(text)) rounds = MAX_ROUNDS;
    return clampRoundCount(rounds);
  }

  function createRoundPlan(topic, context, selection) {
    const automatic = selection == null || selection === '' || selection === 'auto';
    const count = automatic ? recommendRoundCount(topic, context) : clampRoundCount(selection);
    const extrasCount = count - MIN_ROUNDS;
    const selected = CORE_ROUNDS.slice(0, 4)
      .concat(ADDITIONAL_ROUNDS.slice(0, extrasCount))
      .concat(CORE_ROUNDS[4]);
    return selected.map((round, index) => ({
      number: index + 1,
      key: round.key,
      title: round.title,
      stage: round.stage,
      description: round.description
    }));
  }

  function createPlannedTurns(roundPlan, firstSpeaker, createTurn) {
    if (!Array.isArray(roundPlan) || roundPlan.length < MIN_ROUNDS) {
      throw new Error('A debate plan must contain at least five rounds.');
    }
    if (typeof createTurn !== 'function') throw new TypeError('createTurn must be a function.');
    const first = firstSpeaker === 'B' ? 'B' : 'A';
    return roundPlan.flatMap((round, index) => {
      const openingTeam = index % 2 === 0 ? first : (first === 'A' ? 'B' : 'A');
      const respondingTeam = openingTeam === 'A' ? 'B' : 'A';
      return [
        createTurn(round.number, round.stage, openingTeam),
        createTurn(round.number, round.stage, respondingTeam)
      ];
    });
  }

  function participantTypeLabel(type) {
    const labels = {
      human: 'Manusia · input langsung',
      'ai-manual': 'AI eksternal · copy-paste manual',
      custom: 'Peserta khusus · alur manual'
    };
    return labels[type] || labels.custom;
  }

  function participantNeedsPrompt(type) {
    return type !== 'human';
  }

  return Object.freeze({
    MIN_ROUNDS,
    MAX_ROUNDS,
    CORE_ROUNDS,
    ADDITIONAL_ROUNDS,
    clampRoundCount,
    recommendRoundCount,
    createRoundPlan,
    createPlannedTurns,
    participantTypeLabel,
    participantNeedsPrompt
  });
});
