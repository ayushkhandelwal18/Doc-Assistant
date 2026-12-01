import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { seedDemoAccounts, demoUsers } from '../prisma/seed.js';

let server;
let baseUrl;
let seededDocuments = [];
let documentIds = {};

async function request(path, { method = 'GET', cookie, body } = {}) {
  const headers = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (cookie) {
    headers.Cookie = cookie;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();

  return {
    response,
    data: text ? JSON.parse(text) : null,
    cookie: response.headers.get('set-cookie')?.split(';', 1)[0],
  };
}

async function login(email, password) {
  return request('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
}

before(async () => {
  await seedDemoAccounts();

  const packages = await prisma.package.findMany({
    where: { code: { in: ['PKG-01', 'PKG-02'] } },
    select: { id: true, code: true },
  });
  const packageIds = new Map(packages.map((packageRecord) => [packageRecord.code, packageRecord.id]));

  seededDocuments = await prisma.document.createManyAndReturn({
    data: [
      {
        title: 'Temporary RBAC test document for PKG-01',
        type: 'OTHER',
        status: 'READY',
        packageId: packageIds.get('PKG-01'),
      },
      {
        title: 'Temporary RBAC test document for PKG-02',
        type: 'OTHER',
        status: 'READY',
        packageId: packageIds.get('PKG-02'),
      },
    ],
    select: { id: true, title: true },
  });

  documentIds = {
    own: seededDocuments.find((document) => document.title.endsWith('PKG-01')).id,
    other: seededDocuments.find((document) => document.title.endsWith('PKG-02')).id,
  };

  server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (seededDocuments.length) {
    await prisma.document.deleteMany({
      where: { id: { in: seededDocuments.map((document) => document.id) } },
    });
  }

  if (server) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }

  await prisma.$disconnect();
});

test('authentication and role-based package access', async (t) => {
  const sessions = {};

  await t.test('admin login succeeds and returns no password hash', async () => {
    const result = await login('admin@gmail.com', 'admin123');
    assert.equal(result.response.status, 200);
    assert.equal(result.data.user.role, 'ADMIN');
    assert.equal(result.data.user.isDemoAccount, true);
    assert.equal(result.data.user.passwordHash, undefined);
    assert.match(result.cookie, /^infradocs_session=/);
    sessions.admin = result.cookie;
  });

  await t.test('Head Office login succeeds', async () => {
    const result = await login('headoffice@gmail.com', 'head123');
    assert.equal(result.response.status, 200);
    assert.equal(result.data.user.role, 'HEAD_OFFICE');
    sessions.headOffice = result.cookie;
  });

  await t.test('all engineer demo accounts can log in', async () => {
    for (const user of demoUsers.filter((entry) => entry.role === 'ENGINEER')) {
      const result = await login(user.email, user.password);
      assert.equal(result.response.status, 200, user.email);
      assert.equal(result.data.user.role, 'ENGINEER');
      sessions[user.email] = result.cookie;
    }
  });

  await t.test('wrong password is rejected with a safe message', async () => {
    const result = await login('admin@gmail.com', 'wrong-password');
    assert.equal(result.response.status, 401);
    assert.equal(result.data.error, 'Invalid email or password.');
  });

  await t.test('missing JWT cookie is rejected', async () => {
    const result = await request('/api/auth/me');
    assert.equal(result.response.status, 401);
    assert.equal(result.data.error, 'Authentication required.');
  });

  await t.test('engineers see only assigned packages and documents', async () => {
    const cookie = sessions['engineer1@gmail.com'];
    const packages = await request('/api/packages', { cookie });
    assert.deepEqual(packages.data.packages.map((item) => item.code), ['PKG-01']);

    const documents = await request('/api/documents', { cookie });
    assert.deepEqual(documents.data.documents.map((item) => item.id), [documentIds.own]);

    const restrictedDocument = await request(`/api/documents/${documentIds.other}`, { cookie });
    assert.equal(restrictedDocument.response.status, 404);
  });

  await t.test('Head Office can access all packages', async () => {
    const result = await request('/api/packages', { cookie: sessions.headOffice });
    assert.deepEqual(
      result.data.packages.map((item) => item.code),
      ['PKG-01', 'PKG-02', 'PKG-03'],
    );
  });

  await t.test('engineers and Head Office cannot access admin user management', async () => {
    const engineerResult = await request('/api/admin/users', {
      cookie: sessions['engineer1@gmail.com'],
    });
    const headOfficeResult = await request('/api/admin/users', {
      cookie: sessions.headOffice,
    });
    assert.equal(engineerResult.response.status, 403);
    assert.equal(headOfficeResult.response.status, 403);
  });

  await t.test('user and login responses never include password hashes', async () => {
    const currentUser = await request('/api/auth/me', { cookie: sessions.admin });
    const users = await request('/api/admin/users', { cookie: sessions.admin });
    assert.equal(currentUser.data.user.passwordHash, undefined);
    assert.ok(users.data.users.length >= 5);
    assert.ok(users.data.users.every((user) => user.passwordHash === undefined));
  });

  await t.test('re-running the seed does not duplicate demo users or assignments', async () => {
    await seedDemoAccounts();
    await seedDemoAccounts();

    const emails = demoUsers.map((user) => user.email);
    const users = await prisma.user.findMany({
      where: { email: { in: emails } },
      select: {
        email: true,
        assignedPackages: { select: { package: { select: { code: true } } } },
      },
    });

    assert.equal(users.length, 5);
    assert.equal(
      users.find((user) => user.email === 'engineer1@gmail.com').assignedPackages.length,
      1,
    );
    assert.equal(
      users.find((user) => user.email === 'engineer2@gmail.com').assignedPackages[0].package.code,
      'PKG-02',
    );
    assert.equal(
      users.find((user) => user.email === 'engineer3@gmail.com').assignedPackages[0].package.code,
      'PKG-03',
    );
  });

  await t.test('admin cannot grant an elevated role through engineer creation', async () => {
    const result = await request('/api/admin/users', {
      method: 'POST',
      cookie: sessions.admin,
      body: {
        email: 'escalation-attempt@example.com',
        fullName: 'Role Escalation Attempt',
        password: 'safe-password-123',
        packageCodes: [],
        role: 'ADMIN',
      },
    });
    assert.equal(result.response.status, 400);
  });
});
