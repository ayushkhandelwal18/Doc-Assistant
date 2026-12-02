import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/env.js';

const storageKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.pdf$/i;

export class LocalDocumentStorage {
  constructor(rootDirectory = config.documentStorageDir) {
    this.rootDirectory = path.resolve(rootDirectory);
  }

  resolveKey(storageKey) {
    if (typeof storageKey !== 'string' || !storageKeyPattern.test(storageKey)) {
      throw new Error('Invalid document storage key.');
    }

    return path.join(this.rootDirectory, storageKey);
  }

  async save(buffer) {
    await mkdir(this.rootDirectory, { recursive: true, mode: 0o700 });
    const storageKey = `${randomUUID()}.pdf`;
    const temporaryPath = path.join(this.rootDirectory, `${randomUUID()}.tmp`);
    const finalPath = this.resolveKey(storageKey);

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

  createReadStream(storageKey) {
    return createReadStream(this.resolveKey(storageKey));
  }

  async remove(storageKey) {
    await rm(this.resolveKey(storageKey), { force: true });
  }
}

export const documentStorage = new LocalDocumentStorage();
