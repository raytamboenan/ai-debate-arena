import { randomUUID, createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { AppError } from './errors.js';
import { sha256Json } from './hash.js';
import { config } from './config.js';
import type { CreateProjectInput, PatchProjectInput, UploadUrlInput } from './schemas.js';
import type { CleanupJobPayload, VideoQueueJobPayload } from './queue.js';
import { PrivateObjectStorage } from './storage.js';

type ProjectRow = {
  project_id: string;
  owner_id: string;
  match_id: string;
  match_snapshot_hash: string;
  schema_version: number;
  status: string;
  config: Record<string, unknown>;
  scene_plan: unknown[];
  scene_overrides: Record<string, unknown>;
  preview_state: string;
  render_job_id: string | null;
  created_at: Date;
  updated_at: Date;
  topic: string;
  team_a: string;
  team_b: string;
  completed_turns: number;
};

type JobRow = {
  job_id: string;
  project_id: string | null;
  job_type: string;
  status: string;
  stage: string;
  progress: number;
  attempt_count: number;
  error_code: string | null;
  error_message: string | null;
  result?: Record<string, unknown> | null;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  segment_count?: number | string;
  completed_segments?: number | string;
};

function projectDto(row: ProjectRow) {
  return {
    projectId: row.project_id,
    matchId: row.match_id,
    matchSnapshotHash: row.match_snapshot_hash.trim(),
    schemaVersion: row.schema_version,
    status: row.status,
    matchSummary: {
      topic: row.topic,
      teamA: row.team_a,
      teamB: row.team_b,
      completedTurns: Number(row.completed_turns)
    },
    config: row.config,
    scenePlan: row.scene_plan,
    sceneOverrides: row.scene_overrides,
    previewState: row.preview_state,
    renderJobId: row.render_job_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function jobDto(row: JobRow) {
  return {
    jobId: row.job_id,
    projectId: row.project_id,
    type: row.job_type,
    status: row.status,
    stage: row.stage,
    progress: row.progress,
    attemptCount: row.attempt_count,
    error: row.error_code ? { code: row.error_code, message: row.error_message } : null,
    result: row.result || null,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    segments: row.segment_count === undefined ? null : {
      total: Number(row.segment_count),
      completed: Number(row.completed_segments || 0)
    }
  };
}

export class StudioService {
  constructor(
    private readonly pool: Pool,
    private readonly queue: Queue<VideoQueueJobPayload> | null,
    private readonly redis: Redis,
    private readonly storage: PrivateObjectStorage
  ) {}

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async checkDependencies() {
    const checks = {
      database: false,
      queue: false,
      storage: false
    };
    const results = await Promise.allSettled([
      this.pool.query('SELECT 1'),
      this.redis.ping(),
      this.storage.checkBucket()
    ]);
    checks.database = results[0].status === 'fulfilled';
    checks.queue = results[1].status === 'fulfilled';
    checks.storage = results[2].status === 'fulfilled';
    return {
      status: Object.values(checks).every(Boolean) ? 'ready' : 'degraded',
      checks
    };
  }

  async createProject(ownerId: string, input: CreateProjectInput, idempotencyKey: string) {
    const snapshotHash = sha256Json(input.matchSnapshot);
    const projectId = await this.transaction(async (client) => {
      await client.query(
        'INSERT INTO app_users (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
        [ownerId]
      );

      const inserted = await client.query<{ project_id: string }>(
        `INSERT INTO video_projects
          (owner_id, match_id, match_snapshot_hash, schema_version, idempotency_key, config, scene_plan, scene_overrides)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)
         ON CONFLICT (owner_id, idempotency_key) DO NOTHING
         RETURNING project_id`,
        [
          ownerId,
          input.matchSnapshot.id,
          snapshotHash,
          input.schemaVersion,
          idempotencyKey,
          JSON.stringify(input.config),
          JSON.stringify(input.scenePlan),
          JSON.stringify(input.sceneOverrides)
        ]
      );

      if (!inserted.rowCount) {
        const existing = await client.query<{ project_id: string; match_snapshot_hash: string }>(
          'SELECT project_id, match_snapshot_hash FROM video_projects WHERE owner_id = $1 AND idempotency_key = $2',
          [ownerId, idempotencyKey]
        );
        const row = existing.rows[0];
        if (!row) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'The idempotency key is already being processed.');
        if (row.match_snapshot_hash.trim() !== snapshotHash) {
          throw new AppError(409, 'IDEMPOTENCY_KEY_REUSED', 'Use a new idempotency key when creating a project from a different match snapshot.');
        }
        return row.project_id;
      }

      const insertedProject = inserted.rows[0];
      if (!insertedProject) throw new AppError(500, 'PROJECT_CREATE_FAILED', 'Project insert did not return an ID.');
      const createdId = insertedProject.project_id;
      await client.query(
        `INSERT INTO match_snapshots (project_id, owner_id, match_id, snapshot_hash, snapshot)
         VALUES ($1, $2, $3, $4, $5::jsonb)`,
        [createdId, ownerId, input.matchSnapshot.id, snapshotHash, JSON.stringify(input.matchSnapshot)]
      );
      return createdId;
    });

    return this.getProject(ownerId, projectId);
  }

  async getProject(ownerId: string, projectId: string) {
    const result = await this.pool.query<ProjectRow>(
      `SELECT p.project_id, p.owner_id, p.match_id, p.match_snapshot_hash, p.schema_version,
              p.status, p.config, p.scene_plan, p.scene_overrides, p.preview_state,
              p.render_job_id, p.created_at, p.updated_at,
              COALESCE(s.snapshot->>'topic', 'Untitled debate') AS topic,
              COALESCE(s.snapshot->'teamA'->>'name', 'Team A') AS team_a,
              COALESCE(s.snapshot->'teamB'->>'name', 'Team B') AS team_b,
              COALESCE((SELECT COUNT(*) FROM jsonb_array_elements(COALESCE(s.snapshot->'turns', '[]'::jsonb)) AS turns(turn)
                        WHERE length(trim(COALESCE(turn->>'response', ''))) > 0), 0)::int AS completed_turns
       FROM video_projects p
       LEFT JOIN match_snapshots s ON s.project_id = p.project_id
       WHERE p.project_id = $1 AND p.owner_id = $2`,
      [projectId, ownerId]
    );
    const row = result.rows[0];
    if (!row) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Video project not found.');
    return projectDto(row);
  }

  async patchProject(ownerId: string, projectId: string, input: PatchProjectInput) {
    const result = await this.pool.query(
      `UPDATE video_projects
       SET config = COALESCE($3::jsonb, config),
           scene_overrides = COALESCE($4::jsonb, scene_overrides),
           updated_at = NOW()
       WHERE project_id = $1 AND owner_id = $2 AND status = 'draft'
       RETURNING project_id`,
      [
        projectId,
        ownerId,
        input.config ? JSON.stringify(input.config) : null,
        input.sceneOverrides ? JSON.stringify(input.sceneOverrides) : null
      ]
    );
    if (!result.rowCount) {
      const exists = await this.pool.query(
        'SELECT project_id, status FROM video_projects WHERE project_id = $1 AND owner_id = $2',
        [projectId, ownerId]
      );
      if (!exists.rowCount) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Video project not found.');
      throw new AppError(409, 'PROJECT_NOT_EDITABLE', 'Only draft projects can be edited.');
    }
    return this.getProject(ownerId, projectId);
  }

  async deleteProject(ownerId: string, projectId: string) {
    const job = await this.transaction(async (client) => {
      const project = await client.query<{ project_id: string; status: string }>(
        'SELECT project_id, status FROM video_projects WHERE project_id = $1 AND owner_id = $2 FOR UPDATE',
        [projectId, ownerId]
      );
      if (!project.rowCount) throw new AppError(404, 'PROJECT_NOT_FOUND', 'Video project not found.');

      const existing = await client.query<JobRow>(
        `SELECT job_id, project_id, job_type, status, stage, progress, attempt_count,
                error_code, error_message, created_at, started_at, completed_at
         FROM render_jobs WHERE owner_id = $1 AND idempotency_key = $2`,
        [ownerId, 'delete-project:' + projectId]
      );
      if (existing.rowCount) {
        const existingJob = existing.rows[0];
        if (!existingJob) throw new AppError(500, 'DELETE_JOB_LOOKUP_FAILED', 'Existing cleanup job could not be loaded.');
        if (existingJob.status === 'failed' || existingJob.status === 'cancelled') {
          await client.query(
            "UPDATE video_projects SET status = 'deleting', updated_at = NOW() WHERE project_id = $1 AND owner_id = $2",
            [projectId, ownerId]
          );
          const retried = await client.query<JobRow>(
            `UPDATE render_jobs
             SET status = 'queued', stage = 'queued', progress = 0, attempt_count = 0,
                 error_code = NULL, error_message = NULL, completed_at = NULL, updated_at = NOW()
             WHERE job_id = $1
             RETURNING job_id, project_id, job_type, status, stage, progress, attempt_count,
                       error_code, error_message, created_at, started_at, completed_at`,
            [existingJob.job_id]
          );
          const retriedJob = retried.rows[0];
          if (!retriedJob) throw new AppError(500, 'DELETE_JOB_RETRY_FAILED', 'Cleanup job could not be reset for retry.');
          return retriedJob;
        }
        return existingJob;
      }

      await client.query(
        "UPDATE video_projects SET status = 'deleting', updated_at = NOW() WHERE project_id = $1 AND owner_id = $2",
        [projectId, ownerId]
      );
      const created = await client.query<JobRow>(
        `INSERT INTO render_jobs (project_id, owner_id, job_type, status, stage, idempotency_key)
         VALUES ($1, $2, 'asset_cleanup', 'queued', 'queued', $3)
         RETURNING job_id, project_id, job_type, status, stage, progress, attempt_count,
                   error_code, error_message, created_at, started_at, completed_at`,
        [projectId, ownerId, 'delete-project:' + projectId]
      );
      const createdJob = created.rows[0];
      if (!createdJob) throw new AppError(500, 'DELETE_JOB_CREATE_FAILED', 'Project cleanup job could not be created.');
      return createdJob;
    });

    if (!this.queue) throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Background queue is not configured.');
    const queueJobId = 'asset-cleanup-' + job.job_id;
    let queued = await this.queue.getJob(queueJobId);
    if (queued) {
      const queueState = await queued.getState();
      if (queueState === 'failed' || queueState === 'completed') {
        try {
          await queued.remove();
        } catch {
          throw new AppError(409, 'JOB_ALREADY_RUNNING', 'This job started while cancellation was being requested.');
        }
        queued = await this.queue.getJob(queueJobId);
      }
    }
    if (!queued && job.status !== 'completed') {
      try {
        await this.queue.add('delete-project-assets', {
          projectId,
          ownerId,
          renderJobId: job.job_id
        }, { jobId: queueJobId });
      } catch (error) {
        await this.pool.query(
          "UPDATE render_jobs SET status = 'failed', error_code = 'QUEUE_UNAVAILABLE', error_message = $2, updated_at = NOW() WHERE job_id = $1",
          [job.job_id, error instanceof Error ? error.message : 'Queue unavailable']
        );
        await this.pool.query(
          "UPDATE video_projects SET status = 'needs_attention', updated_at = NOW() WHERE project_id = $1 AND owner_id = $2",
          [projectId, ownerId]
        );
        throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Project deletion could not be queued. Please retry.');
      }
    }

    await this.pool.query(
      'UPDATE render_jobs SET queue_job_id = $2, updated_at = NOW() WHERE job_id = $1',
      [job.job_id, queueJobId]
    );
    const latest = await this.getJob(ownerId, job.job_id);
    return latest;
  }

  async createUploadUrl(ownerId: string, projectId: string, input: UploadUrlInput) {
    if (input.sizeBytes > config.maxUploadBytes) {
      throw new AppError(413, 'UPLOAD_TOO_LARGE', 'The file exceeds the configured upload size limit.');
    }
    const project = await this.pool.query<{ project_id: string; config: Record<string, unknown> }>(
      "SELECT project_id, config FROM video_projects WHERE project_id = $1 AND owner_id = $2 AND status = 'draft'",
      [projectId, ownerId]
    );
    const projectRow = project.rows[0];
    if (!projectRow) throw new AppError(404, 'DRAFT_PROJECT_NOT_FOUND', 'Editable video project not found.');
    if (input.kind === 'listener_reaction') {
      const metadata = input.metadata;
      if (!metadata || !('team' in metadata)) {
        throw new AppError(400, 'LISTENER_REACTION_METADATA_REQUIRED', 'Listener reaction metadata and rights confirmation are required.');
      }
      const assignments = projectRow.config.avatarAssignments;
      const assignedAvatar = assignments && typeof assignments === 'object' && !Array.isArray(assignments)
        ? (assignments as Record<string, unknown>)[metadata.team]
        : null;
      if (assignedAvatar !== metadata.avatarId) {
        throw new AppError(409, 'LISTENER_AVATAR_ASSIGNMENT_MISMATCH', 'Upload a reaction clip for the avatar currently assigned to this team.');
      }
    }
    if (input.kind === 'music_bed' && (!input.metadata || !('licenseType' in input.metadata))) {
      throw new AppError(400, 'MUSIC_BED_RIGHTS_REQUIRED', 'Music bed uploads require a license type and rights confirmation.');
    }

    const assetId = randomUUID();
    const safeFilename = input.filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'asset';
    const ownerPrefix = createHash('sha256').update(ownerId).digest('hex').slice(0, 24);
    const objectKey = ownerPrefix + '/' + projectId + '/' + assetId + '/' + safeFilename;

    await this.pool.query(
      `INSERT INTO media_assets
        (asset_id, project_id, owner_id, kind, status, object_key, original_filename, content_type, size_bytes, sha256, metadata)
       VALUES ($1, $2, $3, $4, 'pending_upload', $5, $6, $7, $8, $9, $10::jsonb)`,
      [assetId, projectId, ownerId, input.kind, objectKey, safeFilename, input.contentType, input.sizeBytes, input.sha256 || null, JSON.stringify(input.metadata || {})]
    );

    try {
      const signed = await this.storage.createUploadUrl(objectKey, input.contentType, input.sha256);
      return {
        assetId,
        method: 'PUT',
        uploadUrl: signed.url,
        headers: signed.headers,
        expiresIn: signed.expiresIn,
        maxUploadBytes: config.maxUploadBytes
      };
    } catch (error) {
      await this.pool.query(
        "UPDATE media_assets SET status = 'failed', updated_at = NOW() WHERE asset_id = $1 AND owner_id = $2",
        [assetId, ownerId]
      );
      throw new AppError(503, 'STORAGE_UNAVAILABLE', 'A private upload URL could not be created.');
    }
  }

  async completeUpload(ownerId: string, projectId: string, assetId: string) {
    const result = await this.pool.query<{
      object_key: string;
      size_bytes: string;
      content_type: string;
      sha256: string | null;
      status: string;
    }>(
      `SELECT object_key, size_bytes, content_type, sha256, status
       FROM media_assets WHERE asset_id = $1 AND project_id = $2 AND owner_id = $3`,
      [assetId, projectId, ownerId]
    );
    const asset = result.rows[0];
    if (!asset) throw new AppError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    if (asset.status === 'uploaded') return { assetId, status: 'uploaded' };
    if (asset.status !== 'pending_upload') throw new AppError(409, 'ASSET_NOT_PENDING', 'Asset is not awaiting upload.');

    let head;
    try {
      head = await this.storage.headObject(asset.object_key);
    } catch {
      throw new AppError(409, 'UPLOAD_NOT_FOUND', 'The uploaded object could not be verified.');
    }

    if (Number(head.ContentLength || 0) !== Number(asset.size_bytes) || head.ContentType !== asset.content_type) {
      await this.pool.query(
        "UPDATE media_assets SET status = 'failed', updated_at = NOW() WHERE asset_id = $1 AND owner_id = $2",
        [assetId, ownerId]
      );
      throw new AppError(422, 'UPLOAD_METADATA_MISMATCH', 'Uploaded file size or content type does not match the upload request.');
    }
    const expectedChecksum = asset.sha256 ? Buffer.from(asset.sha256, 'hex').toString('base64') : null;
    if (asset.sha256 && (head.Metadata?.sha256 !== asset.sha256 || head.ChecksumSHA256 !== expectedChecksum)) {
      await this.pool.query(
        "UPDATE media_assets SET status = 'failed', updated_at = NOW() WHERE asset_id = $1 AND owner_id = $2",
        [assetId, ownerId]
      );
      throw new AppError(422, 'UPLOAD_HASH_MISMATCH', 'Uploaded file hash does not match the declared SHA-256.');
    }

    await this.pool.query(
      "UPDATE media_assets SET status = 'uploaded', updated_at = NOW() WHERE asset_id = $1 AND owner_id = $2",
      [assetId, ownerId]
    );
    return { assetId, status: 'uploaded' };
  }

  async createDownloadUrl(ownerId: string, projectId: string, assetId: string) {
    const result = await this.pool.query<{
      object_key: string;
      original_filename: string;
      status: string;
    }>(
      `SELECT object_key, original_filename, status FROM media_assets
       WHERE asset_id = $1 AND project_id = $2 AND owner_id = $3`,
      [assetId, projectId, ownerId]
    );
    const asset = result.rows[0];
    if (!asset) throw new AppError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    if (asset.status !== 'uploaded') throw new AppError(409, 'ASSET_NOT_READY', 'Asset is not available for download.');
    const url = await this.storage.createDownloadUrl(asset.object_key, asset.original_filename);
    return { assetId, downloadUrl: url, expiresIn: config.signedUrlTtlSeconds };
  }

  async requestRender(ownerId: string, projectId: string, type: 'preview' | 'render') {
    await this.getProject(ownerId, projectId);
    throw new AppError(
      409,
      'RENDER_ENGINE_NOT_CONFIGURED',
      'The render engine is not part of Phase 2. No render job was created or charged.'
    );
  }

  async getJob(ownerId: string, jobId: string) {
    const result = await this.pool.query<JobRow>(
      `SELECT r.job_id, r.project_id, r.job_type, r.status, r.stage, r.progress, r.attempt_count,
              r.error_code, r.error_message, r.result, r.created_at, r.started_at, r.completed_at,
              (SELECT COUNT(*) FROM render_segments s WHERE s.job_id = r.job_id) AS segment_count,
              (SELECT COUNT(*) FROM render_segments s WHERE s.job_id = r.job_id AND s.status = 'completed') AS completed_segments
       FROM render_jobs r WHERE r.job_id = $1 AND r.owner_id = $2`,
      [jobId, ownerId]
    );
    const row = result.rows[0];
    if (!row) throw new AppError(404, 'JOB_NOT_FOUND', 'Job not found.');
    return jobDto(row);
  }

  async getJobEvents(ownerId: string, jobId: string) {
    const job = await this.pool.query(
      'SELECT job_id FROM render_jobs WHERE job_id = $1 AND owner_id = $2',
      [jobId, ownerId]
    );
    if (!job.rowCount) throw new AppError(404, 'JOB_NOT_FOUND', 'Job not found.');
    const result = await this.pool.query(
      `SELECT event_id AS "eventId",event_type AS type,severity,message,details,created_at AS "createdAt"
       FROM render_job_events
       WHERE job_id=$1 AND owner_id=$2
       ORDER BY created_at ASC,event_id ASC
       LIMIT 200`,
      [jobId, ownerId]
    );
    return { events: result.rows };
  }

  async pruneRenderRetention() {
    const expired = await this.pool.query<{
      segment_id: string; video_object_key: string; audio_object_key: string;
    }>(
      `SELECT segment_id,video_object_key,audio_object_key
       FROM render_segments WHERE expires_at <= NOW()
       ORDER BY expires_at,segment_id LIMIT 500`
    );
    let deletedSegments = 0;
    for (const segment of expired.rows) {
      await this.storage.deleteObject(segment.video_object_key);
      await this.storage.deleteObject(segment.audio_object_key);
      const removed = await this.pool.query(
        'DELETE FROM render_segments WHERE segment_id=$1 AND expires_at <= NOW()',
        [segment.segment_id]
      );
      deletedSegments += removed.rowCount || 0;
    }
    const events = await this.pool.query(
      `DELETE FROM render_job_events
       WHERE created_at < NOW() - INTERVAL '90 days'`
    );
    return {
      deletedSegments,
      prunedEvents: events.rowCount || 0,
      checkedAt: new Date().toISOString()
    };
  }

  async getOperationalMetrics() {
    const [queueCounts, renderJobs, segments, staleJobs, recentEvents, expiredSegments, cacheRaw] = await Promise.all([
      this.queue
        ? this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed', 'paused')
        : Promise.resolve(null),
      this.pool.query(
        `SELECT status,stage,COUNT(*)::int AS count
         FROM render_jobs WHERE job_type IN ('preview','render')
         GROUP BY status,stage ORDER BY status,stage`
      ),
      this.pool.query(
        `SELECT status,COUNT(*)::int AS count,
                COALESCE(SUM(COALESCE(video_size_bytes,0)+COALESCE(audio_size_bytes,0)),0)::text AS stored_bytes
         FROM render_segments GROUP BY status ORDER BY status`
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS count FROM render_jobs
         WHERE job_type IN ('preview','render') AND status='running'
           AND updated_at < NOW() - INTERVAL '15 minutes'`
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS count FROM render_job_events
         WHERE created_at >= NOW() - INTERVAL '24 hours'`
      ),
      this.pool.query(
        'SELECT COUNT(*)::int AS count FROM render_segments WHERE expires_at <= NOW()'
      ),
      this.redis.get('ada:video-studio:render-cache-stats').catch(() => null)
    ]);
    let renderAssetCache: unknown = null;
    if (cacheRaw) {
      try { renderAssetCache = JSON.parse(cacheRaw); } catch { renderAssetCache = null; }
    }
    return {
      service: 'ada-video-studio',
      sampledAt: new Date().toISOString(),
      queue: queueCounts,
      renderJobs: renderJobs.rows,
      renderSegments: segments.rows,
      staleRunningRenderJobs: Number(staleJobs.rows[0]?.count || 0),
      eventsLast24Hours: Number(recentEvents.rows[0]?.count || 0),
      expiredSegmentCheckpoints: Number(expiredSegments.rows[0]?.count || 0),
      renderAssetCache
    };
  }

  async cancelJob(ownerId: string, jobId: string) {
    const result = await this.pool.query<{
      job_id: string;
      status: string;
      queue_job_id: string | null;
      job_type: string;
    }>(
      'SELECT job_id, status, queue_job_id, job_type FROM render_jobs WHERE job_id = $1 AND owner_id = $2',
      [jobId, ownerId]
    );
    const job = result.rows[0];
    if (!job) throw new AppError(404, 'JOB_NOT_FOUND', 'Job not found.');
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return this.getJob(ownerId, jobId);
    }
    if (job.status === 'running') {
      throw new AppError(409, 'JOB_ALREADY_RUNNING', 'This maintenance job is already running and cannot be cancelled safely.');
    }
    if (job.job_type !== 'asset_cleanup') {
      throw new AppError(409, 'JOB_CANNOT_BE_CANCELLED', 'This job type does not support cancellation yet.');
    }

    if (!this.queue) throw new AppError(503, 'QUEUE_UNAVAILABLE', 'Background queue is not configured.');
    if (job.queue_job_id) {
      const queued = await this.queue.getJob(job.queue_job_id);
      if (queued) {
        const state = await queued.getState();
        if (state === 'active') throw new AppError(409, 'JOB_ALREADY_RUNNING', 'This job is already running.');
        await queued.remove().catch(() => undefined);
      }
    }
    const cancelled = await this.pool.query(
      "UPDATE render_jobs SET status = 'cancelled', stage = 'cancelled', updated_at = NOW() WHERE job_id = $1 AND owner_id = $2 AND status = 'queued'",
      [jobId, ownerId]
    );
    if (!cancelled.rowCount) throw new AppError(409, 'JOB_STATE_CHANGED', 'The job state changed before cancellation completed.');
    await this.pool.query(
      "UPDATE video_projects SET status = 'draft', updated_at = NOW() WHERE project_id = (SELECT project_id FROM render_jobs WHERE job_id = $1) AND owner_id = $2 AND status = 'deleting'",
      [jobId, ownerId]
    );
    return this.getJob(ownerId, jobId);
  }

  async processProjectCleanup(payload: CleanupJobPayload) {
    await this.pool.query(
      "UPDATE render_jobs SET status = 'running', stage = 'deleting_assets', started_at = COALESCE(started_at, NOW()), attempt_count = attempt_count + 1, updated_at = NOW() WHERE job_id = $1 AND owner_id = $2",
      [payload.renderJobId, payload.ownerId]
    );

    const assets = await this.pool.query<{ asset_id: string; object_key: string }>(
      'SELECT asset_id, object_key FROM media_assets WHERE project_id = $1 AND owner_id = $2',
      [payload.projectId, payload.ownerId]
    );
    const segments = await this.pool.query<{ video_object_key: string; audio_object_key: string }>(
      'SELECT video_object_key, audio_object_key FROM render_segments WHERE project_id = $1 AND owner_id = $2',
      [payload.projectId, payload.ownerId]
    );

    for (let index = 0; index < assets.rows.length; index += 1) {
      const asset = assets.rows[index];
      if (!asset) continue;
      await this.storage.deleteObject(asset.object_key);
      const progress = Math.round(((index + 1) / Math.max(assets.rows.length, 1)) * 90);
      await this.pool.query(
        "UPDATE render_jobs SET progress = $2, stage = 'deleting_assets', updated_at = NOW() WHERE job_id = $1",
        [payload.renderJobId, progress]
      );
    }

    for (const segment of segments.rows) {
      await this.storage.deleteObject(segment.video_object_key);
      await this.storage.deleteObject(segment.audio_object_key);
    }

    await this.transaction(async (client) => {
      await client.query(
        'DELETE FROM video_projects WHERE project_id = $1 AND owner_id = $2',
        [payload.projectId, payload.ownerId]
      );
      await client.query(
        "UPDATE render_jobs SET project_id = NULL, status = 'completed', stage = 'completed', progress = 100, completed_at = NOW(), updated_at = NOW() WHERE job_id = $1 AND owner_id = $2",
        [payload.renderJobId, payload.ownerId]
      );
    });
  }

  async markCleanupFailure(jobId: string, error: Error, attemptsMade: number, attempts: number) {
    const retrying = attemptsMade < attempts;
    await this.pool.query(
      `UPDATE render_jobs
       SET status = $2, stage = $3, error_code = 'ASSET_CLEANUP_FAILED',
           error_message = $4, updated_at = NOW()
       WHERE job_id = $1`,
      [jobId, retrying ? 'queued' : 'failed', retrying ? 'retrying' : 'failed', error.message.slice(0, 1000)]
    );
    if (!retrying) {
      await this.pool.query(
        "UPDATE video_projects SET status = 'needs_attention', updated_at = NOW() WHERE project_id = (SELECT project_id FROM render_jobs WHERE job_id = $1)",
        [jobId]
      );
    }
  }
}
