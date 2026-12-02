import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { after, before, test } from 'node:test';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { seedDemoAccounts, demoUsers } from '../prisma/seed.js';

let server;
let baseUrl;
let seededDocuments = [];
let documentIds = {};
let createdTestPackageId;
let createdTestUserId;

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
    setCookieHeader: response.headers.get('set-cookie'),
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

  if (createdTestPackageId) {
    await prisma.package.delete({ where: { id: createdTestPackageId } });
  }

  if (createdTestUserId) {
    await prisma.user.delete({ where: { id: createdTestUserId } });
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
    assert.match(result.setCookieHeader, /HttpOnly/i);
    assert.match(result.setCookieHeader, /SameSite=Lax/i);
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

    const invalidToken = await request('/api/auth/me', {
      cookie: 'infradocs_session=not-a-valid-token',
    });
    assert.equal(invalidToken.response.status, 401);
  });

  await t.test('engineers see only assigned packages and documents', async () => {
    const cookie = sessions['engineer1@gmail.com'];
    const packages = await request('/api/packages', { cookie });
    assert.deepEqual(packages.data.packages.map((item) => item.code), ['PKG-01']);

    const documents = await request('/api/documents', { cookie });
    const accessibleDocumentIds = new Set(documents.data.documents.map((item) => item.id));
    assert.equal(accessibleDocumentIds.has(documentIds.own), true);
    assert.equal(accessibleDocumentIds.has(documentIds.other), false);

    const restrictedDocument = await request(`/api/documents/${documentIds.other}`, { cookie });
    assert.equal(restrictedDocument.response.status, 404);
  });

  await t.test('Head Office can access all packages', async () => {
    const result = await request('/api/packages', { cookie: sessions.headOffice });
    assert.deepEqual(
      result.data.packages.map((item) => item.code),
      ['PKG-01', 'PKG-02', 'PKG-03'],
    );

    const documents = await request('/api/documents', { cookie: sessions.headOffice });
    const accessibleDocumentIds = new Set(documents.data.documents.map((document) => document.id));
    assert.equal(accessibleDocumentIds.has(documentIds.own), true);
    assert.equal(accessibleDocumentIds.has(documentIds.other), true);
  });

  await t.test('only admins can create and update packages', async () => {
    const engineerResult = await request('/api/packages', {
      method: 'POST',
      cookie: sessions['engineer1@gmail.com'],
      body: { code: 'PKG-TEST-RBAC', name: 'Temporary test package' },
    });
    assert.equal(engineerResult.response.status, 403);

    const engineerUpdate = await request('/api/packages/00000000-0000-4000-8000-000000000001', {
      method: 'PATCH',
      cookie: sessions['engineer1@gmail.com'],
      body: { name: 'Unauthorized package edit' },
    });
    assert.equal(engineerUpdate.response.status, 403);

    const adminResult = await request('/api/packages', {
      method: 'POST',
      cookie: sessions.admin,
      body: { code: 'PKG-TEST-RBAC', name: 'Temporary test package' },
    });
    assert.equal(adminResult.response.status, 201);
    createdTestPackageId = adminResult.data.package.id;

    const updateResult = await request(`/api/packages/${createdTestPackageId}`, {
      method: 'PATCH',
      cookie: sessions.admin,
      body: { name: 'Updated temporary test package' },
    });
    assert.equal(updateResult.response.status, 200);
    assert.equal(updateResult.data.package.name, 'Updated temporary test package');
  });

  await t.test('admins can create package-scoped engineers without exposing hashes', async () => {
    const body = {
      email: `rbac-test-${Date.now()}@example.com`,
      fullName: 'Temporary RBAC Test Engineer',
      password: 'temporary-password-123',
      packageCodes: ['PKG-01', 'PKG-03'],
    };

    const engineerResult = await request('/api/admin/users', {
      method: 'POST',
      cookie: sessions['engineer1@gmail.com'],
      body,
    });
    assert.equal(engineerResult.response.status, 403);

    const adminResult = await request('/api/admin/users', {
      method: 'POST',
      cookie: sessions.admin,
      body,
    });
    assert.equal(adminResult.response.status, 201);
    assert.equal(adminResult.data.user.role, 'ENGINEER');
    assert.equal(adminResult.data.user.passwordHash, undefined);
    assert.deepEqual(
      adminResult.data.user.assignedPackages.map(({ package: packageRecord }) => packageRecord.code).sort(),
      ['PKG-01', 'PKG-03'],
    );
    createdTestUserId = adminResult.data.user.id;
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

    const adminFeedback = await request('/api/admin/feedback', { cookie: sessions.admin });
    const headOfficeFeedback = await request('/api/admin/feedback', { cookie: sessions.headOffice });
    assert.equal(adminFeedback.response.status, 200);
    assert.equal(headOfficeFeedback.response.status, 403);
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

  await t.test('demo passwords are stored as bcrypt hashes', async () => {
    const emails = demoUsers.map((user) => user.email);
    const storedUsers = await prisma.user.findMany({
      where: { email: { in: emails } },
      select: { email: true, passwordHash: true },
    });

    for (const demoUser of demoUsers) {
      const storedUser = storedUsers.find((user) => user.email === demoUser.email);
      assert.notEqual(storedUser.passwordHash, demoUser.password);
      assert.match(storedUser.passwordHash, /^\$2[aby]\$12\$/);
      assert.equal(await bcrypt.compare(demoUser.password, storedUser.passwordHash), true);
    }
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

    const publicRegistration = await request('/api/auth/register', {
      method: 'POST',
      body: {
        email: 'public-admin@example.com',
        password: 'safe-password-123',
        role: 'ADMIN',
      },
    });
    assert.equal(publicRegistration.response.status, 404);
  });

  await t.test('demo seed refuses to run in production', async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await assert.rejects(
        seedDemoAccounts(),
        /Development demo accounts must never be seeded in production\./,
      );
    } finally {
      if (originalNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = originalNodeEnv;
      }
    }
  });

  await t.test('login rate limit returns a safe 429 response', async () => {
    const allowedAttempts = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      allowedAttempts.push(await login('admin@gmail.com', 'incorrect-password'));
    }
    assert.ok(allowedAttempts.every((result) => result.response.status === 401));

    const limitedAttempt = await login('admin@gmail.com', 'incorrect-password');
    assert.equal(limitedAttempt.response.status, 429);
    assert.equal(limitedAttempt.data.error, 'Too many login attempts. Please try again later.');
  });

  await t.test('logout clears the HttpOnly session cookie', async () => {
    const result = await request('/api/auth/logout', {
      method: 'POST',
      cookie: sessions.admin,
    });
    assert.equal(result.response.status, 204);
    assert.match(result.setCookieHeader, /infradocs_session=;/);
    assert.match(result.setCookieHeader, /HttpOnly/i);
  });
});
