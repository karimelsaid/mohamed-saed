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

interface PublicProject {
  id: string;
  slug: string;
  featured: boolean;
  isSample: boolean;
}

interface PublicPricingPlan {
  id: string;
  priceMinor: string | null;
  currency: string;
}

interface LeadCreated {
  id: string | null;
  received: boolean;
  duplicate: boolean;
}

interface LeadListItem {
  id: string;
  email: string;
  status: string;
  budgetMinor: string | null;
}

interface LeadDetail extends LeadListItem {
  notes: Array<{ id: string; body: string }>;
}

interface LeadList {
  items: LeadListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface Overview {
  projects: number;
  services: number;
  pricingPlans: number;
  testimonials: number;
  leads: number;
  newLeads: number;
}

interface LoginResult {
  accessToken: string;
  expiresIn: number;
  user: { id: string; email: string; role: string };
}

const TEST_USER = {
  email: 'e2e-owner@karim.test',
  password: 'e2e-owner-password-123',
  name: 'E2E Owner',
};

const LEAD_PAYLOAD = {
  name: 'E2E Test Lead',
  email: 'e2e-lead@example.com',
  message: 'This request was created by the automated end-to-end test suite.',
  locale: 'en',
  consent: true,
  budgetMinor: 1500000,
  budgetCurrency: 'EGP',
};

describe('Phase 2 content and leads (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let accessToken: string;
  let testUserId: string;
  let createdLeadId: string | null = null;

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

    // A dedicated owner keeps the suite independent from any real account.
    await prisma.user.deleteMany({ where: { email: TEST_USER.email } });

    const user = await prisma.user.create({
      data: {
        email: TEST_USER.email,
        name: TEST_USER.name,
        role: 'OWNER',
        passwordHash: await hashPassword(TEST_USER.password),
      },
    });
    testUserId = user.id;

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: TEST_USER.email, password: TEST_USER.password })
      .expect(200);

    accessToken = (login.body as Envelope<LoginResult>).data.accessToken;

    expect(accessToken.length).toBeGreaterThan(0);
  });

  afterAll(async () => {
    if (createdLeadId) {
      await prisma.activityLog.deleteMany({
        where: { entityType: 'Lead', entityId: createdLeadId },
      });
      await prisma.lead.deleteMany({ where: { id: createdLeadId } });
    }

    await prisma.activityLog.deleteMany({
      where: { entityType: 'Lead', entityId: { startsWith: 'e2e-' } },
    });

    if (testUserId) {
      await prisma.activityLog.deleteMany({ where: { entityId: testUserId } });
      await prisma.user.deleteMany({ where: { id: testUserId } });
    }

    await app.close();
  });

  describe('public content', () => {
    it('serves the brand profile', async () => {
      const response = await request(app.getHttpServer()).get('/api/v1/public/site').expect(200);

      const body = response.body as Envelope<{ brandNameAr: string; brandNameEn: string }>;

      expect(body.success).toBe(true);
      expect(body.data.brandNameAr.length).toBeGreaterThan(0);
      expect(body.data.brandNameEn.length).toBeGreaterThan(0);
    });

    it('lists published projects and filters featured ones', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/public/projects')
        .expect(200);

      const body = response.body as Envelope<PublicProject[]>;

      expect(body.data.length).toBeGreaterThan(0);
      expect(body.data.every((project) => project.slug.length > 0)).toBe(true);

      const featured = await request(app.getHttpServer())
        .get('/api/v1/public/projects?featured=true')
        .expect(200);

      const featuredBody = featured.body as Envelope<PublicProject[]>;

      expect(featuredBody.data.length).toBeGreaterThan(0);
      expect(featuredBody.data.every((project) => project.featured)).toBe(true);
    });

    it('returns 404 for an unknown project slug', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/public/projects/e2e-does-not-exist')
        .expect(404);
    });

    it('serves pricing with integer minor units serialized as strings', async () => {
      const response = await request(app.getHttpServer()).get('/api/v1/public/pricing').expect(200);

      const body = response.body as Envelope<PublicPricingPlan[]>;

      expect(body.data.length).toBeGreaterThan(0);

      for (const plan of body.data) {
        if (plan.priceMinor !== null) {
          expect(typeof plan.priceMinor).toBe('string');
          expect(plan.priceMinor).toMatch(/^\d+$/);
        }
      }
    });
  });

  describe('public lead capture', () => {
    it('creates a lead and then suppresses the immediate duplicate', async () => {
      const first = await request(app.getHttpServer())
        .post('/api/v1/public/project-requests')
        .send(LEAD_PAYLOAD)
        .expect(201);

      const firstBody = first.body as Envelope<LeadCreated>;

      expect(firstBody.data.received).toBe(true);
      expect(firstBody.data.duplicate).toBe(false);
      expect(firstBody.data.id).toBeTruthy();
      createdLeadId = firstBody.data.id;

      const second = await request(app.getHttpServer())
        .post('/api/v1/public/project-requests')
        .send(LEAD_PAYLOAD)
        .expect(201);

      const secondBody = second.body as Envelope<LeadCreated>;

      expect(secondBody.data.duplicate).toBe(true);
      expect(secondBody.data.id).toBe(createdLeadId);
    });

    it('rejects a request without consent', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/public/project-requests')
        .send({ ...LEAD_PAYLOAD, consent: false })
        .expect(400);
    });
  });

  describe('admin endpoints', () => {
    it('rejects a missing or invalid bearer token', async () => {
      await request(app.getHttpServer()).get('/api/v1/admin/leads').expect(401);

      await request(app.getHttpServer())
        .get('/api/v1/admin/leads')
        .set('authorization', 'Bearer definitely-wrong')
        .expect(401);
    });

    it('returns dashboard counts', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/overview')
        .set('authorization', `Bearer ${accessToken}`)
        .expect(200);

      const body = response.body as Envelope<Overview>;

      expect(body.data.projects).toBeGreaterThan(0);
      expect(body.data.services).toBeGreaterThan(0);
      expect(typeof body.data.leads).toBe('number');
    });

    it('lists leads including the one just created', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/leads?search=e2e-lead@example.com')
        .set('authorization', `Bearer ${accessToken}`)
        .expect(200);

      const body = response.body as Envelope<LeadList>;

      expect(body.data.total).toBeGreaterThanOrEqual(1);
      expect(body.data.items.some((lead) => lead.id === createdLeadId)).toBe(true);
    });

    it('reads a lead, changes its status, and adds a note', async () => {
      expect(createdLeadId).toBeTruthy();

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/leads/${createdLeadId}`)
        .set('authorization', `Bearer ${accessToken}`)
        .expect(200);

      const detailBody = detail.body as Envelope<LeadDetail>;

      expect(detailBody.data.email).toBe(LEAD_PAYLOAD.email);
      expect(Array.isArray(detailBody.data.notes)).toBe(true);

      const updated = await request(app.getHttpServer())
        .patch(`/api/v1/admin/leads/${createdLeadId}/status`)
        .set('authorization', `Bearer ${accessToken}`)
        .send({ status: 'CONTACTED' })
        .expect(200);

      expect((updated.body as Envelope<LeadListItem>).data.status).toBe('CONTACTED');

      const note = await request(app.getHttpServer())
        .post(`/api/v1/admin/leads/${createdLeadId}/notes`)
        .set('authorization', `Bearer ${accessToken}`)
        .send({ body: 'Follow-up scheduled by the e2e suite.' })
        .expect(201);

      const noteBody = note.body as Envelope<{ body: string }>;

      expect(noteBody.data.body).toBe('Follow-up scheduled by the e2e suite.');

      const logs = await prisma.activityLog.count({
        where: { entityType: 'Lead', entityId: createdLeadId },
      });

      expect(logs).toBeGreaterThanOrEqual(2);
    });

    it('returns 404 for an unknown lead', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/admin/leads/00000000-0000-4000-8000-000000000000')
        .set('authorization', `Bearer ${accessToken}`)
        .expect(404);
    });
  });
});
