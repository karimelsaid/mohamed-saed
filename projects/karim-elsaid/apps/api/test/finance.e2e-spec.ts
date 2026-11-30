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
  email: string;
}

interface InvoiceListItem {
  id: string;
  number: string;
  status: string;
  currency: string;
  totalMinor: string;
  paidMinor: string;
  balanceMinor: string;
  itemsCount: number;
  transactionsCount: number;
  client: ClientSummary;
}

interface TransactionRow {
  id: string;
  type: string;
  method: string | null;
  amountMinor: string;
  reversesTransactionId: string | null;
  idempotencyKey: string | null;
}

interface InvoiceDetail extends InvoiceListItem {
  subtotalMinor: string;
  discountMinor: string;
  taxRateBps: number;
  taxMinor: string;
  dueDate: string | null;
  issuedAt: string | null;
  paidAt: string | null;
  voidedAt: string | null;
  items: Array<{
    id: string;
    descriptionAr: string;
    descriptionEn: string;
    quantity: number;
    unitPriceMinor: string;
    totalMinor: string;
  }>;
  transactions: TransactionRow[];
  timeline: Array<{ id: string; action: string }>;
}

interface InvoiceList {
  items: InvoiceListItem[];
  total: number;
  totalMinor?: string;
}

interface FinanceSummary {
  from: string;
  to: string;
  currency: string;
  collectedMinor: string;
  expensesMinor: string;
  netMinor: string;
  outstandingMinor: string;
  overdueMinor: string;
  openInvoices: number;
  overdueInvoices: number;
  invoices: number;
  transactionsCount: number;
  expensesCount: number;
}

interface MonthlyReport {
  year: number;
  months: Array<{ month: string; collectedMinor: string; expensesMinor: string; netMinor: string }>;
}

interface ExpenseCategory {
  id: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}

interface ExpenseRow {
  id: string;
  description: string;
  amountMinor: string;
  currency: string;
  categoryId: string | null;
}

const PASSWORD = 'e2e-phase6-password-123';

const ACCOUNTS = {
  owner: {
    email: 'e2e-phase6-owner@karim.test',
    name: 'E2E Phase 6 Owner',
    role: 'OWNER' as const,
  },
  editor: {
    email: 'e2e-phase6-editor@karim.test',
    name: 'E2E Phase 6 Editor',
    role: 'EDITOR' as const,
  },
  viewer: {
    email: 'e2e-phase6-viewer@karim.test',
    name: 'E2E Phase 6 Viewer',
    role: 'VIEWER' as const,
  },
};

const ALL_EMAILS = Object.values(ACCOUNTS).map((account) => account.email);
const CLIENT_EMAIL = 'e2e-phase6-client@example.com';
const CATEGORY_NAME = 'E2E Phase 6 Tools';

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

describe('Phase 6 finance (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ownerToken: string;
  let editorToken: string;
  let viewerToken: string;
  let clientId: string;
  let invoiceId: string;
  let draftInvoiceId: string;
  let overdueInvoiceId: string;
  let categoryId: string;
  let expenseId: string;
  let refundId: string;
  let reversalTargetId: string;

  const userIds: string[] = [];
  const userIdByRole = new Map<string, string>();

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
      userIdByRole.set(account.role, user.id);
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
        name: 'E2E Phase 6 Client',
        company: 'E2E Finance Studio',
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

    const invoices = await prisma.invoice.findMany({
      where: { clientId: { in: clientIds } },
      select: { id: true },
    });
    const invoiceIds = invoices.map((invoice) => invoice.id);

    const expenses = await prisma.expense.findMany({
      where: { createdById: { in: ids } },
      select: { id: true },
    });
    const expenseIds = expenses.map((expense) => expense.id);

    const categories = await prisma.expenseCategory.findMany({
      where: { nameEn: CATEGORY_NAME },
      select: { id: true },
    });
    const categoryIds = categories.map((category) => category.id);

    const entityIds = [...invoiceIds, ...expenseIds, ...categoryIds, ...clientIds, ...ids];

    if (entityIds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { entityId: { in: entityIds } } });
    }

    if (invoiceIds.length > 0) {
      await prisma.transaction.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
      await prisma.invoice.deleteMany({ where: { id: { in: invoiceIds } } });
    }

    if (expenseIds.length > 0) {
      await prisma.expense.deleteMany({ where: { id: { in: expenseIds } } });
    }

    if (categoryIds.length > 0) {
      await prisma.expenseCategory.deleteMany({ where: { id: { in: categoryIds } } });
    }

    if (clientIds.length > 0) {
      await prisma.client.deleteMany({ where: { id: { in: clientIds } } });
    }

    if (ids.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  describe('invoice creation', () => {
    it('creates a draft invoice with server-side totals', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/admin/invoices')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'فاتورة منصة أعمال',
          titleEn: 'Business platform invoice',
          notesAr: 'فاتورة تجريبية لاختبار المرحلة السادسة.',
          notesEn: 'Sample invoice used by the phase 6 suite.',
          currency: 'EGP',
          discountMinor: 25_000,
          taxRateBps: 1_400,
          issueDate: new Date().toISOString(),
          dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          items: ITEMS,
        })
        .expect(201);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      invoiceId = invoice.id;

      expect(invoice.number).toMatch(/^INV-\d{4}-\d{4,}$/);
      expect(invoice.status).toBe('DRAFT');
      expect(invoice.subtotalMinor).toBe('250000');
      expect(invoice.discountMinor).toBe('25000');
      expect(invoice.taxRateBps).toBe(1400);
      expect(invoice.taxMinor).toBe('31500');
      expect(invoice.totalMinor).toBe('256500');
      expect(invoice.paidMinor).toBe('0');
      expect(invoice.balanceMinor).toBe('256500');
      expect(invoice.items).toHaveLength(2);
      expect(invoice.client.id).toBe(clientId);
    });

    it('rejects a discount larger than the subtotal', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/admin/invoices')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'فاتورة غير صالحة',
          titleEn: 'Invalid invoice',
          discountMinor: 999_999,
          items: ITEMS,
        })
        .expect(400);

      expect((response.body as { message: string }).message).toContain('Discount');
    });

    it('lists and filters invoices', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/invoices?status=DRAFT&search=E2E')
        .set(auth(viewerToken))
        .expect(200);

      const list = (response.body as Envelope<InvoiceList>).data;

      expect(list.total).toBeGreaterThanOrEqual(1);
      expect(list.items.every((item) => item.status === 'DRAFT')).toBe(true);
      expect(list.items[0]).toHaveProperty('paidMinor');
      expect(list.items[0]).toHaveProperty('balanceMinor');
    });

    it('recomputes totals when a draft is edited', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/api/v1/admin/invoices/${invoiceId}`)
        .set(auth(editorToken))
        .send({ discountMinor: 0, taxRateBps: 1_000, items: UPDATED_ITEMS })
        .expect(200);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      expect(invoice.subtotalMinor).toBe('120000');
      expect(invoice.discountMinor).toBe('0');
      expect(invoice.taxMinor).toBe('12000');
      expect(invoice.totalMinor).toBe('132000');
      expect(invoice.items).toHaveLength(1);
      expect(invoice.items[0].quantity).toBe(3);
    });

    it('enforces role permissions', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/admin/invoices')
        .set(auth(viewerToken))
        .send({ clientId, titleAr: 'ممنوع', titleEn: 'Forbidden', items: ITEMS })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/invoices/${invoiceId}`)
        .set(auth(editorToken))
        .expect(403);
    });

    it('creates and soft-deletes a second draft as an administrator', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/v1/admin/invoices')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'مسودة للحذف',
          titleEn: 'Draft to delete',
          items: [{ ...UPDATED_ITEMS[0], quantity: 1, unitPriceMinor: 10_000 }],
        })
        .expect(201);

      draftInvoiceId = (created.body as Envelope<InvoiceDetail>).data.id;

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/invoices/${draftInvoiceId}`)
        .set(auth(ownerToken))
        .expect(200);

      await request(app.getHttpServer())
        .get(`/api/v1/admin/invoices/${draftInvoiceId}`)
        .set(auth(ownerToken))
        .expect(404);
    });
  });

  describe('issuing and payments', () => {
    it('refuses transactions before the invoice is issued', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'PAYMENT', method: 'BANK_TRANSFER', amountMinor: 10_000 })
        .expect(409);
    });

    it('issues the invoice', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/issue`)
        .set(auth(editorToken))
        .expect(201);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      expect(invoice.status).toBe('ISSUED');
      expect(invoice.issuedAt).toBeTruthy();
    });

    it('blocks edits and deletion after issuing', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/invoices/${invoiceId}`)
        .set(auth(editorToken))
        .send({ titleEn: 'Changed after issue' })
        .expect(409);

      const response = await request(app.getHttpServer())
        .delete(`/api/v1/admin/invoices/${invoiceId}`)
        .set(auth(ownerToken))
        .expect(409);

      expect((response.body as { message: string }).message).toContain('void');
    });

    it('records a partial payment with an idempotency key', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .set('Idempotency-Key', 'e2e-phase6-payment-0001')
        .send({
          type: 'PAYMENT',
          method: 'BANK_TRANSFER',
          amountMinor: 100_000,
          reference: 'TRX-1001',
          note: 'First instalment',
        })
        .expect(201);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      expect(invoice.status).toBe('PARTIALLY_PAID');
      expect(invoice.paidMinor).toBe('100000');
      expect(invoice.balanceMinor).toBe('32000');
      expect(invoice.transactions).toHaveLength(1);
      expect(invoice.transactions[0].amountMinor).toBe('100000');
      expect(invoice.transactions[0].idempotencyKey).toBe('e2e-phase6-payment-0001');
    });

    it('replays the same idempotency key without creating a second transaction', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .set('Idempotency-Key', 'e2e-phase6-payment-0001')
        .send({ type: 'PAYMENT', method: 'BANK_TRANSFER', amountMinor: 100_000 })
        .expect(201);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      expect(invoice.paidMinor).toBe('100000');
      expect(invoice.transactions).toHaveLength(1);
    });

    it('rejects an overpayment', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'PAYMENT', method: 'CARD', amountMinor: 999_999 })
        .expect(400);

      expect((response.body as { message: string }).message).toContain('exceeds');
    });

    it('marks the invoice paid when the balance is settled', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'PAYMENT', method: 'CARD', amountMinor: 32_000 })
        .expect(201);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      reversalTargetId = invoice.transactions.find((row) => row.amountMinor === '32000')!.id;

      expect(invoice.status).toBe('PAID');
      expect(invoice.paidMinor).toBe('132000');
      expect(invoice.balanceMinor).toBe('0');
      expect(invoice.paidAt).toBeTruthy();
    });

    it('records a refund and reopens the balance', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({
          type: 'REFUND',
          method: 'CARD',
          amountMinor: 50_000,
          reference: 'REF-2001',
        })
        .expect(201);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      refundId = invoice.transactions.find((row) => row.type === 'REFUND')!.id;

      expect(invoice.status).toBe('PARTIALLY_PAID');
      expect(invoice.paidMinor).toBe('82000');
      expect(invoice.balanceMinor).toBe('50000');
      expect(invoice.paidAt).toBeNull();
      expect(invoice.transactions.find((row) => row.id === refundId)?.amountMinor).toBe('-50000');
    });

    it('rejects a refund larger than the collected amount', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'REFUND', method: 'CARD', amountMinor: 999_999 })
        .expect(400);
    });

    it('reverses a payment exactly once', async () => {
      const reversed = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'REVERSAL', reversesTransactionId: reversalTargetId })
        .expect(201);

      const invoice = (reversed.body as Envelope<InvoiceDetail>).data;
      const reversal = invoice.transactions.find((row) => row.type === 'REVERSAL');

      expect(reversal?.amountMinor).toBe('-32000');
      expect(reversal?.reversesTransactionId).toBe(reversalTargetId);
      expect(invoice.paidMinor).toBe('50000');

      await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'REVERSAL', reversesTransactionId: reversalTargetId })
        .expect(409);
    });

    it('rejects a negative adjustment that would overshoot the ledger', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'ADJUSTMENT', amountMinor: -999_999 })
        .expect(400);
    });

    it('voids the invoice while preserving its ledger', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/void`)
        .set(auth(editorToken))
        .expect(201);

      const invoice = (response.body as Envelope<InvoiceDetail>).data;

      expect(invoice.status).toBe('VOID');
      expect(invoice.voidedAt).toBeTruthy();
      expect(invoice.transactions.length).toBeGreaterThanOrEqual(4);
      expect(invoice.paidMinor).toBe('50000');
      expect(invoice.balanceMinor).toBe('0');

      await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${invoiceId}/transactions`)
        .set(auth(editorToken))
        .send({ type: 'PAYMENT', method: 'CASH', amountMinor: 1_000 })
        .expect(409);
    });
  });

  describe('overdue invoices', () => {
    it('marks an issued invoice overdue when its due date has passed', async () => {
      const created = await request(app.getHttpServer())
        .post('/api/v1/admin/invoices')
        .set(auth(editorToken))
        .send({
          clientId,
          titleAr: 'فاتورة متأخرة',
          titleEn: 'Overdue invoice',
          issueDate: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
          dueDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
          items: [{ ...UPDATED_ITEMS[0], quantity: 1, unitPriceMinor: 70_000 }],
        })
        .expect(201);

      overdueInvoiceId = (created.body as Envelope<InvoiceDetail>).data.id;

      const issued = await request(app.getHttpServer())
        .post(`/api/v1/admin/invoices/${overdueInvoiceId}/issue`)
        .set(auth(editorToken))
        .expect(201);

      expect((issued.body as Envelope<InvoiceDetail>).data.status).toBe('OVERDUE');

      const issuedInvoice = (issued.body as Envelope<InvoiceDetail>).data;

      expect(issuedInvoice.timeline.some((entry) => entry.action === 'invoice.overdue')).toBe(true);

      const detail = await request(app.getHttpServer())
        .get(`/api/v1/admin/invoices/${overdueInvoiceId}`)
        .set(auth(editorToken))
        .expect(200);

      expect((detail.body as Envelope<InvoiceDetail>).data.status).toBe('OVERDUE');
    });
  });

  describe('expenses', () => {
    it('creates an expense category', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/admin/expenses/categories')
        .set(auth(editorToken))
        .send({ nameAr: 'أدوات', nameEn: CATEGORY_NAME, color: '#4f9cf9' })
        .expect(201);

      const category = (response.body as Envelope<ExpenseCategory>).data;

      categoryId = category.id;
      expect(category.nameEn).toBe(CATEGORY_NAME);
      expect(category.isActive).toBe(true);
    });

    it('records an expense', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/v1/admin/expenses')
        .set(auth(editorToken))
        .send({
          categoryId,
          description: 'Design tooling subscription',
          vendor: 'Sample Vendor',
          amountMinor: 50_000,
          currency: 'EGP',
          incurredAt: new Date().toISOString(),
          notes: 'Monthly plan',
        })
        .expect(201);

      const expense = (response.body as Envelope<ExpenseRow>).data;

      expenseId = expense.id;
      expect(expense.amountMinor).toBe('50000');
      expect(expense.categoryId).toBe(categoryId);
    });

    it('lists expenses with totals and filters', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/admin/expenses?categoryId=${categoryId}&search=tooling`)
        .set(auth(viewerToken))
        .expect(200);

      const list = (response.body as Envelope<InvoiceList>).data;

      expect(list.total).toBe(1);
      expect(list.totalMinor).toBe('50000');
      expect(list.items[0].id).toBe(expenseId);
    });

    it('updates and soft-deletes an expense', async () => {
      const updated = await request(app.getHttpServer())
        .patch(`/api/v1/admin/expenses/${expenseId}`)
        .set(auth(editorToken))
        .send({ amountMinor: 60_000, description: 'Design tooling subscription (annual)' })
        .expect(200);

      expect((updated.body as Envelope<ExpenseRow>).data.amountMinor).toBe('60000');

      await request(app.getHttpServer())
        .delete(`/api/v1/admin/expenses/${expenseId}`)
        .set(auth(ownerToken))
        .expect(200);

      const list = await request(app.getHttpServer())
        .get(`/api/v1/admin/expenses?categoryId=${categoryId}`)
        .set(auth(editorToken))
        .expect(200);

      expect((list.body as Envelope<InvoiceList>).data.total).toBe(0);
    });

    it('enforces expense permissions', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/admin/expenses')
        .set(auth(viewerToken))
        .send({
          description: 'Forbidden',
          amountMinor: 1_000,
          incurredAt: new Date().toISOString(),
        })
        .expect(403);
    });
  });

  describe('finance reports', () => {
    it('reconciles collected revenue to the transaction ledger', async () => {
      const from = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
      const to = new Date(Date.now() + 24 * 60 * 60 * 1000);

      const response = await request(app.getHttpServer())
        .get(
          `/api/v1/admin/finance/summary?from=${encodeURIComponent(
            from.toISOString(),
          )}&to=${encodeURIComponent(to.toISOString())}`,
        )
        .set(auth(viewerToken))
        .expect(200);

      const summary = (response.body as Envelope<FinanceSummary>).data;

      const ledger = await prisma.transaction.aggregate({
        where: { occurredAt: { gte: from, lte: to } },
        _sum: { amountMinor: true },
      });
      const expectedCollected = ledger._sum.amountMinor ?? 0n;

      expect(summary.collectedMinor).toBe(expectedCollected.toString());
      expect(summary.currency).toBe('EGP');
      expect(summary.netMinor).toBe((expectedCollected - BigInt(summary.expensesMinor)).toString());
    });

    it('reports outstanding and overdue balances', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/finance/summary')
        .set(auth(viewerToken))
        .expect(200);

      const summary = (response.body as Envelope<FinanceSummary>).data;

      expect(BigInt(summary.outstandingMinor)).toBeGreaterThanOrEqual(70_000n);
      expect(BigInt(summary.overdueMinor)).toBeGreaterThanOrEqual(70_000n);
      expect(summary.overdueInvoices).toBeGreaterThanOrEqual(1);
      expect(summary.openInvoices).toBeGreaterThanOrEqual(1);
    });

    it('returns a twelve-month series', async () => {
      const year = new Date().getFullYear();
      const response = await request(app.getHttpServer())
        .get(`/api/v1/admin/finance/monthly?year=${year}`)
        .set(auth(viewerToken))
        .expect(200);

      const report = (response.body as Envelope<MonthlyReport>).data;

      expect(report.year).toBe(year);
      expect(report.months).toHaveLength(12);
      expect(report.months.every((month) => month.month.startsWith(String(year)))).toBe(true);

      const collected = report.months.reduce(
        (total, month) => total + BigInt(month.collectedMinor),
        0n,
      );
      const ledger = await prisma.transaction.aggregate({
        where: {
          occurredAt: {
            gte: new Date(Date.UTC(year, 0, 1)),
            lte: new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)),
          },
        },
        _sum: { amountMinor: true },
      });

      expect(collected.toString()).toBe((ledger._sum.amountMinor ?? 0n).toString());
    });

    it('includes invoice counts in the dashboard overview', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/admin/overview')
        .set(auth(viewerToken))
        .expect(200);

      const overview = (
        response.body as Envelope<{
          invoices: number;
          openInvoices: number;
          overdueInvoices: number;
          expenses: number;
        }>
      ).data;

      expect(overview.invoices).toBeGreaterThanOrEqual(2);
      expect(overview.openInvoices).toBeGreaterThanOrEqual(1);
      expect(overview.overdueInvoices).toBeGreaterThanOrEqual(1);
      expect(typeof overview.expenses).toBe('number');
    });
  });
});
