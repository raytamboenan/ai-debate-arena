import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from './config.js';

export class PrivateObjectStorage {
  private readonly client: S3Client;

  constructor() {
    this.client = new S3Client({
      region: config.s3Region,
      endpoint: config.s3Endpoint,
      forcePathStyle: config.s3ForcePathStyle,
      credentials: config.s3AccessKeyId && config.s3SecretAccessKey
        ? {
            accessKeyId: config.s3AccessKeyId,
            secretAccessKey: config.s3SecretAccessKey
          }
        : undefined
    });
  }

  async createUploadUrl(objectKey: string, contentType: string, sha256?: string) {
    const checksum = sha256 ? Buffer.from(sha256, 'hex').toString('base64') : undefined;
    const command = new PutObjectCommand({
      Bucket: config.s3Bucket,
      Key: objectKey,
      ContentType: contentType,
      ChecksumSHA256: checksum,
      Metadata: sha256 ? { sha256 } : undefined
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: config.signedUrlTtlSeconds
    });
    return {
      url,
      expiresIn: config.signedUrlTtlSeconds,
      headers: Object.assign(
        { 'Content-Type': contentType },
        sha256 ? { 'x-amz-meta-sha256': sha256, 'x-amz-checksum-sha256': checksum as string } : {}
      )
    };
  }

  async putObject(objectKey: string, body: Buffer, contentType: string, metadata: Record<string, string>) {
    await this.client.send(new PutObjectCommand({
      Bucket: config.s3Bucket,
      Key: objectKey,
      Body: body,
      ContentType: contentType,
      Metadata: metadata
    }));
  }

  async createDownloadUrl(objectKey: string, filename: string) {
    const command = new GetObjectCommand({
      Bucket: config.s3Bucket,
      Key: objectKey,
      ResponseContentDisposition: 'attachment; filename="' + filename.replace(/["\\\r\n]/g, '_') + '"'
    });
    return getSignedUrl(this.client, command, { expiresIn: config.signedUrlTtlSeconds });
  }

  async headObject(objectKey: string) {
    return this.client.send(new HeadObjectCommand({
      Bucket: config.s3Bucket,
      Key: objectKey,
      ChecksumMode: 'ENABLED'
    }));
  }

  async getObject(objectKey: string): Promise<Buffer> {
    const result = await this.client.send(new GetObjectCommand({
      Bucket: config.s3Bucket,
      Key: objectKey
    }));
    if (!result.Body) throw new Error('Stored media asset has no object body.');
    return Buffer.from(await result.Body.transformToByteArray());
  }

  async deleteObject(objectKey: string) {
    await this.client.send(new DeleteObjectCommand({
      Bucket: config.s3Bucket,
      Key: objectKey
    }));
  }

  async checkBucket() {
    await this.client.send(new HeadBucketCommand({ Bucket: config.s3Bucket }));
    return true;
  }

  async close() {
    this.client.destroy();
  }
}
