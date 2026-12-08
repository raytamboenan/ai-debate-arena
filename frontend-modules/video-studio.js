(function (window, document) {
  'use strict';

  const MATCH_KEY = 'ai-debate-arena-v1';
  const PROJECT_KEY = 'ai-debate-video-projects-v1';
  const rootId = 'video-studio-view';
  const Schema = window.ADAVideoStudioSchema;
  const Library = window.ADAVideoStudioLibrary;
  const API = window.ADAVideoStudioAPI;

  let activeMatchId = null;
  let activeProjectId = null;
  let activeSceneId = null;
  let avatarTarget = 'A';
  let mediaConfiguration = null;
  let mediaLibrary = { voices: [], avatars: [] };
  let mediaCatalogLoaded = false;
  let mediaCatalogLoading = false;
  let pendingMediaQuote = null;

  function $(selector, root) { return (root || document).querySelector(selector); }
  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }
  function readMatches() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(MATCH_KEY) || '{}');
      return Array.isArray(parsed.matches) ? parsed.matches : [];
    } catch (_) { return []; }
  }
  function readProjects() {
    try {
      const parsed = JSON.parse(window.localStorage.getItem(PROJECT_KEY) || '{}');
      return { projects: Array.isArray(parsed.projects) ? parsed.projects.filter(Schema.validateProject) : [] };
    } catch (_) { return { projects: [] }; }
  }
  function writeProjects(store) {
    try {
      window.localStorage.setItem(PROJECT_KEY, JSON.stringify(store));
      return true;
    } catch (_) {
      notify('Penyimpanan draft Studio penuh. Hapus beberapa draft atau ekspor backup pertandingan.');
      return false;
    }
  }
  function getProject() {
    const store = readProjects();
    return store.projects.find(function (item) { return item.projectId === activeProjectId; }) || null;
  }
  function getMatch(matchId) {
    return readMatches().find(function (item) { return item.id === matchId; }) || null;
  }
  function notify(message) {
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    window.clearTimeout(notify.timer);
    notify.timer = window.setTimeout(function () { toast.classList.remove('show'); }, 2800);
  }
  function updateProject(mutator) {
    const store = readProjects();
    const project = store.projects.find(function (item) { return item.projectId === activeProjectId; });
    if (!project) return false;
    if (project.backendProjectId && project.backendSyncState === 'synced') project.backendSyncState = 'pending';
    mutator(project);
    project.updatedAt = new Date().toISOString();
    return writeProjects(store);
  }
  function catalogItems(localItems, remoteItems) {
    const seen = {};
    return localItems.concat(remoteItems || []).filter(function (item) {
      if (!item || seen[item.id]) return false;
      seen[item.id] = true;
      return true;
    });
  }
  function allAvatars() { return catalogItems(Library.avatars, mediaLibrary.avatars); }
  function allVoices() { return catalogItems(Library.voices, mediaLibrary.voices); }
  function findAvatar(id) { return allAvatars().find(function (item) { return item.id === id; }) || null; }
  function findVoice(id) { return allVoices().find(function (item) { return item.id === id; }) || null; }
  function avatarForTeam(project, team) {
    return findAvatar(project.config.avatarAssignments[team]);
  }
  function voiceOptions(selected, role) {
    return allVoices().filter(function (voice) {
      return !role || !Array.isArray(voice.roles) || voice.roles.indexOf(role) >= 0;
    }).map(function (voice) {
      const providerState = voice.status === 'available' && voice.commercialUseApproved ? 'provider ready' : 'sample only';
      return '<option value="' + escapeHTML(voice.id) + '"' + (voice.id === selected ? ' selected' : '') + '>' +
        escapeHTML(voice.name + ' · ' + voice.language + ' · ' + voice.style + ' · ' + providerState) + '</option>';
    }).join('');
  }
  function ensureMediaCatalog() {
    if (mediaCatalogLoaded || mediaCatalogLoading || !API || !API.isReady()) return;
    mediaCatalogLoading = true;
    Promise.all([API.getMediaConfiguration(), API.getMediaLibrary()]).then(function (results) {
      mediaConfiguration = results[0].configuration || null;
      mediaLibrary = results[1].library || { voices: [], avatars: [] };
      mediaCatalogLoaded = true;
      render();
    }).catch(function () {
      mediaConfiguration = null;
    }).finally(function () {
      mediaCatalogLoading = false;
    });
  }
  function voicePreviewButton(voice, role) {
    const ready = Boolean(API && API.isReady() && mediaConfiguration && mediaConfiguration.voicePreviewEnabled &&
      voice && voice.status === 'available' && voice.commercialUseApproved);
    return '<button type="button" class="studio-voice-preview" data-studio-action="preview-voice" data-voice-id="' +
      escapeHTML(voice ? voice.id : '') + '" data-voice-role="' + role + '"' + (ready ? '' : ' disabled') +
      ' title="' + (ready ? 'Generate and play a short provider voice sample' : 'A configured TTS provider and approved voice profile are required') +
      '">Play voice preview</button>';
  }
  function matchStatus(match) {
    if (match.status === 'completed') return 'Completed';
    if (match.status === 'judging') return 'Final jury in progress';
    if (match.status === 'debate_closed') return 'Debate closed';
    return 'In progress';
  }
  function completedTurns(match) {
    return (match.turns || []).filter(function (turn) { return String(turn.response || '').trim(); });
  }
  function getFinalScore(match, teamKey) {
    const judges = (match.judges || []).filter(function (judge) { return judge.completed; });
    if (judges.length !== 5) return null;
    const totals = judges.map(function (judge) {
      return ['logic', 'evidence', 'rebuttal', 'depth', 'clarity'].reduce(function (sum, key) {
        return sum + Number(judge.scores && judge.scores[key] ? judge.scores[key][teamKey.toLowerCase()] : 0);
      }, 0);
    });
    return totals.reduce(function (sum, value) { return sum + value; }, 0) / totals.length;
  }
  function sceneOverride(project, scene) {
    return project.sceneOverrides[scene.sceneId] || {};
  }
  function shotLabel(shotId) {
    const labels = {
      'establishing-wide': 'Establishing wide',
      'team-a-medium': 'Team A · Medium',
      'team-b-medium': 'Team B · Medium',
      'team-a-close': 'Team A · Close-up',
      'team-b-close': 'Team B · Close-up',
      'listener-reaction': 'Listener reaction',
      'two-shot': 'Two-shot',
      'argument-overlay': 'Argument overlay',
      'judge-reveal': 'Five-judge reveal',
      'round-transition': 'Round transition',
      'final-verdict': 'Final verdict',
      'closing-wide': 'Closing wide'
    };
    return labels[shotId] || shotId;
  }
  function transitionOptions(selected) {
    return [
      ['cut', 'Hard cut'], ['cross-dissolve', 'Cross dissolve'], ['fade-black', 'Fade to black']
    ].map(function (item) {
      return '<option value="' + item[0] + '"' + (selected === item[0] ? ' selected' : '') + '>' + item[1] + '</option>';
    }).join('');
  }
  function defaultCameraMotionForShot(shotId) {
    if (shotId === 'team-a-close' || shotId === 'team-b-close' || shotId === 'argument-overlay') return 'push-in';
    if (shotId === 'listener-reaction') return 'static';
    if (shotId === 'establishing-wide' || shotId === 'closing-wide') return 'pull-out';
    return 'push-in';
  }
  function shotOptions(selected) {
    return Schema.SHOTS.map(function (shot) {
      return '<option value="' + shot + '"' + (selected === shot ? ' selected' : '') + '>' + escapeHTML(shotLabel(shot)) + '</option>';
    }).join('');
  }
  function sceneAvailability(scene, match, project) {
    if (scene.kind === 'listener') {
      const team = scene.speakerTeam || 'B';
      const avatarId = project.config.avatarAssignments[team];
      const expression = sceneOverride(project, scene).reaction || scene.reaction || 'attentive';
      const uploaded = (project.listenerReactionAssets || []).some(function (asset) {
        return asset.team === team && asset.avatarId === avatarId && asset.expression === expression;
      });
      return uploaded
        ? '<span class="studio-tag studio-tag-neutral">Reaction ready</span>'
        : '<span class="studio-tag studio-tag-amber">Reaction clip needed</span>';
    }
    if (scene.kind === 'judge-reveal') {
      const sourceTurn = (match.turns || []).find(function (item) { return item.id === scene.sourceTurnId; });
      const judges = sourceTurn && sourceTurn.judgeEvaluations && Array.isArray(sourceTurn.judgeEvaluations.judges)
        ? sourceTurn.judgeEvaluations.judges.filter(function (item) { return item.status === 'completed'; })
        : [];
      if (judges.length === 5) return '<span class="studio-tag studio-tag-neutral">5 judges ready</span>';
      if (judges.length > 0) return '<span class="studio-tag studio-tag-amber">' + judges.length + '/5 judges</span>';
      return '<span class="studio-tag studio-tag-amber">Awaiting response scores</span>';
    }
    if (scene.availability === 'awaiting-final-jury') return '<span class="studio-tag studio-tag-amber">Awaiting final jury</span>';
    return '<span class="studio-tag studio-tag-neutral">Layout only</span>';
  }
  function renderSceneList(project, match) {
    return project.scenePlan.map(function (scene, index) {
      const active = scene.sceneId === activeSceneId;
      const override = sceneOverride(project, scene);
      const shot = override.shotId || scene.shotId;
      return '<button type="button" class="studio-scene-row' + (active ? ' is-active' : '') + '" data-studio-action="select-scene" data-scene-id="' + escapeHTML(scene.sceneId) + '" aria-pressed="' + active + '">' +
        '<span class="studio-scene-index">' + String(index + 1).padStart(2, '0') + '</span>' +
        '<span class="studio-scene-copy"><strong>' + escapeHTML(scene.title) + '</strong><small>' + escapeHTML(shotLabel(shot)) + ' · ' + (scene.durationMs / 1000).toFixed(1) + 's</small></span>' +
        sceneAvailability(scene, match, project) + '</button>';
    }).join('');
  }
  function renderAvatarCard(project, avatar) {
    const a = project.config.avatarAssignments.A === avatar.id;
    const b = project.config.avatarAssignments.B === avatar.id;
    const assigned = a || b;
    const previewUrl = typeof avatar.previewImageUrl === 'string' && avatar.previewImageUrl.indexOf('https://') === 0
      ? '<img src="' + escapeHTML(avatar.previewImageUrl) + '" alt="' + escapeHTML(avatar.name) + ' avatar preview" loading="lazy">'
      : '<span class="studio-avatar-initials">' + escapeHTML(avatar.initials || avatar.name.split(/\s+/).map(function (part) { return part.charAt(0); }).slice(0, 2).join('')) + '</span><span class="studio-avatar-silhouette"></span>';
    const providerReady = avatar.status === 'available' && avatar.commercialUseApproved;
    return '<article class="studio-avatar-card' + (assigned ? ' is-assigned' : '') + '">' +
      '<div class="studio-avatar-art tone-' + escapeHTML(avatar.tone || 'violet') + '">' + previewUrl + '</div>' +
      '<div class="studio-avatar-info"><strong>' + escapeHTML(avatar.name) + '</strong><span>' + escapeHTML(avatar.style) + '</span><small>' + escapeHTML((avatar.languages || []).join(' / ')) + '</small></div>' +
      '<div class="studio-avatar-assign">' +
      '<button type="button" class="button button-small ' + (a ? 'button-primary' : 'button-secondary') + '" data-studio-action="assign-avatar" data-avatar-id="' + escapeHTML(avatar.id) + '" data-team="A">' + (a ? '✓ Team A' : 'Assign A') + '</button>' +
      '<button type="button" class="button button-small ' + (b ? 'button-primary' : 'button-secondary') + '" data-studio-action="assign-avatar" data-avatar-id="' + escapeHTML(avatar.id) + '" data-team="B">' + (b ? '✓ Team B' : 'Assign B') + '</button></div>' +
      '<div class="studio-avatar-foot"><span>' + (providerReady ? 'Approved catalog entry' : 'Illustrative sample only') + '</span><span>' + (providerReady ? 'Generation eligible' : 'Not generation eligible') + '</span></div></article>';
  }
  function renderPreview(project, match, scene) {
    if (!scene) return '<div class="studio-preview-empty">Pilih sebuah adegan untuk melihat komposisi preview.</div>';
    const override = sceneOverride(project, scene);
    const shot = override.shotId || scene.shotId;
    const team = scene.speakerTeam || (shot.indexOf('team-b') === 0 ? 'B' : 'A');
    const avatar = avatarForTeam(project, team);
    const isJudge = scene.kind === 'judge-reveal';
    const isVerdict = scene.kind === 'verdict';
    const isListener = scene.kind === 'listener';
    const reaction = override.reaction || scene.reaction || 'attentive';
    const reactionUploaded = (project.listenerReactionAssets || []).some(function (item) {
      return item.team === team && item.avatarId === project.config.avatarAssignments[team] && item.expression === reaction;
    });
    const label = isJudge ? 'RESPONSE EVALUATION' : isVerdict ? 'FINAL VERDICT' : isListener ? 'LISTENER REACTION' : scene.kind === 'opening' || scene.kind === 'closing' ? 'AI DEBATE ARENA' : 'LIVE DEBATE';
    let content = '';
    if (isJudge) {
      const sourceTurn = match.turns.find(function (item) { return item.id === scene.sourceTurnId; });
      const responseJudges = sourceTurn && sourceTurn.judgeEvaluations && Array.isArray(sourceTurn.judgeEvaluations.judges)
        ? sourceTurn.judgeEvaluations.judges.filter(function (item) { return item.status === 'completed'; })
        : [];
      const responseAverage = responseJudges.length
        ? responseJudges.reduce(function (sum, item) { return sum + Number(item.total || 0); }, 0) / responseJudges.length
        : null;
      content = '<div class="studio-preview-judge"><span>FIVE INDEPENDENT JUDGES</span><strong>Response score</strong><div class="studio-preview-score-placeholder">' +
        (responseAverage == null ? '—' : responseAverage.toFixed(1)) + ' <small>/ 100</small></div><small>' +
        responseJudges.length + '/5 judges completed · ' +
        (responseJudges.length === 5 ? 'Five-judge average' : 'Provisional average from completed judges') +
        '</small></div>';
    } else if (isVerdict) {
      const scoreA = getFinalScore(match, 'A');
      const scoreB = getFinalScore(match, 'B');
      content = '<div class="studio-preview-verdict"><span>FINAL RESULT</span><div><strong>' + escapeHTML(match.teamA.name) + '</strong><b>' + (scoreA == null ? '—' : scoreA.toFixed(1)) + '</b></div><div><strong>' + escapeHTML(match.teamB.name) + '</strong><b>' + (scoreB == null ? '—' : scoreB.toFixed(1)) + '</b></div></div>';
    } else if (isListener) {
      content = '<div class="studio-preview-listener"><span>TEAM ' + team + ' · ' + escapeHTML(reaction.toUpperCase()) + '</span><strong>' + escapeHTML(avatar ? avatar.name : 'Avatar not assigned') + '</strong><small>' +
        (reactionUploaded ? 'Reaction clip uploaded' : 'Reaction clip required for final render') + '</small></div>';
    } else if (scene.kind === 'opening' || scene.kind === 'closing' || scene.kind === 'transition') {
      content = '<div class="studio-preview-title"><span>MODERATOR · VOICE ONLY</span><strong>' + escapeHTML(scene.title) + '</strong><small>No moderator avatar</small></div>';
    } else {
      content = '<div class="studio-preview-speaker"><span>' + (team === 'A' ? 'TEAM A' : 'TEAM B') + ' · ' + escapeHTML(shotLabel(shot)) + '</span><strong>' + escapeHTML(avatar ? avatar.name : 'Avatar not assigned') + '</strong><small>' + escapeHTML(team === 'A' ? match.teamA.name : match.teamB.name) + '</small></div>';
    }
    const framing = override.framing || 'center';
    return '<div class="studio-preview-stage framing-' + escapeHTML(framing) + ' shot-' + escapeHTML(shot) + '">' +
      '<div class="studio-preview-grid"></div><div class="studio-preview-top"><span>ADA / VIDEO PREVIEW</span><span>16:9 · 1080P</span></div>' +
      '<div class="studio-preview-content">' + content + '</div>' +
      '<div class="studio-preview-bottom"><span>' + escapeHTML(label) + '</span><span>' + escapeHTML(scene.title) + '</span></div>' +
      '<div class="studio-preview-disclaimer">LAYOUT MOCKUP · NO VIDEO OR AUDIO GENERATED</div></div>';
  }
  function renderEditor(project, scene) {
    if (!scene) return '<div class="studio-editor-empty">Pilih adegan di scene list untuk mengatur shot.</div>';
    const override = sceneOverride(project, scene);
    const shot = override.shotId || scene.shotId;
    const framing = override.framing || 'center';
    const transition = override.transition || scene.transition;
    const captions = override.captions !== false;
    const cameraMotion = override.cameraMotion || scene.cameraMotion || defaultCameraMotionForShot(shot);
    const reaction = override.reaction || scene.reaction || 'attentive';
    const overlayText = override.overlayText || scene.overlayText || scene.title;
    const cameraOptions = [
      ['static', 'Static'], ['push-in', 'Slow push-in'], ['pull-out', 'Slow pull-out'],
      ['pan-left', 'Pan left'], ['pan-right', 'Pan right']
    ].map(function (item) {
      return '<option value="' + item[0] + '"' + (cameraMotion === item[0] ? ' selected' : '') + '>' + item[1] + '</option>';
    }).join('');
    const reactionOptions = [
      ['attentive', 'Attentive'], ['thinking', 'Thinking'], ['skeptical', 'Skeptical'], ['confident', 'Confident']
    ].map(function (item) {
      return '<option value="' + item[0] + '"' + (reaction === item[0] ? ' selected' : '') + '>' + item[1] + '</option>';
    }).join('');
    return '<div class="studio-editor-grid">' +
      '<label class="studio-field"><span>CAMERA / SHOT</span><select data-scene-setting="shotId">' + shotOptions(shot) + '</select></label>' +
      '<label class="studio-field"><span>FRAMING</span><select data-scene-setting="framing"><option value="center"' + (framing === 'center' ? ' selected' : '') + '>Center</option><option value="left"' + (framing === 'left' ? ' selected' : '') + '>Left bias</option><option value="right"' + (framing === 'right' ? ' selected' : '') + '>Right bias</option><option value="wide"' + (framing === 'wide' ? ' selected' : '') + '>Wide crop</option></select></label>' +
      '<label class="studio-field"><span>CAMERA MOTION</span><select data-scene-setting="cameraMotion">' + cameraOptions + '</select></label>' +
      (scene.kind === 'listener' ? '<label class="studio-field"><span>LISTENER EXPRESSION</span><select data-scene-setting="reaction">' + reactionOptions + '</select></label>' : '') +
      (shot === 'argument-overlay' ? '<label class="studio-field"><span>OVERLAY TEXT</span><input type="text" maxlength="180" data-scene-setting="overlayText" value="' + escapeHTML(overlayText) + '"></label>' : '') +
      '<label class="studio-field"><span>TRANSITION</span><select data-scene-setting="transition">' + transitionOptions(transition) + '</select></label>' +
      '<label class="studio-toggle"><input type="checkbox" data-scene-setting="captions"' + (captions ? ' checked' : '') + '><span>Show captions in this scene</span></label>' +
      '<div class="studio-editor-note">Camera movement and transitions are applied by the Remotion renderer. Scene timing remains separate from the source debate.</div>' +
      '<button type="button" class="button button-primary" data-studio-action="save-scene">Save scene override</button></div>';
  }
    function mediaPayloadForScene(scene) {
    if (!scene) return null;
    if (scene.kind === 'speaker' && (scene.speakerTeam === 'A' || scene.speakerTeam === 'B')) {
      return { role: scene.speakerTeam, turnId: scene.sourceTurnId, speakingRate: 1 };
    }
    if (scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing') {
      return { role: 'moderator', moderatorScript: scene.kind, speakingRate: 1 };
    }
    return null;
  }
  function renderListenerReactionControls(project, scene) {
    const team = scene.speakerTeam || 'B';
    const avatarId = project.config.avatarAssignments[team] || '';
    const avatar = findAvatar(avatarId);
    const override = sceneOverride(project, scene);
    const expression = override.reaction || scene.reaction || 'attentive';
    const uploaded = (project.listenerReactionAssets || []).some(function (item) {
      return item.team === team && item.avatarId === avatarId && item.expression === expression;
    });
    const canUpload = Boolean(API && API.isReady() && project.backendProjectId && avatarId);
    const status = !project.backendProjectId
      ? 'Sync this project to the backend before uploading reaction footage.'
      : !avatarId
        ? 'Assign an avatar to Team ' + team + ' before uploading its reaction footage.'
        : uploaded
          ? 'A reusable ' + expression + ' clip is recorded for ' + (avatar ? avatar.name : 'the assigned avatar') + '. You can replace it by uploading another MP4.'
          : 'Upload a short MP4 reaction clip for ' + (avatar ? avatar.name : 'the assigned avatar') + '. This clip is reused for matching listener scenes.';
    return '<div class="studio-media-generation studio-listener-upload">' +
      '<div class="studio-media-generation-head"><strong>Listener reaction asset</strong><span>MP4 · MUTED</span></div>' +
      '<p>' + escapeHTML(status) + '</p>' +
      '<label class="studio-field"><span>REACTION CLIP</span><input type="file" accept="video/mp4,.mp4" data-listener-reaction-file data-scene-id="' + escapeHTML(scene.sceneId) + '"' + (canUpload ? '' : ' disabled') + '></label>' +
      '<label class="studio-toggle"><input type="checkbox" data-listener-rights><span>I own this clip or have permission to use it commercially.</span></label>' +
      '<small class="studio-upload-note">The clip must feature the currently assigned team avatar. Uploading stores the video in private project storage.</small>' +
      '</div>';
  }

  function renderMediaGenerationControls(project, scene) {
    if (scene && scene.kind === 'listener') return renderListenerReactionControls(project, scene);
    const payload = mediaPayloadForScene(scene);
    if (!payload) return '<div class="studio-media-generation"><strong>Media generation</strong><p>Select a speaker, listener, or moderator scene to prepare its media assets.</p></div>';
    const quote = pendingMediaQuote && pendingMediaQuote.projectId === project.projectId &&
      pendingMediaQuote.sceneId === scene.sceneId ? pendingMediaQuote : null;
    const job = project.mediaJobs && project.mediaJobs[scene.sceneId] ? project.mediaJobs[scene.sceneId] : null;
    const providerEnabled = Boolean(mediaConfiguration && (payload.role === 'moderator'
      ? mediaConfiguration.moderatorGenerationEnabled
      : mediaConfiguration.speakerGenerationEnabled));
    const canEstimate = Boolean(API && API.isReady() && project.backendProjectId && providerEnabled);
    let status = 'Connect the backend and approved media providers to enable generation.';
    if (mediaCatalogLoading) status = 'Checking media provider configuration…';
    else if (!project.backendProjectId) status = 'Sync this selected match to the backend before generating media.';
    else if (!mediaConfiguration) status = 'Media provider configuration is unavailable.';
    else if (!providerEnabled) status = payload.role === 'moderator'
      ? 'Moderator TTS is not configured, approved, or within the active spending limits.'
      : 'TTS, avatar provider, approved profiles, or spending limits are not configured.';
    else status = payload.role === 'moderator'
      ? 'Moderator narration is voice-only. No moderator avatar will be generated.'
      : 'The selected team voice reads only its own response and its assigned avatar speaks that audio.';
    const quoteMarkup = quote
      ? '<div class="studio-media-quote"><strong>Estimated media cost: ' + Number(quote.estimate.estimatedCostUsd || 0).toFixed(4) + ' USD</strong><span>' +
        (quote.estimate.cache && quote.estimate.cache.voiceAudio ? 'Voice audio cached' : 'Voice audio generation') + ' · ' +
        (payload.role === 'moderator' ? 'Moderator voice only' : (quote.estimate.cache && quote.estimate.cache.avatarVideo ? 'Avatar clip cached' : 'Avatar speaking clip generation')) +
        '</span><button type="button" class="button button-primary button-full" data-studio-action="confirm-media">Confirm cost and generate</button></div>'
      : '';
    const jobMarkup = job
      ? '<div class="studio-media-job"><strong>Generation job · ' + escapeHTML(job.status || 'queued') + '</strong>' +
        (job.result
          ? '<span>Voice asset: ' + escapeHTML(job.result.voiceAssetId || '—') + (job.result.avatarAssetId ? ' · Avatar asset: ' + escapeHTML(job.result.avatarAssetId) : ' · Voice-only') +
            (job.result.lipSyncStatus ? ' · Lip-sync: ' + escapeHTML(job.result.lipSyncStatus) : '') + '</span>'
          : '<span>Job ID: ' + escapeHTML(job.jobId) + '</span>') +
        '<button type="button" class="button button-small button-secondary" data-studio-action="refresh-media-job" data-scene-id="' + escapeHTML(scene.sceneId) + '">Refresh job status</button></div>'
      : '';
    return '<div class="studio-media-generation"><div class="studio-media-generation-head"><strong>Phase 4 · Generate media assets</strong><span>' +
      (payload.role === 'moderator' ? 'VOICE ONLY' : 'VOICE + AVATAR') + '</span></div><p>' + escapeHTML(status) + '</p>' +
      '<button type="button" class="button button-secondary button-full" data-studio-action="estimate-media" ' + (canEstimate ? '' : 'disabled') + '>Estimate generation cost</button>' +
      quoteMarkup + jobMarkup + '</div>';
  }
  async function uploadListenerReaction(file, sceneId) {
    const project = getProject();
    const scene = project && project.scenePlan.find(function (item) { return item.sceneId === sceneId; });
    if (!project || !scene || scene.kind !== 'listener' || !file) return;
    const rights = $('.studio-listener-upload [data-listener-rights]');
    if (!rights || !rights.checked) {
      notify('Konfirmasi hak penggunaan clip sebelum upload.');
      return;
    }
    if (file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name)) {
      notify('Gunakan file video MP4 untuk reaction clip.');
      return;
    }
    if (!project.backendProjectId || !API || !API.isReady()) {
      notify('Sinkronkan project dan hubungkan backend terlebih dahulu.');
      return;
    }
    const team = scene.speakerTeam || 'B';
    const avatarId = project.config.avatarAssignments[team] || '';
    if (!avatarId) {
      notify('Tetapkan avatar Team ' + team + ' sebelum mengunggah reaction clip.');
      return;
    }
    const expression = sceneOverride(project, scene).reaction || scene.reaction || 'attentive';
    try {
      notify('Mengunggah listener reaction clip ke private storage…');
      const result = await API.uploadAsset(project.backendProjectId, file, 'listener_reaction', undefined, {
        team: team,
        avatarId: avatarId,
        expression: expression,
        rightsConfirmed: true
      });
      updateProject(function (item) {
        item.listenerReactionAssets = Array.isArray(item.listenerReactionAssets) ? item.listenerReactionAssets : [];
        item.listenerReactionAssets = item.listenerReactionAssets.filter(function (asset) {
          return !(asset.team === team && asset.avatarId === avatarId && asset.expression === expression);
        });
        item.listenerReactionAssets.push({
          assetId: result.assetId,
          team: team,
          avatarId: avatarId,
          expression: expression
        });
      });
      render();
      notify('Listener reaction clip berhasil diunggah dan siap dipakai ulang.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Listener reaction upload gagal.');
    }
  }

  async function uploadMusicBed(file) {
    const project = getProject();
    if (!project || !file) return;
    const rights = $('.studio-audio-mix [data-music-rights]');
    const license = $('.studio-audio-mix [data-music-license]');
    const attribution = $('.studio-audio-mix [data-music-attribution]');
    if (!rights || !rights.checked) {
      notify('Konfirmasi hak penggunaan musik sebelum upload.');
      return;
    }
    const isWav = /\.wav$/i.test(file.name) && (!file.type || file.type === 'audio/wav');
    const isMp3 = /\.mp3$/i.test(file.name) && (!file.type || file.type === 'audio/mpeg');
    if (!isWav && !isMp3) {
      notify('Gunakan file musik MP3 atau WAV.');
      return;
    }
    if (!project.backendProjectId || !API || !API.isReady()) {
      notify('Sinkronkan project dan hubungkan backend terlebih dahulu.');
      return;
    }
    try {
      notify('Mengunggah music bed ke private storage…');
      const metadata = {
        rightsConfirmed: true,
        licenseType: license ? license.value : 'owned'
      };
      if (attribution && attribution.value.trim()) metadata.attribution = attribution.value.trim();
      const result = await API.uploadAsset(project.backendProjectId, file, 'music_bed', undefined, metadata);
      updateProject(function (item) {
        item.musicBedAsset = {
          assetId: result.assetId,
          filename: file.name,
          licenseType: metadata.licenseType,
          attribution: metadata.attribution || ''
        };
      });
      render();
      notify('Music bed berhasil diunggah. Track siap dipakai pada preview dan final render.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Upload music bed gagal.');
    }
  }

  async function previewVoice(voiceId) {
    if (!API || !API.isReady()) { notify('Hubungkan backend dan identity provider untuk mencoba suara.'); return; }
    try {
      const result = await API.previewVoice(voiceId);
      const preview = result.preview;
      const audio = new window.Audio('data:' + preview.contentType + ';base64,' + preview.audioBase64);
      await audio.play();
      notify('Memutar sampel suara provider. Durasi ' + (preview.durationMs / 1000).toFixed(1) + ' detik.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Voice preview gagal dibuat.');
    }
  }
  async function estimateMediaGeneration() {
    const project = getProject();
    const match = project ? getMatch(project.matchId) : null;
    const scene = project && project.scenePlan.find(function (item) { return item.sceneId === activeSceneId; });
    const payload = mediaPayloadForScene(scene);
    if (!project || !match || !scene || !payload) return;
    if (!project.backendProjectId) { notify('Sinkronkan project ke backend terlebih dahulu.'); return; }
    try {
      const result = await API.estimateMediaGeneration(project.backendProjectId, payload);
      pendingMediaQuote = { projectId: project.projectId, sceneId: scene.sceneId, payload, estimate: result.estimate };
      render();
      notify('Estimasi media siap. Belum ada provider yang dipanggil.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Estimasi media gagal.');
    }
  }
  async function confirmMediaGeneration() {
    const project = getProject();
    if (!project || !pendingMediaQuote || pendingMediaQuote.projectId !== project.projectId) return;
    const quote = pendingMediaQuote;
    try {
      const result = await API.generateMedia(
        project.backendProjectId,
        quote.payload,
        quote.estimate.estimatedCostUsd,
        'ada-media-' + project.projectId.slice(-24) + '-' + quote.sceneId.slice(-24) + '-' + Schema.makeId('req').slice(-16)
      );
      updateProject(function (item) {
        item.mediaJobs = item.mediaJobs || {};
        item.mediaJobs[quote.sceneId] = {
          jobId: result.job.jobId,
          status: result.job.status,
          estimatedCostUsd: result.job.estimatedCostUsd,
          requestedAt: new Date().toISOString()
        };
      });
      pendingMediaQuote = null;
      render();
      notify('Media generation masuk antrean. Audio dan avatar akan disimpan di private storage.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Media generation tidak dapat dimulai.');
    }
  }
  async function refreshMediaJob(sceneId) {
    const project = getProject();
    const job = project && project.mediaJobs && project.mediaJobs[sceneId];
    if (!project || !job || !job.jobId) return;
    try {
      const result = await API.getJob(job.jobId);
      updateProject(function (item) {
        item.mediaJobs = item.mediaJobs || {};
        item.mediaJobs[sceneId] = Object.assign({}, item.mediaJobs[sceneId] || {}, result.job);
      });
      render();
      notify('Status media job diperbarui: ' + result.job.status + '.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Status media job gagal dimuat.');
    }
  }

  function renderAudioMixControls(project) {
    const music = Object.assign({
      enabled: true, level: 16, duckingEnabled: true, duckingDepth: 75,
      attackMs: 250, releaseMs: 650, fadeInMs: 1200, fadeOutMs: 1800
    }, project.config.music || {});
    const audio = Object.assign({ voiceLevel: 100 }, project.config.audio || {});
    const bed = project.musicBedAsset || null;
    const canUpload = Boolean(API && API.isReady() && project.backendProjectId);
    const status = bed
      ? 'Current track: ' + bed.filename + ' · ' + (bed.licenseType || 'rights confirmed')
      : 'No music bed uploaded. The export will keep clean voice audio without a background track.';
    const attackOptions = [100, 250, 500, 800].map(function (value) {
      return '<option value="' + value + '"' + (Number(music.attackMs) === value ? ' selected' : '') + '>' + value + ' ms</option>';
    }).join('');
    const releaseOptions = [300, 650, 1000, 1500].map(function (value) {
      return '<option value="' + value + '"' + (Number(music.releaseMs) === value ? ' selected' : '') + '>' + value + ' ms</option>';
    }).join('');
    return '<div class="studio-media-generation studio-audio-mix">' +
      '<div class="studio-media-generation-head"><strong>Audio production mix</strong><span>VOICE + MUSIC</span></div>' +
      '<p>' + escapeHTML(status) + '</p>' +
      '<label class="studio-field"><span>BACKGROUND MUSIC · MP3 / WAV</span><input type="file" accept="audio/mpeg,audio/wav,.mp3,.wav" data-music-bed-file' + (canUpload ? '' : ' disabled') + '></label>' +
      '<label class="studio-field"><span>MUSIC LICENSE</span><select data-music-license><option value="owned">I own this music</option><option value="licensed">Licensed for commercial use</option><option value="public-domain">Public domain</option></select></label>' +
      '<label class="studio-field"><span>ATTRIBUTION (OPTIONAL)</span><input type="text" maxlength="500" data-music-attribution placeholder="Artist, license, or source attribution"></label>' +
      '<label class="studio-toggle"><input type="checkbox" data-music-rights><span>I own this track or have permission to use it commercially.</span></label>' +
      '<small class="studio-upload-note">Only upload music you are authorized to use. The track is stored in private project storage and reused in preview and final export.</small>' +
      '<label class="studio-toggle studio-audio-toggle"><input type="checkbox" data-config-setting="musicEnabled"' + (music.enabled !== false ? ' checked' : '') + '><span>Enable background music</span></label>' +
      '<label class="studio-field"><span>MUSIC LEVEL <b id="studio-music-value">' + Number(music.level) + '%</b></span><input type="range" min="0" max="35" step="1" value="' + Number(music.level) + '" data-config-setting="musicLevel"></label>' +
      '<label class="studio-field"><span>VOICE LEVEL <b id="studio-voice-value">' + Number(audio.voiceLevel) + '%</b></span><input type="range" min="70" max="125" step="5" value="' + Number(audio.voiceLevel) + '" data-config-setting="voiceLevel"></label>' +
      '<label class="studio-toggle studio-audio-toggle"><input type="checkbox" data-config-setting="duckingEnabled"' + (music.duckingEnabled !== false ? ' checked' : '') + '><span>Automatic voice ducking</span></label>' +
      '<label class="studio-field"><span>DUCKING DEPTH <b id="studio-ducking-value">' + Number(music.duckingDepth) + '%</b></span><input type="range" min="0" max="90" step="5" value="' + Number(music.duckingDepth) + '" data-config-setting="duckingDepth"></label>' +
      '<div class="studio-audio-timing">' +
        '<label class="studio-field"><span>DUCK ATTACK</span><select data-config-setting="duckingAttack">' + attackOptions + '</select></label>' +
        '<label class="studio-field"><span>DUCK RELEASE</span><select data-config-setting="duckingRelease">' + releaseOptions + '</select></label>' +
      '</div>' +
      '<div class="studio-audio-summary"><span>Music fades in/out automatically</span><span>Voice stays in front of the mix</span></div>' +
      '</div>';
  }

  function renderStageLabel(stage) {
    const labels = {
      queued: 'Queued',
      preflight: 'Checking assets',
      preparing_assets: 'Preparing media',
      generating_voice: 'Generating voice',
      generating_avatar: 'Generating avatars',
      composing: 'Composing scenes',
      rendering: 'Rendering MP4',
      rendering_segments: 'Rendering segments',
      assembling: 'Assembling master video',
      quality_check: 'Verifying final video',
      completed: 'Ready to download',
      failed: 'Quality or render check failed',
      needs_attention: 'Needs attention'
    };
    return labels[stage] || String(stage || 'Working').replace(/_/g, ' ');
  }

  function renderQualitySummary(job) {
    if (!job) return '';
    const report = job.result && job.result.qualityReport;
    if (report && report.status === 'passed' && report.video) {
      const video = report.video;
      const audio = video.audio || {};
      const captions = report.captions || {};
      return '<div class="studio-quality-report"><strong>FINAL VIDEO QA · PASSED</strong>' +
        '<span>H.264 · AAC · 1920×1080 · 30 FPS</span>' +
        '<span>Audio peak ' + Number(audio.maxVolumeDb).toFixed(1) + ' dBFS · ' + Number(captions.cueCount || 0) + ' subtitle cues</span></div>';
    }
    if (job.status === 'failed' && job.errorMessage) {
      return '<div class="studio-quality-report studio-quality-failed"><strong>FINAL VIDEO QA · FAILED</strong>' +
        '<span>' + escapeHTML(job.errorMessage) + '</span>' +
        (job.errorCode ? '<small>' + escapeHTML(job.errorCode) + '</small>' : '') + '</div>';
    }
    return '';
  }

function renderProject(project, match) {
    const activeScene = project.scenePlan.find(function (scene) { return scene.sceneId === activeSceneId; }) || project.scenePlan[0] || null;
    if (activeScene && !activeSceneId) activeSceneId = activeScene.sceneId;
    const a = avatarForTeam(project, 'A');
    const b = avatarForTeam(project, 'B');
    const voices = project.config.voiceAssignments;
    const selectedVoiceA = findVoice(voices.A);
    const selectedVoiceB = findVoice(voices.B);
    const selectedVoiceM = findVoice(voices.moderator);
    return '<div class="studio-project-head"><div><div class="eyebrow">VIDEO PROJECT / ' + escapeHTML(project.projectId.slice(-8).toUpperCase()) + '</div><h3>' + escapeHTML(project.matchSummary.topic) + '</h3><p>' + escapeHTML(project.matchSummary.teamA) + ' vs ' + escapeHTML(project.matchSummary.teamB) + ' · ' + project.matchSummary.completedTurns + ' completed responses</p></div><span class="studio-tag studio-tag-amber">' + (project.backendSyncState === 'syncing' ? 'SYNCING' : project.backendSyncState === 'pending' ? 'SYNC PENDING' : project.backendProjectId && project.backendSyncState === 'synced' ? 'BACKEND SYNCED' : 'DRAFT · LOCAL ONLY') + '</span></div>' +
      '<div class="studio-project-grid">' +
      '<div class="studio-project-main">' +
      '<section class="studio-panel"><div class="studio-panel-heading"><div><span class="eyebrow">01 / AVATAR LIBRARY</span><h3>Choose your competitors</h3><p>Assign one consistent avatar to each team.</p></div><span class="studio-tag studio-tag-neutral">' + allAvatars().length + ' catalog profiles</span></div>' +
      '<div class="studio-assignment-strip"><span>TEAM A <b>' + escapeHTML(a ? a.name : 'Not assigned') + '</b></span><span>TEAM B <b>' + escapeHTML(b ? b.name : 'Not assigned') + '</b></span></div>' +
      '<div class="studio-avatar-grid">' + allAvatars().map(function (avatar) { return renderAvatarCard(project, avatar); }).join('') + '</div>' +
      '<p class="studio-footnote">Only backend catalog entries explicitly marked as commercially approved can be generated. Local sample silhouettes are illustrative and are not licensed provider assets.</p></section>' +
      '<section class="studio-panel"><div class="studio-panel-heading"><div><span class="eyebrow">02 / VOICE DIRECTION</span><h3>Voice profiles</h3><p>Separate voice identity for both teams and the moderator.</p></div><span class="studio-tag studio-tag-neutral">3 roles</span></div>' +
      '<div class="studio-voice-grid">' +
      '<div class="studio-field"><label><span>TEAM A · ' + escapeHTML(match.teamA.name) + '</span><select data-voice-role="A">' + voiceOptions(voices.A, 'team') + '</select></label><small>' + escapeHTML(selectedVoiceA ? selectedVoiceA.style : 'Choose a profile') + '</small>' + voicePreviewButton(selectedVoiceA, 'A') + '</div>' +
      '<div class="studio-field"><label><span>TEAM B · ' + escapeHTML(match.teamB.name) + '</span><select data-voice-role="B">' + voiceOptions(voices.B, 'team') + '</select></label><small>' + escapeHTML(selectedVoiceB ? selectedVoiceB.style : 'Choose a profile') + '</small>' + voicePreviewButton(selectedVoiceB, 'B') + '</div>' +
      '<div class="studio-field studio-moderator-field"><label><span>MODERATOR · VOICE ONLY</span><select data-voice-role="moderator">' + voiceOptions(voices.moderator, 'moderator') + '</select></label><small>' + escapeHTML(selectedVoiceM ? selectedVoiceM.style : 'Choose a profile') + ' · No avatar</small>' + voicePreviewButton(selectedVoiceM, 'moderator') + '</div>' +
      '</div><div class="studio-note-inline">Sample profiles are illustrative. Provider-backed voice previews use a short catalog sample, never a debate transcript. Voice and avatar providers are configured server-side.</div></section>' +
      '<section class="studio-panel"><div class="studio-panel-heading"><div><span class="eyebrow">03 / CINEMATIC EDIT</span><h3>Automatic scene plan</h3><p>Generated from the selected match. Select a scene to override its visual treatment.</p></div><span class="studio-tag studio-tag-neutral">' + project.scenePlan.length + ' scenes</span></div>' +
      '<div class="studio-scene-layout"><div class="studio-scene-list">' + renderSceneList(project, match) + '</div><div class="studio-scene-editor">' + renderEditor(project, activeScene) + '</div></div>' +
      '<p class="studio-footnote">Response text and final scores are read-only here. Editing the source match later will make this project snapshot stale.</p></section>' +
      '</div><aside class="studio-project-aside">' +
      '<section class="studio-panel studio-preview-panel"><div class="studio-panel-heading"><div><span class="eyebrow">04 / PREVIEW MONITOR</span><h3>Scene preview</h3><p>Visual layout preview only.</p></div><span class="studio-live-pill"><i></i> MOCKUP</span></div>' +
      '<div id="studio-preview-frame">' + renderPreview(project, match, activeScene) + '</div>' +
      '<button type="button" class="button button-secondary button-full" data-studio-action="preview-layout">Preview selected scene</button>' + renderMediaGenerationControls(project, activeScene) + '</section>' +
      '<section class="studio-panel"><div class="studio-panel-heading"><div><span class="eyebrow">05 / DELIVERY</span><h3>Output profile</h3><p>Master export target.</p></div></div>' +
      '<div class="studio-output-spec"><div><span>FORMAT</span><b>MP4 · H.264</b></div><div><span>RESOLUTION</span><b>1920 × 1080</b></div><div><span>FRAME RATE</span><b>30 FPS</b></div><div><span>AUDIO</span><b>AAC · 48 kHz</b></div></div>' +
      '<label class="studio-toggle studio-caption-toggle"><input type="checkbox" data-config-setting="captions" ' + (project.config.captions.enabled ? 'checked' : '') + '><span>Burn in subtitles</span></label>' +
      renderAudioMixControls(project) +
      '<div class="studio-cost-note"><strong>Backend connection</strong><span>' + (API && API.isReady() ? 'Authenticated API is configured. Sync sends only this selected match snapshot.' : API && API.isConfigured() ? 'API URL configured; identity provider is not connected.' : 'API URL and identity provider are not configured.') + '</span></div>' +
      '<button type="button" class="button button-secondary button-full" data-studio-action="sync-project" ' + (API && API.isReady() ? '' : 'disabled') + '>' + (project.backendProjectId ? 'Sync project settings' : 'Sync selected match to backend') + '</button>' +
      '<button type="button" class="button button-primary button-full" data-studio-action="start-render" ' + (API && API.isReady() && project.backendProjectId ? '' : 'disabled') + '>Render final video <span>↗</span></button>' +
      '<button type="button" class="button button-secondary button-full" data-studio-action="create-preview" ' + (API && API.isReady() && project.backendProjectId ? '' : 'disabled') + '>Generate preview render</button>' +
      '</section>' +
      '<section class="studio-panel"><div class="studio-panel-heading"><div><span class="eyebrow">06 / RENDER JOB</span><h3>Render status</h3><p>' + (project.renderJob ? escapeHTML(project.renderJob.status) + ' · ' + escapeHTML(renderStageLabel(project.renderJob.stage)) + ' · ' + Number(project.renderJob.progress || 0) + '%' + (project.renderJob.segments && project.renderJob.segments.total ? ' · ' + Number(project.renderJob.segments.completed || 0) + '/' + Number(project.renderJob.segments.total) + ' segments' : '') : 'No render has been requested.') + '</p></div></div>' +
      renderQualitySummary(project.renderJob) +
      (project.renderJobId ? '<button type="button" class="button button-secondary button-full" data-studio-action="refresh-render-job">Refresh render status</button>' : '') +
      (project.renderJob && project.renderJob.status === 'completed' && project.renderJob.result ? '<button type="button" class="button button-primary button-full" data-studio-action="download-render-asset" data-asset-id="' + escapeHTML(project.renderJob.result.render_output || '') + '">Download MP4</button><button type="button" class="button button-secondary button-full" data-studio-action="download-render-asset" data-asset-id="' + escapeHTML(project.renderJob.result.caption_file || '') + '">Download captions</button><button type="button" class="button button-secondary button-full" data-studio-action="download-render-asset" data-asset-id="' + escapeHTML(project.renderJob.result.thumbnail || '') + '">Download thumbnail</button>' : '') + '</section>' +
      '<section class="studio-panel studio-readiness"><div class="eyebrow">PIPELINE READINESS</div><div class="studio-readiness-row"><span>Project schema</span><b class="ready">Ready</b></div><div class="studio-readiness-row"><span>Avatar provider</span><b>' + (mediaConfiguration && mediaConfiguration.avatarConfigured ? 'Configured' : 'Not configured') + '</b></div><div class="studio-readiness-row"><span>Voice provider</span><b>' + (mediaConfiguration && mediaConfiguration.ttsConfigured ? 'Configured' : 'Not configured') + '</b></div><div class="studio-readiness-row"><span>Backend API</span><b>' + (project.backendProjectId ? 'Connected' : 'Not connected') + '</b></div><div class="studio-readiness-row"><span>Renderer</span><b>Phase 9 · Resumable</b></div></section>' +
      '</aside></div>';
  }
  function render() {
    const root = document.getElementById(rootId);
    if (!root) return;
    const matches = readMatches();
    const store = readProjects();
    let project = store.projects.find(function (item) { return item.projectId === activeProjectId; }) || null;
    if (project) activeMatchId = project.matchId;
    if (!activeMatchId || !matches.some(function (item) { return item.id === activeMatchId; })) {
      activeMatchId = matches.length ? matches[0].id : null;
    }
    const match = getMatch(activeMatchId);
    const projectList = store.projects.slice().sort(function (a, b) {
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });
    const matchOptions = matches.map(function (item) {
      return '<option value="' + escapeHTML(item.id) + '"' + (item.id === activeMatchId ? ' selected' : '') + '>' +
        escapeHTML(item.topic || 'Untitled debate') + ' · ' + escapeHTML(matchStatus(item)) + '</option>';
    }).join('');
    const projectOptions = projectList.map(function (item) {
      return '<button type="button" class="studio-draft-row' + (item.projectId === activeProjectId ? ' is-active' : '') + '" data-studio-action="open-project" data-project-id="' + escapeHTML(item.projectId) + '"><strong>' + escapeHTML(item.matchSummary.topic) + '</strong><small>' + escapeHTML(item.status.toUpperCase()) + ' · ' + new Date(item.updatedAt).toLocaleDateString('id-ID') + '</small></button>';
    }).join('');
    root.innerHTML = '<div class="studio-shell">' +
      '<div class="studio-heading"><div><div class="eyebrow">VIDEO PRODUCTION / PHASE 4</div><h2>Turn a debate into a production.</h2><p>Configure stable competitor identities, provider-backed voices, moderator narration, and scene media assets.</p></div><span class="studio-status"><i></i> MEDIA ADAPTER FOUNDATION</span></div>' +
      '<div class="studio-banner"><span class="studio-banner-icon">i</span><div><strong>Phase 4 provider integration</strong><p>Sample catalog entries remain preview-only. Real generation requires operator-approved voice/avatar catalogs, server-side provider credentials, an authenticated backend, and explicit spending limits. Moderator narration never receives an avatar. No media is generated until you request and confirm its estimate.</p></div></div>' +
      '<div class="studio-layout"><aside class="studio-sidebar">' +
      '<section class="studio-panel"><div class="studio-panel-heading"><div><span class="eyebrow">SOURCE / MATCH</span><h3>Choose a debate</h3><p>Select one saved match for this project.</p></div></div>' +
      (matches.length ? '<label class="studio-field"><span>SAVED MATCH</span><select id="studio-match-select">' + matchOptions + '</select></label>' +
      (match ? '<div class="studio-match-card"><strong>' + escapeHTML(match.topic) + '</strong><span>' + escapeHTML(match.teamA.name) + ' vs ' + escapeHTML(match.teamB.name) + '</span><small>' + completedTurns(match).length + ' completed responses · ' + escapeHTML(matchStatus(match)) + '</small></div>' : '') +
      '<button type="button" class="button button-primary button-full" data-studio-action="create-project">Create video project <span>↗</span></button>' :
      '<div class="studio-empty-source"><strong>No saved matches yet</strong><p>Create a debate in Arena first. Your match history stays local until you explicitly connect a backend in a later phase.</p><button type="button" class="button button-secondary button-full" data-studio-action="back-arena">Go to Arena</button></div>') +
      '</section><section class="studio-panel"><div class="studio-panel-heading"><div><span class="eyebrow">LOCAL WORKSPACE</span><h3>Project drafts</h3><p>Saved on this device only.</p></div><span class="studio-count">' + projectList.length + '</span></div>' +
      (projectOptions || '<div class="studio-draft-empty">Your new project drafts will appear here.</div>') +
      '</section><div class="studio-privacy-note"><span>⌑</span><p>Only project settings and snapshot metadata are stored here. Media binaries and provider credentials are never written to localStorage.</p></div></aside>' +
      '<div class="studio-main">' + (project && match ? renderProject(project, match) :
        '<div class="studio-welcome"><div class="studio-welcome-mark">ADA</div><div class="eyebrow">PRODUCTION WORKSPACE</div><h3>Start with a match.</h3><p>Choose a saved debate and create a local project draft. The project will capture a versioned match reference, not duplicate or upload your transcript.</p><div class="studio-welcome-steps"><span>01 · Select match</span><span>02 · Create draft</span><span>03 · Configure scenes</span></div></div>') +
      '</div></div></div>';
    ensureMediaCatalog();
  }

  function createProject() {
    const match = getMatch(activeMatchId);
    if (!match) { notify('Pilih pertandingan terlebih dahulu.'); return; }
    const store = readProjects();
    const existing = store.projects.find(function (item) {
      return item.matchId === match.id && item.matchSnapshotHash === Schema.hashSnapshot(match);
    });
    if (existing) {
      activeProjectId = existing.projectId;
      activeSceneId = existing.scenePlan[0] ? existing.scenePlan[0].sceneId : null;
      render();
      notify('Draft untuk versi pertandingan ini sudah tersedia.');
      return;
    }
    const project = Schema.createProjectDraft(match);
    if (project.config.avatarAssignments.A === project.config.avatarAssignments.B) {
      project.config.avatarAssignments.B = 'avatar-marcus';
    }
    store.projects.unshift(project);
    if (!writeProjects(store)) return;
    activeProjectId = project.projectId;
    activeSceneId = project.scenePlan[0] ? project.scenePlan[0].sceneId : null;
    render();
    notify('Draft Video Studio dibuat secara lokal. Belum ada data yang diunggah.');
  }

  function assignAvatar(avatarId, team) {
    const avatar = findAvatar(avatarId);
    if (!avatar || (team !== 'A' && team !== 'B')) return;
    const project = getProject();
    if (!project) return;
    const other = team === 'A' ? 'B' : 'A';
    if (project.config.avatarAssignments[other] === avatarId) {
      notify('Avatar ini sedang dipakai Team ' + other + '. Pilih avatar berbeda agar identitas tim tetap konsisten.');
      return;
    }
    pendingMediaQuote = null;
    updateProject(function (item) { item.config.avatarAssignments[team] = avatarId; });
    render();
    notify(avatar.name + ' ditetapkan untuk Team ' + team + '.');
  }

  function saveScene() {
    const project = getProject();
    if (!project || !activeSceneId) return;
    const editor = $('.studio-scene-editor');
    const patch = {};
    editor.querySelectorAll('[data-scene-setting]').forEach(function (control) {
      const key = control.getAttribute('data-scene-setting');
      patch[key] = control.type === 'checkbox' ? control.checked : control.value;
    });
    updateProject(function (item) {
      item.sceneOverrides[activeSceneId] = Object.assign({}, item.sceneOverrides[activeSceneId] || {}, patch);
    });
    render();
    notify('Scene override disimpan. Data debat sumber tidak berubah.');
  }

  async function syncProject() {
    const project = getProject();
    const match = project ? getMatch(project.matchId) : null;
    if (!project || !match) return;
    if (!API || !API.isReady()) {
      notify('Backend URL atau identity provider belum dikonfigurasi. Tidak ada data yang diunggah.');
      return;
    }
    if (project.matchSnapshotHash !== Schema.hashSnapshot(match)) {
      notify('Snapshot pertandingan sudah berubah. Buat draft baru sebelum sinkronisasi.');
      return;
    }
    try {
      updateProject(function (item) { item.backendSyncState = 'syncing'; });
      render();
      let result;
      if (project.backendProjectId) {
        result = await API.updateProject(project.backendProjectId, {
          config: project.config,
          sceneOverrides: project.sceneOverrides
        });
      } else {
        result = await API.createProject({
          schemaVersion: project.schemaVersion,
          matchSnapshot: match,
          matchSnapshotHash: project.matchSnapshotHash,
          config: project.config,
          scenePlan: project.scenePlan,
          sceneOverrides: project.sceneOverrides
        }, 'ada-video-' + project.projectId);
      }
      const backendId = project.backendProjectId || (result.project && result.project.projectId);
      if (!backendId) throw new Error('Backend tidak mengembalikan project ID.');
      updateProject(function (item) {
        item.backendProjectId = backendId;
        item.backendSyncState = 'synced';
      });
      render();
      notify(project.backendProjectId
        ? 'Pengaturan project berhasil disinkronkan ke backend.'
        : 'Snapshot pertandingan terpilih berhasil dikirim ke backend.');
    } catch (error) {
      updateProject(function (item) { item.backendSyncState = 'local'; });
      render();
      notify(error && error.message ? error.message : 'Sinkronisasi backend gagal.');
    }
  }

  function previewLayout() {
    const project = getProject();
    const match = project ? getMatch(project.matchId) : null;
    const scene = project && project.scenePlan.find(function (item) { return item.sceneId === activeSceneId; });
    const frame = $('#studio-preview-frame');
    if (!project || !match || !scene || !frame) return;
    frame.innerHTML = renderPreview(project, match, scene);
    notify('Preview layout diperbarui. Belum ada video atau audio yang dibuat.');
  }


  async function requestVideoRender(type) {
    const project = getProject();
    if (!project || !project.backendProjectId || !API || !API.isReady()) return;
    try {
      const result = type === 'preview' ? await API.createPreview(project.backendProjectId) : await API.startRender(project.backendProjectId);
      updateProject(function (item) {
        item.renderJobId = result.job.jobId;
        item.renderJob = { jobId: result.job.jobId, status: result.job.status, progress: result.job.progress, type: type };
      });
      render();
      notify(type === 'preview' ? 'Preview render masuk antrean.' : 'Final render masuk antrean.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Render tidak dapat dimulai. Periksa aset suara/avatar dan narasi moderator.');
    }
  }
  async function refreshVideoRenderJob() {
    const project = getProject();
    if (!project || !project.renderJobId || !API) return;
    try {
      const result = await API.getJob(project.renderJobId);
      updateProject(function (item) { item.renderJob = result.job; });
      render();
      notify('Status render: ' + result.job.status + ' · ' + result.job.progress + '%.');
    } catch (error) {
      notify(error && error.message ? error.message : 'Status render gagal dimuat.');
    }
  }
  async function downloadRenderAsset(assetId) {
    const project = getProject();
    if (!project || !project.backendProjectId || !assetId || !API) return;
    try {
      const result = await API.createDownloadUrl(project.backendProjectId, assetId);
      window.open(result.downloadUrl, '_blank', 'noopener');
    } catch (error) {
      notify(error && error.message ? error.message : 'Link download gagal dibuat.');
    }
  }

  function handleClick(event) {
    const button = event.target.closest('[data-studio-action]');
    if (!button) return;
    const action = button.getAttribute('data-studio-action');
    if (action === 'create-project') { createProject(); return; }
    if (action === 'back-arena') { const nav = $('#nav-arena'); if (nav) nav.click(); return; }
    if (action === 'open-project') {
      activeProjectId = button.getAttribute('data-project-id');
      const project = getProject();
      if (project) {
        activeMatchId = project.matchId;
        activeSceneId = project.scenePlan[0] ? project.scenePlan[0].sceneId : null;
      }
      render();
      return;
    }
    if (action === 'assign-avatar') {
      assignAvatar(button.getAttribute('data-avatar-id'), button.getAttribute('data-team'));
      return;
    }
    if (action === 'select-scene') {
      activeSceneId = button.getAttribute('data-scene-id');
      render();
      return;
    }
    if (action === 'save-scene') { saveScene(); return; }
    if (action === 'sync-project') { syncProject(); return; }
    if (action === 'preview-layout') { previewLayout(); return; }
    if (action === 'preview-voice') { void previewVoice(button.getAttribute('data-voice-id')); return; }
    if (action === 'estimate-media') { void estimateMediaGeneration(); return; }
    if (action === 'confirm-media') { void confirmMediaGeneration(); return; }
    if (action === 'refresh-media-job') { void refreshMediaJob(button.getAttribute('data-scene-id')); return; }
    if (action === 'create-preview') { void requestVideoRender('preview'); return; }
    if (action === 'start-render') { void requestVideoRender('render'); return; }
    if (action === 'refresh-render-job') { void refreshVideoRenderJob(); return; }
    if (action === 'download-render-asset') { void downloadRenderAsset(button.getAttribute('data-asset-id')); return; }
  }

  function handleChange(event) {
    const target = event.target;
    if (target.matches('[data-music-bed-file]')) {
      const file = target.files && target.files[0];
      if (file) void uploadMusicBed(file);
      return;
    }
    if (target.matches('[data-listener-reaction-file]')) {
      const file = target.files && target.files[0];
      const sceneId = target.getAttribute('data-scene-id');
      if (file && sceneId) void uploadListenerReaction(file, sceneId);
      return;
    }
    if (target.id === 'studio-match-select') {
      activeMatchId = target.value;
      activeProjectId = null;
      activeSceneId = null;
      render();
      return;
    }
    if (target.matches('[data-voice-role]')) {
      const role = target.getAttribute('data-voice-role');
      pendingMediaQuote = null;
      updateProject(function (project) { project.config.voiceAssignments[role] = target.value; });
      const project = getProject();
      const match = project ? getMatch(project.matchId) : null;
      if (project && match) render();
      notify('Voice profile disimpan sebagai pengaturan draft. Belum ada audio yang dibuat.');
      return;
    }
    if (target.matches('[data-config-setting="captions"]')) {
      updateProject(function (project) { project.config.captions.enabled = target.checked; });
      render();
      return;
    }
    if (target.matches('[data-config-setting="musicLevel"]')) {
      updateProject(function (project) {
        project.config.music = project.config.music || {};
        project.config.music.level = Number(target.value);
      });
      const output = $('#studio-music-value');
      if (output) output.textContent = target.value + '%';
      render();
      return;
    }
    if (target.matches('[data-config-setting="musicEnabled"]')) {
      updateProject(function (project) {
        project.config.music = project.config.music || {};
        project.config.music.enabled = target.checked;
      });
      render();
      return;
    }
    if (target.matches('[data-config-setting="voiceLevel"]')) {
      updateProject(function (project) {
        project.config.audio = project.config.audio || {};
        project.config.audio.voiceLevel = Number(target.value);
      });
      const output = $('#studio-voice-value');
      if (output) output.textContent = target.value + '%';
      render();
      return;
    }
    if (target.matches('[data-config-setting="duckingEnabled"]')) {
      updateProject(function (project) {
        project.config.music = project.config.music || {};
        project.config.music.duckingEnabled = target.checked;
      });
      render();
      return;
    }
    if (target.matches('[data-config-setting="duckingDepth"]')) {
      updateProject(function (project) {
        project.config.music = project.config.music || {};
        project.config.music.duckingDepth = Number(target.value);
      });
      const output = $('#studio-ducking-value');
      if (output) output.textContent = target.value + '%';
      render();
      return;
    }
    if (target.matches('[data-config-setting="duckingAttack"]')) {
      updateProject(function (project) {
        project.config.music = project.config.music || {};
        project.config.music.attackMs = Number(target.value);
      });
      render();
      return;
    }
    if (target.matches('[data-config-setting="duckingRelease"]')) {
      updateProject(function (project) {
        project.config.music = project.config.music || {};
        project.config.music.releaseMs = Number(target.value);
      });
      render();
    }
  }

  function init() {
    const root = document.getElementById(rootId);
    if (root) {
      root.addEventListener('click', handleClick);
      root.addEventListener('change', handleChange);
    }
  }

  window.ADAVideoStudio = Object.freeze({ render: render, init: init });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window, document);
