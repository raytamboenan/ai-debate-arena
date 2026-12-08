import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { LocalRenderAssetCache } from '../src/renderer/asset-cache.js';

test('render asset cache reuses verified owner-scoped assets and records hits', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-asset-cache-'));
  const cache = new LocalRenderAssetCache(directory, 1024);
  let loads = 0;
  try {
    const first = await cache.acquire('owner-a:asset-hash', '.mp4', async () => {
      loads += 1;
      return Buffer.from('private-avatar-bytes');
    });
    assert.equal(first.cacheHit, false);
    assert.equal((await readFile(first.path)).toString(), 'private-avatar-bytes');
    await first.release();

    const second = await cache.acquire('owner-a:asset-hash', '.mp4', async () => {
      loads += 1;
      return Buffer.from('unexpected-refetch');
    });
    assert.equal(second.cacheHit, true);
    assert.equal(loads, 1);
    await second.release();

    const third = await cache.acquire('owner-b:asset-hash', '.mp4', async () => {
      loads += 1;
      return Buffer.from('different-owner-bytes');
    });
    assert.equal(third.cacheHit, false);
    assert.equal(loads, 2);
    await third.release();
    assert.deepEqual(cache.getStats(), {
      hits: 1, misses: 2, evictions: 0, inUseFiles: 0, maxBytes: 1024
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('render asset cache detects corrupted cached files and downloads a clean copy', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-asset-cache-corrupt-'));
  const cache = new LocalRenderAssetCache(directory, 1024);
  try {
    const first = await cache.acquire('owner:audio', '.wav', async () => Buffer.from('correct-audio'));
    await first.release();
    await (await import('node:fs/promises')).writeFile(first.path, 'corrupt-audio');
    const second = await cache.acquire('owner:audio', '.wav', async () => Buffer.from('correct-audio'));
    assert.equal(second.cacheHit, false);
    assert.equal((await readFile(second.path)).toString(), 'correct-audio');
    await second.release();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('cache eviction respects active leases and removes least-recently-used files after release', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-asset-cache-prune-'));
  const cache = new LocalRenderAssetCache(directory, 10);
  try {
    const first = await cache.acquire('owner:first', '.bin', async () => Buffer.alloc(8, 1));
    const second = await cache.acquire('owner:second', '.bin', async () => Buffer.alloc(8, 2));
    const duringUse = await cache.prune();
    assert.equal(duringUse.totalBytes, 16);
    assert.equal(await stat(first.path).then(() => true), true);
    await first.release();
    const names = await readdir(directory);
    assert.equal(names.some((name) => name.startsWith(path.basename(first.path))), false);
    assert.equal(await stat(second.path).then(() => true), true);
    await second.release();
    assert.equal(cache.getStats().evictions, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('cache refuses an asset that does not match the declared upload checksum', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ada-asset-cache-sha-'));
  const cache = new LocalRenderAssetCache(directory, 1024);
  try {
    await assert.rejects(
      cache.acquire('owner:sha', '.mp3', async () => Buffer.from('bad-bytes'), 'a'.repeat(64)),
      /SHA-256 integrity check/
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
