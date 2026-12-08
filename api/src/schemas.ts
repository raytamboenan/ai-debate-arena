import { z } from 'zod';

const teamSchema = z.object({
  name: z.string().trim().min(1).max(160)
}).passthrough();

const turnSchema = z.object({
  id: z.string().min(1).max(160).optional(),
  round: z.number().int().min(0).max(1000),
  stage: z.string().min(1).max(160),
  team: z.enum(['A', 'B']),
  response: z.string().max(100000),
  responseVersion: z.number().int().min(0).optional()
}).passthrough();

export const matchSnapshotSchema = z.object({
  id: z.string().min(1).max(160),
  topic: z.string().trim().min(1).max(2000),
  teamA: teamSchema,
  teamB: teamSchema,
  turns: z.array(turnSchema).max(500),
  judges: z.array(z.unknown()).max(20).default([]),
  status: z.string().max(80).optional(),
  createdAt: z.string().optional(),
  updatedAt: z.string().optional()
}).passthrough();

const sceneSchema = z.object({
  sceneId: z.string().min(1).max(160),
  kind: z.string().min(1).max(80),
  title: z.string().max(300).default(''),
  shotId: z.string().min(1).max(100),
  speakerTeam: z.enum(['A', 'B']).nullable().optional(),
  sourceTurnId: z.string().max(160).nullable().optional(),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  durationMs: z.number().int().min(0),
  transition: z.string().max(80).default('cut'),
  availability: z.string().max(80).optional()
}).passthrough();

export const createProjectSchema = z.object({
  schemaVersion: z.number().int().min(1).max(100),
  matchSnapshot: matchSnapshotSchema,
  matchSnapshotHash: z.string().max(160).optional(),
  config: z.record(z.unknown()).default({}),
  scenePlan: z.array(sceneSchema).max(1000).default([]),
  sceneOverrides: z.record(z.unknown()).default({})
}).strict();

export const patchProjectSchema = z.object({
  config: z.record(z.unknown()).optional(),
  sceneOverrides: z.record(z.unknown()).optional()
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: 'At least one project field must be provided'
});

export const listenerReactionExpressionSchema = z.enum(['attentive', 'thinking', 'skeptical', 'confident']);

export const listenerReactionMetadataSchema = z.object({
  team: z.enum(['A', 'B']),
  avatarId: z.string().trim().min(1).max(100),
  expression: listenerReactionExpressionSchema,
  rightsConfirmed: z.literal(true)
}).strict();

export const musicBedMetadataSchema = z.object({
  rightsConfirmed: z.literal(true),
  licenseType: z.enum(['owned', 'licensed', 'public-domain']),
  attribution: z.string().trim().max(500).optional()
}).strict();

export const uploadUrlSchema = z.object({
  kind: z.enum(['avatar_video', 'voice_audio', 'listener_reaction', 'music_bed', 'caption_file', 'thumbnail', 'render_output', 'other']),
  filename: z.string().trim().min(1).max(240),
  contentType: z.enum([
    'video/mp4', 'audio/mpeg', 'audio/wav', 'audio/mp4',
    'image/png', 'image/jpeg', 'image/webp',
    'text/vtt', 'application/x-subrip', 'application/json'
  ]),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  metadata: z.union([listenerReactionMetadataSchema, musicBedMetadataSchema]).optional()
}).strict().superRefine((value, context) => {
  if (value.kind === 'listener_reaction') {
    if (value.contentType !== 'video/mp4') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['contentType'], message: 'Listener reaction assets must be MP4 video.' });
    }
    if (!value.metadata || !('team' in value.metadata)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['metadata'], message: 'Listener reaction metadata and rights confirmation are required.' });
    }
  } else if (value.kind === 'music_bed') {
    if (value.contentType !== 'audio/mpeg' && value.contentType !== 'audio/wav') {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['contentType'], message: 'Music beds must be MP3 or WAV audio.' });
    }
    if (!value.metadata || !('licenseType' in value.metadata)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['metadata'], message: 'Music license metadata and rights confirmation are required.' });
    }
  } else if (value.metadata) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['metadata'], message: 'Asset metadata is only valid for listener reaction or music bed uploads.' });
  }
});

export const matchTurnParamsSchema = z.object({
  matchId: z.string().trim().min(1).max(160),
  turnId: z.string().trim().min(1).max(160)
});

export const requestEvaluationSchema = z.object({
  matchSnapshot: matchSnapshotSchema
}).strict();

const responseJudgeScoresSchema = z.object({
  logic: z.number().int().min(0).max(20),
  evidence: z.number().int().min(0).max(20),
  rebuttal: z.number().int().min(0).max(20),
  depth: z.number().int().min(0).max(20),
  clarity: z.number().int().min(0).max(20)
}).strict();

export const manualEvaluationSchema = z.object({
  scores: responseJudgeScoresSchema,
  rationale: z.string().trim().min(8).max(3000)
}).strict();

export const evaluationBatchParamsSchema = z.object({
  batchId: z.string().uuid()
});

export const evaluationJudgeParamsSchema = z.object({
  batchId: z.string().uuid(),
  judgeId: z.string().regex(/^[a-zA-Z0-9._-]{1,80}$/)
});

export const evaluationQuerySchema = z.object({
  responseHash: z.string().regex(/^[a-f0-9]{64}$/i).optional()
});

const mediaGenerationBaseSchema = z.object({
  role: z.enum(['A', 'B', 'moderator']),
  turnId: z.string().trim().min(1).max(160).optional(),
  moderatorScript: z.enum(['opening', 'transition', 'closing']).optional(),
  speakingRate: z.number().min(0.7).max(1.3).default(1)
}).strict();

function validateMediaGeneration(value: { role: 'A' | 'B' | 'moderator'; turnId?: string; moderatorScript?: 'opening' | 'transition' | 'closing' }, context: z.RefinementCtx) {
  if ((value.role === 'moderator' && (!value.moderatorScript || value.turnId)) ||
      (value.role !== 'moderator' && (!value.turnId || value.moderatorScript))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Team generation requires turnId; moderator generation requires a moderatorScript.' });
  }
}

export const mediaGenerationSchema = mediaGenerationBaseSchema.superRefine(validateMediaGeneration);

export const confirmMediaGenerationSchema = mediaGenerationBaseSchema.extend({
  confirmedEstimatedCostUsd: z.number().nonnegative().max(100000)
}).strict().superRefine(validateMediaGeneration);

export const voicePreviewSchema = z.object({
  voiceId: z.string().trim().min(1).max(100)
}).strict();

export const projectIdParamsSchema = z.object({
  projectId: z.string().uuid()
});

export const assetParamsSchema = z.object({
  projectId: z.string().uuid(),
  assetId: z.string().uuid()
});

export const jobIdParamsSchema = z.object({
  jobId: z.string().uuid()
});

export const createAIDebateSchema = z.object({
  topic: z.string().trim().min(8).max(500),
  context: z.string().trim().max(3000).default(''),
  language: z.enum(['id', 'en']).default('id'),
  teamASide: z.enum(['PRO', 'CONTRA']).default('PRO')
}).strict();

export const aiDebateIdParamsSchema = z.object({
  matchId: z.string().uuid()
});

export const aiDebateListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

export type CreateAIDebateInput = z.infer<typeof createAIDebateSchema>;

export type MatchSnapshotInput = z.infer<typeof matchSnapshotSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type PatchProjectInput = z.infer<typeof patchProjectSchema>;
export type UploadUrlInput = z.infer<typeof uploadUrlSchema>;
export type ManualEvaluationInput = z.infer<typeof manualEvaluationSchema>;
export type MediaGenerationInput = z.infer<typeof mediaGenerationSchema>;
export type ConfirmMediaGenerationInput = z.infer<typeof confirmMediaGenerationSchema>;
