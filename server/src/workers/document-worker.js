import { prisma } from '../config/prisma.js';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  claimNextDocumentJob,
  recordDocumentJobFailure,
} from '../services/document-job.service.js';
import { CancelledDocumentJobError, processDocumentJob } from '../services/document-processing.service.js';
import { logSafeFailure } from '../utils/safe-diagnostics.js';

const pollMilliseconds = 1000;
let running = true;

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function runDocumentWorker({
  database = prisma,
  processJob = processDocumentJob,
  pollInterval = pollMilliseconds,
} = {}) {
  while (running) {
    let job;
    try {
      job = await claimNextDocumentJob(database);
    } catch (error) {
      logSafeFailure({
        event: 'document.worker.claim.failed',
        stage: 'claim',
        error,
      });
      await wait(pollInterval);
      continue;
    }

    if (!job) {
      await wait(pollInterval);
      continue;
    }

    try {
      await processJob(job.id);
      console.info(`Document job ${job.id} completed.`);
    } catch (error) {
      if (error instanceof CancelledDocumentJobError) {
        console.info(`Document job ${job.id} was cancelled.`);
        continue;
      }

      const result = await recordDocumentJobFailure(job.id, error, database);
      if (result) {
        logSafeFailure({
          event: 'document.worker.job.failed',
          resourceId: job.id,
          stage: result.status.toLocaleLowerCase(),
          error,
        });
      }
    }
  }
}

process.once('SIGINT', () => {
  running = false;
});
process.once('SIGTERM', () => {
  running = false;
});

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runDocumentWorker()
    .catch((error) => {
      logSafeFailure({
        event: 'document.worker.stopped',
        stage: 'shutdown',
        error,
      });
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
