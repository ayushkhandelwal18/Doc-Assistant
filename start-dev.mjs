import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const buildFlag = process.argv.includes('--build');
const skipCorpus = process.argv.includes('--skip-corpus');

function runStep(command, args, cwd = rootDir) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status}): ${command} ${args.join(' ')}`);
  }
}

async function waitForUrl(url, label, timeoutMs = 45_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function prefixStream(stream, prefix, target) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length) target.write(`[${prefix}] ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length) target.write(`[${prefix}] ${buffer}\n`);
  });
}

function spawnService(label, command, args, cwd) {
  const child = spawn(command, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });
  prefixStream(child.stdout, label, process.stdout);
  prefixStream(child.stderr, label, process.stderr);
  return child;
}

async function main() {
  console.log('[startup] Starting PostgreSQL, Qdrant, and PDF/OCR containers...');
  const composeArgs = buildFlag ? ['compose', 'up', '-d', '--build'] : ['compose', 'up', '-d'];
  runStep('docker', composeArgs);

  await waitForUrl('http://127.0.0.1:6333/readyz', 'Qdrant');
  await waitForUrl('http://127.0.0.1:8001/health', 'PDF/OCR service');
  console.log('[startup] Infrastructure services are healthy.');

  console.log('[startup] Running Prisma generate, migrate deploy, and demo seed...');
  runStep('npm', ['--prefix', 'server', 'run', 'prisma:generate']);
  runStep('npm', ['--prefix', 'server', 'run', 'db:deploy']);
  runStep('npm', ['--prefix', 'server', 'run', 'db:seed']);

  const manifestPath = path.join(rootDir, 'server', 'sample-pdfs', 'manifest.json');
  if (!skipCorpus && existsSync(manifestPath)) {
    console.log('[startup] Verifying sample corpus (idempotent seed)...');
    runStep('node', ['server/scripts/seed-sample-corpus.js']);
  }

  console.log('[startup] Launching API server (3000) and React client (5173)...');
  console.log('[startup] Upload PDFs in Admin Document Management and click "Process / Start Indexing" to index them.');
  const children = [
    spawnService('api', 'npm', ['--prefix', 'server', 'start'], rootDir),
    spawnService('client', 'npm', ['--prefix', 'client', 'run', 'dev'], rootDir),
  ];

  const shutdown = () => {
    console.log('\n[startup] Shutting down API and client processes...');
    for (const child of children) {
      if (!child.killed) child.kill('SIGTERM');
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await Promise.race(
    children.map((child, idx) => new Promise((resolve) => {
      child.on('exit', (code) => {
        console.error(`[startup] Service #${idx + 1} exited with code ${code ?? 0}.`);
        resolve(code);
      });
    })),
  );
  shutdown();
}

main().catch((error) => {
  console.error('[startup] Failed:', error.message);
  process.exit(1);
});
