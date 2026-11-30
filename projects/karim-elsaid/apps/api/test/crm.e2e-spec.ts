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

interface ErrorEnvelope {
  success: false;
  message: string;
  code: string;
  details?: {
    reason?: string;
    client?: ClientSummary;
    clientId?: string;
  };
}

interface LoginResult {
  accessToken: string;
  user: { id: string; email: string; role: string };
}

interface Assignee {
  id: string;
  name: string;
  email: string;
  role: string;
}

interface LeadSummary {
  id: string;
  name: string;
  email: string;
  status: string;
  source: string;
  assignedToId: string | null;
  assignedTo: Assignee | null;
  followUpAt: string | null;
  convertedAt: string | null;
  clientId: string | null;
  client: { id: string; name: string; status: string } | null;
}

interface TimelineEntry {
  id: string;
  kind: 'activity' | 'note';
  action: string;
  body: string | null;
  createdAt: string;
}

interface LeadDetail extends LeadSummary {
  notes: Array<{ id: string; body: string; author: Assignee | null }>;
  timeline: TimelineEntry[];
}

interface LeadList {
  items: LeadSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface BoardColumn {
  status: string;
  total: number;
  items: LeadSummary[];
}

interface Board {
  columns: BoardColumn[];
  scanned: number;
  limitPerColumn: number;
}

interface Metrics {
  total: number;
  new: number;
  contacted: number;
  qualified: number;
  won: number;
  lost: number;
  open: number;
  conversionRate: number;
  winRate: number;
  overdueFollowUps: number;
  dueToday: number;
  unassigned: number;
  newThisWeek: number;
}

interface ClientSummary {
  id: string;
  name: string;
  company: string | null;
  email: string;
  phone: string | null;
  status: string;
  source: string;
}

interface ClientContact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string | null;
  isPrimary: boolean;
}

interface ClientDetail extends ClientSummary {
  website: string | null;
  contacts: ClientContact[];
  notes: Array<{ id: string; body: string; author: Assignee | null }>;
  leads: Array<{ id: string; name: string; status: string }>;
  timeline: TimelineEntry[];
}

interface ClientList {
  items: Array<ClientSummary & { contactsCount: number; leadsCount: number; wonLeads: number }>;
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface ConversionResult {
  lead: LeadSummary;
  client: ClientSummary;
  merged: boolean;
}

const PASSWORD = 'e2e-crm-password-123';

const ACCOUNTS = {
  owner: { email: 'e2e-crm-owner@karim.test', name: 'E2E CRM Owner', role: 'OWNER' as const },
  editor: { email: 'e2e-crm-editor@karim.test', name: 'E2E CRM Editor', role: 'EDITOR' as const },
  viewer: { email: 'e2e-crm-viewer@karim.test', name: 'E2E CRM Viewer', role: 'VIEWER' as const },
};

const ALL_EMAILS = Object.values(ACCOUNTS).map((account) => account.email);

const PRIMARY_LEAD = {
  name: 'E2E CRM Lead',
  email: 'e2e-crm-lead@example.com',
  phone: '+201000000001',
  company: 'E2E Company',
  projectType: 'Web platform',
  message: 'First phase 4 end-to-end request used to exercise the CRM pipeline.',
  locale: 'en' as const,
  consent: true,
  budgetMinor: 2500000,
  budgetCurrency: 'EGP',
};

const DUPLICATE_LEAD = {
  ...PRIMARY_LEAD,
  message: 'Second phase 4 request with the same email to exercise duplicate merge.',
};

describe('Phase 4 CRM (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ownerToken: string;
  let editorToken: string;
  let viewerToken: string;
  let ownerId: string;
  let editorId: string;
  let viewerId: string;
  let primaryLeadId: string;
  let duplicateLeadId: string;
  let clientId: string;
  let disposableClientId: string;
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
    ownerId = owner.user.id;
    editorId = editor.user.id;
    viewerId = viewer.user.id;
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

    const leads = await prisma.lead.findMany({
      where: { email: { in: [PRIMARY_LEAD.email, 'e2e-crm-disposable@example.com'] } },
      select: { id: true },
    });
    const leadIds = leads.map((lead) => lead.id);

    const clients = await prisma.client.findMany({
      where: {
        email: { in: [PRIMARY_LEAD.email, 'e2e-crm-disposable@example.com'] },
      },
      select: { id: true },
    });
    const clientIds = clients.map((client) => client.id);

    const entityIds = [...leadIds, ...clientIds, ...ids];

    if (entityIds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { entityId: { in: entityIds } } });
    }

    if (leadIds.length > 0) {
      await prisma.lead.deleteMany({ where: { id: { in: leadIds } } });
    }

    if (clientIds.length > 0) {
      await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    }

    if (ids.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  describe('public intake feeds the pipeline', () => {
    it('creates two leads for the CRM suite', async () => {
      const first = await request(app.getHttpServer())
        .post('/api/v1/public/project-requests')
        .send(PRIMARY_LEAD)
        .expect(201);

      const firstBody = first.body as Envelope<{ id: string; duplicate: boolean }>;

      expect(firstBody.data.duplicate).toBe(false);
      primaryLeadId = firstBody.data.id;

      const second = await request(app.getHttpServer())
        .post('/api/v1/public/project-requests')
        .send(DUPLICATE_LEAD)
        .expect(201);

      const secondBody = second.body as Envelope<{ id: string; duplicate: boolean }>;

      expect(secondBody.data.duplicate).toBe(false);
      duplicateLeadId = secondBody.data.id;
      expect(duplicateLeadId).not.toBe(primaryLeadId);
    });
  });

  describe('pipeline reads', () => {
    it('lists leads with assignee and client relations', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/admin/leads?search=${PRIMARY_LEAD.email}`)
        .set(auth(ownerToken))
        .expect(200);

      const body = response.body as Envelope<LeadList>;

      expect(body.data.total).toBeGreaterThanOrEqual(2);
      expect(body.data.items.every((lead) => lead.email === PRIMARY_LEAD.email)).toBe(true);
      expect(body.data.items[0]).toHaveProperty('assignedTo');
      expect(body.data.items[0]).toHaveProperty('client');
    });

    it('returns pipeline metrics', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/leads/metrics')
        .set(auth(ownerToken))
        .expect(200);

      const metrics = (response.body as Envelope<Metrics>).data;

      expect(metrics.total).toBeGreaterThanOrEqual(2);
      expect(metrics.new).toBeGreaterThanOrEqual(2);
      expect(typeof metrics.conversionRate).toBe('number');
      expect(typeof metrics.overdueFollowUps).toBe('number');
    });

    it('groups leads into ordered pipeline columns', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/admin/leads/board?search=${PRIMARY_LEAD.email}`)
        .set(auth(ownerToken))
        .expect(200);

      const board = (response.body as Envelope<Board>).data;

      expect(board.columns.map((column) => column.status)).toEqual([
        'NEW',
        'CONTACTED',
        'QUALIFIED',
        'WON',
        'LOST',
      ]);
      expect(board.columns[0].items.some((lead) => lead.id === primaryLeadId)).toBe(true);
    });

    it('lists active assignees', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/leads/assignees')
        .set(auth(ownerToken))
        .expect(200);

      const assignees = (response.body as Envelope<Assignee[]>).data;

      expect(assignees.some((assignee) => assignee.id === editorId)).toBe(true);
      expect(assignees.some((assignee) => assignee.id === viewerId)).toBe(true);
    });
  });

  describe('lead management', () => {
    it('assigns, schedules a follow-up, changes status and source with an audit trail', async () => {
      const followUpAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();

      const response = await request(app.getHttpServer())
        .patch(`/api/v1/admin/leads/${primaryLeadId}`)
        .set(auth(ownerToken))
        .send({ status: 'CONTACTED', source: 'REFERRAL', assignedToId: editorId, followUpAt })
        .expect(200);

      const lead = (response.body as Envelope<LeadSummary>).data;

      expect(lead.status).toBe('CONTACTED');
      expect(lead.source).toBe('REFERRAL');
      expect(lead.assignedToId).toBe(editorId);
      expect(lead.assignedTo?.name).toBe(ACCOUNTS.editor.name);
      expect(lead.followUpAt).toBe(followUpAt);

      const actions = await prisma.activityLog.findMany({
        where: { entityType: 'Lead', entityId: primaryLeadId },
        select: { action: true },
      });
      const actionNames = actions.map((entry) => entry.action);

      expect(actionNames).toContain('lead.status_changed');
      expect(actionNames).toContain('lead.assigned');
      expect(actionNames).toContain('lead.follow_up_scheduled');
      expect(actionNames).toContain('lead.source_changed');
    });

    it('filters by follow-up state and assignment', async () => {
      const upcoming = await request(app.getHttpServer())
        .get(`/api/v1/admin/leads?search=${PRIMARY_LEAD.email}&followUp=upcoming`)
        .set(auth(ownerToken))
        .expect(200);

      const upcomingBody = upcoming.body as Envelope<LeadList>;

      expect(upcomingBody.data.items.some((lead) => lead.id === primaryLeadId)).toBe(true);

      const unassigned = await request(app.getHttpServer())
        .get(`/api/v1/admin/leads?search=${PRIMARY_LEAD.email}&assignment=unassigned`)
        .set(auth(ownerToken))
        .expect(200);

      const unassignedBody = unassigned.body as Envelope<LeadList>;

      expect(unassignedBody.data.items.some((lead) => lead.id === duplicateLeadId)).toBe(true);
      expect(unassignedBody.data.items.some((lead) => lead.id === primaryLeadId)).toBe(false);
    });

    it('rejects an inactive or unknown assignee', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/leads/${primaryLeadId}`)
        .set(auth(ownerToken))
        .send({ assignedToId: '00000000-0000-4000-8000-000000000000' })
        .expect(400);
    });

    it('adds a note and exposes the merged timeline', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/leads/${primaryLeadId}/notes`)
        .set(auth(ownerToken))
        .send({ body: 'Called the lead and confirmed the budget.' })
        .expect(201);

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/leads/${primaryLeadId}`)
        .set(auth(ownerToken))
        .expect(200);

      const lead = (detail.body as Envelope<LeadDetail>).data;

      expect(
        lead.notes.some((note) => note.body === 'Called the lead and confirmed the budget.'),
      ).toBe(true);
      expect(lead.timeline.some((entry) => entry.kind === 'note')).toBe(true);
      expect(lead.timeline.some((entry) => entry.action === 'lead.status_changed')).toBe(true);
    });

    it('clears assignee and follow-up with null values', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/api/v1/admin/leads/${primaryLeadId}`)
        .set(auth(ownerToken))
        .send({ assignedToId: null, followUpAt: null })
        .expect(200);

      const lead = (response.body as Envelope<LeadSummary>).data;

      expect(lead.assignedToId).toBeNull();
      expect(lead.followUpAt).toBeNull();

      await request(app.getHttpServer())
        .patch(`/api/v1/admin/leads/${primaryLeadId}`)
        .set(auth(ownerToken))
        .send({
          assignedToId: ownerId,
          followUpAt: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .expect(200);
    });
  });

  describe('conversion and duplicate merge', () => {
    it('converts a lead into a client with a primary contact', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/leads/${primaryLeadId}/convert`)
        .set(auth(ownerToken))
        .send({})
        .expect(201);

      const result = (response.body as Envelope<ConversionResult>).data;

      expect(result.merged).toBe(false);
      expect(result.lead.status).toBe('WON');
      expect(result.lead.clientId).toBe(result.client.id);
      expect(result.lead.convertedAt).toBeTruthy();
      clientId = result.client.id;

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${clientId}`)
        .set(auth(ownerToken))
        .expect(200);

      const client = (detail.body as Envelope<ClientDetail>).data;

      expect(client.email).toBe(PRIMARY_LEAD.email);
      expect(client.contacts).toHaveLength(1);
      expect(client.contacts[0].isPrimary).toBe(true);
      expect(client.leads.some((lead) => lead.id === primaryLeadId)).toBe(true);
    });

    it('rejects a second conversion of the same lead', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/leads/${primaryLeadId}/convert`)
        .set(auth(ownerToken))
        .send({})
        .expect(409);

      const body = response.body as ErrorEnvelope;

      expect(body.code).toBe('CONFLICT');
      expect(body.details?.reason).toBe('already_converted');
    });

    it('detects a duplicate client email and merges on request', async () => {
      const conflict = await request(app.getHttpServer())
        .post(`/api/v1/admin/leads/${duplicateLeadId}/convert`)
        .set(auth(ownerToken))
        .send({})
        .expect(409);

      const conflictBody = conflict.body as ErrorEnvelope;

      expect(conflictBody.details?.reason).toBe('duplicate_email');
      expect(conflictBody.details?.client?.id).toBe(clientId);

      const merged = await request(app.getHttpServer())
        .post(`/api/v1/admin/leads/${duplicateLeadId}/convert`)
        .set(auth(ownerToken))
        .send({ mergeIntoClientId: clientId })
        .expect(201);

      const result = (merged.body as Envelope<ConversionResult>).data;

      expect(result.merged).toBe(true);
      expect(result.lead.clientId).toBe(clientId);
      expect(result.lead.status).toBe('WON');

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${clientId}`)
        .set(auth(ownerToken))
        .expect(200);

      const client = (detail.body as Envelope<ClientDetail>).data;

      expect(client.leads).toHaveLength(2);
      expect(client.timeline.some((entry) => entry.action === 'client.lead_merged')).toBe(true);
    });
  });

  describe('client management', () => {
    it('lists and searches clients with contact and lead counts', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/admin/clients?search=${PRIMARY_LEAD.email}`)
        .set(auth(ownerToken))
        .expect(200);

      const list = (response.body as Envelope<ClientList>).data;

      expect(list.total).toBe(1);
      expect(list.items[0].leadsCount).toBe(2);
      expect(list.items[0].wonLeads).toBe(2);
      expect(list.items[0].contactsCount).toBe(1);
    });

    it('adds, updates, and removes contacts while keeping one primary contact', async () => {
      const added = await request(app.getHttpServer())
        .post(`/api/v1/admin/clients/${clientId}/contacts`)
        .set(auth(ownerToken))
        .send({
          name: 'E2E Secondary Contact',
          email: 'e2e-crm-contact@example.com',
          phone: '+201000000002',
          role: 'Finance',
          isPrimary: true,
        })
        .expect(201);

      const contact = (added.body as Envelope<ClientContact>).data;

      expect(contact.isPrimary).toBe(true);

      let detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${clientId}`)
        .set(auth(ownerToken))
        .expect(200);

      let client = (detail.body as Envelope<ClientDetail>).data;

      expect(client.contacts.filter((item) => item.isPrimary)).toHaveLength(1);
      expect(client.contacts[0].id).toBe(contact.id);

      const updated = await request(app.getHttpServer())
        .patch(`/api/v1/admin/clients/${clientId}/contacts/${contact.id}`)
        .set(auth(editorToken))
        .send({ name: 'E2E Finance Contact', isPrimary: false })
        .expect(200);

      expect((updated.body as Envelope<ClientContact>).data.name).toBe('E2E Finance Contact');

      detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${clientId}`)
        .set(auth(ownerToken))
        .expect(200);

      client = (detail.body as Envelope<ClientDetail>).data;

      expect(client.contacts.filter((item) => item.isPrimary)).toHaveLength(1);
      expect(client.contacts.find((item) => item.isPrimary)?.email).toBe(PRIMARY_LEAD.email);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/clients/${clientId}/contacts/${contact.id}`)
        .set(auth(ownerToken))
        .expect(200);

      detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${clientId}`)
        .set(auth(ownerToken))
        .expect(200);

      client = (detail.body as Envelope<ClientDetail>).data;

      expect(client.contacts).toHaveLength(1);
      expect(client.contacts[0].isPrimary).toBe(true);
    });

    it('adds client notes and updates client status', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/clients/${clientId}/notes`)
        .set(auth(editorToken))
        .send({ body: 'Kick-off call scheduled for next week.' })
        .expect(201);

      const updated = await request(app.getHttpServer())
        .patch(`/api/v1/admin/clients/${clientId}`)
        .set(auth(editorToken))
        .send({ status: 'ON_HOLD', phone: null })
        .expect(200);

      const client = (updated.body as Envelope<ClientSummary>).data;

      expect(client.status).toBe('ON_HOLD');
      expect(client.phone).toBeNull();

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${clientId}`)
        .set(auth(ownerToken))
        .expect(200);

      const detailClient = (detail.body as Envelope<ClientDetail>).data;

      expect(detailClient.notes.some((note) => note.body.includes('Kick-off'))).toBe(true);
      expect(detailClient.timeline.some((entry) => entry.action === 'client.updated')).toBe(true);
    });

    it('creates and soft-deletes a client, rejecting duplicate emails', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/v1/admin/clients')
        .set(auth(ownerToken))
        .send({
          name: 'E2E Disposable Client',
          company: 'Disposable Co',
          email: 'e2e-crm-disposable@example.com',
          phone: '+201000000003',
        })
        .expect(201);

      disposableClientId = (created.body as Envelope<ClientSummary>).data.id;

      const duplicate = await request(app.getHttpServer())
        .post('/api/v1/admin/clients')
        .set(auth(ownerToken))
        .send({ name: 'Duplicate', email: 'e2e-crm-disposable@example.com' })
        .expect(409);

      expect((duplicate.body as ErrorEnvelope).details?.reason).toBe('duplicate_email');

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/clients/${disposableClientId}`)
        .set(auth(ownerToken))
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${disposableClientId}`)
        .set(auth(ownerToken))
        .expect(404);
    });
  });

  describe('role hierarchy', () => {
    it('allows a viewer to read the pipeline and clients', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/admin/leads/metrics')
        .set(auth(viewerToken))
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/admin/clients/${clientId}`)
        .set(auth(viewerToken))
        .expect(200);
    });

    it('forbids a viewer from writing or deleting', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/leads/${duplicateLeadId}`)
        .set(auth(viewerToken))
        .send({ status: 'LOST' })
        .expect(403);

      await request(app.getHttpServer())
        .post(`/api/v1/admin/clients/${clientId}/notes`)
        .set(auth(viewerToken))
        .send({ body: 'Should not be saved.' })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/clients/${clientId}`)
        .set(auth(viewerToken))
        .expect(403);
    });

    it('allows an editor to update but not delete a client', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/clients/${clientId}`)
        .set(auth(editorToken))
        .send({ company: 'E2E Company Updated' })
        .expect(200);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/clients/${clientId}`)
        .set(auth(editorToken))
        .expect(403);
    });
  });
});
