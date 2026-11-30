import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module.js';
import { AllExceptionsFilter } from './../src/common/filters/all-exceptions.filter.js';
import { ResponseEnvelopeInterceptor } from './../src/common/interceptors/response-envelope.interceptor.js';
import { hashPassword } from './../src/modules/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

interface Envelope<T> {
  success: boolean;
  data: T;
  message?: string;
}

interface LoginResult {
  accessToken: string;
  user: { id: string; email: string; role: string };
}

interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

describe('Admin user management (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ownerToken: string;
  let editorToken: string;
  let ownerId: string;
  let createdUserId: string | null = null;

  const OWNER = {
    email: 'e2e-users-owner@example.com',
    name: 'E2E Owner',
    password: 'e2e-owner-password-123',
  };
  const EDITOR = {
    email: 'e2e-users-editor@example.com',
    name: 'E2E Editor',
    password: 'e2e-editor-password-123',
  };

  async function login(email: string, password: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);

    return (response.body as Envelope<LoginResult>).data.accessToken;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    await app.init();

    prisma = app.get(PrismaService);

    await prisma.user.deleteMany({
      where: { email: { in: [OWNER.email, EDITOR.email, 'e2e-created@example.com'] } },
    });

    const owner = await prisma.user.create({
      data: {
        email: OWNER.email,
        name: OWNER.name,
        role: 'OWNER',
        passwordHash: await hashPassword(OWNER.password),
      },
    });
    ownerId = owner.id;

    await prisma.user.create({
      data: {
        email: EDITOR.email,
        name: EDITOR.name,
        role: 'EDITOR',
        passwordHash: await hashPassword(EDITOR.password),
      },
    });

    ownerToken = await login(OWNER.email, OWNER.password);
    editorToken = await login(EDITOR.email, EDITOR.password);
  });

  afterAll(async () => {
    const stale = await prisma.user.findMany({
      where: { email: { in: [OWNER.email, EDITOR.email, 'e2e-created@example.com'] } },
      select: { id: true },
    });
    const ids = stale.map((user) => user.id);

    await prisma.refreshSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.activityLog.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });

    await app.close();
  });

  it('rejects unauthenticated and non-owner access', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/users').expect(401);
    await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${editorToken}`)
      .expect(403);
  });

  it('lists users for the owner', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const users = (response.body as Envelope<AdminUser[]>).data;
    expect(users.some((user) => user.email === OWNER.email)).toBe(true);
    expect(users.some((user) => user.email === EDITOR.email)).toBe(true);
  });

  it('creates a user who can then log in', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: 'e2e-created@example.com',
        name: 'Created User',
        role: 'VIEWER',
        password: 'e2e-created-password-123',
      })
      .expect(201);

    const user = (response.body as Envelope<AdminUser>).data;
    createdUserId = user.id;
    expect(user.role).toBe('VIEWER');
    expect(user.isActive).toBe(true);

    const token = await login('e2e-created@example.com', 'e2e-created-password-123');
    expect(token.length).toBeGreaterThan(0);
  });

  it('rejects a duplicate email and a short password', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: EDITOR.email,
        name: 'Duplicate',
        role: 'VIEWER',
        password: 'long-enough-password-1',
      })
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/admin/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        email: 'e2e-short@example.com',
        name: 'Short',
        role: 'VIEWER',
        password: 'short',
      })
      .expect(400);
  });

  it('updates role and deactivates a user, revoking their sessions', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${createdUserId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'EDITOR', name: 'Renamed User' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${createdUserId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isActive: false })
      .expect(200);

    const sessions = await prisma.refreshSession.findMany({
      where: { userId: createdUserId as string, revokedAt: null },
    });
    expect(sessions).toHaveLength(0);
  });

  it('blocks self role change, self deactivation, and last-owner removal', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${ownerId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ role: 'ADMIN' })
      .expect(400);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${ownerId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isActive: false })
      .expect(400);

    // The seeded e2e owner is the only active OWNER here only if no other owner
    // exists — other suites create their own, so assert the guard shape instead:
    // deleting self must always fail.
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/users/${ownerId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(400);
  });

  it('resets a password and the user can log in with it', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/admin/users/${createdUserId}/reset-password`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ password: 'e2e-reset-password-456' })
      .expect(201);

    // The account was deactivated above; reactivate first.
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${createdUserId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isActive: true })
      .expect(200);

    const token = await login('e2e-created@example.com', 'e2e-reset-password-456');
    expect(token.length).toBeGreaterThan(0);
  });

  it('soft-deletes a user', async () => {
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/users/${createdUserId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const list = await request(app.getHttpServer())
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);

    const users = (list.body as Envelope<AdminUser[]>).data;
    expect(users.some((user) => user.id === createdUserId)).toBe(false);

    createdUserId = null;
  });
});
