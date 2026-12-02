import app from './app.js';
import { config } from './config/env.js';
import { logSafeFailure } from './utils/safe-diagnostics.js';

const server = app.listen(config.port, () => {
  console.log(`InfraDocs API listening on port ${config.port}.`);
});

server.on('error', (error) => {
  logSafeFailure({
    event: 'api.start.failed',
    stage: 'startup',
    error,
  });
  process.exitCode = 1;
});
