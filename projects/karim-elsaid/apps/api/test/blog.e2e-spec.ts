import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module.js';
import { AllExceptionsFilter } from './../src/common/filters/all-exceptions.filter.js';
import { ResponseEnvelopeInterceptor } from './../src/common/interceptors/response-envelope.interceptor.js';
import { hashPassword } from './../src/modules/auth/password.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const STORAGE_DIR = join(tmpdir(), `karim-phase8-media-${process.pid}`);
process.env.MEDIA_STORAGE_DIR = STORAGE_DIR;

interface Envelope<T> {
  success: boolean;
  data: T;
  message?: string;
}

interface LoginResult {
  accessToken: string;
  user: { id: string; email: string; role: string };
}

interface TaxonomyRow {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  articleCount: number;
  publishedCount?: number;
}

interface ArticleRow {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string;
  status: string;
  readingMinutes: number;
  publishedAt: string | null;
  scheduledFor: string | null;
  featured: boolean;
  categoryId: string | null;
  coverMediaId: string | null;
  tags: Array<{ id: string; slug: string; nameEn: string }>;
  revisionCount: number;
  hasContent?: boolean;
}

interface ArticleDetail extends ArticleRow {
  contentAr: string;
  contentEn: string;
}

interface ArticleList {
  items: ArticleRow[];
  total: number;
  page: number;
  totalPages: number;
}

interface RevisionRow {
  id: string;
  titleEn: string;
  note: string | null;
  wordCount: number;
  createdAt: string;
}

interface MediaRow {
  id: string;
  storageKey: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  altAr: string | null;
  altEn: string | null;
  usageCount: number;
  url: string;
}

const PASSWORD = 'e2e-phase8-password-123';
const SLUG_PREFIX = 'e2e-phase8-';

const ACCOUNTS = {
  owner: {
    email: 'e2e-phase8-owner@karim.test',
    name: 'E2E Phase 8 Owner',
    role: 'OWNER' as const,
  },
  editor: {
    email: 'e2e-phase8-editor@karim.test',
    name: 'E2E Phase 8 Editor',
    role: 'EDITOR' as const,
  },
  viewer: {
    email: 'e2e-phase8-viewer@karim.test',
    name: 'E2E Phase 8 Viewer',
    role: 'VIEWER' as const,
  },
};

const ALL_EMAILS = Object.values(ACCOUNTS).map((account) => account.email);

describe('Phase 8 blog and media (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let ownerToken: string;
  let editorToken: string;
  let viewerToken: string;

  let categoryId: string;
  let categorySlug: string;
  let tagId: string;
  let tagSlug: string;
  let articleId: string;
  let articleSlug: string;
  let scheduledArticleId: string;
  let scheduledSlug: string;
  let revisionId: string;
  let mediaId: string;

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
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
    await rm(STORAGE_DIR, { recursive: true, force: true });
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

    const articles = await prisma.article.findMany({
      where: {
        OR: [{ slug: { startsWith: SLUG_PREFIX } }, { slug: 'five-ways-to-win-clients' }],
      },
      select: { id: true },
    });
    const articleIds = articles.map((article) => article.id);

    const categories = await prisma.articleCategory.findMany({
      where: { slug: { startsWith: SLUG_PREFIX } },
      select: { id: true },
    });
    const categoryIds = categories.map((category) => category.id);

    const tags = await prisma.tag.findMany({
      where: { slug: { startsWith: SLUG_PREFIX } },
      select: { id: true },
    });
    const tagIds = tags.map((tag) => tag.id);

    const media = await prisma.media.findMany({
      where: { originalName: { startsWith: SLUG_PREFIX } },
      select: { id: true },
    });
    const mediaIds = media.map((item) => item.id);

    const entityIds = [...articleIds, ...categoryIds, ...tagIds, ...mediaIds, ...userIds];

    if (entityIds.length > 0) {
      await prisma.activityLog.deleteMany({ where: { entityId: { in: entityIds } } });
    }

    if (articleIds.length > 0) {
      await prisma.article.deleteMany({ where: { id: { in: articleIds } } });
    }

    if (mediaIds.length > 0) {
      await prisma.media.deleteMany({ where: { id: { in: mediaIds } } });
    }

    if (categoryIds.length > 0) {
      await prisma.articleCategory.deleteMany({ where: { id: { in: categoryIds } } });
    }

    if (tagIds.length > 0) {
      await prisma.tag.deleteMany({ where: { id: { in: tagIds } } });
    }

    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
  }

  it('creates categories and tags and enforces editor-only writes', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/blog/categories')
      .set(auth(viewerToken))
      .send({ slug: `${SLUG_PREFIX}insights`, nameAr: 'رؤى', nameEn: 'Insights' })
      .expect(403);

    const categoryResponse = await request(app.getHttpServer())
      .post('/api/v1/admin/blog/categories')
      .set(auth(editorToken))
      .send({
        slug: `${SLUG_PREFIX}insights`,
        nameAr: 'رؤى',
        nameEn: 'Insights',
        descriptionEn: 'Practical notes on delivery.',
        sortOrder: 1,
      })
      .expect(201);

    const category = (categoryResponse.body as Envelope<TaxonomyRow>).data;
    categoryId = category.id;
    categorySlug = category.slug;

    expect(category.articleCount).toBe(0);

    await request(app.getHttpServer())
      .post('/api/v1/admin/blog/categories')
      .set(auth(editorToken))
      .send({ slug: categorySlug, nameAr: 'مكرر', nameEn: 'Duplicate' })
      .expect(409);

    const tagResponse = await request(app.getHttpServer())
      .post('/api/v1/admin/blog/tags')
      .set(auth(editorToken))
      .send({ slug: `${SLUG_PREFIX}strategy`, nameAr: 'استراتيجية', nameEn: 'Strategy' })
      .expect(201);

    const tag = (tagResponse.body as Envelope<TaxonomyRow>).data;
    tagId = tag.id;
    tagSlug = tag.slug;

    const categories = await request(app.getHttpServer())
      .get('/api/v1/admin/blog/categories')
      .set(auth(viewerToken))
      .expect(200);

    const taxonomy = (categories.body as Envelope<TaxonomyRow[]>).data;
    expect(taxonomy.filter((item) => item.slug.startsWith(SLUG_PREFIX))).toHaveLength(1);
  });

  it('creates a bilingual draft with a category, tag, and first revision', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/admin/articles')
      .set(auth(editorToken))
      .send({
        titleAr: 'خمس طرق لكسب العملاء',
        titleEn: 'Five ways to win clients',
        excerptAr: 'خطوات عملية لبناء علاقات تجارية.',
        excerptEn: 'Practical steps for building business relationships.',
        contentAr: '# مقدمة\n\nمحتوى عربي كافٍ للنشر.',
        contentEn: '# Intro\n\nA script <script>alert(1)</script> and **bold** copy.',
        categoryId,
        tagIds: [tagId],
        featured: true,
      })
      .expect(201);

    const article = (response.body as Envelope<ArticleDetail>).data;
    articleId = article.id;
    articleSlug = article.slug;

    expect(article.slug).toBe('five-ways-to-win-clients');
    expect(article.status).toBe('DRAFT');
    expect(article.readingMinutes).toBeGreaterThan(0);
    expect(article.categoryId).toBe(categoryId);
    expect(article.tags.map((tag) => tag.id)).toEqual([tagId]);
    expect(article.revisionCount).toBe(1);

    const audit = await prisma.activityLog.findFirst({
      where: { action: 'article.created', entityId: articleId },
    });

    expect(audit).not.toBeNull();
  });

  it('rejects duplicate slugs and unknown links', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/admin/articles')
      .set(auth(editorToken))
      .send({ slug: articleSlug, titleAr: 'مكرر', titleEn: 'Duplicate' })
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/admin/articles')
      .set(auth(editorToken))
      .send({
        slug: `${SLUG_PREFIX}bad-links`,
        titleAr: 'روابط خاطئة',
        titleEn: 'Bad links',
        categoryId: '00000000-0000-4000-8000-000000000000',
      })
      .expect(400);
  });

  it('updates the draft, records revisions, and restores an older version', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/articles/${articleId}`)
      .set(auth(editorToken))
      .send({ titleEn: 'Five ways to win better clients', featured: false })
      .expect(200);

    const revisions = await request(app.getHttpServer())
      .get(`/api/v1/admin/articles/${articleId}/revisions`)
      .set(auth(editorToken))
      .expect(200);

    const items = (revisions.body as Envelope<{ items: RevisionRow[] }>).data.items;
    expect(items).toHaveLength(2);
    expect(items[0].note).toBe('Updated');

    revisionId = items[1].id;

    const restored = await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${articleId}/revisions/${revisionId}/restore`)
      .set(auth(editorToken))
      .send({})
      .expect(201);

    const article = (restored.body as Envelope<ArticleDetail>).data;
    expect(article.titleEn).toBe('Five ways to win clients');
    expect(article.status).toBe('DRAFT');
  });

  it('refuses to publish without content in both languages', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/admin/articles')
      .set(auth(editorToken))
      .send({ slug: `${SLUG_PREFIX}empty`, titleAr: 'مسودة', titleEn: 'Empty draft' })
      .expect(201);

    const draft = (response.body as Envelope<ArticleDetail>).data;

    await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${draft.id}/publish`)
      .set(auth(editorToken))
      .expect(400);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/articles/${draft.id}`)
      .set(auth(ownerToken))
      .expect(200);
  });

  it('publishes an article and serves sanitized public content', async () => {
    const published = await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${articleId}/publish`)
      .set(auth(editorToken))
      .expect(201);

    const article = (published.body as Envelope<ArticleDetail>).data;
    expect(article.status).toBe('PUBLISHED');
    expect(article.publishedAt).not.toBeNull();

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/public/articles/${articleSlug}`)
      .expect(200);

    const publicArticle = (
      detail.body as Envelope<{
        titleAr: string;
        contentHtmlAr: string;
        contentHtmlEn: string;
        seo: { titleEn: string };
        category: { slug: string } | null;
        tags: Array<{ slug: string }>;
        cover: null;
      }>
    ).data;

    expect(publicArticle.titleAr).toBe('خمس طرق لكسب العملاء');
    expect(publicArticle.contentHtmlAr).toContain('<h2>مقدمة</h2>');
    expect(publicArticle.contentHtmlAr).not.toContain('<h1>');
    expect(publicArticle.contentHtmlEn).toContain('<strong>bold</strong>');
    expect(publicArticle.contentHtmlEn).not.toContain('<script');
    expect(publicArticle.seo.titleEn).toBe('Five ways to win clients');
    expect(publicArticle.category?.slug).toBe(categorySlug);
    expect(publicArticle.tags.map((tag) => tag.slug)).toEqual([tagSlug]);

    const list = await request(app.getHttpServer()).get('/api/v1/public/articles').expect(200);

    const items = (list.body as Envelope<ArticleList>).data.items;
    expect(items.some((item) => item.slug === articleSlug)).toBe(true);

    const categories = await request(app.getHttpServer())
      .get('/api/v1/public/article-categories')
      .expect(200);

    const category = (categories.body as Envelope<TaxonomyRow[]>).data.find(
      (item) => item.slug === categorySlug,
    );
    expect(category?.articleCount).toBe(1);

    await request(app.getHttpServer()).get('/api/v1/public/articles/missing-article').expect(404);
  });

  it('previews drafts with a one-time link and schedules publication', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/admin/articles')
      .set(auth(editorToken))
      .send({
        slug: `${SLUG_PREFIX}scheduled`,
        titleAr: 'مقال مجدول',
        titleEn: 'Scheduled article',
        excerptAr: 'ينشر لاحقاً.',
        excerptEn: 'Publishes later.',
        contentAr: 'محتوى عربي للمقال المجدول.',
        contentEn: 'English content for the scheduled article.',
        categoryId,
      })
      .expect(201);

    const draft = (created.body as Envelope<ArticleDetail>).data;
    scheduledArticleId = draft.id;
    scheduledSlug = draft.slug;

    const tokenResponse = await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${scheduledArticleId}/preview-token`)
      .set(auth(editorToken))
      .send({ expiresInHours: 2 })
      .expect(201);

    const token = (tokenResponse.body as Envelope<{ token: string; expiresAt: string }>).data.token;

    const preview = await request(app.getHttpServer())
      .get(`/api/v1/public/articles/preview/${token}`)
      .expect(200);

    const previewArticle = (
      preview.body as Envelope<{ slug: string; preview: boolean; status: string }>
    ).data;
    expect(previewArticle.slug).toBe(scheduledSlug);
    expect(previewArticle.preview).toBe(true);
    expect(previewArticle.status).toBe('DRAFT');

    await request(app.getHttpServer())
      .get('/api/v1/public/articles/preview/not-a-real-token')
      .expect(404);

    const future = new Date(Date.now() + 2 * 24 * 60 * 60 * 1_000).toISOString();

    const scheduled = await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${scheduledArticleId}/schedule`)
      .set(auth(editorToken))
      .send({ scheduledFor: future })
      .expect(201);

    expect((scheduled.body as Envelope<ArticleDetail>).data.status).toBe('SCHEDULED');

    const list = await request(app.getHttpServer()).get('/api/v1/public/articles').expect(200);

    expect(
      (list.body as Envelope<ArticleList>).data.items.some((item) => item.slug === scheduledSlug),
    ).toBe(false);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${scheduledArticleId}/schedule`)
      .set(auth(editorToken))
      .send({ scheduledFor: new Date(Date.now() - 1_000).toISOString() })
      .expect(400);

    await prisma.article.update({
      where: { id: scheduledArticleId },
      data: { scheduledFor: new Date(Date.now() - 60_000) },
    });

    const afterSweep = await request(app.getHttpServer())
      .get('/api/v1/public/articles')
      .expect(200);

    expect(
      (afterSweep.body as Envelope<ArticleList>).data.items.some(
        (item) => item.slug === scheduledSlug,
      ),
    ).toBe(true);

    const audit = await prisma.activityLog.findFirst({
      where: {
        action: 'article.published',
        entityId: scheduledArticleId,
        metadata: { path: ['scheduled'], equals: true },
      },
    });

    expect(audit).not.toBeNull();
  });

  it('unpublishes and archives without leaking to the public feed', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${articleId}/unpublish`)
      .set(auth(editorToken))
      .expect(201);

    await request(app.getHttpServer()).get(`/api/v1/public/articles/${articleSlug}`).expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/articles/${articleId}/archive`)
      .set(auth(editorToken))
      .expect(201);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/admin/articles/${articleId}`)
      .set(auth(viewerToken))
      .expect(200);

    expect((detail.body as Envelope<ArticleDetail>).data.status).toBe('ARCHIVED');
  });

  it('uploads, re-encodes, and serves an image with alt text', async () => {
    const png = await sharp({
      create: { width: 900, height: 600, channels: 3, background: { r: 12, g: 32, b: 64 } },
    })
      .png()
      .toBuffer();

    const upload = await request(app.getHttpServer())
      .post('/api/v1/admin/media')
      .set(auth(editorToken))
      .attach('file', png, {
        filename: `${SLUG_PREFIX}cover.png`,
        contentType: 'image/png',
      })
      .expect(201);

    const media = (upload.body as Envelope<MediaRow>).data;
    mediaId = media.id;

    expect(media.mimeType).toBe('image/webp');
    expect(media.width).toBe(900);
    expect(media.height).toBe(600);
    expect(media.byteSize).toBeGreaterThan(0);
    expect(media.usageCount).toBe(0);

    const stream = await request(app.getHttpServer())
      .get(`/api/v1/public/media/${mediaId}`)
      .expect(200)
      .expect('Content-Type', /image\/webp/);

    expect(stream.headers['cache-control']).toContain('immutable');
    expect(stream.body.length).toBeGreaterThan(0);

    const updated = await request(app.getHttpServer())
      .patch(`/api/v1/admin/media/${mediaId}`)
      .set(auth(editorToken))
      .send({ altAr: 'غلاف المقال', altEn: 'Article cover' })
      .expect(200);

    expect((updated.body as Envelope<MediaRow>).data.altEn).toBe('Article cover');

    await request(app.getHttpServer())
      .post('/api/v1/admin/media')
      .set(auth(editorToken))
      .attach('file', Buffer.from('this is not an image'), {
        filename: `${SLUG_PREFIX}broken.png`,
        contentType: 'image/png',
      })
      .expect(400);
  });

  it('blocks deleting media and taxonomy that are still in use', async () => {
    const attached = await request(app.getHttpServer())
      .patch(`/api/v1/admin/articles/${articleId}`)
      .set(auth(editorToken))
      .send({ coverMediaId: mediaId })
      .expect(200);

    expect((attached.body as Envelope<ArticleDetail>).data.coverMediaId).toBe(mediaId);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/media/${mediaId}`)
      .set(auth(ownerToken))
      .expect(409);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/blog/categories/${categoryId}`)
      .set(auth(ownerToken))
      .expect(409);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/blog/tags/${tagId}`)
      .set(auth(ownerToken))
      .expect(409);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/articles/${articleId}`)
      .set(auth(ownerToken))
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/media/${mediaId}`)
      .set(auth(ownerToken))
      .expect(200);

    await request(app.getHttpServer()).get(`/api/v1/public/media/${mediaId}`).expect(404);
  });

  it('deletes the remaining article and then its taxonomy', async () => {
    await request(app.getHttpServer())
      .delete(`/api/v1/admin/articles/${scheduledArticleId}`)
      .set(auth(ownerToken))
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/blog/tags/${tagId}`)
      .set(auth(ownerToken))
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/blog/categories/${categoryId}`)
      .set(auth(ownerToken))
      .expect(200);
  });

  it('keeps public reads open and editor writes closed to viewers', async () => {
    await request(app.getHttpServer()).get('/api/v1/public/articles').expect(200);
    await request(app.getHttpServer()).get('/api/v1/public/article-categories').expect(200);
    await request(app.getHttpServer()).get('/api/v1/public/article-tags').expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/admin/articles')
      .set(auth(viewerToken))
      .send({ titleAr: 'قراءة فقط', titleEn: 'Read only' })
      .expect(403);
  });
});
