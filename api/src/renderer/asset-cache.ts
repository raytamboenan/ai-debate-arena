import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type RenderAssetCacheLease = {
  path: string;
  cacheHit: boolean;
  sizeBytes: number;
  release: () => Promise<void>;
};

type CacheMetadata = {
  sha256: string;
  sizeBytes: number;
};

export class LocalRenderAssetCache {
  private readonly inUse = new Map<string, number>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(
    private readonly directory: string,
    private readonly maxBytes: number
  ) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
      throw new Error('Render asset cache size must be a positive integer.');
    }
  }

  private async hashFile(filePath: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }

  async acquire(
    cacheKey: string,
    extension: string,
    loader: () => Promise<Buffer>,
    expectedSha256?: string | null
  ): Promise<RenderAssetCacheLease> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const safeExtension = /^\.[a-z0-9]{1,10}$/i.test(extension) ? extension.toLowerCase() : '.bin';
    const digest = createHash('sha256').update(cacheKey).digest('hex');
    const filePath = path.join(this.directory, digest + safeExtension);
    const metadataPath = filePath + '.json';
    let cacheHit = false;
    let metadata: CacheMetadata | null = null;

    try {
      const [fileInfo, metadataBody] = await Promise.all([stat(filePath), readFile(metadataPath, 'utf8')]);
      const parsed = JSON.parse(metadataBody) as CacheMetadata;
      const actualHash = await this.hashFile(filePath);
      if (fileInfo.isFile() && fileInfo.size > 0 &&
          fileInfo.size === parsed.sizeBytes && actualHash === parsed.sha256 &&
          (!expectedSha256 || actualHash === expectedSha256.trim().toLowerCase())) {
        metadata = { sha256: actualHash, sizeBytes: fileInfo.size };
        cacheHit = true;
      } else {
        await Promise.all([rm(filePath, { force: true }), rm(metadataPath, { force: true })]);
      }
    } catch {
      await Promise.all([rm(filePath, { force: true }), rm(metadataPath, { force: true })]);
    }

    if (!metadata) {
      const body = await loader();
      if (!Buffer.isBuffer(body) || body.length === 0) {
        throw new Error('Render asset cache loader returned an empty media asset.');
      }
      const sha256 = createHash('sha256').update(body).digest('hex');
      if (expectedSha256 && sha256 !== expectedSha256.trim().toLowerCase()) {
        throw new Error('Downloaded render asset failed its SHA-256 integrity check.');
      }
      const temporaryPath = path.join(this.directory, '.' + digest + '-' + randomUUID() + '.tmp');
      await writeFile(temporaryPath, body, { mode: 0o600, flag: 'wx' });
      await rename(temporaryPath, filePath);
      metadata = { sha256, sizeBytes: body.length };
      const metadataTemp = temporaryPath + '.json';
      await writeFile(metadataTemp, JSON.stringify(metadata), { mode: 0o600, flag: 'wx' });
      await rename(metadataTemp, metadataPath);
    }

    await utimes(filePath, new Date(), new Date());
    await utimes(metadataPath, new Date(), new Date()).catch(() => undefined);
    this.inUse.set(filePath, (this.inUse.get(filePath) || 0) + 1);
    if (cacheHit) this.hits += 1;
    else this.misses += 1;

    let released = false;
    return {
      path: filePath,
      cacheHit,
      sizeBytes: metadata.sizeBytes,
      release: async () => {
        if (released) return;
        released = true;
        const count = this.inUse.get(filePath) || 0;
        if (count <= 1) this.inUse.delete(filePath);
        else this.inUse.set(filePath, count - 1);
        await this.prune();
      }
    };
  }

  async prune(): Promise<{ totalBytes: number; evictedFiles: number }> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const entries = await readdir(this.directory, { withFileTypes: true });
    const files: Array<{ path: string; metadataPath: string; sizeBytes: number; modifiedAt: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile() || entry.name.endsWith('.json') || entry.name.endsWith('.tmp')) continue;
      const filePath = path.join(this.directory, entry.name);
      try {
        const info = await stat(filePath);
        if (info.isFile()) files.push({
          path: filePath,
          metadataPath: filePath + '.json',
          sizeBytes: info.size,
          modifiedAt: info.mtimeMs
        });
      } catch {
        // A concurrent render may have removed this cache entry.
      }
    }

    let totalBytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
    let evictedFiles = 0;
    files.sort((a, b) => a.modifiedAt - b.modifiedAt);
    for (const file of files) {
      if (totalBytes <= this.maxBytes) break;
      if (this.inUse.has(file.path)) continue;
      await Promise.all([rm(file.path, { force: true }), rm(file.metadataPath, { force: true })]);
      totalBytes -= file.sizeBytes;
      evictedFiles += 1;
    }
    this.evictions += evictedFiles;
    return { totalBytes, evictedFiles };
  }

  getStats() {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      inUseFiles: this.inUse.size,
      maxBytes: this.maxBytes
    };
  }
}
