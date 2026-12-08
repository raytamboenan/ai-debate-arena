import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildCaptionCues, toSrt } from '../src/renderer/captions.js';
import {
  inspectProbeDocument,
  inspectSrtContent,
  validateRenderOutputs,
  validateRenderedFile,
  validateThumbnailFile
} from '../src/renderer/quality.js';

const validProbe = {
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.000000', size: '50000' },
  streams: [
    {
      codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080,
      pix_fmt: 'yuv420p', avg_frame_rate: '30/1', r_frame_rate: '30/1', duration: '2.000000'
    },
    {
      codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, duration: '2.000000'
    }
  ]
};

test('quality probe accepts the 1080p30 H.264/AAC master profile', () => {
  const report = inspectProbeDocument(JSON.stringify(validProbe), 60);
  assert.equal(report.container, 'mp4');
  assert.equal(report.durationSeconds, 2);
  assert.equal(report.video.codec, 'h264');
  assert.equal(report.video.width, 1920);
  assert.equal(report.video.height, 1080);
  assert.equal(report.video.fps, 30);
  assert.equal(report.audioStream.codec_name, 'aac');
  assert.equal(report.audioDurationSeconds, 2);
});

test('quality probe rejects wrong resolution, frame rate, missing audio, and timeline drift', () => {
  assert.throws(() => inspectProbeDocument(JSON.stringify({
    ...validProbe,
    streams: validProbe.streams.map((stream) => stream.codec_type === 'video' ? { ...stream, width: 1280 } : stream)
  }), 60), /1920×1080/);
  assert.throws(() => inspectProbeDocument(JSON.stringify({
    ...validProbe,
    streams: validProbe.streams.map((stream) => stream.codec_type === 'video' ? { ...stream, avg_frame_rate: '25/1' } : stream)
  }), 60), /30 frames/);
  assert.throws(() => inspectProbeDocument(JSON.stringify({
    ...validProbe,
    streams: validProbe.streams.filter((stream) => stream.codec_type !== 'audio')
  }), 60), /missing its audio stream/);
  assert.throws(() => inspectProbeDocument(JSON.stringify({
    ...validProbe,
    format: { ...validProbe.format, duration: '3.5' }
  }), 60), /duration does not match/);
  assert.throws(() => inspectProbeDocument(JSON.stringify({
    ...validProbe,
    streams: validProbe.streams.map((stream) => stream.codec_type === 'audio' ? { ...stream, codec_name: 'mp3' } : stream)
  }), 60), /AAC encoding/);
  assert.throws(() => inspectProbeDocument(JSON.stringify({
    ...validProbe,
    streams: validProbe.streams.map((stream) => stream.codec_type === 'audio' ? { ...stream, duration: '1.2' } : stream)
  }), 60), /durations are out of sync/);
});

test('SRT writer emits real newlines rather than escaped backslash text', () => {
  const cues = buildCaptionCues([
    { text: 'Halo', startMs: 0, endMs: 300 },
    { text: 'Arena.', startMs: 350, endMs: 900 }
  ]);
  const srt = toSrt(cues);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:00,900\nHalo Arena\./);
  assert.equal(srt.includes('\\n'), false);
  assert.equal(inspectSrtContent(srt, 60).cueCount, 1);
});
test('SRT inspection validates real line breaks, cue order, and video bounds', () => {
  const valid = [
    '1',
    '00:00:00,000 --> 00:00:01,000',
    'Selamat datang di Arena.',
    '',
    '2',
    '00:00:01,100 --> 00:00:01,900',
    'Welcome back!'
  ].join('\n');
  assert.deepEqual(inspectSrtContent(valid, 60), { format: 'srt', cueCount: 2 });
  assert.deepEqual(inspectSrtContent('', 60), { format: 'srt', cueCount: 0 });
  assert.throws(() => inspectSrtContent('', 60, { required: true }), /contains no subtitle cues/);
  assert.throws(() => inspectSrtContent(valid.replace('2\n', '3\n'), 60), /non-sequential index/);
  assert.throws(() => inspectSrtContent(valid.replace('00:00:01,900', '00:00:03,000'), 60), /extends beyond/);
  assert.throws(() => inspectSrtContent(valid.replace('00:00:00,000 --> 00:00:01,000', '00:00:01,500 --> 00:00:01,800'), 60), /out of order/);
});

test('rendered-file validation runs ffprobe, a full decode, and audio clipping measurements', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-quality-unit-'));
  const filePath = path.join(directory, 'fixture.mp4');
  await writeFile(filePath, Buffer.alloc(2048, 1));
  const calls: string[] = [];
  const runner = async (command: string, args: string[]) => {
    calls.push(command + ' ' + args[0]);
    if (command === 'ffprobe') return { stdout: JSON.stringify(validProbe), stderr: '' };
    if (args.includes('volumedetect')) return { stdout: '', stderr: '[Parsed_volumedetect] mean_volume: -18.0 dB\n[Parsed_volumedetect] max_volume: -6.0 dB' };
    return { stdout: '', stderr: '' };
  };
  try {
    const report = await validateRenderedFile(filePath, { expectedDurationInFrames: 60, commandRunner: runner });
    assert.equal(report.sizeBytes, 2048);
    assert.equal(report.audio.meanVolumeDb, -18);
    assert.equal(report.audio.maxVolumeDb, -6);
    assert.equal(report.decodePassed, true);
    assert.equal(calls.length, 3);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('rendered-file validation fails closed on clipped or silent audio', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-quality-audio-'));
  const filePath = path.join(directory, 'fixture.mp4');
  await writeFile(filePath, Buffer.alloc(2048, 1));
  const runner = async (command: string, args: string[]) => {
    if (command === 'ffprobe') return { stdout: JSON.stringify(validProbe), stderr: '' };
    if (args.includes('volumedetect')) return { stdout: '', stderr: 'mean_volume: -18.0 dB\nmax_volume: 0.2 dB' };
    return { stdout: '', stderr: '' };
  };
  try {
    await assert.rejects(
      validateRenderedFile(filePath, { expectedDurationInFrames: 60, commandRunner: runner }),
      /clips at or above 0 dBFS/
    );
    const silentRunner = async (command: string, args: string[]) => {
      if (command === 'ffprobe') return { stdout: JSON.stringify(validProbe), stderr: '' };
      if (args.includes('volumedetect')) return { stdout: '', stderr: 'mean_volume: -inf dB\nmax_volume: -inf dB' };
      return { stdout: '', stderr: '' };
    };
    await assert.rejects(
      validateRenderedFile(filePath, { expectedDurationInFrames: 60, commandRunner: silentRunner }),
      /silent or below/
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('thumbnail inspection requires a valid 1920x1080 PNG header', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-thumbnail-'));
  const filePath = path.join(directory, 'thumbnail.png');
  const png = Buffer.alloc(24);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png, 0);
  png.write('IHDR', 12, 4, 'ascii');
  png.writeUInt32BE(1920, 16);
  png.writeUInt32BE(1080, 20);
  try {
    await writeFile(filePath, png);
    assert.deepEqual(await validateThumbnailFile(filePath), {
      format: 'png', width: 1920, height: 1080, sizeBytes: 24
    });
    png.writeUInt32BE(1280, 16);
    await writeFile(filePath, png);
    await assert.rejects(validateThumbnailFile(filePath), /match the 1920×1080/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('FFmpeg integration validates a real H.264/AAC MP4, thumbnail, loudness, and SRT', { timeout: 120000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-quality-integration-'));
  const mp4Path = path.join(directory, 'master.mp4');
  const thumbnailPath = path.join(directory, 'thumbnail.png');
  const srtPath = path.join(directory, 'captions.srt');
  const srt = [
    '1',
    '00:00:00,000 --> 00:00:01,000',
    'AI Debate Arena quality check'
  ].join('\n') + '\n';

  try {
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'color=c=black:s=1920x1080:r=30:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k',
      '-shortest', '-movflags', '+faststart', mp4Path
    ], { stdio: 'pipe' });
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-ss', '0.5',
      '-i', mp4Path, '-frames:v', '1', '-f', 'image2', '-vcodec', 'png', thumbnailPath
    ], { stdio: 'pipe' });
    await writeFile(srtPath, srt, 'utf8');

    const report = await validateRenderOutputs({
      mp4Path, thumbnailPath, srtPath,
      expectedDurationInFrames: 60,
      captionsRequired: true
    });
    assert.equal(report.status, 'passed');
    assert.equal(report.profile, 'ada-master-1080p30');
    assert.equal(report.video.video.width, 1920);
    assert.equal(report.video.video.fps, 30);
    assert.equal(report.video.audio.codec, 'aac');
    assert.ok(report.video.audio.maxVolumeDb < 0);
    assert.equal(report.thumbnail.height, 1080);
    assert.equal(report.captions.cueCount, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

