import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module.js';
import { AllExceptionsFilter } from './../src/common/filters/all-exceptions.filter.js';
import { ResponseEnvelopeInterceptor } from './../src/common/interceptors/response-envelope.interceptor.js';
import { Prisma } from './../src/generated/prisma/client.js';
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

interface NotificationRow {
  id: string;
  type: string;
  titleAr: string;
  titleEn: string;
  bodyAr: string | null;
  bodyEn: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationList {
  items: NotificationRow[];
  total: number;
  unread: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface ActivityRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorId: string | null;
  createdAt: string;
}

interface ActivityList {
  items: ActivityRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filters: {
    actions: string[];
    entityTypes: string[];
    actors: Array<{ id: string; name: string; email: string }>;
  };
}

interface AnalyticsSummary {
  range: { from: string; to: string };
  currency: string;
  leads: {
    total: number;
    new: number;
    won: number;
    conversionRate: number;
    open: number;
    bySource: Array<{ source: string; count: number }>;
  };
  finance: {
    collectedMinor: string;
    expensesMinor: string;
    netMinor: string;
    outstandingMinor: string;
    overdueMinor: string;
    invoices: number;
  };
  delivery: { total: number; active: number; completed: number };
  tasks: { open: number; overdue: number; completedInRange: number };
  content: {
    articles: number;
    published: number;
    drafts: number;
    scheduled: number;
    publishedInRange: number;
    media: number;
  };
  series: Array<{ date: string; leads: number; collectedMinor: string; expensesMinor: string }>;
}

interface SeoDefaults {
  defaultTitleAr: string | null;
  defaultTitleEn: string | null;
  defaultDescriptionAr: string | null;
  defaultDescriptionEn: string | null;
  ogImageUrl: string | null;
  twitterHandle: string | null;
}

interface FinanceDefaults {
  currency: string;
  taxRateBps: number;
  paymentTermsDays: number;
  proposalValidityDays: number;
  invoicePrefix: string;
  proposalPrefix: string;
  fiscalYearStartMonth: number;
}

interface SettingsPayload {
  seo: SeoDefaults;
  finance: FinanceDefaults;
  updatedAt: { seo: string | null; finance: string | null };
}

const PASSWORD = 'e2e-phase9-password-123';
const LEAD_PREFIX = 'e2e-phase9-';
const SETTING_KEYS = ['seo.defaults', 'finance.defaults'];

const ACCOUNTS = {
  owner: {
    email: 'e2e-phase9-owner@karim.test',
    name: 'E2E Phase 9 Owner',
    role: 'OWNER' as const,
  },
  editor: {
    email: 'e2e-phase9-editor@karim.test',
    name: 'E2E Phase 9 Editor',
    role: 'EDITOR' as const,
  },
  viewer: {
    email: 'e2e-phase9-viewer@karim.test',
    name: 'E2E Phase 9 Viewer',
    role: 'VIEWER' as const,
  },
};

const ALL_EMAILS = Object.values(ACCOUNTS).map((account) => account.email);

describe('Phase 9 analytics, notifications, settings, audit (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ownerToken: string;
  let editorToken: string;
  let viewerToken: string;
  let viewerId: string;
  let ownerId: string;

  let leadId: string;
  let originalSettings: Array<{ key: string; value: Prisma.JsonValue }> = [];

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
    await cleanup();

    originalSettings = await prisma.setting.findMany({
      where: { key: { in: SETTING_KEYS } },
      select: { key: true, value: true },
    });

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

    const [owner, editor, viewer] = await Promise.all([
      login(ACCOUNTS.owner.email),
      login(ACCOUNTS.editor.email),
      login(ACCOUNTS.viewer.email),
    ]);

    ownerToken = owner.accessToken;
    editorToken = editor.accessToken;
    viewerToken = viewer.accessToken;
    ownerId = owner.user.id;
    viewerId = viewer.user.id;
  });

  afterAll(async () => {
    await cleanup();
    await prisma.setting.deleteMany({ where: { key: { in: SETTING_KEYS } } });

    for (const row of originalSettings) {
      await prisma.setting.create({
        data: { key: row.key, value: row.value as Prisma.InputJsonValue },
      });
    }

    await app.close();
  });

  async function login(email: string): Promise<LoginResult> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);

    return (response.body as Envelope<LoginResult>).data;
  }

  function auth(token: string) {
    return { authorization: `Bearer ${token}` };
  }

  async function cleanup(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { email: { in: ALL_EMAILS } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);

    const leads = await prisma.lead.findMany({
      where: { email: { startsWith: LEAD_PREFIX } },
      select: { id: true },
    });
    const leadIds = leads.map((lead) => lead.id);

    if (userIds.length > 0) {
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.activityLog.deleteMany({ where: { actorId: { in: userIds } } });
    }

    if (leadIds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { entityId: { in: leadIds } } });
      await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
    }

    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  }

  it('protects every phase 9 endpoint with authentication and roles', async () => {
    await request(app.getHttpServer()).get('/api/v1/admin/notifications').expect(401);
    await request(app.getHttpServer()).get('/api/v1/admin/activity').expect(401);
    await request(app.getHttpServer()).get('/api/v1/admin/analytics').expect(401);
    await request(app.getHttpServer()).get('/api/v1/admin/settings').expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/admin/settings')
      .set(auth(viewerToken))
      .expect(200);

    await request(app.getHttpServer())
      .patch('/api/v1/admin/settings')
      .set(auth(viewerToken))
      .send({ finance: { currency: 'USD' } })
      .expect(403);
  });

  it('fans a public lead out to every active user inbox', async () => {
    const email = `${LEAD_PREFIX}lead@karim.test`;

    const response = await request(app.getHttpServer())
      .post('/api/v1/public/project-requests')
      .send({
        name: 'Phase 9 Lead',
        email,
        message: 'I would like to discuss a new product build for phase nine.',
        locale: 'en',
        consent: true,
      })
      .expect(201);

    const created = (response.body as Envelope<{ id: string | null; received: boolean }>).data;
    expect(created.received).toBe(true);
    expect(created.id).toBeTruthy();
    leadId = created.id as string;

    const viewerList = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications')
      .set(auth(viewerToken))
      .expect(200);

    const viewerData = (viewerList.body as Envelope<NotificationList>).data;
    const leadNotification = viewerData.items.find((item) => item.type === 'LEAD_CREATED');

    expect(leadNotification).toBeDefined();
    expect(leadNotification?.link).toBe('/admin/leads');
    expect(viewerData.unread).toBeGreaterThanOrEqual(1);

    const ownerList = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications')
      .set(auth(ownerToken))
      .expect(200);

    const ownerData = (ownerList.body as Envelope<NotificationList>).data;
    expect(ownerData.items.some((item) => item.type === 'LEAD_CREATED')).toBe(true);

    const ownerInbox = await prisma.notification.count({
      where: { userId: ownerId, type: 'LEAD_CREATED' },
    });
    expect(ownerInbox).toBeGreaterThanOrEqual(1);
  });

  it('marks one notification and then the whole inbox as read', async () => {
    const before = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications/unread-count')
      .set(auth(viewerToken))
      .expect(200);

    const unreadBefore = (before.body as Envelope<{ unread: number }>).data.unread;
    expect(unreadBefore).toBeGreaterThanOrEqual(1);

    const list = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications?unread=true')
      .set(auth(viewerToken))
      .expect(200);

    const first = (list.body as Envelope<NotificationList>).data.items[0] as NotificationRow;
    expect(first).toBeDefined();

    const read = await request(app.getHttpServer())
      .post(`/api/v1/admin/notifications/${first.id}/read`)
      .set(auth(viewerToken))
      .expect(201);

    const readData = (read.body as Envelope<{ unread: number }>).data;
    expect(readData.unread).toBe(unreadBefore - 1);

    const otherUser = await request(app.getHttpServer())
      .post(`/api/v1/admin/notifications/${first.id}/read`)
      .set(auth(editorToken))
      .expect(404);

    expect((otherUser.body as { success: boolean }).success).toBe(false);

    await request(app.getHttpServer())
      .post('/api/v1/admin/notifications/read-all')
      .set(auth(viewerToken))
      .expect(201);

    const after = await request(app.getHttpServer())
      .get('/api/v1/admin/notifications/unread-count')
      .set(auth(viewerToken))
      .expect(200);

    expect((after.body as Envelope<{ unread: number }>).data.unread).toBe(0);
  });

  it('lists and filters the audit trail and exports it as CSV', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/activity')
      .query({ action: 'lead.created', pageSize: 10 })
      .set(auth(viewerToken))
      .expect(200);

    const data = (response.body as Envelope<ActivityList>).data;
    expect(data.items.length).toBeGreaterThanOrEqual(1);
    expect(data.items.every((item) => item.action === 'lead.created')).toBe(true);
    expect(data.items.some((item) => item.entityId === leadId)).toBe(true);
    expect(data.filters.actions).toContain('lead.created');
    expect(data.filters.actors.some((actor) => actor.id === viewerId)).toBe(true);

    const filtered = await request(app.getHttpServer())
      .get('/api/v1/admin/activity')
      .query({ search: 'lead.created' })
      .set(auth(viewerToken))
      .expect(200);

    const filteredData = (filtered.body as Envelope<ActivityList>).data;
    expect(filteredData.total).toBeGreaterThanOrEqual(1);

    const csv = await request(app.getHttpServer())
      .get('/api/v1/admin/activity/export')
      .query({ action: 'lead.created' })
      .set(auth(viewerToken))
      .expect(200);

    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment');
    expect(csv.text).toContain('lead.created');
    expect(csv.text).toContain('created_at');
  });

  it('summarises analytics for a range and rejects oversized ranges', async () => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86_400_000);

    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/analytics')
      .query({ from: from.toISOString(), to: to.toISOString() })
      .set(auth(viewerToken))
      .expect(200);

    const data = (response.body as Envelope<AnalyticsSummary>).data;
    expect(data.currency).toBe('EGP');
    expect(data.leads.total).toBeGreaterThanOrEqual(1);
    expect(data.leads.bySource.some((row) => row.source === 'WEBSITE')).toBe(true);
    expect(typeof data.finance.collectedMinor).toBe('string');
    expect(data.series).toHaveLength(31);
    expect(data.series.at(-1)?.date).toBe(to.toISOString().slice(0, 10));

    await request(app.getHttpServer())
      .get('/api/v1/admin/analytics')
      .query({ from: '2020-01-01T00:00:00.000Z', to: '2021-01-02T00:00:00.000Z' })
      .set(auth(viewerToken))
      .expect(400);

    const csv = await request(app.getHttpServer())
      .get('/api/v1/admin/analytics/export')
      .query({ from: from.toISOString(), to: to.toISOString() })
      .set(auth(viewerToken))
      .expect(200);

    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('conversion_rate_percent');
    expect(csv.text).toContain('series');
  });

  it('reads and updates SEO and finance defaults with an audit entry', async () => {
    const initial = await request(app.getHttpServer())
      .get('/api/v1/admin/settings')
      .set(auth(viewerToken))
      .expect(200);

    const initialData = (initial.body as Envelope<SettingsPayload>).data;
    expect(initialData.finance.currency).toMatch(/^[A-Z]{3}$/);

    await request(app.getHttpServer())
      .patch('/api/v1/admin/settings')
      .set(auth(editorToken))
      .send({ finance: { currency: 'usd' } })
      .expect(400);

    const updated = await request(app.getHttpServer())
      .patch('/api/v1/admin/settings')
      .set(auth(editorToken))
      .send({
        seo: {
          defaultTitleEn: 'Karim Elsaid — Phase 9',
          twitterHandle: '@karim',
        },
        finance: {
          taxRateBps: 1500,
          paymentTermsDays: 21,
        },
      })
      .expect(200);

    const updatedData = (updated.body as Envelope<SettingsPayload>).data;
    expect(updatedData.seo.defaultTitleEn).toBe('Karim Elsaid — Phase 9');
    expect(updatedData.seo.twitterHandle).toBe('@karim');
    expect(updatedData.finance.taxRateBps).toBe(1500);
    expect(updatedData.finance.paymentTermsDays).toBe(21);
    expect(updatedData.updatedAt.seo).toBeTruthy();

    const audit = await prisma.activityLog.findFirst({
      where: { action: 'settings.updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.actorId).toBeTruthy();

    const publicSeo = await request(app.getHttpServer()).get('/api/v1/public/settings').expect(200);

    const publicData = (publicSeo.body as Envelope<{ seo: SeoDefaults }>).data;
    expect(publicData.seo.defaultTitleEn).toBe('Karim Elsaid — Phase 9');
    expect(publicData.seo.defaultDescriptionAr).toBeTruthy();
  });
});
