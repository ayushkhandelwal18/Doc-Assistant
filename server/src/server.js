import app from './app.js';
import { config } from './config/env.js';
import { prisma } from './config/prisma.js';
import { documentIndexingRunner } from './services/document-indexing-runner.service.js';
import { recoverStaleDocumentJobs } from './services/document-job.service.js';
import { logSafeFailure } from './utils/safe-diagnostics.js';

try {
  const recovered = await recoverStaleDocumentJobs(prisma, {
    maxAgeMs: 0,
    reasonMessage: 'Server restarted while indexing was in progress; click Process / Start Indexing to resume.',
  });
  if (recovered > 0) {
    console.info(`Recovered ${recovered} interrupted document indexing job(s) on startup.`);
  }
} catch (error) {
  logSafeFailure({
    event: 'document.startup-recovery.failed',
    stage: 'startup-recovery',
    error,
  });
}

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`InfraDocs API listening on 0.0.0.0:${config.port}.`);
});

server.on('error', (error) => {
  logSafeFailure({
    event: 'api.start.failed',
    stage: 'startup',
    error,
  });
  process.exitCode = 1;
});

async function shutdown() {
  await new Promise((resolve) => server.close(resolve));
  await documentIndexingRunner.waitForIdle().catch(() => {});
  await prisma.$disconnect().catch(() => {});
  process.exit(0);
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
