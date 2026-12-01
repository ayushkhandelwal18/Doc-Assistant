import app from './app.js';
import { config } from './config/env.js';

const server = app.listen(config.port, () => {
  console.log(`InfraDocs API listening on port ${config.port}.`);
});

server.on('error', (error) => {
  console.error('Failed to start the InfraDocs API.', error);
  process.exitCode = 1;
});
