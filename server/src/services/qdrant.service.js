import { config } from '../config/env.js';
import { providerErrorCode, withProviderDiagnostics } from '../utils/chat-diagnostics.js';

export class QdrantService {
  constructor({
    baseUrl = config.qdrantUrl,
    apiKey = config.qdrantApiKey,
    collection = config.qdrantCollection,
    dimensions = config.geminiEmbeddingDimensions,
    fetchImpl = fetch,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey ?? '';
    this.collection = collection;
    this.dimensions = dimensions;
    this.fetchImpl = fetchImpl;
  }

  authHeaders(extraHeaders = {}) {
    return {
      ...(this.apiKey ? { 'api-key': this.apiKey } : {}),
      ...extraHeaders,
    };
  }

  async request(path, options = {}) {
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...options,
        headers: this.authHeaders({
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...options.headers,
        }),
        signal: options.signal ?? AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw withProviderDiagnostics(
        new Error('Qdrant is unavailable.'),
        'qdrant',
        { code: error?.cause?.code ?? error?.code ?? 'NETWORK_ERROR' },
      );
    }

    if (!response.ok) {
      let payload;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      throw withProviderDiagnostics(
        new Error(`Qdrant request failed (HTTP ${response.status}).`),
        'qdrant',
        { status: response.status, code: providerErrorCode(payload) ?? 'QDRANT_HTTP_ERROR' },
      );
    }
    if (response.status === 204) return null;
    try {
      return await response.json();
    } catch {
      throw withProviderDiagnostics(
        new Error('Qdrant returned malformed data.'),
        'qdrant',
        { status: response.status, code: 'MALFORMED_RESPONSE' },
      );
    }
  }

  async ensurePayloadIndexes() {
    const basePath = `/collections/${encodeURIComponent(this.collection)}/index?wait=true`;
    for (const fieldName of ['documentVersionId', 'documentId']) {
      try {
        await this.request(basePath, {
          method: 'PUT',
          body: JSON.stringify({
            field_name: fieldName,
            field_schema: 'keyword',
          }),
        });
      } catch (error) {
        if (!error.message.includes('HTTP 409')) {
          throw error;
        }
      }
    }
  }

  async ensureCollection() {
    const path = `/collections/${encodeURIComponent(this.collection)}`;
    let response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        headers: this.authHeaders(),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new Error('Qdrant is unavailable.');
    }

    if (response.status === 404) {
      try {
        await this.request(path, {
          method: 'PUT',
          body: JSON.stringify({
            vectors: { size: this.dimensions, distance: 'Cosine' },
          }),
        });
      } catch (error) {
        if (!error.message.includes('HTTP 409')) throw error;
      }

      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        headers: this.authHeaders(),
        signal: AbortSignal.timeout(10_000),
      });
    }

    if (!response.ok) {
      throw new Error(`Qdrant collection check failed (HTTP ${response.status}).`);
    }

    const result = await response.json();
    const vectorConfig = result?.result?.config?.params?.vectors;
    const size = typeof vectorConfig?.size === 'number'
      ? vectorConfig.size
      : null;
    if (size !== this.dimensions) {
      throw new Error(
        `Qdrant collection vector size (${size ?? 'unknown'}) does not match configured Gemini dimensions (${this.dimensions}).`,
      );
    }

    await this.ensurePayloadIndexes();
  }

  async upsert(points) {
    if (!Array.isArray(points) || points.length === 0) return;

    for (const point of points) {
      if (point.vector.length !== this.dimensions
        || !point.vector.every((value) => Number.isFinite(value))) {
        throw new Error(`Qdrant point vector must contain ${this.dimensions} finite values.`);
      }
    }

    await this.request(
      `/collections/${encodeURIComponent(this.collection)}/points?wait=true`,
      {
        method: 'PUT',
        body: JSON.stringify({
          points: points.map((point) => ({
            id: point.id,
            vector: point.vector,
            payload: point.payload,
          })),
        }),
      },
    );
  }

  async searchActiveVersions(vector, activeVersionIds, limit = 10) {
    if (!Array.isArray(activeVersionIds)
      || activeVersionIds.some((id) => typeof id !== 'string' || id.length === 0)) {
      throw new Error('Active document version IDs must be a list of non-empty strings.');
    }
    if (activeVersionIds.length === 0) return [];
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('Qdrant search limit must be an integer between 1 and 100.');
    }
    if (!Array.isArray(vector)
      || vector.length !== this.dimensions
      || !vector.every((value) => Number.isFinite(value))) {
      throw new Error(`Qdrant query vector must contain ${this.dimensions} finite values.`);
    }

    const result = await this.request(
      `/collections/${encodeURIComponent(this.collection)}/points/query`,
      {
        method: 'POST',
        body: JSON.stringify({
          query: vector,
          filter: {
            must: [{
              key: 'documentVersionId',
              match: { any: [...new Set(activeVersionIds)] },
            }],
          },
          limit,
          with_payload: true,
          with_vector: false,
        }),
      },
    );
    if (!Array.isArray(result?.result?.points)) {
      throw new Error('Qdrant returned an invalid point-search response.');
    }
    return result.result.points;
  }

  async deleteVersion(documentVersionId) {
    await this.request(
      `/collections/${encodeURIComponent(this.collection)}/points/delete?wait=true`,
      {
        method: 'POST',
        body: JSON.stringify({
          filter: {
            must: [{
              key: 'documentVersionId',
              match: { value: documentVersionId },
            }],
          },
        }),
      },
    );
  }

  async deleteDocument(documentId) {
    await this.request(
      `/collections/${encodeURIComponent(this.collection)}/points/delete?wait=true`,
      {
        method: 'POST',
        body: JSON.stringify({
          filter: {
            must: [{
              key: 'documentId',
              match: { value: documentId },
            }],
          },
        }),
      },
    );
  }

  async setDocumentPayload(documentId, payload) {
    await this.request(
      `/collections/${encodeURIComponent(this.collection)}/points/payload?wait=true`,
      {
        method: 'POST',
        body: JSON.stringify({
          payload,
          filter: {
            must: [{
              key: 'documentId',
              match: { value: documentId },
            }],
          },
        }),
      },
    );
  }
}

export const qdrantService = new QdrantService();
