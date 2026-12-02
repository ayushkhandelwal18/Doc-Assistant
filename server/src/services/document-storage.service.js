import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { config } from '../config/env.js';

const flatUuidKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.pdf$/i;
const scopedUuidKeyPattern = /^documents\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.pdf$/i;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidStorageKey(storageKey) {
  return typeof storageKey === 'string'
    && (flatUuidKeyPattern.test(storageKey) || scopedUuidKeyPattern.test(storageKey));
}

export function buildStorageKey(documentId = null) {
  const fileKey = `${randomUUID()}.pdf`;
  if (typeof documentId === 'string' && uuidPattern.test(documentId)) {
    return `documents/${documentId}/${fileKey}`;
  }
  return fileKey;
}

function createNotFoundError(message = 'Stored PDF object not found.') {
  const error = new Error(message);
  error.code = 'ENOENT';
  return error;
}

function isS3NotFoundError(error) {
  const status = error?.$metadata?.httpStatusCode;
  const code = error?.name ?? error?.Code ?? error?.code;
  return status === 404 || code === 'NoSuchKey' || code === 'NotFound' || code === 'NoSuchBucket';
}

function sanitizeHeaderMetadataValue(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[^\x20-\x7E]/g, '_').trim();
  return cleaned ? cleaned.slice(0, 256) : fallback;
}

function encodeB2Path(objectKey) {
  return objectKey.split('/').map((segment) => encodeURIComponent(segment)).join('/');
}

export class LocalDocumentStorage {
  constructor(rootDirectory = config.documentStorageDir) {
    this.rootDirectory = path.resolve(rootDirectory);
  }

  resolveKey(storageKey) {
    if (!isValidStorageKey(storageKey)) {
      throw new Error('Invalid document storage key.');
    }

    const directPath = path.resolve(this.rootDirectory, storageKey);
    const relative = path.relative(this.rootDirectory, directPath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('Invalid document storage path.');
    }

    if (existsSync(directPath)) {
      return directPath;
    }

    // Rollback compatibility: if an object key uses documents/<docId>/<uuid>.pdf in cloud DB
    // while local backup remains in uploads/<uuid>.pdf, resolve cleanly from rootDirectory.
    const baseName = path.posix.basename(storageKey);
    const fallbackPath = path.resolve(this.rootDirectory, baseName);
    if (existsSync(fallbackPath)) {
      return fallbackPath;
    }

    return directPath;
  }

  async save(buffer, options = {}) {
    const storageKey = options.storageKey && isValidStorageKey(options.storageKey)
      ? options.storageKey
      : `${randomUUID()}.pdf`;
    const finalPath = path.resolve(this.rootDirectory, storageKey);
    await mkdir(path.dirname(finalPath), { recursive: true, mode: 0o700 });
    const temporaryPath = path.join(this.rootDirectory, `${randomUUID()}.tmp`);

    try {
      await writeFile(temporaryPath, buffer, { flag: 'wx', mode: 0o600 });
      await rename(temporaryPath, finalPath);
      return storageKey;
    } catch (error) {
      await rm(temporaryPath, { force: true });
      throw error;
    }
  }

  async read(storageKey) {
    return readFile(this.resolveKey(storageKey));
  }

  async head(storageKey) {
    try {
      const info = await stat(this.resolveKey(storageKey));
      return {
        exists: true,
        sizeBytes: info.size,
        contentType: 'application/pdf',
        etag: null,
        metadata: {},
      };
    } catch (error) {
      if (error?.code === 'ENOENT') {
        return { exists: false, sizeBytes: 0, contentType: null, etag: null, metadata: {} };
      }
      throw error;
    }
  }

  createReadStream(storageKey) {
    return createReadStream(this.resolveKey(storageKey));
  }

  async remove(storageKey) {
    await rm(this.resolveKey(storageKey), { force: true });
  }
}

export class BackblazeB2Storage {
  constructor({
    keyId = config.b2KeyId,
    applicationKey = config.b2ApplicationKey,
    endpoint = config.b2Endpoint,
    bucketName = config.b2BucketName,
    region = config.b2Region,
    s3Client = null,
    fetchImpl = fetch,
  } = {}) {
    if (!keyId || !applicationKey || !endpoint || !bucketName) {
      throw new Error('Backblaze B2 storage is missing required credentials or bucket configuration.');
    }

    this.keyId = keyId;
    this.applicationKey = applicationKey;
    this.endpoint = endpoint.replace(/\/+$/, '');
    this.bucketName = bucketName;
    this.region = region || 'us-east-005';
    this.fetchImpl = fetchImpl;
    // B2 Master Application Keys use a 12-character Account ID which B2's S3 API rejects;
    // non-master Application Keys (e.g. 005...) work directly with the AWS S3 SDK client.
    this.useNativeApi = !s3Client && this.keyId.length === 12;
    this.nativeAuthCache = null;
    this.s3Client = s3Client ?? new S3Client({
      endpoint: this.endpoint,
      region: this.region,
      credentials: {
        accessKeyId: this.keyId,
        secretAccessKey: this.applicationKey,
      },
      forcePathStyle: true,
    });
  }

  validateKey(storageKey) {
    if (!isValidStorageKey(storageKey)) {
      throw new Error('Invalid document storage key.');
    }
    return storageKey;
  }

  async authorizeNative(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.nativeAuthCache && this.nativeAuthCache.expiresAt > now) {
      return this.nativeAuthCache;
    }

    const credentials = Buffer.from(`${this.keyId}:${this.applicationKey}`).toString('base64');
    const authRes = await this.fetchImpl('https://api.backblazeb2.com/b2api/v2/b2_authorize_account', {
      headers: { Authorization: `Basic ${credentials}` },
      signal: AbortSignal.timeout(15_000),
    });
    const authData = await authRes.json();
    if (!authRes.ok) {
      throw new Error(`Backblaze B2 authorization failed (${authData?.code ?? authRes.status}).`);
    }

    const bucketRes = await this.fetchImpl(`${authData.apiUrl}/b2api/v2/b2_list_buckets`, {
      method: 'POST',
      headers: {
        Authorization: authData.authorizationToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountId: authData.accountId,
        bucketName: this.bucketName,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const bucketData = await bucketRes.json();
    const bucket = (bucketData.buckets ?? []).find((entry) => entry.bucketName === this.bucketName);
    if (!bucketRes.ok || !bucket) {
      throw new Error(`Backblaze B2 bucket "${this.bucketName}" could not be found or accessed.`);
    }

    this.nativeAuthCache = {
      apiUrl: authData.apiUrl,
      downloadUrl: authData.downloadUrl,
      authorizationToken: authData.authorizationToken,
      bucketId: bucket.bucketId,
      expiresAt: now + 15 * 60 * 1000,
    };
    return this.nativeAuthCache;
  }

  async saveNative(buffer, key, options = {}) {
    const sha1 = createHash('sha1').update(buffer).digest('hex');
    let lastError;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const auth = await this.authorizeNative(attempt > 1);
      const uploadUrlRes = await this.fetchImpl(`${auth.apiUrl}/b2api/v2/b2_get_upload_url`, {
        method: 'POST',
        headers: {
          Authorization: auth.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ bucketId: auth.bucketId }),
        signal: AbortSignal.timeout(15_000),
      });
      const uploadTarget = await uploadUrlRes.json();
      if (!uploadUrlRes.ok || !uploadTarget.uploadUrl) {
        lastError = new Error(`Backblaze B2 upload URL request failed (${uploadUrlRes.status}).`);
        lastError.code = 'B2_UPLOAD_URL_FAILED';
        if (uploadUrlRes.status >= 500 && attempt < 3) continue;
        throw lastError;
      }

      const headers = {
        Authorization: uploadTarget.authorizationToken,
        'X-Bz-File-Name': encodeB2Path(key),
        'Content-Type': options.contentType ?? 'application/pdf',
        'Content-Length': String(buffer.length),
        'X-Bz-Content-Sha1': sha1,
      };
      if (options.fileName) {
        headers['X-Bz-Info-original-filename'] = encodeURIComponent(
          sanitizeHeaderMetadataValue(options.fileName, 'document.pdf'),
        );
      }
      if (options.documentId) {
        headers['X-Bz-Info-document-id'] = encodeURIComponent(String(options.documentId));
      }

      const uploadRes = await this.fetchImpl(uploadTarget.uploadUrl, {
        method: 'POST',
        headers,
        body: buffer,
        signal: AbortSignal.timeout(120_000),
      });
      if (uploadRes.ok) {
        return key;
      }
      const errBody = await uploadRes.text();
      lastError = new Error(`Backblaze B2 upload failed (${uploadRes.status}): ${errBody.slice(0, 200)}`);
      lastError.code = `B2_HTTP_${uploadRes.status}`;
      if ([401, 408, 429, 500, 502, 503].includes(uploadRes.status) && attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
        continue;
      }
      throw lastError;
    }

    throw lastError;
  }

  async readNative(key) {
    let auth = await this.authorizeNative();
    const targetUrl = `${auth.downloadUrl}/file/${encodeURIComponent(this.bucketName)}/${encodeB2Path(key)}`;
    let res = await this.fetchImpl(targetUrl, {
      headers: { Authorization: auth.authorizationToken },
      signal: AbortSignal.timeout(60_000),
    });
    if (res.status === 401) {
      auth = await this.authorizeNative(true);
      res = await this.fetchImpl(targetUrl, {
        headers: { Authorization: auth.authorizationToken },
        signal: AbortSignal.timeout(60_000),
      });
    }
    if (res.status === 404) {
      throw createNotFoundError();
    }
    if (!res.ok) {
      throw new Error(`Backblaze B2 download failed (${res.status}).`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async headNative(key) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const auth = await this.authorizeNative(attempt > 1);
        const listRes = await this.fetchImpl(`${auth.apiUrl}/b2api/v2/b2_list_file_names`, {
          method: 'POST',
          headers: {
            Authorization: auth.authorizationToken,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            bucketId: auth.bucketId,
            startFileName: key,
            prefix: key,
            maxFileCount: 1,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!listRes.ok) {
          throw new Error(`Backblaze B2 metadata check failed (${listRes.status}).`);
        }
        const data = await listRes.json();
        const file = (data.files ?? []).find((entry) => entry.fileName === key && entry.action === 'upload');
        if (!file) {
          return { exists: false, sizeBytes: 0, contentType: null, etag: null, metadata: {} };
        }
        return {
          exists: true,
          sizeBytes: Number(file.contentLength ?? 0),
          contentType: file.contentType ?? 'application/pdf',
          etag: file.contentSha1 ?? null,
          metadata: file.fileInfo ?? {},
        };
      } catch (error) {
        lastError = error;
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
          continue;
        }
      }
    }
    throw lastError;
  }

  async removeNative(key) {
    const auth = await this.authorizeNative();
    const listRes = await this.fetchImpl(`${auth.apiUrl}/b2api/v2/b2_list_file_versions`, {
      method: 'POST',
      headers: {
        Authorization: auth.authorizationToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bucketId: auth.bucketId,
        startFileName: key,
        prefix: key,
        maxFileCount: 100,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!listRes.ok) return;
    const data = await listRes.json();
    for (const file of data.files ?? []) {
      if (file.fileName !== key) continue;
      await this.fetchImpl(`${auth.apiUrl}/b2api/v2/b2_delete_file_version`, {
        method: 'POST',
        headers: {
          Authorization: auth.authorizationToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fileName: file.fileName, fileId: file.fileId }),
        signal: AbortSignal.timeout(15_000),
      });
    }
  }

  async save(buffer, options = {}) {
    const key = options.storageKey && isValidStorageKey(options.storageKey)
      ? options.storageKey
      : buildStorageKey(options.documentId);

    if (this.useNativeApi) {
      return this.saveNative(buffer, key, options);
    }

    const metadata = {};
    if (options.fileName) {
      metadata['original-filename'] = sanitizeHeaderMetadataValue(options.fileName, 'document.pdf');
    }
    if (options.documentId) {
      metadata['document-id'] = sanitizeHeaderMetadataValue(String(options.documentId));
    }
    if (options.sha256) {
      metadata.sha256 = sanitizeHeaderMetadataValue(String(options.sha256));
    }

    await this.s3Client.send(new PutObjectCommand({
      Bucket: this.bucketName,
      Key: key,
      Body: buffer,
      ContentType: options.contentType ?? 'application/pdf',
      ContentLength: buffer.length,
      Metadata: Object.keys(metadata).length ? metadata : undefined,
    }));

    return key;
  }

  async read(storageKey) {
    const key = this.validateKey(storageKey);
    if (this.useNativeApi) {
      return this.readNative(key);
    }

    try {
      const response = await this.s3Client.send(new GetObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }));
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (error) {
      if (isS3NotFoundError(error)) {
        throw createNotFoundError();
      }
      throw error;
    }
  }

  async head(storageKey) {
    const key = this.validateKey(storageKey);
    if (this.useNativeApi) {
      return this.headNative(key);
    }

    try {
      const response = await this.s3Client.send(new HeadObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }));
      return {
        exists: true,
        sizeBytes: Number(response.ContentLength ?? 0),
        contentType: response.ContentType ?? 'application/pdf',
        etag: response.ETag ?? null,
        metadata: response.Metadata ?? {},
      };
    } catch (error) {
      if (isS3NotFoundError(error)) {
        return { exists: false, sizeBytes: 0, contentType: null, etag: null, metadata: {} };
      }
      throw error;
    }
  }

  createReadStream(storageKey) {
    const key = this.validateKey(storageKey);
    if (this.useNativeApi) {
      return Readable.from(this.readNative(key).then((buf) => [buf]));
    }
    return Readable.from(this.read(key).then((buf) => [buf]));
  }

  async remove(storageKey) {
    const key = this.validateKey(storageKey);
    if (this.useNativeApi) {
      await this.removeNative(key);
      return;
    }

    try {
      await this.s3Client.send(new DeleteObjectCommand({
        Bucket: this.bucketName,
        Key: key,
      }));
    } catch (error) {
      if (!isS3NotFoundError(error)) {
        throw error;
      }
    }
  }
}

export function createDocumentStorage(selectedConfig = config) {
  if (selectedConfig.storageDriver === 'b2') {
    return new BackblazeB2Storage({
      keyId: selectedConfig.b2KeyId,
      applicationKey: selectedConfig.b2ApplicationKey,
      endpoint: selectedConfig.b2Endpoint,
      bucketName: selectedConfig.b2BucketName,
      region: selectedConfig.b2Region,
    });
  }
  return new LocalDocumentStorage(selectedConfig.documentStorageDir);
}

export const documentStorage = createDocumentStorage();
