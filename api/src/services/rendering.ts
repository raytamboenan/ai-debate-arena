import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LocalRenderAssetCache, type RenderAssetCacheLease } from '../renderer/asset-cache.js';
import { config as appConfig } from '../config.js';
import type { Queue } from 'bullmq';
import type { Pool as PgPool } from 'pg';
import type { PrivateObjectStorage } from '../storage.js';
import type { VideoQueueJobPayload, VideoRenderJobPayload } from '../queue.js';
import { renderToMp4, type RenderSegmentCheckpoint, type RenderSegmentOutput } from '../renderer/render.js';
import { RenderQualityError } from '../renderer/quality.js';
import { compositionDuration, normalizeScenes } from '../renderer/timeline.js';
import { assertRenderDurationWithinLimit, buildRenderSegments } from '../renderer/segments.js';
import type { ListenerReactionExpression, RendererAsset, RendererScene } from '../renderer/types.js';
import { buildFinalVerdict, buildResponseJudgeCard, resolveResponseEvaluation } from '../renderer/judging.js';
import { sha256Json } from '../hash.js';
import { buildEvaluationContext } from './evaluations.js';
import type { MatchSnapshotInput } from '../schemas.js';

type AssetRow = { asset_id: string; kind: string; object_key: string; content_type: string; metadata: Record<string, unknown>; sha256?: string | null };
type ProjectSnapshotTurn = {
  id: string;
  round?: number;
  stage?: string;
  team: 'A' | 'B';
  response: string;
  responseVersion?: number;
  judgeEvaluations?: { status?: string; responseHash?: string; judges?: unknown[] };
};
type ProjectSnapshot = {
  id: string;
  topic: string;
  context?: string;
  teamA: { name: string; side?: string };
  teamB: { name: string; side?: string };
  turns: ProjectSnapshotTurn[];
  judges?: unknown[];
};
type ProjectRow = {
  project_id: string; owner_id: string; match_id: string; config: Record<string, unknown>;
  scene_plan: RendererScene[]; scene_overrides: Record<string, Record<string, unknown>>;
  snapshot: ProjectSnapshot;
};
type JudgeEvaluationRow = {
  turn_id: string;
  response_hash: string;
  batch_status: string;
  mode: 'automated' | 'manual';
  judge_id: string | null;
  provider: string | null;
  model: string | null;
  source: 'ai' | 'manual' | null;
  judge_status: string | null;
  scores: Record<string, unknown> | null;
  total: number | null;
  rationale: string | null;
  error_message: string | null;
};
type JudgeBatchSnapshot = {
  responseHash: string;
  status: string;
  judges: Array<Record<string, unknown>>;
};

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export class VideoRenderService {
  private readonly assetCache: LocalRenderAssetCache;

  constructor(private readonly pool: PgPool, private readonly queue: Queue<VideoQueueJobPayload>, private readonly storage: PrivateObjectStorage) {
    this.assetCache = new LocalRenderAssetCache(appConfig.videoRenderCacheDir, appConfig.videoRenderCacheMaxBytes);
  }

  private async recordEvent(
    jobId: string,
    ownerId: string,
    eventType: 'render_queued' | 'render_started' | 'segment_started' | 'segment_completed' |
      'segment_reused' | 'segment_failed' | 'render_assembled' | 'quality_passed' |
      'render_completed' | 'render_failed' | 'render_cancelled' | 'worker_stalled',
    severity: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    details: Record<string, unknown> = {}
  ) {
    await this.pool.query(
      'INSERT INTO render_job_events (job_id,owner_id,event_type,severity,message,details) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
      [jobId, ownerId, eventType, severity, message, JSON.stringify(details)]
    );
  }

  async requestRender(ownerId: string, projectId: string, type: 'preview' | 'render') {
    const project = await this.loadProject(ownerId, projectId);
    const scenes = normalizeScenes(project.scene_plan, project.scene_overrides, type === 'preview');
    assertRenderDurationWithinLimit(compositionDuration(scenes), appConfig.videoRenderMaxDurationSeconds);
    const assets = await this.loadAssets(ownerId, projectId);
    const judging = await this.loadJudgeData(ownerId, project);
    const avatarAssignments = this.avatarAssignments(project.config);
    this.preflight(scenes, assets, type === 'preview', avatarAssignments);
    const renderInputHash = digest({ rendererVersion: 'ada-remotion-segment-v1', segmentFrames: appConfig.videoRenderSegmentFrames, scenes, config: project.config, judging, assets: assets.map((asset) => ({ id: asset.asset_id, kind: asset.kind, sha256: asset.sha256 || null })) });
    const key = 'video-render:' + projectId + ':' + type + ':' + renderInputHash;
    const client = await this.pool.connect();
    let jobId: string;
    let isNew = false;
    try {
      await client.query('BEGIN');
      const existing = await client.query<{ job_id: string; status: string }>('SELECT job_id, status FROM render_jobs WHERE owner_id = $1 AND idempotency_key = $2', [ownerId, key]);
      if (existing.rows[0]) {
        jobId = existing.rows[0].job_id;
        if (existing.rows[0].status === 'failed' || existing.rows[0].status === 'cancelled') {
          await client.query("UPDATE render_jobs SET status='queued',stage='queued',progress=0,error_code=NULL,error_message=NULL,attempt_count=0,completed_at=NULL,updated_at=NOW() WHERE job_id=$1", [jobId]);
          isNew = true;
        }
      } else {
        const inserted = await client.query<{ job_id: string }>("INSERT INTO render_jobs (project_id,owner_id,job_type,status,stage,idempotency_key) VALUES ($1,$2,$3,'queued','preflight',$4) RETURNING job_id", [projectId, ownerId, type, key]);
        jobId = inserted.rows[0]!.job_id;
        isNew = true;
      }
      await client.query("UPDATE video_projects SET status='preflight',render_job_id=$2,updated_at=NOW() WHERE project_id=$1 AND owner_id=$3", [projectId, jobId, ownerId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { client.release(); }
    if (isNew) {
      const queueJobId = 'video-render-' + jobId;
      const old = await this.queue.getJob(queueJobId);
      if (old) await old.remove().catch(() => undefined);
      await this.queue.add('render-video', { jobId, ownerId, projectId } satisfies VideoRenderJobPayload, { jobId: queueJobId });
      await this.recordEvent(jobId, ownerId, 'render_queued', 'info', 'Render job entered the background queue.', { type, queueJobId });
    }
    return { job: await this.getJob(ownerId, jobId) };
  }

  private async loadProject(ownerId: string, projectId: string): Promise<ProjectRow> {
    const result = await this.pool.query<ProjectRow>(
      "SELECT p.project_id,p.owner_id,p.match_id,p.config,p.scene_plan,p.scene_overrides,s.snapshot FROM video_projects p JOIN match_snapshots s ON s.project_id=p.project_id WHERE p.project_id=$1 AND p.owner_id=$2",
      [projectId, ownerId]
    );
    if (!result.rows[0]) throw Object.assign(new Error('Video project not found.'), { statusCode: 404, code: 'PROJECT_NOT_FOUND' });
    return result.rows[0];
  }

  private async loadAssets(ownerId: string, projectId: string): Promise<AssetRow[]> {
    const result = await this.pool.query<AssetRow>(
      "SELECT asset_id,kind,object_key,content_type,metadata,sha256 FROM media_assets WHERE project_id=$1 AND owner_id=$2 AND status='uploaded' AND kind IN ('voice_audio','avatar_video','listener_reaction','music_bed') ORDER BY created_at DESC",
      [projectId, ownerId]
    );
    return result.rows;
  }

  private async loadJudgeData(ownerId: string, project: ProjectRow) {
    const result = await this.pool.query<JudgeEvaluationRow>(
      `WITH latest_batches AS (
         SELECT DISTINCT ON (turn_id) batch_id, turn_id, response_hash, mode, status
         FROM judge_evaluation_batches
         WHERE owner_id = $1 AND match_id = $2
         ORDER BY turn_id, created_at DESC, batch_id DESC
       )
       SELECT b.turn_id, b.response_hash, b.mode, b.status AS batch_status,
              e.judge_id, e.provider, e.model, e.source, e.status AS judge_status,
              e.scores, e.total, e.rationale, e.error_message
       FROM latest_batches b
       LEFT JOIN judge_evaluations e
         ON e.batch_id = b.batch_id AND e.owner_id = $1
       ORDER BY b.turn_id, e.judge_id`,
      [ownerId, project.match_id]
    );
    const batches = new Map<string, JudgeBatchSnapshot>();
    for (const row of result.rows) {
      let batch = batches.get(row.turn_id);
      if (!batch) {
        batch = { responseHash: row.response_hash.trim(), status: row.batch_status, judges: [] };
        batches.set(row.turn_id, batch);
      }
      if (row.judge_id) {
        batch.judges.push({
          judgeId: row.judge_id,
          provider: row.provider,
          model: row.model,
          source: row.source,
          status: row.judge_status,
          scores: row.scores,
          total: row.total,
          rationale: row.rationale,
          error: row.error_message
        });
      }
    }

    const responseJudgeCards = project.scene_plan
      .filter((scene) => scene.kind === 'judge-reveal' && Boolean(scene.sourceTurnId))
      .map((scene) => {
        const turn = project.snapshot.turns.find((item) => item.id === scene.sourceTurnId);
        if (!turn) return null;
        const context = buildEvaluationContext(
          project.snapshot as unknown as MatchSnapshotInput,
          project.match_id,
          turn.id
        );
        const expectedHash = sha256Json(context);
        const databaseBatch = batches.get(turn.id);
        const evaluation = resolveResponseEvaluation(expectedHash, databaseBatch, turn.judgeEvaluations);
        const speakerName = turn.team === 'A' ? project.snapshot.teamA.name : project.snapshot.teamB.name;
        return buildResponseJudgeCard(turn, evaluation, speakerName);
      })
      .filter((card): card is NonNullable<typeof card> => card !== null);

    return {
      responseJudgeCards,
      finalVerdict: buildFinalVerdict(project.snapshot)
    };
  }

  private avatarAssignments(config: Record<string, unknown>): { A: string; B: string } {
    const value = config.avatarAssignments;
    const assignments = value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : {};
    return {
      A: typeof assignments.A === 'string' ? assignments.A : '',
      B: typeof assignments.B === 'string' ? assignments.B : ''
    };
  }

  private preflight(
    scenes: RendererScene[],
    rows: AssetRow[],
    preview = false,
    avatarAssignments: { A: string; B: string } = { A: '', B: '' }
  ) {
    if (!scenes.length) throw Object.assign(new Error('Project has no scenes to render.'), { statusCode: 409, code: 'RENDER_TIMELINE_EMPTY' });
    for (const scene of scenes) {
      if (scene.kind === 'listener') {
        const team = scene.speakerTeam;
        const avatarId = team ? avatarAssignments[team] : '';
        const expression = scene.reaction || 'attentive';
        const reaction = rows.find((row) =>
          row.kind === 'listener_reaction' &&
          row.metadata.team === team &&
          row.metadata.avatarId === avatarId &&
          row.metadata.expression === expression
        );
        if (!preview && (!team || !avatarId || !reaction)) {
          throw Object.assign(new Error('Listener scene ' + scene.sceneId + ' is missing a rights-confirmed reaction clip for its assigned avatar and expression.'), {
            statusCode: 409,
            code: 'LISTENER_REACTION_MISSING'
          });
        }
      }
      if (scene.kind === 'speaker') {
        const turnId = scene.sourceTurnId;
        const audio = rows.find((row) => row.kind === 'voice_audio' && row.metadata.role === scene.speakerTeam && row.metadata.turnId === turnId);
        const video = rows.find((row) => row.kind === 'avatar_video' && row.metadata.role === scene.speakerTeam && row.metadata.turnId === turnId);
        if (!audio || !video) throw Object.assign(new Error('Speaker scene ' + scene.sceneId + ' is missing its own voice or avatar asset.'), { statusCode: 409, code: 'RENDER_ASSET_MISSING' });
        if (!preview && video.metadata.lipSyncStatus !== 'verified') {
          throw Object.assign(new Error('Speaker scene ' + scene.sceneId + ' has no verified lip-sync. Regenerate the avatar clip before final export.'), {
            statusCode: 409,
            code: 'LIP_SYNC_UNVERIFIED'
          });
        }
      }
      if (scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing') {
        const script = scene.kind as 'opening' | 'transition' | 'closing';
        const audio = rows.find((row) => row.kind === 'voice_audio' && row.metadata.role === 'moderator' && row.metadata.moderatorScript === script);
        if (!audio) throw Object.assign(new Error('Moderator voice-only script is missing for ' + script + '.'), { statusCode: 409, code: 'MODERATOR_AUDIO_MISSING' });
      }
    }
  }

  async processRender(jobId: string, ownerId: string, projectId: string) {
    const project = await this.loadProject(ownerId, projectId);
    const job = await this.pool.query<{ job_type: 'preview' | 'render' }>("SELECT job_type FROM render_jobs WHERE job_id=$1 AND owner_id=$2 AND project_id=$3", [jobId, ownerId, projectId]);
    const type = job.rows[0]?.job_type;
    if (!type) throw new Error('Render job not found.');
    const preview = type === 'preview';
    const scenes = normalizeScenes(project.scene_plan, project.scene_overrides, preview);
    const rows = await this.loadAssets(ownerId, projectId);
    const judging = await this.loadJudgeData(ownerId, project);
    const avatarAssignments = this.avatarAssignments(project.config);
    this.preflight(scenes, rows, preview, avatarAssignments);
    const durationInFrames = compositionDuration(scenes);
    assertRenderDurationWithinLimit(durationInFrames, appConfig.videoRenderMaxDurationSeconds);
    const renderInputHash = digest({
      rendererVersion: 'ada-remotion-segment-v1',
      segmentFrames: appConfig.videoRenderSegmentFrames,
      scenes,
      config: project.config,
      judging,
      assets: rows.map((asset) => ({ id: asset.asset_id, kind: asset.kind, sha256: asset.sha256 || null }))
    });
    const segmentPlan = buildRenderSegments(durationInFrames, appConfig.videoRenderSegmentFrames);
    const ownerPrefix = createHash('sha256').update(ownerId).digest('hex').slice(0, 24);
    for (const segment of segmentPlan.segments) {
      const suffix = String(segment.index).padStart(4, '0');
      const prefix = ownerPrefix + '/' + projectId + '/render-segments/' + jobId + '/segment-' + suffix;
      await this.pool.query(
        `INSERT INTO render_segments
          (job_id,project_id,owner_id,segment_index,start_frame,end_frame,input_hash,video_object_key,audio_object_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (job_id,segment_index) DO NOTHING`,
        [jobId, projectId, ownerId, segment.index, segment.startFrame, segment.endFrame, renderInputHash, prefix + '.ts', prefix + '.aac']
      );
    }
    const segmentRows = await this.pool.query<{
      segment_id: string; segment_index: number; start_frame: number; end_frame: number;
      input_hash: string; status: string; video_object_key: string; audio_object_key: string;
      video_sha256: string | null; audio_sha256: string | null;
    }>(
      'SELECT segment_id,segment_index,start_frame,end_frame,input_hash,status,video_object_key,audio_object_key,video_sha256,audio_sha256 FROM render_segments WHERE job_id=$1 AND owner_id=$2 ORDER BY segment_index',
      [jobId, ownerId]
    );
    if (segmentRows.rows.length !== segmentPlan.segments.length) {
      throw new Error('Render segment checkpoints do not match the current render plan.');
    }
    const resumeSegments: RenderSegmentCheckpoint[] = [];
    const cacheLeases: RenderAssetCacheLease[] = [];
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'ada-render-job-'));
    try {
      const acquireAsset = async (asset: AssetRow, extension: string) => {
        const lease = await this.assetCache.acquire(
          ownerId + ':' + (asset.sha256?.trim() || asset.object_key),
          extension,
          () => this.storage.getObject(asset.object_key),
          asset.sha256
        );
        cacheLeases.push(lease);
        return lease.path;
      };
      for (const row of segmentRows.rows) {
        const planned = segmentPlan.segments[row.segment_index];
        if (!planned || planned.startFrame !== row.start_frame || planned.endFrame !== row.end_frame || row.input_hash.trim() !== renderInputHash) {
          throw new Error('A persisted render segment checkpoint does not match the immutable render input.');
        }
        if (row.status !== 'completed') continue;
        const videoPath = path.join(temporary, 'resume-' + row.segment_index + '.ts');
        const audioPath = path.join(temporary, 'resume-' + row.segment_index + '.aac');
        try {
          const [videoBody, audioBody] = await Promise.all([
            this.storage.getObject(row.video_object_key),
            this.storage.getObject(row.audio_object_key)
          ]);
          const videoHash = createHash('sha256').update(videoBody).digest('hex');
          const audioHash = createHash('sha256').update(audioBody).digest('hex');
          if (videoHash !== row.video_sha256?.trim() || audioHash !== row.audio_sha256?.trim()) {
            throw new Error('A persisted render segment failed its SHA-256 integrity check.');
          }
          await Promise.all([writeFile(videoPath, videoBody), writeFile(audioPath, audioBody)]);
          resumeSegments.push({
            ...planned,
            videoSourcePath: videoPath,
            audioSourcePath: audioPath
          });
        } catch {
          await Promise.all([
            this.storage.deleteObject(row.video_object_key).catch(() => undefined),
            this.storage.deleteObject(row.audio_object_key).catch(() => undefined)
          ]);
          await this.pool.query(
            `UPDATE render_segments
             SET status='pending',video_sha256=NULL,audio_sha256=NULL,video_size_bytes=NULL,audio_size_bytes=NULL,
                 completed_at=NULL,error_code='SEGMENT_CHECKPOINT_INVALID',error_message='Stored segment was missing or failed integrity verification.',
                 updated_at=NOW()
             WHERE segment_id=$1 AND owner_id=$2`,
            [row.segment_id, ownerId]
          );
        }
      }
      const config = project.config as Record<string, unknown>;
      const music = (config.music || {}) as { enabled?: boolean; level?: number; duckingEnabled?: boolean; duckingDepth?: number; attackMs?: number; releaseMs?: number; fadeInMs?: number; fadeOutMs?: number };
      const audio = (config.audio || {}) as { voiceLevel?: number };
      const audioRows = rows.filter((row) => row.kind === 'voice_audio');
      const rendererAssets: Array<RendererAsset & { audioSourcePath: string; videoSourcePath?: string }> = [];
      for (let index = 0; index < audioRows.length; index += 1) {
        const audio = audioRows[index]!;
        const metadata = audio.metadata;
        const audioExtension = audio.content_type === 'audio/wav' ? '.wav' : '.mp3';
        const audioPath = await acquireAsset(audio, audioExtension);
        const role = metadata.role;
        if (role !== 'A' && role !== 'B' && role !== 'moderator') continue;
        const turnId = typeof metadata.turnId === 'string' ? metadata.turnId : null;
        const video = rows.find((row) => row.kind === 'avatar_video' && row.metadata.role === role && row.metadata.turnId === turnId);
        let videoPath: string | undefined;
        if (video) {
          videoPath = await acquireAsset(video, '.mp4');
        }
        const alignment = Array.isArray(metadata.alignment) ? metadata.alignment as RendererAsset['alignment'] : [];
        rendererAssets.push({
          role, turnId,
          moderatorScript: metadata.moderatorScript === 'opening' || metadata.moderatorScript === 'transition' || metadata.moderatorScript === 'closing' ? metadata.moderatorScript : null,
          audioSourcePath: audioPath, videoSourcePath: videoPath,
          audioPath: audioPath, videoPath,
          durationMs: Number(metadata.durationMs || 0), alignment,
          lipSyncStatus: video?.metadata.lipSyncStatus === 'verified' ? 'verified' : 'unverified'
        });
      }
      const listenerReactions: Array<{
        team: 'A' | 'B';
        avatarId: string;
        expression: ListenerReactionExpression;
        videoSourcePath: string;
        durationMs: number;
      }> = [];
      for (const reaction of rows.filter((row) => row.kind === 'listener_reaction')) {
        const team = reaction.metadata.team;
        const expression = reaction.metadata.expression;
        const avatarId = reaction.metadata.avatarId;
        if ((team !== 'A' && team !== 'B') ||
            (expression !== 'attentive' && expression !== 'thinking' && expression !== 'skeptical' && expression !== 'confident') ||
            typeof avatarId !== 'string' || !avatarId) continue;
        if (avatarAssignments[team] !== avatarId) continue;
        const videoSourcePath = await acquireAsset(reaction, '.mp4');
        listenerReactions.push({
          team,
          avatarId,
          expression,
          videoSourcePath,
          durationMs: Number(reaction.metadata.durationMs || 0)
        });
      }
      let musicBed: { audioSourcePath: string; durationMs: number } | null = null;
      const musicBedRow = music.enabled === false ? undefined : rows.find((row) => row.kind === 'music_bed');
      if (musicBedRow) {
        const licenseType = musicBedRow.metadata.licenseType;
        if ((musicBedRow.content_type !== 'audio/wav' && musicBedRow.content_type !== 'audio/mpeg') ||
            musicBedRow.metadata.rightsConfirmed !== true ||
            (licenseType !== 'owned' && licenseType !== 'licensed' && licenseType !== 'public-domain')) {
          throw Object.assign(new Error('The selected music bed is missing an approved audio format or rights attestation.'), {
            statusCode: 409,
            code: 'MUSIC_BED_RIGHTS_INVALID'
          });
        }
        const extension = musicBedRow.content_type === 'audio/wav' ? '.wav' : '.mp3';
        const audioSourcePath = await acquireAsset(musicBedRow, extension);
        musicBed = {
          audioSourcePath,
          durationMs: Number(musicBedRow.metadata.durationMs || 0)
        };
      }

      await this.pool.query("UPDATE render_jobs SET status='running',stage='composing',progress=5,started_at=COALESCE(started_at,NOW()),attempt_count=attempt_count+1,updated_at=NOW() WHERE job_id=$1 AND owner_id=$2", [jobId, ownerId]);
      await this.recordEvent(jobId, ownerId, 'render_started', 'info', 'Render worker started processing the immutable project snapshot.', {
        durationInFrames, segmentCount: segmentPlan.segments.length
      });
      const captions = (config.captions || {}) as { enabled?: boolean };
      const outputDirectory = path.join(temporary, 'output');
      const rendered = await renderToMp4({
        title: project.snapshot.topic,
        teamA: project.snapshot.teamA.name,
        teamB: project.snapshot.teamB.name,
        scenes, assets: rendererAssets, listenerReactions: listenerReactions.map((item) => ({
          team: item.team, avatarId: item.avatarId, expression: item.expression,
          videoSourcePath: item.videoSourcePath, durationMs: item.durationMs
        })), avatarAssignments,
        musicBed,
        audioMix: {
          musicEnabled: music.enabled !== false,
          musicLevel: Math.min(1, Math.max(0, Number(music.level ?? 16) / 100)),
          voiceLevel: Math.min(1.5, Math.max(0, Number(audio.voiceLevel ?? 100) / 100)),
          duckingEnabled: music.duckingEnabled !== false,
          duckingDepth: Math.min(0.95, Math.max(0, Number(music.duckingDepth ?? 75) / 100)),
          attackMs: Number(music.attackMs ?? 250),
          releaseMs: Number(music.releaseMs ?? 650),
          fadeInMs: Number(music.fadeInMs ?? 1200),
          fadeOutMs: Number(music.fadeOutMs ?? 1800)
        },
        captionsEnabled: captions.enabled !== false,
        musicLevel: Number(music.level ?? 16),
        preview,
        responseJudgeCards: judging.responseJudgeCards,
        finalVerdict: judging.finalVerdict,
        outputDirectory,
        segmentOptions: {
          framesPerSegment: appConfig.videoRenderSegmentFrames,
          concurrency: Math.max(1, Math.min(appConfig.videoRenderConcurrency, Math.floor(os.availableParallelism() / Math.max(1, appConfig.videoWorkerConcurrency)))),
          offthreadVideoThreads: Math.max(1, Math.min(appConfig.videoRenderOffthreadVideoThreads, os.availableParallelism())),
          offthreadVideoCacheSizeInBytes: appConfig.videoRenderOffthreadVideoCacheBytes,
          timeoutInMilliseconds: appConfig.videoRenderTimeoutMs,
          resumeSegments,
          onSegmentStarted: async (segment) => {
            await this.pool.query(
              `UPDATE render_segments
               SET status='rendering',attempt_count=attempt_count+1,error_code=NULL,error_message=NULL,
                   started_at=NOW(),expires_at=NOW()+INTERVAL '7 days',updated_at=NOW()
               WHERE job_id=$1 AND owner_id=$2 AND segment_index=$3`,
              [jobId, ownerId, segment.index]
            );
            await this.recordEvent(jobId, ownerId, 'segment_started', 'info', 'Render segment started.', {
              segmentIndex: segment.index, startFrame: segment.startFrame, endFrame: segment.endFrame
            });
          },
          onSegmentCompleted: async (segment, output: RenderSegmentOutput) => {
            const [videoBody, audioBody] = await Promise.all([
              readFile(output.videoPath),
              readFile(output.audioPath)
            ]);
            const videoHash = createHash('sha256').update(videoBody).digest('hex');
            const audioHash = createHash('sha256').update(audioBody).digest('hex');
            const checkpoint = segmentRows.rows[segment.index]!;
            await this.storage.putObject(checkpoint.video_object_key, videoBody, 'video/mp2t', { sha256: videoHash });
            await this.storage.putObject(checkpoint.audio_object_key, audioBody, 'audio/aac', { sha256: audioHash });
            await this.pool.query(
              `UPDATE render_segments
               SET status='completed',video_sha256=$4,audio_sha256=$5,video_size_bytes=$6,audio_size_bytes=$7,
                   error_code=NULL,error_message=NULL,completed_at=NOW(),expires_at=NOW()+INTERVAL '7 days',updated_at=NOW()
               WHERE job_id=$1 AND owner_id=$2 AND segment_index=$3`,
              [jobId, ownerId, segment.index, videoHash, audioHash, videoBody.length, audioBody.length]
            );
            await this.recordEvent(jobId, ownerId, 'segment_completed', 'info', 'Render segment checkpoint stored and verified.', {
              segmentIndex: segment.index, startFrame: segment.startFrame, endFrame: segment.endFrame,
              videoBytes: videoBody.length, audioBytes: audioBody.length, videoSha256: videoHash, audioSha256: audioHash
            });
          },
          onSegmentReused: async (segment) => {
            await this.pool.query(
              'UPDATE render_segments SET expires_at=NOW()+INTERVAL \'7 days\',updated_at=NOW() WHERE job_id=$1 AND owner_id=$2 AND segment_index=$3 AND status=\'completed\'',
              [jobId, ownerId, segment.index]
            );
            await this.recordEvent(jobId, ownerId, 'segment_reused', 'info', 'Verified render segment reused from a previous attempt.', {
              segmentIndex: segment.index, startFrame: segment.startFrame, endFrame: segment.endFrame
            });
          },
          onSegmentFailed: async (segment, error) => {
            await this.pool.query(
              `UPDATE render_segments
               SET status='failed',error_code='RENDER_SEGMENT_FAILED',error_message=$4,updated_at=NOW()
               WHERE job_id=$1 AND owner_id=$2 AND segment_index=$3`,
              [jobId, ownerId, segment.index, error.message.slice(0, 500)]
            );
            await this.recordEvent(jobId, ownerId, 'segment_failed', 'error', 'Render segment failed and is eligible for retry.', {
              segmentIndex: segment.index, startFrame: segment.startFrame, endFrame: segment.endFrame,
              error: error.message.slice(0, 500)
            });
          }
        }
      }, async (progress) => {
        const stage = progress >= 96 ? 'quality_check' : progress >= 84 ? 'assembling' : 'rendering_segments';
        await this.pool.query("UPDATE render_jobs SET stage=$3,progress=$2,updated_at=NOW() WHERE job_id=$1", [
          jobId, Math.min(99, progress), stage
        ]);
        if (stage === 'quality_check') {
          await this.pool.query("UPDATE video_projects SET status='quality_check',updated_at=NOW() WHERE project_id=$1 AND owner_id=$2", [
            projectId, ownerId
          ]);
        }
      });
      await this.recordEvent(jobId, ownerId, 'render_assembled', 'info', 'All render segments were assembled into the master video.', {
        durationInFrames: rendered.durationInFrames, sizeBytes: rendered.sizeBytes
      });
      await this.recordEvent(jobId, ownerId, 'quality_passed', 'info', 'Final MP4, audio, subtitle, and thumbnail checks passed.', {
        profile: rendered.qualityReport.profile, checkedAt: rendered.qualityReport.checkedAt,
        segmentCount: segmentPlan.segments.length
      });
      const outputs = [
        { path: rendered.mp4Path, kind: 'render_output', name: preview ? 'preview.mp4' : 'final.mp4', type: 'video/mp4' },
        { path: rendered.srtPath, kind: 'caption_file', name: 'captions.srt', type: 'application/x-subrip' },
        { path: rendered.thumbnailPath, kind: 'thumbnail', name: 'thumbnail.png', type: 'image/png' }
      ] as const;
      const resultAssets: Record<string, string> = {};
      for (const output of outputs) {
        const body = await readFile(output.path);
        const assetId = randomUUID();
        const key = createHash('sha256').update(ownerId).digest('hex').slice(0, 24) + '/' + projectId + '/' + assetId + '/' + output.name;
        await this.storage.putObject(key, body, output.type, { assetid: assetId, source: 'remotion-render' });
        const checksum = createHash('sha256').update(body).digest('hex');
        await this.pool.query("INSERT INTO media_assets (asset_id,project_id,owner_id,kind,status,object_key,original_filename,content_type,size_bytes,sha256,metadata) VALUES ($1,$2,$3,$4,'uploaded',$5,$6,$7,$8,$9,$10::jsonb)", [assetId, projectId, ownerId, output.kind, key, output.name, output.type, body.length, checksum, JSON.stringify({ renderJobId: jobId, preview, ...(output.kind === 'render_output' ? { qualityReport: rendered.qualityReport } : {}) })]);
        resultAssets[output.kind] = assetId;
      }
      const result = { ...resultAssets, durationInFrames: rendered.durationInFrames, sizeBytes: rendered.sizeBytes, qualityReport: rendered.qualityReport };
      await this.pool.query("UPDATE render_jobs SET status='completed',stage='completed',progress=100,result=$3::jsonb,completed_at=NOW(),updated_at=NOW() WHERE job_id=$1 AND owner_id=$2", [jobId, ownerId, JSON.stringify(result)]);
      await this.pool.query("UPDATE video_projects SET status='completed',preview_state=$2,updated_at=NOW() WHERE project_id=$1 AND owner_id=$3", [projectId, preview ? 'generated' : 'rendered', ownerId]);
      await this.recordEvent(jobId, ownerId, 'render_completed', 'info', 'Render completed and output assets were published.', {
        durationInFrames: rendered.durationInFrames, sizeBytes: rendered.sizeBytes, outputAssetCount: outputs.length
      });
      return result;
    } finally {
      await Promise.all(cacheLeases.map((lease) => lease.release().catch(() => undefined)));
      await rm(temporary, { recursive: true, force: true });
    }
  }

  async markFailure(jobId: string, error: Error) {
    const errorCode = error instanceof RenderQualityError ? error.code : 'RENDER_FAILED';
    const owner = await this.pool.query<{ owner_id: string }>('SELECT owner_id FROM render_jobs WHERE job_id=$1', [jobId]);
    if (owner.rows[0]) {
      await this.recordEvent(jobId, owner.rows[0].owner_id, 'render_failed', 'error', 'Render job exhausted its retry policy.', {
        errorCode, message: error.message.slice(0, 500)
      }).catch(() => undefined);
    }
    await this.pool.query("UPDATE render_jobs SET status='failed',stage='failed',error_code=$2,error_message=$3,updated_at=NOW() WHERE job_id=$1 AND job_type IN ('preview','render') AND status <> 'completed'", [jobId, errorCode, error.message.slice(0, 500)]);
    await this.pool.query("UPDATE video_projects SET status='needs_attention',updated_at=NOW() WHERE render_job_id=$1", [jobId]);
  }

  async recordStalledQueueJob(queueJobId: string) {
    const result = await this.pool.query<{ job_id: string; owner_id: string }>(
      "SELECT job_id,owner_id FROM render_jobs WHERE queue_job_id=$1 AND job_type IN ('preview','render')",
      [queueJobId]
    );
    const job = result.rows[0];
    if (!job) return;
    await this.recordEvent(job.job_id, job.owner_id, 'worker_stalled', 'warn', 'BullMQ marked the render job as stalled; a retry may resume from saved segments.', {
      queueJobId
    });
  }

  getCacheStats() {
    return this.assetCache.getStats();
  }

  private async getJob(ownerId: string, jobId: string) {
    const result = await this.pool.query("SELECT r.job_id AS \"jobId\",r.project_id AS \"projectId\",r.job_type AS type,r.status,r.stage,r.progress,r.attempt_count AS \"attemptCount\",r.error_code AS \"errorCode\",r.error_message AS \"errorMessage\",r.result,r.created_at AS \"createdAt\",r.started_at AS \"startedAt\",r.completed_at AS \"completedAt\",(SELECT COUNT(*) FROM render_segments s WHERE s.job_id=r.job_id) AS \"segmentCount\",(SELECT COUNT(*) FROM render_segments s WHERE s.job_id=r.job_id AND s.status='completed') AS \"completedSegments\" FROM render_jobs r WHERE r.job_id=$1 AND r.owner_id=$2", [jobId, ownerId]);
    if (!result.rows[0]) throw new Error('Render job was not found after creation.');
    return result.rows[0];
  }
}
