import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createDocumentChunks } from '../src/services/document-chunking.service.js';
import { searchAccessibleDocumentChunks } from '../src/services/document-retrieval.service.js';
import {
  BackblazeB2Storage,
  LocalDocumentStorage,
} from '../src/services/document-storage.service.js';
import { createEmbedding } from '../src/services/gemini-embeddings.service.js';
import { QdrantService } from '../src/services/qdrant.service.js';
import { buildSafeFailureRecord, redactSecrets } from '../src/utils/safe-diagnostics.js';

test('engineer vector retrieval uses only assigned/global active document versions', async () => {
  let query;
  let searchedVersions;
  const results = await searchAccessibleDocumentChunks(
    { id: 'engineer-1', role: 'ENGINEER' },
    [0.1, 0.2, 0.3],
    {
      database: {
        document: {
          findMany: async (options) => {
            query = options;
            return [
              { activeVersionId: 'active-version' },
              { activeVersionId: 'active-version' },
              { activeVersionId: null },
            ];
          },
        },
      },
      vectorStore: {
        searchActiveVersions: async (_vector, versionIds) => {
          searchedVersions = versionIds;
          return [{ id: 'active-point' }];
        },
      },
    },
  );

  assert.equal(query.where.deletedAt, null);
  assert.deepEqual(query.where.activeVersionId, { not: null });
  assert.equal(query.where.OR[0].isGlobal, true);
  assert.deepEqual(
    query.where.OR[1].package.is.users.some,
    { userId: 'engineer-1' },
  );
  assert.deepEqual(searchedVersions, ['active-version']);
  assert.deepEqual(results, [{ id: 'active-point' }]);
});

test('document chunks preserve source clause and page references', () => {
  const chunks = createDocumentChunks([
    {
      pageNumber: 4,
      text: [
        '4.2 Payment Terms',
        'Payment shall be made after written approval.',
        '',
        'Invoices must reference the approved work order.',
      ].join('\n'),
    },
    {
      pageNumber: 5,
      text: 'Supporting records must be retained for review.',
    },
  ], { maxCharacters: 220, overlapCharacters: 30 });

  assert.ok(chunks.length > 0);
  assert.ok(chunks.some((chunk) => chunk.content.includes('4.2 Payment Terms')));
  assert.ok(chunks.every((chunk) => chunk.clauseNumber === '4.2'));
  assert.ok(chunks.every((chunk) => chunk.pageStart >= 4 && chunk.pageEnd <= 5));
  assert.deepEqual(chunks.map((chunk) => chunk.chunkIndex), chunks.map((_, index) => index));
});

test('table chunks keep the table header with each row group', () => {
  const header = 'ITEM | DESCRIPTION | UNIT';
  const rows = Array.from({ length: 5 }, (_, index) => (
    `ROW-${index + 1} | ${'material requirement '.repeat(5)} | EACH`
  ));
  const chunks = createDocumentChunks([{
    pageNumber: 8,
    text: [header, ...rows].join('\n'),
  }], { maxCharacters: 220, overlapCharacters: 25 });
  const tableChunks = chunks.filter((chunk) => chunk.content.includes('ROW-'));

  assert.ok(tableChunks.length > 1);
  assert.ok(tableChunks.every((chunk) => chunk.content.includes(header)));
  assert.ok(tableChunks.every((chunk) => chunk.pageStart === 8 && chunk.pageEnd === 8));
});

test('complete test-frequency tables stay together in one atomic chunk under normal chunk size', () => {
  const tableLines = [
    'Layer / Material | Test Parameter | Test Frequency | Acceptance Criteria',
    'Subgrade | Field Dry Density | 1 set per 3000 sqm | >= 97% MDD',
    'GSB | Gradation & PI | 1 test per 400 cum | LL <= 25%, PI <= 6%',
    'WMM | AIV & Density | 1 test per 200 cum | Density >= 98% MDD',
    'DBM | Marshall Stability | 1 test per 400 tonnes | Stability >= 9.0 kN',
    'Structural Concrete | Compressive Cubes | 1 set per 15 cum | >= fck + 4 MPa',
  ];
  const chunks = createDocumentChunks([
    { pageNumber: 2, text: `Clause 4.5 Routine Testing\n${tableLines.join('\n')}\nClause 4.6 Summary` },
  ], { maxCharacters: 4000, overlapCharacters: 400 });

  const tableChunks = chunks.filter((chunk) => chunk.content.includes('Layer / Material | Test Parameter'));
  assert.equal(tableChunks.length, 1);
  for (const row of tableLines) {
    assert.ok(tableChunks[0].content.includes(row), `Missing table row: ${row}`);
  }
});

test('OCR pages are isolated into exact-page chunks without adjacent filler text', () => {
  const chunks = createDocumentChunks([
    { pageNumber: 1, text: '1.1 Regular filler clause before scanned section.', isOcr: false },
    { pageNumber: 2, text: '9.8 Equipment Calibration\nEvery lab balance shall be calibrated every 6 months.', isOcr: true },
    { pageNumber: 3, text: '9.9 As-Built Drawings\nSigned drawings shall be preserved in the field office.', isOcr: true },
    { pageNumber: 4, text: '10.1 Regular closing note.', isOcr: false },
  ], { maxCharacters: 4000, overlapCharacters: 400 });

  assert.equal(chunks.length, 4);
  assert.equal(chunks[1].pageStart, 2);
  assert.equal(chunks[1].pageEnd, 2);
  assert.ok(chunks[1].content.includes('every 6 months'));
  assert.ok(!chunks[1].content.includes('filler clause'));
  assert.equal(chunks[2].pageStart, 3);
  assert.equal(chunks[2].pageEnd, 3);
});

test('Gemini sends one titled text chunk and validates configured dimensions', async () => {
  let requestUrl;
  let requestOptions;
  const values = Array.from({ length: 768 }, () => 0.25);
  const result = await createEmbedding('Clause 4.2 requires approval.', {
    title: 'Bridge Contract',
    apiKey: 'test-key',
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return new Response(JSON.stringify({ embedding: { values } }), { status: 200 });
    },
  });

  const requestBody = JSON.parse(requestOptions.body);
  assert.match(requestUrl, /models\/gemini-embedding-2:embedContent$/);
  assert.equal(requestOptions.headers['x-goog-api-key'], 'test-key');
  assert.equal(requestBody.model, 'models/gemini-embedding-2');
  assert.equal(requestBody.outputDimensionality, 768);
  assert.equal(
    requestBody.content.parts[0].text,
    'title: Bridge Contract | text: Clause 4.2 requires approval.',
  );
  assert.equal(result.length, 768);

  await assert.rejects(
    createEmbedding('text', {
      title: 'Bad response',
      apiKey: 'test-key',
      dimensions: 768,
      fetchImpl: async () => new Response(
        JSON.stringify({ embedding: { values: [0.1, 0.2] } }),
        { status: 200 },
      ),
    }),
    /expected 768 finite values/,
  );
});

test('Gemini retries a rate-limited chunk without sending the API key in the URL', async () => {
  let calls = 0;
  const values = Array.from({ length: 768 }, () => 0.5);
  await createEmbedding('retry this', {
    apiKey: 'test-key',
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) return new Response('', { status: 429, headers: { 'Retry-After': '0.001' } });
      return new Response(JSON.stringify({ embedding: { values } }), { status: 200 });
    },
  });

  assert.equal(calls, 2);
});

test('Qdrant validates vector dimensions and preserves chunk payload metadata', async () => {
  const requests = [];
  const qdrant = new QdrantService({
    baseUrl: 'http://qdrant.test',
    collection: 'unit-test',
    dimensions: 3,
    fetchImpl: async (url, options = {}) => {
      requests.push({ url, options });
      if (options.method === 'PUT') {
        return new Response(JSON.stringify({ result: { status: 'ok' } }), { status: 200 });
      }
      return new Response(JSON.stringify({
        result: { config: { params: { vectors: { size: 3 } } } },
      }), { status: 200 });
    },
  });

  await qdrant.ensureCollection();
  await qdrant.upsert([{
    id: '00000000-0000-4000-8000-000000000001',
    vector: [0.1, 0.2, 0.3],
    payload: {
      documentId: '00000000-0000-4000-8000-000000000002',
      documentVersionId: '00000000-0000-4000-8000-000000000003',
      documentType: 'CONTRACT',
      packageIds: ['00000000-0000-4000-8000-000000000004'],
      pageStart: 2,
      pageEnd: 3,
      clauseNumber: '4.2',
      chunkIndex: 0,
    },
  }]);

  const storedPoint = JSON.parse(
    requests.find((entry) => entry.url.endsWith('/points?wait=true')).options.body,
  ).points[0];
  assert.equal(storedPoint.payload.pageStart, 2);
  assert.equal(storedPoint.payload.pageEnd, 3);
  assert.equal(storedPoint.payload.clauseNumber, '4.2');
  assert.deepEqual(storedPoint.payload.packageIds, ['00000000-0000-4000-8000-000000000004']);
  await assert.rejects(
    qdrant.upsert([{ id: storedPoint.id, vector: [0.1, 0.2], payload: {} }]),
    /must contain 3 finite values/,
  );

  let searchBody;
  qdrant.fetchImpl = async (_url, options) => {
    searchBody = JSON.parse(options.body);
    return new Response(JSON.stringify({ result: { points: [{ id: 'active-point' }] } }), {
      status: 200,
    });
  };
  const matches = await qdrant.searchActiveVersions(
    [0.1, 0.2, 0.3],
    ['active-version', 'active-version'],
  );
  assert.deepEqual(matches, [{ id: 'active-point' }]);
  assert.deepEqual(
    searchBody.filter.must,
    [{ key: 'documentVersionId', match: { any: ['active-version'] } }],
  );
  assert.deepEqual(await qdrant.searchActiveVersions([0.1, 0.2, 0.3], []), []);
  await assert.rejects(
    qdrant.searchActiveVersions([0.1, 0.2, 0.3], ['active-version'], 0),
    /limit must be an integer/,
  );
});

test('QdrantService sends api-key header across collection checks and vector operations', async () => {
  const seenHeaders = [];
  const qdrant = new QdrantService({
    baseUrl: 'https://cloud.qdrant.example',
    apiKey: 'secret-qdrant-key',
    collection: 'cloud-col',
    dimensions: 3,
    fetchImpl: async (_url, options = {}) => {
      seenHeaders.push(options.headers ?? {});
      if (options.method === 'PUT') {
        return new Response(JSON.stringify({ result: { status: 'ok' } }), { status: 200 });
      }
      return new Response(JSON.stringify({
        result: { config: { params: { vectors: { size: 3 } } } },
      }), { status: 200 });
    },
  });

  await qdrant.ensureCollection();
  assert.ok(seenHeaders.length >= 3);
  for (const headers of seenHeaders) {
    assert.equal(headers['api-key'], 'secret-qdrant-key');
  }
});

test('BackblazeB2Storage uses private S3 operations, maps 404 to ENOENT, and preserves local rollback', async () => {
  const store = new Map();
  const commands = [];
  const mockS3 = {
    send: async (command) => {
      commands.push(command);
      const name = command.constructor.name;
      if (name === 'PutObjectCommand') {
        store.set(command.input.Key, {
          body: Buffer.from(command.input.Body),
          contentType: command.input.ContentType,
          metadata: command.input.Metadata,
        });
        return { ETag: '"etag-1"' };
      }
      if (name === 'HeadObjectCommand') {
        const entry = store.get(command.input.Key);
        if (!entry) {
          const err = new Error('NotFound');
          err.$metadata = { httpStatusCode: 404 };
          throw err;
        }
        return {
          ContentLength: entry.body.length,
          ContentType: entry.contentType,
          Metadata: entry.metadata,
          ETag: '"etag-1"',
        };
      }
      if (name === 'GetObjectCommand') {
        const entry = store.get(command.input.Key);
        if (!entry) {
          const err = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          throw err;
        }
        return { Body: { transformToByteArray: async () => new Uint8Array(entry.body) } };
      }
      if (name === 'DeleteObjectCommand') {
        store.delete(command.input.Key);
        return {};
      }
      throw new Error(`Unexpected command ${name}`);
    },
  };

  const b2 = new BackblazeB2Storage({
    keyId: '0050123456789abcdef000001',
    applicationKey: 'K005testApplicationKeySecretValue',
    endpoint: 'https://s3.us-east-005.backblazeb2.com',
    bucketName: 'private-test-bucket',
    region: 'us-east-005',
    s3Client: mockS3,
  });

  const docId = '11111111-1111-4111-8111-111111111111';
  const samplePdf = Buffer.from('%PDF-1.7\n% B2 unit test\n%%EOF');
  const key = await b2.save(samplePdf, { documentId: docId, fileName: 'contract.pdf', sha256: 'abc123' });
  assert.match(key, /^documents\/11111111-1111-4111-8111-111111111111\/[0-9a-f-]+\.pdf$/);

  const head = await b2.head(key);
  assert.equal(head.exists, true);
  assert.equal(head.sizeBytes, samplePdf.length);
  assert.equal(head.contentType, 'application/pdf');
  assert.equal(head.metadata['original-filename'], 'contract.pdf');

  const readBack = await b2.read(key);
  assert.equal(readBack.toString(), samplePdf.toString());

  await b2.remove(key);
  const afterDeleteHead = await b2.head(key);
  assert.equal(afterDeleteHead.exists, false);

  await assert.rejects(() => b2.read(key), (err) => err?.code === 'ENOENT');
  await assert.rejects(() => b2.read('../escape.pdf'), /Invalid document storage key/);

  // LocalDocumentStorage rollback compatibility for documents/<docId>/<uuid>.pdf keys
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'infradocs-local-rollback-'));
  try {
    const fileUuid = '22222222-2222-4222-8222-222222222222.pdf';
    await writeFile(path.join(tmpDir, fileUuid), samplePdf);
    const local = new LocalDocumentStorage(tmpDir);
    const loaded = await local.read(`documents/${docId}/${fileUuid}`);
    assert.equal(loaded.toString(), samplePdf.toString());
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('buildSafeFailureRecord redacts API keys and preserves structured provider error details', () => {
  const fakeKey = 'AQ.Ab8RN6SuperSecretKeyValue1234567890';
  const rawMessage = `Request failed for https://example.test/v1beta?key=${fakeKey} with Bearer secretTokenXYZ and postgres://user:pass@db.example.com:5432/app`;
  const redacted = redactSecrets(rawMessage, [fakeKey]);
  assert.ok(!redacted.includes(fakeKey));
  assert.ok(!redacted.includes('secretTokenXYZ'));
  assert.ok(!redacted.includes('user:pass'));

  const error = Object.assign(new Error('Provider error'), {
    status: 503,
    provider: 'gemini',
    providerStatus: 429,
    providerCode: 'RESOURCE_EXHAUSTED',
    providerDetail: {
      category: 'quota-exhausted',
      providerMessage: `Quota exceeded for key ${fakeKey}`,
      quotaMetric: 'generativelanguage.googleapis.com/embed_content_free_tier_requests',
      retryDelay: '56287s',
    },
  });
  const record = buildSafeFailureRecord({
    event: 'gemini.embedding.http.failed',
    stage: 'failed',
    error,
    extraSecrets: [fakeKey],
  });
  const serialized = JSON.stringify(record);
  assert.ok(!serialized.includes(fakeKey));
  assert.equal(record.providerStatus, 429);
  assert.equal(record.providerCode, 'RESOURCE_EXHAUSTED');
  assert.equal(record.providerDetail.category, 'quota-exhausted');
  assert.equal(record.providerDetail.retryDelay, '56287s');
});

test('createEmbedding captures connect timeouts and HTTP error bodies while redacting secrets', async () => {
  const fakeSecret = 'AIzaSyTestSecretKeyValue1234567890123';
  const originalConsoleError = console.error;
  const loggedLines = [];
  console.error = (line) => loggedLines.push(String(line));
  try {
    await assert.rejects(
      createEmbedding('timeout probe', {
        apiKey: fakeSecret,
        delay: async () => {},
        fetchImpl: async () => {
          const networkError = new TypeError('fetch failed');
          networkError.cause = Object.assign(new Error('Connect Timeout Error'), {
            name: 'ConnectTimeoutError',
            code: 'UND_ERR_CONNECT_TIMEOUT',
            address: '2001:4860:4840:400::',
            port: 443,
          });
          throw networkError;
        },
      }),
      (err) => {
        assert.equal(err.status, 503);
        assert.equal(err.providerCode, 'UND_ERR_CONNECT_TIMEOUT');
        assert.equal(err.providerDetail.category, 'connect-timeout');
        assert.equal(err.providerDetail.causePort, 443);
        assert.ok(err.cause instanceof TypeError);
        return true;
      },
    );

    await assert.rejects(
      createEmbedding('forbidden probe', {
        apiKey: fakeSecret,
        delay: async () => {},
        fetchImpl: async () => new Response(JSON.stringify({
          error: {
            code: 403,
            status: 'PERMISSION_DENIED',
            message: `API key ${fakeSecret} is not allowed`,
          },
        }), { status: 403 }),
      }),
      (err) => {
        assert.equal(err.status, 502);
        assert.equal(err.providerStatus, 403);
        assert.equal(err.providerCode, 'PERMISSION_DENIED');
        assert.equal(err.providerDetail.category, 'auth-permission-error');
        assert.ok(!err.providerDetail.providerMessage.includes(fakeSecret));
        return true;
      },
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.ok(loggedLines.length >= 2);
  for (const line of loggedLines) {
    assert.ok(!line.includes(fakeSecret));
  }
});
