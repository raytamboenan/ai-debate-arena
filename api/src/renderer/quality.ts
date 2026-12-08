import { readFile, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import type { ListenerReactionAsset, ListenerReactionExpression } from './types.js';

export type RenderQualityErrorCode =
  | 'RENDER_QUALITY_TOOL_UNAVAILABLE'
  | 'RENDER_QUALITY_TOOL_FAILED'
  | 'RENDER_OUTPUT_INVALID';

export class RenderQualityError extends Error {
  readonly code: RenderQualityErrorCode;

  constructor(code: RenderQualityErrorCode, message: string) {
    super(message);
    this.name = 'RenderQualityError';
    this.code = code;
  }
}

export type QualityCommandResult = { stdout: string; stderr: string };
export type QualityCommandRunner = (command: string, args: string[]) => Promise<QualityCommandResult>;

const MAX_COMMAND_OUTPUT = 8 * 1024 * 1024;
const MASTER_WIDTH = 1920;
const MASTER_HEIGHT = 1080;
const MASTER_FPS = 30;

const runCommand: QualityCommandRunner = (command, args) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 15 * 60 * 1000 });
  let stdout = '';
  let stderr = '';
  let outputExceeded = false;

  const collect = (current: string, chunk: Buffer | string, stream: 'stdout' | 'stderr') => {
    const next = current + chunk.toString();
    if (next.length > MAX_COMMAND_OUTPUT) {
      outputExceeded = true;
      child.kill('SIGKILL');
      return current;
    }
    if (stream === 'stdout') stdout = next;
    else stderr = next;
    return next;
  };

  child.stdout.on('data', (chunk: Buffer) => collect(stdout, chunk, 'stdout'));
  child.stderr.on('data', (chunk: Buffer) => collect(stderr, chunk, 'stderr'));
  child.once('error', (error: NodeJS.ErrnoException) => {
    reject(new RenderQualityError(
      error.code === 'ENOENT' ? 'RENDER_QUALITY_TOOL_UNAVAILABLE' : 'RENDER_QUALITY_TOOL_FAILED',
      error.code === 'ENOENT'
        ? 'FFmpeg quality tools are unavailable. Install ffmpeg and ffprobe in the render worker image.'
        : 'Unable to start the media quality inspection process.'
    ));
  });
  child.once('close', (code, signal) => {
    if (outputExceeded) {
      reject(new RenderQualityError('RENDER_QUALITY_TOOL_FAILED', 'Media quality inspection exceeded its output limit.'));
      return;
    }
    if (code !== 0) {
      reject(new RenderQualityError(
        'RENDER_QUALITY_TOOL_FAILED',
        'Media quality inspection failed' + (signal ? ' (' + signal + ')' : ' with exit code ' + code) +
          (stderr.trim() ? ': ' + stderr.trim().slice(-1200) : '.')
      ));
      return;
    }
    resolve({ stdout, stderr });
  });
});

export type VideoProbeReport = {
  container: 'mp4';
  durationSeconds: number;
  sizeBytes: number;
  video: {
    codec: 'h264';
    width: number;
    height: number;
    fps: number;
    pixelFormat: 'yuv420p';
  };
  audio: {
    codec: 'aac';
    sampleRate: number;
    channels: number;
    meanVolumeDb: number;
    maxVolumeDb: number;
  };
  decodePassed: true;
};

export type ThumbnailQualityReport = {
  format: 'png';
  width: number;
  height: number;
  sizeBytes: number;
};

export type CaptionQualityReport = {
  format: 'srt';
  cueCount: number;
};

export type RenderQualityReport = {
  status: 'passed';
  profile: 'ada-master-1080p30';
  checkedAt: string;
  video: VideoProbeReport;
  thumbnail: ThumbnailQualityReport;
  captions: CaptionQualityReport;
};

type ProbeStream = {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  pix_fmt?: string;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
};

type ProbeDocument = {
  streams?: ProbeStream[];
  format?: {
    format_name?: string;
    duration?: string | number;
    size?: string | number;
  };
};

function fail(message: string): never {
  throw new RenderQualityError('RENDER_OUTPUT_INVALID', message);
}

function parseFrameRate(value: string | undefined): number {
  if (!value) return Number.NaN;
  const parts = value.split('/');
  if (parts.length !== 2) return Number.NaN;
  const numerator = Number(parts[0]);
  const denominator = Number(parts[1]);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return Number.NaN;
  return numerator / denominator;
}

function parseDecibels(output: string, metric: 'mean_volume' | 'max_volume'): number {
  const match = output.match(new RegExp(metric + ':\\s*(-?\\d+(?:\\.\\d+)?|-inf)\\s*dB', 'i'));
  if (!match?.[1]) fail('The rendered audio track did not return a valid ' + metric.replace('_', ' ') + ' measurement.');
  return match[1].toLowerCase() === '-inf' ? Number.NEGATIVE_INFINITY : Number(match[1]);
}

export function inspectProbeDocument(
  raw: string,
  expectedDurationInFrames?: number,
  fps = MASTER_FPS
): Omit<VideoProbeReport, 'sizeBytes' | 'audio' | 'decodePassed'> & {
  audioStream: ProbeStream;
  videoStream: ProbeStream;
  audioDurationSeconds: number;
} {
  let probe: ProbeDocument;
  try {
    probe = JSON.parse(raw) as ProbeDocument;
  } catch {
    return fail('FFprobe returned invalid metadata for the rendered MP4.');
  }

  const formatName = probe.format?.format_name || '';
  if (!formatName.split(',').includes('mp4')) fail('The rendered video is not an MP4 container.');

  const durationSeconds = Number(probe.format?.duration);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) fail('The rendered MP4 has no valid duration.');

  const streams = Array.isArray(probe.streams) ? probe.streams : [];
  const videoStream = streams.find((stream) => stream.codec_type === 'video');
  const audioStream = streams.find((stream) => stream.codec_type === 'audio');
  if (!videoStream) fail('The rendered MP4 is missing its video stream.');
  if (!audioStream) fail('The rendered MP4 is missing its audio stream.');

  if (videoStream.codec_name !== 'h264') fail('The master video must use H.264 encoding.');
  if (videoStream.width !== MASTER_WIDTH || videoStream.height !== MASTER_HEIGHT) {
    fail('The master video must be exactly 1920×1080 (16:9).');
  }
  if (videoStream.pix_fmt !== 'yuv420p') fail('The master video must use the yuv420p pixel format.');

  const actualFps = parseFrameRate(videoStream.avg_frame_rate || videoStream.r_frame_rate);
  if (!Number.isFinite(actualFps) || Math.abs(actualFps - fps) > 0.01) {
    fail('The master video must render at ' + fps + ' frames per second.');
  }

  if (audioStream.codec_name !== 'aac') fail('The master audio must use AAC encoding.');
  const sampleRate = Number(audioStream.sample_rate);
  const channels = Number(audioStream.channels);
  if (!Number.isFinite(sampleRate) || sampleRate < 44100) fail('The master audio sample rate must be at least 44.1 kHz.');
  if (!Number.isInteger(channels) || channels < 1) fail('The master MP4 has an invalid audio channel layout.');

  const expectedDurationSeconds = expectedDurationInFrames === undefined
    ? undefined
    : expectedDurationInFrames / fps;
  const durationTolerance = Math.max(0.08, 2 / fps);
  if (expectedDurationSeconds !== undefined && Math.abs(durationSeconds - expectedDurationSeconds) > durationTolerance) {
    fail('The rendered MP4 duration does not match the scene timeline within two frames.');
  }

  const videoDurationSeconds = videoStream.duration === undefined ? durationSeconds : Number(videoStream.duration);
  const audioDurationSeconds = audioStream.duration === undefined ? durationSeconds : Number(audioStream.duration);
  if (!Number.isFinite(videoDurationSeconds) || videoDurationSeconds <= 0 ||
      !Number.isFinite(audioDurationSeconds) || audioDurationSeconds <= 0) {
    fail('The rendered audio/video stream durations could not be inspected.');
  }
  if (Math.abs(videoDurationSeconds - durationSeconds) > Math.max(0.25, 3 / fps) ||
      Math.abs(audioDurationSeconds - durationSeconds) > Math.max(0.25, 3 / fps)) {
    fail('The rendered audio and video durations are out of sync.');
  }

  return {
    container: 'mp4',
    durationSeconds,
    video: {
      codec: 'h264',
      width: videoStream.width!,
      height: videoStream.height!,
      fps: actualFps,
      pixelFormat: 'yuv420p'
    },
    audioStream,
    videoStream,
    audioDurationSeconds
  };
}

export async function validateRenderedFile(
  filePath: string,
  options: {
    expectedDurationInFrames?: number;
    fps?: number;
    commandRunner?: QualityCommandRunner;
  } = {}
): Promise<VideoProbeReport> {
  let info: Awaited<ReturnType<typeof stat>>;
  try { info = await stat(filePath); } catch { fail('Rendered MP4 output is missing.'); }
  if (!info.isFile() || info.size < 1024) fail('Rendered MP4 is empty or too small to be valid.');

  const command = options.commandRunner || runCommand;
  const fps = options.fps || MASTER_FPS;
  const probe = await command('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=format_name,duration,size:stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,r_frame_rate,sample_rate,channels,duration',
    '-of', 'json',
    filePath
  ]);
  const inspected = inspectProbeDocument(probe.stdout, options.expectedDurationInFrames, fps);

  await command('ffmpeg', [
    '-hide_banner', '-nostdin', '-v', 'error', '-xerror',
    '-i', filePath, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'
  ]);

  const loudness = await command('ffmpeg', [
    '-hide_banner', '-nostdin', '-nostats', '-i', filePath,
    '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'
  ]);
  const volumeOutput = loudness.stderr + '\n' + loudness.stdout;
  const meanVolumeDb = parseDecibels(volumeOutput, 'mean_volume');
  const maxVolumeDb = parseDecibels(volumeOutput, 'max_volume');
  if (!Number.isFinite(meanVolumeDb) || meanVolumeDb <= -60) fail('The rendered audio is silent or below the minimum audibility threshold.');
  if (!Number.isFinite(maxVolumeDb) || maxVolumeDb >= 0) fail('The rendered audio clips at or above 0 dBFS.');

  return {
    container: 'mp4',
    durationSeconds: inspected.durationSeconds,
    sizeBytes: info.size,
    video: inspected.video,
    audio: {
      codec: 'aac',
      sampleRate: Number(inspected.audioStream.sample_rate),
      channels: Number(inspected.audioStream.channels),
      meanVolumeDb,
      maxVolumeDb
    },
    decodePassed: true
  };
}

export async function validateThumbnailFile(
  filePath: string,
  expectedWidth = MASTER_WIDTH,
  expectedHeight = MASTER_HEIGHT
): Promise<ThumbnailQualityReport> {
  let info: Awaited<ReturnType<typeof stat>>;
  try { info = await stat(filePath); } catch { fail('The rendered thumbnail is missing.'); }
  if (!info.isFile() || info.size < 24) fail('The rendered thumbnail is missing or too small to be a valid PNG.');
  const header = await readFile(filePath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!header.subarray(0, 8).equals(signature) || header.toString('ascii', 12, 16) !== 'IHDR') {
    fail('The rendered thumbnail is not a valid PNG image.');
  }
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) {
    fail('The rendered thumbnail must match the 1920×1080 master frame.');
  }
  return { format: 'png', width, height, sizeBytes: info.size };
}

function parseSrtTimestamp(value: string): number | null {
  const match = value.match(/^(\d{2,}):(\d{2}):(\d{2}),(\d{3})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4]);
  if (minutes > 59 || seconds > 59) return null;
  return (((hours * 60 + minutes) * 60) + seconds) * 1000 + milliseconds;
}

export function inspectSrtContent(
  content: string,
  expectedDurationInFrames: number,
  options: { fps?: number; required?: boolean } = {}
): CaptionQualityReport {
  const fps = options.fps || MASTER_FPS;
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) {
    if (options.required) fail('Captions are enabled, but the generated SRT file contains no subtitle cues.');
    return { format: 'srt', cueCount: 0 };
  }

  const blocks = normalized.split(/\n{2,}/);
  const durationLimitMs = expectedDurationInFrames * 1000 / fps + 1000 / fps;
  let previousStartMs = -1;
  blocks.forEach((block, index) => {
    const lines = block.split('\n');
    if (lines.length < 3 || Number(lines[0]) !== index + 1 || !/^\d+$/.test(lines[0] || '')) {
      fail('The SRT subtitle sequence contains a malformed cue or non-sequential index.');
    }
    const timing = (lines[1] || '').split(' --> ');
    if (timing.length !== 2) fail('The SRT subtitle sequence contains an invalid timestamp range.');
    const startMs = parseSrtTimestamp(timing[0] || '');
    const endMs = parseSrtTimestamp(timing[1] || '');
    if (startMs === null || endMs === null || endMs <= startMs) fail('The SRT subtitle sequence contains invalid cue timing.');
    if (startMs < previousStartMs || endMs > durationLimitMs) {
      fail('The SRT subtitle sequence is out of order or extends beyond the rendered video.');
    }
    if (!lines.slice(2).join('\n').trim()) fail('The SRT subtitle sequence contains an empty caption.');
    previousStartMs = startMs;
  });
  return { format: 'srt', cueCount: blocks.length };
}

export async function validateSubtitleFile(
  filePath: string,
  expectedDurationInFrames: number,
  options: { fps?: number; required?: boolean } = {}
): Promise<CaptionQualityReport> {
  let info: Awaited<ReturnType<typeof stat>>;
  try { info = await stat(filePath); } catch { fail('The generated subtitle file is missing.'); }
  if (!info.isFile()) fail('The generated subtitle file is missing.');
  const content = await readFile(filePath, 'utf8');
  return inspectSrtContent(content, expectedDurationInFrames, options);
}

export async function validateRenderOutputs(input: {
  mp4Path: string;
  thumbnailPath: string;
  srtPath: string;
  expectedDurationInFrames: number;
  captionsRequired: boolean;
  commandRunner?: QualityCommandRunner;
}): Promise<RenderQualityReport> {
  const video = await validateRenderedFile(input.mp4Path, {
    expectedDurationInFrames: input.expectedDurationInFrames,
    commandRunner: input.commandRunner
  });
  const thumbnail = await validateThumbnailFile(input.thumbnailPath);
  const captions = await validateSubtitleFile(input.srtPath, input.expectedDurationInFrames, {
    required: input.captionsRequired
  });
  return {
    status: 'passed',
    profile: 'ada-master-1080p30',
    checkedAt: new Date().toISOString(),
    video,
    thumbnail,
    captions
  };
}

export function validateRenderInput(input: {
  scenes: Array<{
    sceneId: string;
    durationMs: number;
    kind: string;
    sourceTurnId?: string | null;
    speakerTeam?: 'A' | 'B' | null;
    moderatorScript?: 'opening' | 'transition' | 'closing' | null;
    reaction?: ListenerReactionExpression;
  }>;
  assets: Array<{
    role: 'A' | 'B' | 'moderator';
    turnId: string | null;
    moderatorScript?: 'opening' | 'transition' | 'closing' | null;
    audioPath: string;
    videoPath?: string;
    lipSyncStatus?: 'verified' | 'unverified' | null;
  }>;
  listenerReactions?: ListenerReactionAsset[];
  avatarAssignments?: { A: string; B: string };
  preview: boolean;
}): void {
  if (!input.scenes.length) throw new Error('The render timeline has no scenes.');
  if (input.scenes.length > (input.preview ? 8 : 1000)) throw new Error('The render timeline exceeds the allowed scene count.');
  if (input.scenes.some((scene) => !scene.sceneId || !Number.isFinite(scene.durationMs) || scene.durationMs <= 0)) throw new Error('The render timeline contains invalid scene timing.');
  for (const scene of input.scenes) {
    if (scene.kind === 'speaker') {
      const asset = input.assets.find((item) => item.role === scene.speakerTeam && item.turnId === scene.sourceTurnId);
      if (!asset || !asset.audioPath || !asset.videoPath) throw new Error('A speaker scene is missing its matching audio or avatar asset.');
      if (!input.preview && asset.lipSyncStatus !== 'verified') {
        throw new Error('A final render requires verified lip-sync for every speaker avatar asset.');
      }
    }
    if (scene.kind === 'listener' && !input.preview) {
      const team = scene.speakerTeam;
      const avatarId = team ? input.avatarAssignments?.[team] : '';
      const expression = scene.reaction || 'attentive';
      const asset = input.listenerReactions?.find((item) =>
        item.team === team && item.avatarId === avatarId && item.expression === expression && Boolean(item.videoPath)
      );
      if (!asset) throw new Error('A final render requires a matching uploaded listener reaction clip for the assigned avatar and expression.');
    }
    if (scene.kind === 'opening' || scene.kind === 'transition' || scene.kind === 'closing') {
      const script = scene.moderatorScript || scene.kind;
      const asset = input.assets.find((item) => item.role === 'moderator' && item.turnId === null && item.moderatorScript === script);
      if (!asset) throw new Error('A moderator narration scene is missing its voice-only audio asset.');
    }
  }
}
