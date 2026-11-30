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

interface TaskRow {
  id: string;
  titleAr: string;
  titleEn: string;
  status: string;
  priority: string;
  dueAt: string | null;
  reminderAt: string | null;
  completedAt: string | null;
  assigneeId: string | null;
  clientId: string | null;
  client: { id: string; name: string } | null;
  assignee: { id: string; name: string } | null;
}

interface TaskDetail extends TaskRow {
  timeline: Array<{ id: string; action: string }>;
}

interface TaskList {
  items: TaskRow[];
  total: number;
  page: number;
  totalPages: number;
}

interface TaskBoard {
  columns: Array<{ status: string; total: number; items: TaskRow[] }>;
  metrics: {
    open: number;
    today: number;
    overdue: number;
    doneThisWeek: number;
  };
}

interface ReminderList {
  items: TaskRow[];
}

interface CalendarEventRow {
  id: string;
  titleAr: string;
  titleEn: string;
  type: string;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
  clientId: string | null;
  client: { id: string; name: string } | null;
}

interface CalendarRange {
  from: string;
  to: string;
  events: CalendarEventRow[];
  tasks: TaskRow[];
}

const PASSWORD = 'e2e-phase7-password-123';
const CLIENT_EMAIL = 'e2e-phase7-client@example.com';
const LEAD_EMAIL = 'e2e-phase7-lead@example.com';

const ACCOUNTS = {
  owner: {
    email: 'e2e-phase7-owner@karim.test',
    name: 'E2E Phase 7 Owner',
    role: 'OWNER' as const,
  },
  editor: {
    email: 'e2e-phase7-editor@karim.test',
    name: 'E2E Phase 7 Editor',
    role: 'EDITOR' as const,
  },
  viewer: {
    email: 'e2e-phase7-viewer@karim.test',
    name: 'E2E Phase 7 Viewer',
    role: 'VIEWER' as const,
  },
};

const ALL_EMAILS = Object.values(ACCOUNTS).map((account) => account.email);

describe('Phase 7 tasks and calendar (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ownerToken: string;
  let editorToken: string;
  let viewerToken: string;
  let editorId: string;
  let clientId: string;
  let leadId: string;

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

      if (account.role === 'EDITOR') {
        editorId = user.id;
      }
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
      .send({ name: 'E2E Phase 7 Client', company: 'E2E Tasks Studio', email: CLIENT_EMAIL })
      .expect(201);

    clientId = (clientResponse.body as Envelope<{ id: string }>).data.id;

    const lead = await prisma.lead.create({
      data: {
        name: 'E2E Phase 7 Lead',
        email: LEAD_EMAIL,
        message: 'Interested in a project.',
        source: 'WEBSITE',
        status: 'NEW',
      },
    });

    leadId = lead.id;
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

    const leads = await prisma.lead.findMany({
      where: { email: LEAD_EMAIL },
      select: { id: true },
    });
    const leadIds = leads.map((lead) => lead.id);

    const tasks = await prisma.task.findMany({
      where: {
        OR: [
          { createdById: { in: ids } },
          { assigneeId: { in: ids } },
          { clientId: { in: clientIds } },
          { leadId: { in: leadIds } },
        ],
      },
      select: { id: true },
    });
    const taskIds = tasks.map((task) => task.id);

    const events = await prisma.calendarEvent.findMany({
      where: { OR: [{ createdById: { in: ids } }, { clientId: { in: clientIds } }] },
      select: { id: true },
    });
    const eventIds = events.map((event) => event.id);

    const entityIds = [...taskIds, ...eventIds, ...leadIds, ...clientIds, ...ids];

    if (entityIds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { entityId: { in: entityIds } } });
    }

    if (taskIds.length > 0) {
      await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
    }

    if (eventIds.length > 0) {
      await prisma.calendarEvent.deleteMany({ where: { id: { in: eventIds } } });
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

  function today(hour = 12): string {
    const date = new Date();
    date.setHours(hour, 0, 0, 0);

    return date.toISOString();
  }

  function daysFromToday(days: number, hour = 12): string {
    const date = new Date();
    date.setHours(hour, 0, 0, 0);
    date.setDate(date.getDate() + days);

    return date.toISOString();
  }

  let taskId: string;
  let overdueTaskId: string;
  let todayTaskId: string;
  let reminderTaskId: string;
  let eventId: string;

  it('creates a task with links, defaults, and an audit entry', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/admin/tasks')
      .set(auth(editorToken))
      .send({
        titleAr: 'مراجعة العرض',
        titleEn: 'Review the proposal',
        descriptionEn: 'Check scope and pricing.',
        priority: 'HIGH',
        dueAt: daysFromToday(2),
        assigneeId: editorId,
        clientId,
        leadId,
      })
      .expect(201);

    const task = (response.body as Envelope<TaskRow>).data;
    taskId = task.id;

    expect(task.status).toBe('TODO');
    expect(task.priority).toBe('HIGH');
    expect(task.client?.id).toBe(clientId);
    expect(task.assignee?.id).toBe(editorId);

    const detailResponse = await request(app.getHttpServer())
      .get(`/api/v1/admin/tasks/${taskId}`)
      .set(auth(viewerToken))
      .expect(200);

    const detail = (detailResponse.body as Envelope<TaskDetail>).data;
    expect(detail.timeline.some((entry) => entry.action === 'task.created')).toBe(true);
  });

  it('rejects invalid payloads and unknown links', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/tasks')
      .set(auth(editorToken))
      .send({ titleAr: 'x', titleEn: 'Missing Arabic title' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/admin/tasks')
      .set(auth(editorToken))
      .send({
        titleAr: 'مهمة برابط خاطئ',
        titleEn: 'Task with a bad link',
        assigneeId: '00000000-0000-4000-8000-000000000000',
      })
      .expect(400);
  });

  it('lists and searches tasks for viewers', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/tasks')
      .query({ search: 'Review the proposal', priority: 'HIGH', clientId })
      .set(auth(viewerToken))
      .expect(200);

    const list = (response.body as Envelope<TaskList>).data;
    expect(list.items.some((task) => task.id === taskId)).toBe(true);
  });

  it('returns a five-column board with live metrics', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/tasks/board')
      .set(auth(viewerToken))
      .expect(200);

    const board = (response.body as Envelope<TaskBoard>).data;
    expect(board.columns.map((column) => column.status)).toEqual([
      'TODO',
      'IN_PROGRESS',
      'BLOCKED',
      'DONE',
      'CANCELLED',
    ]);
    expect(board.metrics.open).toBeGreaterThanOrEqual(1);
    expect(board.columns.find((column) => column.status === 'TODO')?.total).toBeGreaterThanOrEqual(
      1,
    );
  });

  it('moves a task across statuses and maintains completedAt', async () => {
    const inProgress = await request(app.getHttpServer())
      .patch(`/api/v1/admin/tasks/${taskId}`)
      .set(auth(editorToken))
      .send({ status: 'IN_PROGRESS' })
      .expect(200);

    expect((inProgress.body as Envelope<TaskRow>).data.completedAt).toBeNull();

    const done = await request(app.getHttpServer())
      .patch(`/api/v1/admin/tasks/${taskId}`)
      .set(auth(editorToken))
      .send({ status: 'DONE' })
      .expect(200);

    expect((done.body as Envelope<TaskRow>).data.completedAt).not.toBeNull();

    const reopened = await request(app.getHttpServer())
      .patch(`/api/v1/admin/tasks/${taskId}`)
      .set(auth(editorToken))
      .send({ status: 'TODO' })
      .expect(200);

    expect((reopened.body as Envelope<TaskRow>).data.completedAt).toBeNull();

    const detailResponse = await request(app.getHttpServer())
      .get(`/api/v1/admin/tasks/${taskId}`)
      .set(auth(viewerToken))
      .expect(200);

    const detail = (detailResponse.body as Envelope<TaskDetail>).data;
    expect(detail.timeline.some((entry) => entry.action === 'task.status_changed')).toBe(true);
  });

  it('surfaces due reminders only while a task is open', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/admin/tasks')
      .set(auth(editorToken))
      .send({
        titleAr: 'تذكير متابعة',
        titleEn: 'Follow-up reminder',
        dueAt: daysFromToday(1),
        reminderAt: daysFromToday(-1, 9),
      })
      .expect(201);

    reminderTaskId = (response.body as Envelope<TaskRow>).data.id;

    const reminders = await request(app.getHttpServer())
      .get('/api/v1/admin/tasks/reminders')
      .set(auth(viewerToken))
      .expect(200);

    expect(
      (reminders.body as Envelope<ReminderList>).data.items.some(
        (task) => task.id === reminderTaskId,
      ),
    ).toBe(true);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/tasks/${reminderTaskId}`)
      .set(auth(editorToken))
      .send({ status: 'DONE' })
      .expect(200);

    const afterDone = await request(app.getHttpServer())
      .get('/api/v1/admin/tasks/reminders')
      .set(auth(viewerToken))
      .expect(200);

    expect(
      (afterDone.body as Envelope<ReminderList>).data.items.some(
        (task) => task.id === reminderTaskId,
      ),
    ).toBe(false);
  });

  it('filters overdue and due-today tasks', async () => {
    const overdue = await request(app.getHttpServer())
      .post('/api/v1/admin/tasks')
      .set(auth(editorToken))
      .send({
        titleAr: 'مهمة متأخرة',
        titleEn: 'Overdue task',
        dueAt: daysFromToday(-2),
      })
      .expect(201);

    overdueTaskId = (overdue.body as Envelope<TaskRow>).data.id;

    const dueToday = await request(app.getHttpServer())
      .post('/api/v1/admin/tasks')
      .set(auth(editorToken))
      .send({
        titleAr: 'مهمة اليوم',
        titleEn: 'Task due today',
        dueAt: today(15),
      })
      .expect(201);

    todayTaskId = (dueToday.body as Envelope<TaskRow>).data.id;

    const overdueList = await request(app.getHttpServer())
      .get('/api/v1/admin/tasks')
      .query({ due: 'overdue', pageSize: 100 })
      .set(auth(viewerToken))
      .expect(200);

    const overdueItems = (overdueList.body as Envelope<TaskList>).data.items;
    expect(overdueItems.some((task) => task.id === overdueTaskId)).toBe(true);
    expect(overdueItems.some((task) => task.id === todayTaskId)).toBe(false);

    const todayList = await request(app.getHttpServer())
      .get('/api/v1/admin/tasks')
      .query({ due: 'today', pageSize: 100 })
      .set(auth(viewerToken))
      .expect(200);

    const todayItems = (todayList.body as Envelope<TaskList>).data.items;
    expect(todayItems.some((task) => task.id === todayTaskId)).toBe(true);
    expect(todayItems.some((task) => task.id === overdueTaskId)).toBe(false);
  });

  it('creates, updates, and reads calendar events in a range', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/admin/calendar')
      .set(auth(editorToken))
      .send({
        titleAr: 'اجتماع المتابعة',
        titleEn: 'Follow-up meeting',
        type: 'MEETING',
        startsAt: today(10),
        endsAt: today(11),
        location: 'Cairo',
        clientId,
      })
      .expect(201);

    const event = (response.body as Envelope<CalendarEventRow>).data;
    eventId = event.id;
    expect(event.client?.id).toBe(clientId);

    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setHours(23, 59, 59, 999);

    const rangeResponse = await request(app.getHttpServer())
      .get('/api/v1/admin/calendar')
      .query({ from: start.toISOString(), to: end.toISOString() })
      .set(auth(viewerToken))
      .expect(200);

    const range = (rangeResponse.body as Envelope<CalendarRange>).data;
    expect(range.events.some((row) => row.id === eventId)).toBe(true);
    expect(range.tasks.some((row) => row.id === todayTaskId)).toBe(true);

    const updated = await request(app.getHttpServer())
      .patch(`/api/v1/admin/calendar/${eventId}`)
      .set(auth(editorToken))
      .send({ titleEn: 'Follow-up meeting (updated)', allDay: false })
      .expect(200);

    expect((updated.body as Envelope<CalendarEventRow>).data.titleEn).toBe(
      'Follow-up meeting (updated)',
    );
  });

  it('rejects an event that ends before it starts', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/calendar')
      .set(auth(editorToken))
      .send({
        titleAr: 'حدث غير صالح',
        titleEn: 'Invalid event',
        startsAt: today(12),
        endsAt: today(11),
      })
      .expect(400);
  });

  it('enforces role separation on tasks and calendar writes', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/tasks')
      .set(auth(viewerToken))
      .send({ titleAr: 'مهمة مشاهد', titleEn: 'Viewer task' })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/admin/calendar')
      .set(auth(viewerToken))
      .send({ titleAr: 'حدث مشاهد', titleEn: 'Viewer event', startsAt: today(9) })
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/tasks/${taskId}`)
      .set(auth(editorToken))
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/calendar/${eventId}`)
      .set(auth(editorToken))
      .expect(403);
  });

  it('soft-deletes tasks and events for admins with audit entries', async () => {
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/tasks/${overdueTaskId}`)
      .set(auth(ownerToken))
      .expect(200);

    const list = await request(app.getHttpServer())
      .get('/api/v1/admin/tasks')
      .query({ search: 'Overdue task' })
      .set(auth(viewerToken))
      .expect(200);

    expect(
      (list.body as Envelope<TaskList>).data.items.some((task) => task.id === overdueTaskId),
    ).toBe(false);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/calendar/${eventId}`)
      .set(auth(ownerToken))
      .expect(200);

    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setHours(23, 59, 59, 999);

    const range = await request(app.getHttpServer())
      .get('/api/v1/admin/calendar')
      .query({ from: start.toISOString(), to: end.toISOString() })
      .set(auth(viewerToken))
      .expect(200);

    expect(
      (range.body as Envelope<CalendarRange>).data.events.some((row) => row.id === eventId),
    ).toBe(false);

    const actions = await prisma.activityLog.findMany({
      where: { entityId: { in: [overdueTaskId, eventId] } },
      select: { action: true },
    });

    expect(actions.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(['task.deleted', 'calendar_event.deleted']),
    );
  });

  it('reports task counters on the admin overview', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/admin/overview')
      .set(auth(viewerToken))
      .expect(200);

    const overview = (response.body as Envelope<Record<string, number>>).data;
    expect(typeof overview['tasksOpen']).toBe('number');
    expect(typeof overview['tasksToday']).toBe('number');
    expect(typeof overview['tasksOverdue']).toBe('number');
    expect(overview['tasksToday']).toBeGreaterThanOrEqual(1);
  });
});
