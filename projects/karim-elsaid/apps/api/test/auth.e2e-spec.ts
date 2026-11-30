import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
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
}

interface LoginResult {
  accessToken: string;
  expiresIn: number;
  user: { id: string; email: string; role: string };
}

const PASSWORD = 'e2e-auth-password-123';
const NEW_PASSWORD = 'e2e-auth-password-456';
const REFRESH_COOKIE = 'km_refresh';

const ACCOUNTS = {
  owner: { email: 'e2e-auth-owner@karim.test', name: 'E2E Auth Owner', role: 'OWNER' as const },
  refresh: { email: 'e2e-auth-refresh@karim.test', name: 'E2E Refresh', role: 'OWNER' as const },
  viewer: { email: 'e2e-auth-viewer@karim.test', name: 'E2E Viewer', role: 'VIEWER' as const },
  locked: { email: 'e2e-auth-locked@karim.test', name: 'E2E Locked', role: 'EDITOR' as const },
  password: { email: 'e2e-auth-password@karim.test', name: 'E2E Password', role: 'ADMIN' as const },
};

const ALL_EMAILS = Object.values(ACCOUNTS).map((account) => account.email);

describe('Authentication and authorization (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    await app.init();

    prisma = app.get(PrismaService);

    await cleanup();
    await createAccounts();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { in: ALL_EMAILS } },
      select: { id: true },
    });
    const ids = users.map((user) => user.id);

    if (ids.length > 0) {
      await prisma.activityLog.deleteMany({ where: { entityId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  async function createAccounts(): Promise<void> {
    const passwordHash = await hashPassword(PASSWORD);

    for (const account of Object.values(ACCOUNTS)) {
      await prisma.user.create({
        data: {
          email: account.email,
          name: account.name,
          role: account.role,
          passwordHash,
        },
      });
    }
  }

  function login(email: string, password = PASSWORD) {
    return request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password });
  }

  function refreshCookieFrom(headers: Record<string, unknown>): string {
    const values = headers['set-cookie'];

    if (!Array.isArray(values)) {
      throw new Error('Login did not set a refresh cookie');
    }

    const cookie = (values as string[]).find((value) => value.startsWith(`${REFRESH_COOKIE}=`));

    if (!cookie) {
      throw new Error('Refresh cookie not found');
    }

    return cookie.split(';')[0];
  }

  it('signs a user in, exposes the profile, and revokes access on logout', async () => {
    const agent = request.agent(app.getHttpServer());
    const response = await agent
      .post('/api/v1/auth/login')
      .send({ email: ACCOUNTS.owner.email, password: PASSWORD })
      .expect(200);

    const body = response.body as Envelope<LoginResult>;

    expect(body.data.user.email).toBe(ACCOUNTS.owner.email);
    expect(body.data.user.role).toBe('OWNER');
    expect(body.data.accessToken.length).toBeGreaterThan(20);

    const cookie = response.headers['set-cookie'] as unknown as string[];
    const refresh = cookie.find((value) => value.startsWith(`${REFRESH_COOKIE}=`));

    expect(refresh).toBeDefined();
    expect(refresh).toContain('HttpOnly');
    expect(refresh).toContain('SameSite=Strict');

    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('authorization', `Bearer ${body.data.accessToken}`)
      .expect(200);

    expect((me.body as Envelope<{ email: string }>).data.email).toBe(ACCOUNTS.owner.email);

    await agent.post('/api/v1/auth/logout').expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('authorization', `Bearer ${body.data.accessToken}`)
      .expect(401);
  });

  it('rejects invalid credentials and locks the account after repeated failures', async () => {
    await login(ACCOUNTS.locked.email, 'wrong-password').expect(401);

    for (let attempt = 2; attempt <= 5; attempt += 1) {
      await login(ACCOUNTS.locked.email, 'wrong-password').expect(401);
    }

    // The lock is checked before the password, so even the right one is refused.
    await login(ACCOUNTS.locked.email, PASSWORD).expect(429);

    const user = await prisma.user.findUnique({ where: { email: ACCOUNTS.locked.email } });

    expect(user?.failedLoginAttempts).toBeGreaterThanOrEqual(5);
    expect(user?.lockedUntil).not.toBeNull();
  });

  it('rotates refresh tokens and revokes the chain when an old token is replayed', async () => {
    const agent = request.agent(app.getHttpServer());
    const loginResponse = await agent
      .post('/api/v1/auth/login')
      .send({ email: ACCOUNTS.refresh.email, password: PASSWORD })
      .expect(200);

    const firstCookie = refreshCookieFrom(loginResponse.headers);

    const refreshed = await agent.post('/api/v1/auth/refresh').expect(200);
    const refreshedBody = refreshed.body as Envelope<LoginResult>;

    expect(refreshedBody.data.accessToken.length).toBeGreaterThan(20);

    const secondCookie = refreshCookieFrom(refreshed.headers);

    expect(secondCookie).not.toBe(firstCookie);

    // Replaying the superseded cookie must fail and revoke every live session.
    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('cookie', firstCookie)
      .expect(401);

    await agent.post('/api/v1/auth/refresh').expect(401);
  });

  it('enforces the role hierarchy on admin writes', async () => {
    const loginResponse = await login(ACCOUNTS.viewer.email).expect(200);
    const token = (loginResponse.body as Envelope<LoginResult>).data.accessToken;

    await request(app.getHttpServer())
      .get('/api/v1/admin/leads')
      .set('authorization', `Bearer ${token}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch('/api/v1/admin/leads/00000000-0000-4000-8000-000000000000/status')
      .set('authorization', `Bearer ${token}`)
      .send({ status: 'CONTACTED' })
      .expect(403);
  });

  it('changes the password and revokes every existing session', async () => {
    const loginResponse = await login(ACCOUNTS.password.email).expect(200);
    const token = (loginResponse.body as Envelope<LoginResult>).data.accessToken;

    await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('authorization', `Bearer ${token}`)
      .send({ currentPassword: 'not-the-password', newPassword: NEW_PASSWORD })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('authorization', `Bearer ${token}`)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })
      .expect(200);

    await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('authorization', `Bearer ${token}`)
      .expect(401);

    await login(ACCOUNTS.password.email, PASSWORD).expect(401);
    await login(ACCOUNTS.password.email, NEW_PASSWORD).expect(200);
  });

  it('rejects state-changing requests from an unknown origin', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/public/project-requests')
      .set('origin', 'https://evil.example')
      .send({
        name: 'Origin Test',
        email: 'origin-test@example.com',
        message: 'This request must be rejected before validation runs.',
        locale: 'en',
        consent: true,
      })
      .expect(403);
  });
});
