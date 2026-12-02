import { config } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { HttpError } from '../utils/http-error.js';
import { logSafeFailure } from '../utils/safe-diagnostics.js';
import {
  claimDocumentJobByDocumentId,
  recordDocumentJobFailure,
} from './document-job.service.js';
import {
  CancelledDocumentJobError,
  processDocumentJob,
} from './document-processing.service.js';

export class DocumentIndexingRunner {
  constructor({
    database = prisma,
    claimByDocumentId = claimDocumentJobByDocumentId,
    processJob = processDocumentJob,
    recordFailure = recordDocumentJobFailure,
    maxConcurrency = config.maxConcurrentIndexingJobs,
    maxPendingQueue = 25,
  } = {}) {
    this.database = database;
    this.claimByDocumentId = claimByDocumentId;
    this.processJob = processJob;
    this.recordFailure = recordFailure;
    this.maxConcurrency = maxConcurrency;
    this.maxPendingQueue = maxPendingQueue;
    this.activeByDocumentId = new Map();
    this.pendingDocumentIds = [];
    this.activePromises = new Set();
    this.claimingCount = 0;
  }

  getProgress(documentId) {
    const active = this.activeByDocumentId.get(documentId);
    if (active) {
      return { state: 'running', stage: active.stage, jobId: active.jobId };
    }
    if (this.pendingDocumentIds.includes(documentId)) {
      return { state: 'queued', stage: 'waiting-for-slot', jobId: null };
    }
    return null;
  }

  async startProcessingDocument(documentId) {
    if (this.activeByDocumentId.has(documentId) || this.pendingDocumentIds.includes(documentId)) {
      throw new HttpError(409, 'Document indexing is already in progress.');
    }

    if ((this.activeByDocumentId.size + this.claimingCount) >= this.maxConcurrency) {
      if (this.pendingDocumentIds.length >= this.maxPendingQueue) {
        throw new HttpError(429, 'Too many indexing jobs are queued. Try again once active jobs finish.');
      }

      const document = await this.database.document.findFirst({
        where: { id: documentId, deletedAt: null },
        select: {
          id: true,
          activeVersionId: true,
          versions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: {
              id: true,
              status: true,
              job: { select: { id: true, status: true } },
            },
          },
        },
      });
      if (!document || !document.versions[0]) {
        throw new HttpError(404, 'Document not found.');
      }
      const latest = document.versions[0];
      if (latest.id === document.activeVersionId && latest.status === 'READY') {
        throw new HttpError(409, 'This document version is already indexed and ready.');
      }
      if (latest.job?.status === 'PROCESSING') {
        throw new HttpError(409, 'Document indexing is already in progress.');
      }
      if (!['QUEUED', 'FAILED'].includes(latest.status)) {
        throw new HttpError(409, 'This document version is not eligible for processing.');
      }

      this.pendingDocumentIds.push(documentId);
      return {
        queuedForSlot: true,
        job: latest.job,
      };
    }

    const claimResult = await this.claimByDocumentId(documentId, this.database);
    if (claimResult.outcome === 'not-found') {
      throw new HttpError(404, 'Document not found.');
    }
    if (claimResult.outcome === 'already-processing') {
      throw new HttpError(409, 'Document indexing is already in progress.');
    }
    if (claimResult.outcome === 'already-ready') {
      throw new HttpError(409, 'This document version is already indexed and ready.');
    }

    this.launchClaimedJob(claimResult.job);
    return {
      queuedForSlot: false,
      job: {
        id: claimResult.job.id,
        status: claimResult.job.status,
      },
    };
  }

  launchClaimedJob(claimedJob) {
    const tracker = {
      jobId: claimedJob.id,
      documentId: claimedJob.documentId,
      documentVersionId: claimedJob.documentVersionId,
      stage: 'starting',
    };
    this.activeByDocumentId.set(claimedJob.documentId, tracker);

    const taskPromise = (async () => {
      try {
        await this.processJob(claimedJob.id, {
          database: this.database,
          onStage: (stage) => {
            tracker.stage = stage;
          },
        });
      } catch (error) {
        if (!(error instanceof CancelledDocumentJobError)) {
          try {
            const result = await this.recordFailure(
              claimedJob.id,
              error,
              this.database,
              new Date(),
              { immediateFailure: true },
            );
            if (result) {
              logSafeFailure({
                event: 'document.indexing.failed',
                resourceId: claimedJob.id,
                stage: result.status.toLocaleLowerCase(),
                error,
              });
            }
          } catch (recordError) {
            logSafeFailure({
              event: 'document.indexing.failure-record.failed',
              resourceId: claimedJob.id,
              stage: 'failure-recording',
              error: recordError,
            });
          }
        }
      } finally {
        this.activeByDocumentId.delete(claimedJob.documentId);
        this.activePromises.delete(taskPromise);
        this.drainPendingQueue();
      }
    })();

    this.activePromises.add(taskPromise);
    return taskPromise;
  }

  drainPendingQueue() {
    while (
      (this.activeByDocumentId.size + this.claimingCount) < this.maxConcurrency
      && this.pendingDocumentIds.length > 0
    ) {
      const nextDocumentId = this.pendingDocumentIds.shift();
      this.claimingCount += 1;
      this.claimByDocumentId(nextDocumentId, this.database)
        .then((claimResult) => {
          if (claimResult.outcome === 'claimed' && claimResult.job) {
            this.launchClaimedJob(claimResult.job);
          }
        })
        .catch((error) => {
          logSafeFailure({
            event: 'document.indexing.queued-claim.failed',
            resourceId: nextDocumentId,
            stage: 'queued-claim',
            error,
          });
        })
        .finally(() => {
          this.claimingCount = Math.max(0, this.claimingCount - 1);
          this.drainPendingQueue();
        });
    }
  }

  async waitForIdle() {
    while (
      this.activePromises.size > 0
      || this.pendingDocumentIds.length > 0
      || this.claimingCount > 0
    ) {
      const pending = [...this.activePromises];
      if (!pending.length) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        continue;
      }
      await Promise.allSettled(pending);
    }
  }
}

export const documentIndexingRunner = new DocumentIndexingRunner();
