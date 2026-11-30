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

interface ClientSummary {
  id: string;
  name: string;
  company: string | null;
  email: string;
  status: string;
}

interface ProposalItem {
  id: string;
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPriceMinor: string;
  totalMinor: string;
  sortOrder: number;
}

interface ProposalSummary {
  id: string;
  number: string;
  status: string;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxRateBps: number;
  taxMinor: string;
  totalMinor: string;
  validUntil: string | null;
  client: ClientSummary;
  itemsCount?: number;
  project: { id: string; code: string; status: string } | null;
}

interface ProposalDetail extends ProposalSummary {
  items: ProposalItem[];
  timeline: Array<{ id: string; action: string }>;
}

interface ProposalList {
  items: ProposalSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface SendResult {
  proposal: ProposalDetail;
  publicToken: string;
  publicUrl: string;
  validUntil: string;
}

interface PublicProposal {
  number: string;
  status: string;
  titleAr: string;
  titleEn: string;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxRateBps: number;
  taxMinor: string;
  totalMinor: string;
  validUntil: string | null;
  acceptedAt: string | null;
  acceptedByName: string | null;
  client: { name: string; company: string | null };
  items: ProposalItem[];
  timeline?: unknown;
}

interface DeliveryProjectSummary {
  id: string;
  code: string;
  status: string;
  budgetMinor: string | null;
  currency: string;
  client: { id: string; name: string };
  proposal: { id: string; number: string } | null;
  milestonesCount: number;
  filesCount: number;
}

interface DeliveryProjectDetail extends DeliveryProjectSummary {
  descriptionAr: string | null;
  descriptionEn: string | null;
  milestones: Array<{
    id: string;
    titleAr: string;
    titleEn: string;
    status: string;
    completedAt: string | null;
  }>;
  files: Array<{ id: string; labelAr: string; labelEn: string; url: string }>;
  timeline: Array<{ id: string; action: string }>;
}

interface DeliveryList {
  items: DeliveryProjectSummary[];
  total: number;
}

interface Overview {
  proposals: number;
  openProposals: number;
  deliveryProjects: number;
  activeProjects: number;
}

const PASSWORD = 'e2e-phase5-password-123';

const ACCOUNTS = {
  owner: {
    email: 'e2e-phase5-owner@karim.test',
    name: 'E2E Phase 5 Owner',
    role: 'OWNER' as const,
  },
  editor: {
    email: 'e2e-phase5-editor@karim.test',
    name: 'E2E Phase 5 Editor',
    role: 'EDITOR' as const,
  },
  viewer: {
    email: 'e2e-phase5-viewer@karim.test',
    name: 'E2E Phase 5 Viewer',
    role: 'VIEWER' as const,
  },
};

const ALL_EMAILS = Object.values(ACCOUNTS).map((account) => account.email);
const CLIENT_EMAIL = 'e2e-phase5-client@example.com';

const ITEMS = [
  {
    descriptionAr: 'تصميم واجهات المستخدم',
    descriptionEn: 'User interface design',
    quantity: 2,
    unitPriceMinor: 100_000,
  },
  {
    descriptionAr: 'تنفيذ الواجهة الأمامية',
    descriptionEn: 'Frontend implementation',
    quantity: 1,
    unitPriceMinor: 50_000,
  },
];

const UPDATED_ITEMS = [
  {
    descriptionAr: 'بناء المنصة كاملة',
    descriptionEn: 'Full platform build',
    quantity: 3,
    unitPriceMinor: 40_000,
  },
];

describe('Phase 5 proposals and delivery (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ownerToken: string;
  let editorToken: string;
  let viewerToken: string;
  let clientId: string;
  let primaryProposalId: string;
  let primaryProposalNumber: string;
  let primaryPublicToken: string;
  let rejectedProposalId: string;
  let rejectedPublicToken: string;
  let expiredProposalId: string;
  let expiredPublicToken: string;
  let projectId: string;
  let projectCode: string;
  let milestoneId: string;
  let fileId: string;

  const userIds: string[] = [];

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

    const passwordHash = await hashPassword(PASSWORD);

    for (const account of Object.values(ACCOUNTS)) {
      const user = await prisma.user.create({
        data: {
          email: account.email,
          name: account.name,
          role: account.role,
          passwordHash,
        },
      });

      userIds.push(user.id);
    }

    const [owner, editor, viewer] = await Promise.all([
      login(ACCOUNTS.owner.email),
      login(ACCOUNTS.editor.email),
      login(ACCOUNTS.viewer.email),
    ]);

    ownerToken = owner.accessToken;
    editorToken = editor.accessToken;
    viewerToken = viewer.accessToken;

    const clientResponse = await request(app.getHttpServer())
      .post('/api/v1/admin/clients')
      .set(auth(editorToken))
      .send({
        name: 'E2E Phase 5 Client',
        company: 'E2E Studio',
        email: CLIENT_EMAIL,
      })
      .expect(201);

    clientId = (clientResponse.body as Envelope<ClientSummary>).data.id;
  });

  afterAll(async () => {
    await cleanup();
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
    const ids = users.map((user) => user.id);

    const clients = await prisma.client.findMany({
      where: { email: CLIENT_EMAIL },
      select: { id: true },
    });
    const clientIds = clients.map((client) => client.id);

    const proposals = await prisma.proposal.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    const proposalIds = proposals.map((proposal) => proposal.id);

    const projects = await prisma.deliveryProject.findMany({
      where: { OR: [{ clientId: { in: clientIds } }, { proposalId: { in: proposalIds } }] },
      select: { id: true },
    });
    const projectIds = projects.map((project) => project.id);

    const entityIds = [...proposalIds, ...projectIds, ...clientIds, ...ids];

    if (entityIds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { entityId: { in: entityIds } } });
    }

    if (projectIds.length > 0) {
      await prisma.deliveryProject.deleteMany({ where: { id: { in: projectIds } } });
    }

    if (proposalIds.length > 0) {
      await prisma.proposal.deleteMany({ where: { id: { in: proposalIds } } });
    }

    if (clientIds.length > 0) {
      await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    }

    if (ids.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  describe('proposal lifecycle', () => {
    it('creates a draft proposal with server-side totals', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/admin/proposals')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'منصة أعمال متكاملة',
          titleEn: 'Integrated business platform',
          summaryAr: 'عرض تجريبي لاختبار المرحلة الخامسة.',
          summaryEn: 'Sample proposal used by the phase 5 suite.',
          termsAr: 'صلاحية العرض 30 يوماً.',
          termsEn: 'This offer is valid for 30 days.',
          currency: 'EGP',
          discountMinor: 25_000,
          taxRateBps: 1_400,
          items: ITEMS,
        })
        .expect(201);

      const proposal = (response.body as Envelope<ProposalDetail>).data;

      primaryProposalId = proposal.id;
      primaryProposalNumber = proposal.number;

      expect(proposal.number).toMatch(/^PR-\d{4}-\d{4,}$/);
      expect(proposal.status).toBe('DRAFT');
      expect(proposal.subtotalMinor).toBe('250000');
      expect(proposal.discountMinor).toBe('25000');
      expect(proposal.taxRateBps).toBe(1400);
      expect(proposal.taxMinor).toBe('31500');
      expect(proposal.totalMinor).toBe('256500');
      expect(proposal.items).toHaveLength(2);
      expect(proposal.items[0].totalMinor).toBe('200000');
      expect(proposal.client.id).toBe(clientId);
    });

    it('rejects a discount larger than the subtotal', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/admin/proposals')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'عرض غير صالح',
          titleEn: 'Invalid proposal',
          discountMinor: 999_999,
          items: ITEMS,
        })
        .expect(400);

      expect((response.body as { message: string }).message).toContain('Discount');
    });

    it('lists and filters proposals', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/proposals?status=DRAFT&search=E2E')
        .set(auth(viewerToken))
        .expect(200);

      const list = (response.body as Envelope<ProposalList>).data;

      expect(list.total).toBeGreaterThanOrEqual(1);
      expect(list.items.every((item) => item.status === 'DRAFT')).toBe(true);
      expect(list.items[0]).toHaveProperty('itemsCount');
    });

    it('recomputes totals when a draft is edited', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/api/v1/admin/proposals/${primaryProposalId}`)
        .set(auth(editorToken))
        .send({
          discountMinor: 0,
          taxRateBps: 1_000,
          items: UPDATED_ITEMS,
          validUntil: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
        })
        .expect(200);

      const proposal = (response.body as Envelope<ProposalDetail>).data;

      expect(proposal.subtotalMinor).toBe('120000');
      expect(proposal.discountMinor).toBe('0');
      expect(proposal.taxMinor).toBe('12000');
      expect(proposal.totalMinor).toBe('132000');
      expect(proposal.items).toHaveLength(1);
      expect(proposal.items[0].quantity).toBe(3);
    });

    it('enforces role permissions', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/admin/proposals')
        .set(auth(viewerToken))
        .send({
          clientId,
          titleAr: 'ممنوع',
          titleEn: 'Forbidden',
          items: ITEMS,
        })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/proposals/${primaryProposalId}`)
        .set(auth(editorToken))
        .expect(403);
    });

    it('sends the proposal and returns a public link', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/proposals/${primaryProposalId}/send`)
        .set(auth(editorToken))
        .send({})
        .expect(201);

      const result = (response.body as Envelope<SendResult>).data;

      primaryPublicToken = result.publicToken;
      expect(result.proposal.status).toBe('SENT');
      expect(result.proposal.sentAt).toBeTruthy();
      expect(new Date(result.validUntil).getTime()).toBeGreaterThan(Date.now());
      expect(result.publicToken).toHaveLength(43);
      expect(result.publicUrl).toContain(`/proposal/${result.publicToken}`);

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/proposals/${primaryProposalId}`)
        .set(auth(viewerToken))
        .expect(200);

      const timeline = (detail.body as Envelope<ProposalDetail>).data.timeline.map(
        (entry) => entry.action,
      );

      expect(timeline).toContain('proposal.created');
      expect(timeline).toContain('proposal.updated');
      expect(timeline).toContain('proposal.sent');
    });

    it('blocks edits after the proposal is sent', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/proposals/${primaryProposalId}`)
        .set(auth(editorToken))
        .send({ titleEn: 'Changed after send' })
        .expect(409);
    });

    it('lets the client read the shared proposal without internal data', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/public/proposals/${primaryPublicToken}`)
        .expect(200);

      const publicProposal = (response.body as Envelope<PublicProposal>).data;

      expect(publicProposal.status).toBe('SENT');
      expect(publicProposal.number).toMatch(/^PR-/);
      expect(publicProposal.totalMinor).toBe('132000');
      expect(publicProposal.client.name).toBe('E2E Phase 5 Client');
      expect(publicProposal.items).toHaveLength(1);
      expect(publicProposal).not.toHaveProperty('timeline');
      expect(publicProposal).not.toHaveProperty('createdBy');
    });

    it('rejects an unknown public token', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/public/proposals/${'a'.repeat(43)}`)
        .expect(404);
    });

    it('accepts the proposal and stays idempotent', async () => {
      const first = await request(app.getHttpServer())
        .post(`/api/v1/public/proposals/${primaryPublicToken}/accept`)
        .send({ acceptedByName: 'Mona Adel' })
        .expect(201);

      const accepted = (first.body as Envelope<PublicProposal>).data;

      expect(accepted.status).toBe('ACCEPTED');
      expect(accepted.acceptedByName).toBe('Mona Adel');
      expect(accepted.acceptedAt).toBeTruthy();

      const second = await request(app.getHttpServer())
        .post(`/api/v1/public/proposals/${primaryPublicToken}/accept`)
        .send({ acceptedByName: 'Mona Adel' })
        .expect(201);

      const repeated = (second.body as Envelope<PublicProposal>).data;

      expect(repeated.status).toBe('ACCEPTED');
      expect(repeated.acceptedAt).toBe(accepted.acceptedAt);
    });

    it('converts the accepted proposal into a delivery project', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/proposals/${primaryProposalId}/convert`)
        .set(auth(editorToken))
        .expect(201);

      const project = (response.body as Envelope<DeliveryProjectDetail>).data;

      projectId = project.id;
      projectCode = project.code;

      expect(project.code).toMatch(/^PRJ-\d{4}-\d{4,}$/);
      expect(project.status).toBe('PLANNED');
      expect(project.budgetMinor).toBe('132000');
      expect(project.currency).toBe('EGP');
      expect(project.client.id).toBe(clientId);
      expect(project.proposal?.number).toBe(primaryProposalNumber);
    });

    it('refuses to convert the same proposal twice', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/proposals/${primaryProposalId}/convert`)
        .set(auth(editorToken))
        .expect(409);

      expect((response.body as { message: string }).message).toContain('already linked');
    });
  });

  describe('rejection and expiry', () => {
    it('rejects a sent proposal and closes its public link', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/v1/admin/proposals')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'عرض للرفض',
          titleEn: 'Rejectable proposal',
          items: [{ ...UPDATED_ITEMS[0], quantity: 1, unitPriceMinor: 100_000 }],
        })
        .expect(201);

      rejectedProposalId = (created.body as Envelope<ProposalDetail>).data.id;

      const sent = await request(app.getHttpServer())
        .post(`/api/v1/admin/proposals/${rejectedProposalId}/send`)
        .set(auth(editorToken))
        .send({})
        .expect(201);

      rejectedPublicToken = (sent.body as Envelope<SendResult>).data.publicToken;

      const rejected = await request(app.getHttpServer())
        .post(`/api/v1/admin/proposals/${rejectedProposalId}/reject`)
        .set(auth(editorToken))
        .expect(201);

      expect((rejected.body as Envelope<ProposalDetail>).data.status).toBe('REJECTED');

      await request(app.getHttpServer())
        .get(`/api/v1/public/proposals/${rejectedPublicToken}`)
        .expect(410);
    });

    it('expires a sent proposal when its validity lapses', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/v1/admin/proposals')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'عرض منتهي',
          titleEn: 'Expiring proposal',
          items: [{ ...UPDATED_ITEMS[0], quantity: 1, unitPriceMinor: 50_000 }],
        })
        .expect(201);

      expiredProposalId = (created.body as Envelope<ProposalDetail>).data.id;

      const sent = await request(app.getHttpServer())
        .post(`/api/v1/admin/proposals/${expiredProposalId}/send`)
        .set(auth(editorToken))
        .send({})
        .expect(201);

      expiredPublicToken = (sent.body as Envelope<SendResult>).data.publicToken;

      await prisma.proposal.update({
        where: { id: expiredProposalId },
        data: { validUntil: new Date(Date.now() - 60_000) },
      });

      await request(app.getHttpServer())
        .get(`/api/v1/public/proposals/${expiredPublicToken}`)
        .expect(410);

      const stored = await prisma.proposal.findUniqueOrThrow({ where: { id: expiredProposalId } });

      expect(stored.status).toBe('EXPIRED');
      expect(stored.expiredAt).toBeTruthy();

      await request(app.getHttpServer())
        .post(`/api/v1/public/proposals/${expiredPublicToken}/accept`)
        .send({ acceptedByName: 'Late Client' })
        .expect(410);
    });
  });

  describe('delivery projects', () => {
    it('lists and reads the converted project', async () => {
      const list = await request(app.getHttpServer())
        .get(`/api/v1/admin/delivery-projects?search=${projectCode}`)
        .set(auth(viewerToken))
        .expect(200);

      const body = (list.body as Envelope<DeliveryList>).data;

      expect(body.total).toBe(1);
      expect(body.items[0].id).toBe(projectId);
      expect(body.items[0].milestonesCount).toBe(0);

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/delivery-projects/${projectId}`)
        .set(auth(viewerToken))
        .expect(200);

      const project = (detail.body as Envelope<DeliveryProjectDetail>).data;

      expect(project.proposal?.id).toBe(primaryProposalId);
      expect(project.milestones).toHaveLength(0);
      expect(project.files).toHaveLength(0);
      expect(project.timeline.some((entry) => entry.action === 'project.created')).toBe(true);
    });

    it('adds and completes a milestone', async () => {
      const created = await request(app.getHttpServer())
        .post(`/api/v1/admin/delivery-projects/${projectId}/milestones`)
        .set(auth(editorToken))
        .send({
          titleAr: 'التسليم الأول',
          titleEn: 'First delivery',
          dueAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        })
        .expect(201);

      const milestone = (
        created.body as Envelope<{ id: string; status: string; completedAt: string | null }>
      ).data;

      milestoneId = milestone.id;
      expect(milestone.status).toBe('PENDING');

      const completed = await request(app.getHttpServer())
        .patch(`/api/v1/admin/delivery-projects/${projectId}/milestones/${milestoneId}`)
        .set(auth(editorToken))
        .send({ status: 'COMPLETED' })
        .expect(200);

      const updated = (completed.body as Envelope<{ status: string; completedAt: string | null }>)
        .data;

      expect(updated.status).toBe('COMPLETED');
      expect(updated.completedAt).toBeTruthy();
    });

    it('attaches and removes project file links', async () => {
      const created = await request(app.getHttpServer())
        .post(`/api/v1/admin/delivery-projects/${projectId}/files`)
        .set(auth(editorToken))
        .send({
          labelAr: 'ملف المتطلبات',
          labelEn: 'Requirements document',
          url: 'https://example.com/brief.pdf',
        })
        .expect(201);

      fileId = (created.body as Envelope<{ id: string }>).data.id;

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/delivery-projects/${projectId}/files/${fileId}`)
        .set(auth(ownerToken))
        .expect(200);
    });

    it('updates project status and reflects it in dashboard counts', async () => {
      const updated = await request(app.getHttpServer())
        .patch(`/api/v1/admin/delivery-projects/${projectId}`)
        .set(auth(editorToken))
        .send({
          status: 'ACTIVE',
          startAt: new Date().toISOString(),
          dueAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
        })
        .expect(200);

      expect((updated.body as Envelope<DeliveryProjectDetail>).data.status).toBe('ACTIVE');

      const overview = await request(app.getHttpServer())
        .get('/api/v1/admin/overview')
        .set(auth(viewerToken))
        .expect(200);

      const counts = (overview.body as Envelope<Overview>).data;

      expect(counts.proposals).toBeGreaterThanOrEqual(3);
      expect(typeof counts.openProposals).toBe('number');
      expect(counts.deliveryProjects).toBeGreaterThanOrEqual(1);
      expect(counts.activeProjects).toBeGreaterThanOrEqual(1);
    });

    it('archives the project as an administrator', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/admin/delivery-projects/${projectId}`)
        .set(auth(ownerToken))
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/admin/delivery-projects/${projectId}`)
        .set(auth(ownerToken))
        .expect(404);
    });
  });
});
