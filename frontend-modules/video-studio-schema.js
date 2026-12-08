(function (window) {
  'use strict';

  const VERSION = 1;
  const RUBRIC_VERSION = 'arena-rubric-v1';
  const SHOTS = [
    'establishing-wide', 'team-a-medium', 'team-b-medium',
    'team-a-close', 'team-b-close', 'listener-reaction', 'two-shot',
    'argument-overlay', 'judge-reveal', 'round-transition',
    'final-verdict', 'closing-wide'
  ];

  function makeId(prefix) {
    const random = window.crypto && window.crypto.randomUUID
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    return prefix + '-' + random;
  }

  function hashSnapshot(match) {
    const source = JSON.stringify({
      id: match.id,
      topic: match.topic,
      context: match.context || '',
      teamA: match.teamA,
      teamB: match.teamB,
      turns: (match.turns || []).map(function (turn) {
        return [turn.id || '', turn.round, turn.stage, turn.team, turn.response || ''];
      }),
      judges: (match.judges || []).map(function (judge) {
        return [judge.name, judge.model, judge.completed, judge.scores];
      }),
      status: match.status,
      updatedAt: match.updatedAt || ''
    });
    let hash = 2166136261;
    for (let i = 0; i < source.length; i += 1) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return 'fnv1a-' + (hash >>> 0).toString(16).padStart(8, '0');
  }

  function buildScenePlan(match) {
    const scenes = [];
    const turns = Array.isArray(match.turns) ? match.turns : [];
    const completedTurns = turns.filter(function (turn) {
      return String(turn.response || '').trim().length > 0;
    });
    let cursor = 0;

    function add(kind, title, shotId, team, turnId, durationMs, note, availability, reaction) {
      scenes.push({
        sceneId: makeId('scene'),
        kind: kind,
        title: title,
        shotId: shotId,
        speakerTeam: team || null,
        sourceTurnId: turnId || null,
        startMs: cursor,
        endMs: cursor + durationMs,
        durationMs: durationMs,
        transition: 'cross-dissolve',
        note: note || '',
        availability: availability || 'planned',
        reaction: reaction || null
      });
      cursor += durationMs;
    }

    add('opening', 'Arena opening', 'establishing-wide', null, null, 7000,
      'Moderator narration only. No moderator avatar.', 'layout-only');

    completedTurns.forEach(function (turn, index) {
      const team = turn.team === 'B' ? 'B' : 'A';
      const shot = team === 'A' ? 'team-a-medium' : 'team-b-medium';
      const turnId = turn.id || ('legacy-turn-' + index);
      add('speaker', 'Response ' + (index + 1) + ' · Team ' + team, shot, team, turnId, 9000,
        'Exact response text is read-only in the Video Studio.', 'layout-only');
      add('listener', 'Listener reaction · Team ' + (team === 'A' ? 'B' : 'A'), 'listener-reaction',
        team === 'A' ? 'B' : 'A', turnId, 3500, 'Reusable reaction clip for the assigned listener avatar.', 'listener-asset-needed', 'attentive');
      add('judge-reveal', 'Five-judge response panel · Turn ' + (index + 1), 'judge-reveal',
        team, turnId, 4500, 'Response-level judge evaluations are not connected in Phase 1.', 'not-configured');
      if (index < completedTurns.length - 1) {
        add('transition', 'Moderator transition', 'round-transition', null, turnId, 2500,
          'Voice-only moderator transition.', 'layout-only');
      }
    });

    const finalJudges = Array.isArray(match.judges) ? match.judges : [];
    const finalReady = finalJudges.length === 5 && finalJudges.every(function (judge) { return judge.completed; });
    add('verdict', 'Final verdict', 'final-verdict', null, null, 8000,
      finalReady ? 'Uses the existing completed final jury result.' : 'Final jury result is not complete yet.',
      finalReady ? 'layout-only' : 'awaiting-final-jury');
    add('closing', 'Arena closing', 'closing-wide', null, null, 5000,
      'Moderator voice-only sign-off.', 'layout-only');

    return scenes;
  }

  function createProjectDraft(match, config) {
    if (!match || !match.id) throw new Error('Pilih pertandingan yang valid terlebih dahulu.');
    return {
      schemaVersion: VERSION,
      projectId: makeId('video'),
      matchId: match.id,
      matchSnapshotHash: hashSnapshot(match),
      matchSummary: {
        topic: String(match.topic || 'Untitled debate'),
        teamA: String((match.teamA && match.teamA.name) || 'Team A'),
        teamB: String((match.teamB && match.teamB.name) || 'Team B'),
        completedTurns: (match.turns || []).filter(function (turn) {
          return String(turn.response || '').trim().length > 0;
        }).length,
        matchStatus: String(match.status || 'unknown'),
        updatedAt: String(match.updatedAt || match.createdAt || '')
      },
      status: 'draft',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      rubricVersion: RUBRIC_VERSION,
      config: Object.assign({
        avatarAssignments: { A: 'avatar-aria', B: 'avatar-marcus' },
        voiceAssignments: {
          A: 'voice-nadia-id',
          B: 'voice-arya-id',
          moderator: 'voice-moderator-id'
        },
        output: { aspectRatio: '16:9', width: 1920, height: 1080, fps: 30, format: 'mp4' },
        captions: { enabled: true, language: 'match', style: 'arena-clean' },
        music: { enabled: true, level: 16, duckingEnabled: true, duckingDepth: 75, attackMs: 250, releaseMs: 650, fadeInMs: 1200, fadeOutMs: 1800 },\n        audio: { voiceLevel: 100 }
      }, config || {}),
      scenePlan: buildScenePlan(match),
      sceneOverrides: {},
      previewState: 'not-generated',
      renderJobId: null,
      backendProjectId: null,
      backendSyncState: 'local',
      assets: [],\n      musicBedAsset: null
    };
  }

  function validateProject(project) {
    return Boolean(project &&
      project.schemaVersion === VERSION &&
      typeof project.projectId === 'string' &&
      typeof project.matchId === 'string' &&
      typeof project.matchSnapshotHash === 'string' &&
      Array.isArray(project.scenePlan) &&
      project.config &&
      project.config.avatarAssignments &&
      project.config.voiceAssignments);
  }

  window.ADAVideoStudioSchema = Object.freeze({
    VERSION: VERSION,
    RUBRIC_VERSION: RUBRIC_VERSION,
    SHOTS: Object.freeze(SHOTS.slice()),
    makeId: makeId,
    hashSnapshot: hashSnapshot,
    buildScenePlan: buildScenePlan,
    createProjectDraft: createProjectDraft,
    validateProject: validateProject
  });
})(window);
