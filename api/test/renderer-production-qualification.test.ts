import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { combineChunks } from '@remotion/renderer';
import { validateRenderOutputs } from '../src/renderer/quality.js';
import { buildRenderSegments, renderPendingSegments } from '../src/renderer/segments.js';

test('production qualification assembles resumable H.264/AAC segments and passes the Phase 8 quality gate', {
  timeout: 180000
}, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-production-qualification-'));
  const plan = buildRenderSegments(120, 60);
  const videoFiles: string[] = [];
  const audioFiles: string[] = [];
  const mp4Path = path.join(directory, 'master.mp4');
  const thumbnailPath = path.join(directory, 'thumbnail.png');
  const srtPath = path.join(directory, 'captions.srt');

  try {
    for (const segment of plan.segments) {
      const durationSeconds = segment.frameCount / 30;
      const suffix = String(segment.index).padStart(2, '0');
      const videoPath = path.join(directory, 'segment-' + suffix + '.ts');
      const audioPath = path.join(directory, 'segment-' + suffix + '.aac');
      execFileSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=30:d=' + durationSeconds,
        '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-f', 'mpegts', videoPath
      ], { stdio: 'pipe' });
      execFileSync('ffmpeg', [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'lavfi', '-i', 'sine=frequency=' + (900 + segment.index * 200) + ':sample_rate=48000:duration=' + durationSeconds,
        '-af', 'volume=0.25', '-c:a', 'aac', '-b:a', '128k', '-f', 'adts', audioPath
      ], { stdio: 'pipe' });
      videoFiles.push(videoPath);
      audioFiles.push(audioPath);
    }

    await combineChunks({
      outputLocation: mp4Path,
      videoFiles,
      audioFiles,
      codec: 'h264',
      fps: 30,
      framesPerChunk: plan.framesPerChunk,
      audioCodec: 'aac',
      preferLossless: false,
      compositionDurationInFrames: plan.totalFrames
    });

    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-ss', '0.5',
      '-i', mp4Path, '-frames:v', '1', '-f', 'image2', '-vcodec', 'png', thumbnailPath
    ], { stdio: 'pipe' });

    await writeFile(srtPath, [
      '1',
      '00:00:00,000 --> 00:00:03,500',
      'AI Debate Arena production qualification'
    ].join('\n') + '\n', 'utf8');

    const report = await validateRenderOutputs({
      mp4Path,
      thumbnailPath,
      srtPath,
      expectedDurationInFrames: plan.totalFrames,
      captionsRequired: true
    });

    assert.equal(report.status, 'passed');
    assert.equal(report.profile, 'ada-master-1080p30');
    assert.equal(report.video.video.codec, 'h264');
    assert.equal(report.video.video.width, 1920);
    assert.equal(report.video.video.height, 1080);
    assert.equal(report.video.video.fps, 30);
    assert.equal(report.video.audio.codec, 'aac');
    assert.equal(report.video.decodePassed, true);
    assert.equal(report.thumbnail.width, 1920);
    assert.equal(report.thumbnail.height, 1080);
    assert.equal(report.captions.cueCount, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('production qualification resumes after a simulated worker restart without repeating saved segments', async () => {
  const segments = buildRenderSegments(1800, 900).segments;
  const durableCheckpoints = new Map<number, string>();
  const firstAttemptRendered: number[] = [];

  await assert.rejects(
    renderPendingSegments(
      segments,
      new Map(),
      async (segment) => {
        firstAttemptRendered.push(segment.index);
        if (segment.index === 1) throw new Error('worker process interrupted');
        return 'checkpoint-' + segment.index;
      },
      {
        onCompleted: (segment, output) => { durableCheckpoints.set(segment.index, output); }
      }
    ),
    /worker process interrupted/
  );

  const secondAttemptRendered: number[] = [];
  const result = await renderPendingSegments(
    segments,
    durableCheckpoints,
    async (segment) => {
      secondAttemptRendered.push(segment.index);
      return 'checkpoint-' + segment.index;
    }
  );

  assert.deepEqual(firstAttemptRendered, [0, 1]);
  assert.deepEqual(secondAttemptRendered, [1]);
  assert.equal(result.size, 2);
  assert.equal(result.get(0), 'checkpoint-0');
  assert.equal(result.get(1), 'checkpoint-1');
});
