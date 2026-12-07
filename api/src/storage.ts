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
      credentials: {
        accessKeyId: config.s3AccessKeyId,
        secretAccessKey: config.s3SecretAccessKey
      }
    });
  }

  async createUploadUrl(objectKey: string, contentType: string, sha256?: string) {
    const command = new PutObjectCommand({
      Bucket: config.s3Bucket,
      Key: objectKey,
      ContentType: contentType,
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
        sha256 ? { 'x-amz-meta-sha256': sha256 } : {}
      )
    };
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
      Key: objectKey
    }));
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
