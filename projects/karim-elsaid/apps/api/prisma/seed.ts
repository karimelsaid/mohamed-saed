import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const connectionString =
  process.env['DATABASE_URL'] ??
  'postgresql://postgres:postgres@localhost:51214/template1?sslmode=disable';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

const PROJECTS = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    slug: 'commerce-platform',
    titleAr: 'منصة تجارة رقمية',
    titleEn: 'Digital commerce platform',
    categoryAr: 'تجارة إلكترونية',
    categoryEn: 'E-commerce',
    summaryAr: 'تجربة شراء سريعة مع إدارة كاملة للمنتجات والطلبات ولوحة تحليلات للمبيعات.',
    summaryEn: 'A fast buying experience with full product, order, and sales analytics management.',
    descriptionAr:
      'بنيت المنصة من الصفر حول رحلة شراء قصيرة وواضحة: اكتشاف المنتج، المقارنة، الدفع، ثم متابعة الطلب. يشمل العمل واجهة متجر سريعة، ولوحة إدارة للمنتجات والمخزون والطلبات، وتقارير مبيعات يومية. ركزنا على الأداء وخفض خطوات الشراء، مع دعم كامل للعربية والإنجليزية واتجاه RTL.',
    descriptionEn:
      'Built from the ground up around a short, clear purchase journey: discovery, comparison, checkout, and order tracking. The work includes a fast storefront, an admin workspace for products, inventory, and orders, and daily sales reporting. The focus was performance and fewer checkout steps, with full Arabic and English support and RTL layout.',
    technologies: ['Angular', 'NestJS', 'PostgreSQL', 'Stripe'],
    projectUrl: null,
    clientName: 'Retail group (sample)',
    year: 2025,
    featured: true,
    sortOrder: 1,
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    slug: 'operations-crm',
    titleAr: 'نظام إدارة العمليات',
    titleEn: 'Operations CRM',
    categoryAr: 'أنظمة أعمال',
    categoryEn: 'Business systems',
    summaryAr: 'نظام موحد لإدارة العملاء والفرق والمهام مع تقارير تشغيلية في الوقت المناسب.',
    summaryEn: 'A unified system for clients, teams, and tasks with timely operational reporting.',
    descriptionAr:
      'نظام داخلي يجمع بيانات العملاء والمشاريع والمهام في مكان واحد، بدلًا من جداول متفرقة ورسائل غير منظمة. صممنا صلاحيات واضحة لكل دور، وسجل تدقيق لكل تغيير مهم، ولوحات متابعة تُظهر ما يحتاج انتباهًا اليوم. النتيجة: وقت أقل في تجميع المعلومات وقرارات أسرع.',
    descriptionEn:
      'An internal system that brings clients, projects, and tasks together instead of scattered spreadsheets and unstructured messages. It has clear role-based permissions, an audit trail for every important change, and dashboards that surface what needs attention today. The result: less time gathering information and faster decisions.',
    technologies: ['TypeScript', 'Node.js', 'PostgreSQL', 'REST API'],
    projectUrl: null,
    clientName: 'Professional services firm (sample)',
    year: 2024,
    featured: true,
    sortOrder: 2,
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    slug: 'analytics-workspace',
    titleAr: 'مساحة تحليلات',
    titleEn: 'Analytics workspace',
    categoryAr: 'منتج SaaS',
    categoryEn: 'SaaS product',
    summaryAr: 'لوحة بيانات واضحة تحوّل الأرقام المعقدة إلى قرارات يومية قابلة للتنفيذ.',
    summaryEn: 'A clear data workspace that turns complex numbers into actionable daily decisions.',
    descriptionAr:
      'صممنا مساحة تحليلية لفرق غير تقنية: مؤشرات محدودة وواضحة، إمكانية التنقل من الرقم إلى تفاصيله، وتصدير سريع للتقارير. اعتمد التصميم على نظام مكوّنات موحد ونظام ألوان يقلل التشتت، مع أداء ثابت حتى مع البيانات الكبيرة.',
    descriptionEn:
      'An analytics workspace designed for non-technical teams: a small set of clear metrics, drill-down from every number to its details, and fast report export. It uses a consistent component system and a focused colour system, with stable performance at larger data volumes.',
    technologies: ['Angular', 'Charts', 'Design system'],
    projectUrl: null,
    clientName: 'SaaS startup (sample)',
    year: 2024,
    featured: true,
    sortOrder: 3,
  },
];

const SERVICES = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    slug: 'full-stack-web-applications',
    titleAr: 'تطبيقات ويب متكاملة',
    titleEn: 'Full-stack web applications',
    descriptionAr: 'من الواجهة إلى قاعدة البيانات: منتجات سريعة وآمنة وقابلة للتوسع.',
    descriptionEn: 'From interface to database: fast, secure, and scalable products.',
    detailsAr:
      'تصميم وتنفيذ تطبيقات ويب كاملة: واجهة استخدام، واجهة برمجة، قاعدة بيانات، ونشر. نبدأ بنطاق واضح وننتهي بمنتج قابل للصيانة مع اختبارات وتوثيق.',
    detailsEn:
      'End-to-end web applications: interface, API, database, and deployment. We start with a clear scope and finish with a maintainable product, tests, and documentation.',
    icon: 'code',
    sortOrder: 1,
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    slug: 'business-management-systems',
    titleAr: 'أنظمة إدارة الأعمال',
    titleEn: 'Business management systems',
    descriptionAr: 'أدوات مخصصة للعملاء والمشاريع والفواتير والعمليات اليومية.',
    descriptionEn: 'Custom tools for clients, projects, invoices, and daily operations.',
    detailsAr:
      'نبني نظامًا يناسب طريقة عملك بدلًا من تغيير عملك ليناسب أداة جاهزة: عملاء، مشاريع، عروض، فواتير، مهام، وتقارير، مع صلاحيات وسجل تدقيق.',
    detailsEn:
      'A system that fits how you work instead of changing your work to fit an off-the-shelf tool: clients, projects, proposals, invoices, tasks, and reports, with permissions and an audit trail.',
    icon: 'layers',
    sortOrder: 2,
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    slug: 'product-engineering-consulting',
    titleAr: 'هندسة المنتج والاستشارات',
    titleEn: 'Product engineering & consulting',
    descriptionAr: 'مراجعة تقنية، تخطيط معماري، وتحسين التجربة قبل الاستثمار في التنفيذ.',
    descriptionEn: 'Technical review, architecture planning, and UX improvement before you invest.',
    detailsAr:
      'مراجعة منتج قائم أو فكرة جديدة: تحديد المخاطر، تبسيط النطاق، اختيار التقنيات، وخطة تنفيذ مرحلية تقلل التكلفة وتسرّع الوصول إلى نتيجة قابلة للاختبار.',
    detailsEn:
      'A review of an existing product or a new idea: identify risks, simplify scope, choose technologies, and define a phased delivery plan that reduces cost and reaches a testable result sooner.',
    icon: 'compass',
    sortOrder: 3,
  },
];

const PLANS = [
  {
    id: '30000000-0000-4000-8000-000000000001',
    slug: 'discovery-sprint',
    nameAr: 'جلسة اكتشاف',
    nameEn: 'Discovery sprint',
    descriptionAr: 'أسبوع واحد لتوضيح الفكرة وتحديد النطاق والمخاطر قبل التنفيذ.',
    descriptionEn: 'One week to clarify the idea, scope, and risks before implementation.',
    priceMinor: 1_500_000n,
    billingPeriod: 'ONE_OFF' as const,
    isFeatured: false,
    sortOrder: 1,
    features: [
      { labelAr: 'ورشة عمل لتحديد الأهداف', labelEn: 'Goals workshop' },
      { labelAr: 'خريطة رحلة المستخدم', labelEn: 'User journey map' },
      { labelAr: 'نطاق مرحلي وتقدير زمني', labelEn: 'Phased scope and estimate' },
      { labelAr: 'تقرير مخاطر تقنية', labelEn: 'Technical risk report' },
    ],
  },
  {
    id: '30000000-0000-4000-8000-000000000002',
    slug: 'product-build',
    nameAr: 'بناء منتج',
    nameEn: 'Product build',
    descriptionAr: 'تنفيذ منتج كامل من التصميم إلى الإطلاق، على مراحل قابلة للتسليم.',
    descriptionEn: 'Full product delivery from design to launch, in shippable phases.',
    priceMinor: 9_000_000n,
    billingPeriod: 'ONE_OFF' as const,
    isFeatured: true,
    sortOrder: 2,
    features: [
      { labelAr: 'تصميم واجهات وتجربة استخدام', labelEn: 'UI and UX design' },
      { labelAr: 'تطبيق ويب متكامل', labelEn: 'Full-stack web application' },
      { labelAr: 'اختبارات آلية وتوثيق', labelEn: 'Automated tests and documentation' },
      { labelAr: 'إطلاق ودعم أول 30 يومًا', labelEn: 'Launch and 30-day support' },
    ],
  },
  {
    id: '30000000-0000-4000-8000-000000000003',
    slug: 'ongoing-partnership',
    nameAr: 'شراكة مستمرة',
    nameEn: 'Ongoing partnership',
    descriptionAr: 'تطوير وتحسين شهري مستمر مع أولوية للطلبات الجديدة.',
    descriptionEn: 'Continuous monthly improvement with priority on new requests.',
    priceMinor: 2_500_000n,
    billingPeriod: 'MONTHLY' as const,
    isFeatured: false,
    sortOrder: 3,
    features: [
      { labelAr: 'ساعات تطوير شهرية', labelEn: 'Monthly development hours' },
      { labelAr: 'صيانة وتحسينات', labelEn: 'Maintenance and improvements' },
      { labelAr: 'مراجعة أداء شهرية', labelEn: 'Monthly performance review' },
      { labelAr: 'أولوية في الاستجابة', labelEn: 'Priority response' },
    ],
  },
];

const TESTIMONIALS = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    clientName: 'سارة عبد الرحمن',
    clientRoleAr: 'مديرة منتج، شركة تقنية',
    clientRoleEn: 'Product manager, technology company',
    quoteAr:
      'كان التعاون واضحًا من اليوم الأول. النطاق والأسئلة والتسليمات كانت منظمة، والنتيجة منتج يعمل بسلاسة ويسهل تطويره.',
    quoteEn:
      'The collaboration was clear from day one. Scope, questions, and deliverables were organised, and the result is a product that works smoothly and is easy to evolve.',
    rating: 5,
    sortOrder: 1,
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    clientName: 'Omar Hassan',
    clientRoleAr: 'مؤسس، شركة خدمات احترافية',
    clientRoleEn: 'Founder, professional services firm',
    quoteAr:
      'استوعب طريقة عملنا بسرعة وحوّلها إلى نظام بسيط فعلاً. توقفنا عن الاعتماد على الجداول المتفرقة.',
    quoteEn:
      'He understood how we work quickly and turned it into a genuinely simple system. We stopped relying on scattered spreadsheets.',
    rating: 5,
    sortOrder: 2,
  },
  {
    id: '50000000-0000-4000-8000-000000000003',
    clientName: 'Nadia Fahmy',
    clientRoleAr: 'رئيسة قسم، شركة تجارة إلكترونية',
    clientRoleEn: 'Head of department, e-commerce company',
    quoteAr:
      'أهم ما يميز العمل هو الاهتمام بالتفاصيل والأداء. كل قرار تقني كان له سبب واضح مرتبط بالمستخدم.',
    quoteEn:
      'What stood out was the attention to detail and performance. Every technical decision had a clear reason tied back to the user.',
    rating: 5,
    sortOrder: 3,
  },
];

async function seedSiteProfile(): Promise<void> {
  await prisma.siteProfile.upsert({
    where: { id: 'main' },
    update: {
      brandNameAr: 'كريم السعيد',
      brandNameEn: 'Karim Elsaid',
      roleAr: 'مهندس برمجيات · منتجات رقمية',
      roleEn: 'Software Engineer · Digital Products',
      headlineAr: 'أبني منتجات رقمية تحقق نتائج حقيقية.',
      headlineEn: 'I build digital products that move business forward.',
      introAr:
        'مهندس برمجيات متخصص في بناء تجارب ويب وتطبيقات متكاملة بجودة عالية، من الفكرة الأولى حتى الإطلاق والنمو.',
      introEn:
        'Software engineer focused on premium web experiences and integrated business systems, from the first product decision to launch and growth.',
      aboutAr:
        'أؤمن أن أفضل المنتجات تُبنى عندما يلتقي التفكير في الأعمال بتفاصيل التجربة ودقة التنفيذ. أعمل مع فريقك أو بشكل مستقل لتقديم حلول قابلة للنمو والصيانة.',
      aboutEn:
        'The best products are built where business thinking meets UX detail and implementation precision. I work with your team or independently to deliver solutions that scale and stay maintainable.',
      email: 'hello@karim-Elsaid.com',
      phone: null,
      locationAr: 'القاهرة، مصر',
      locationEn: 'Cairo, Egypt',
      availabilityAr: 'متاح لمشاريع مختارة',
      availabilityEn: 'Available for select projects',
      yearsExperience: 8,
      projectsCount: 40,
      satisfaction: 98,
      skills: [
        'Angular',
        'TypeScript',
        'RxJS',
        'Node.js',
        'NestJS',
        'PostgreSQL',
        'Prisma',
        'REST APIs',
        'Design systems',
        'Accessibility',
      ],
      socialLinks: null,
      isSample: true,
    },
    create: {
      id: 'main',
      brandNameAr: 'كريم السعيد',
      brandNameEn: 'Karim Elsaid',
      roleAr: 'مهندس برمجيات · منتجات رقمية',
      roleEn: 'Software Engineer · Digital Products',
      headlineAr: 'أبني منتجات رقمية تحقق نتائج حقيقية.',
      headlineEn: 'I build digital products that move business forward.',
      introAr:
        'مهندس برمجيات متخصص في بناء تجارب ويب وتطبيقات متكاملة بجودة عالية، من الفكرة الأولى حتى الإطلاق والنمو.',
      introEn:
        'Software engineer focused on premium web experiences and integrated business systems, from the first product decision to launch and growth.',
      aboutAr:
        'أؤمن أن أفضل المنتجات تُبنى عندما يلتقي التفكير في الأعمال بتفاصيل التجربة ودقة التنفيذ. أعمل مع فريقك أو بشكل مستقل لتقديم حلول قابلة للنمو والصيانة.',
      aboutEn:
        'The best products are built where business thinking meets UX detail and implementation precision. I work with your team or independently to deliver solutions that scale and stay maintainable.',
      email: 'hello@karim-Elsaid.com',
      phone: null,
      locationAr: 'القاهرة، مصر',
      locationEn: 'Cairo, Egypt',
      availabilityAr: 'متاح لمشاريع مختارة',
      availabilityEn: 'Available for select projects',
      yearsExperience: 8,
      projectsCount: 40,
      satisfaction: 98,
      skills: [
        'Angular',
        'TypeScript',
        'RxJS',
        'Node.js',
        'NestJS',
        'PostgreSQL',
        'Prisma',
        'REST APIs',
        'Design systems',
        'Accessibility',
      ],
      socialLinks: null,
      isSample: true,
    },
  });
}

async function seedProjects(): Promise<void> {
  for (const project of PROJECTS) {
    await prisma.project.upsert({
      where: { id: project.id },
      update: { ...project, isPublished: true, isSample: true, deletedAt: null },
      create: { ...project, isPublished: true, isSample: true },
    });
  }
}

async function seedServices(): Promise<void> {
  for (const service of SERVICES) {
    await prisma.service.upsert({
      where: { id: service.id },
      update: { ...service, isPublished: true, isSample: true, deletedAt: null },
      create: { ...service, isPublished: true, isSample: true },
    });
  }
}

async function seedPricing(): Promise<void> {
  for (const plan of PLANS) {
    const { features, ...planFields } = plan;

    await prisma.pricingPlan.upsert({
      where: { id: planFields.id },
      update: {
        ...planFields,
        isPublished: true,
        isSample: true,
        deletedAt: null,
        features: {
          deleteMany: {},
          create: features.map((feature, index) => ({
            id: `40000000-0000-4000-8000-${String(planFields.sortOrder * 10 + index + 1).padStart(12, '0')}`,
            labelAr: feature.labelAr,
            labelEn: feature.labelEn,
            sortOrder: index + 1,
          })),
        },
      },
      create: {
        ...planFields,
        isPublished: true,
        isSample: true,
        features: {
          create: features.map((feature, index) => ({
            id: `40000000-0000-4000-8000-${String(planFields.sortOrder * 10 + index + 1).padStart(12, '0')}`,
            labelAr: feature.labelAr,
            labelEn: feature.labelEn,
            sortOrder: index + 1,
          })),
        },
      },
    });
  }
}

async function seedTestimonials(): Promise<void> {
  for (const testimonial of TESTIMONIALS) {
    await prisma.testimonial.upsert({
      where: { id: testimonial.id },
      update: { ...testimonial, isPublished: true, isSample: true, deletedAt: null },
      create: { ...testimonial, isPublished: true, isSample: true },
    });
  }
}

async function main(): Promise<void> {
  await seedSiteProfile();
  await seedProjects();
  await seedServices();
  await seedPricing();
  await seedTestimonials();

  const [projects, services, plans, testimonials] = await Promise.all([
    prisma.project.count(),
    prisma.service.count(),
    prisma.pricingPlan.count(),
    prisma.testimonial.count(),
  ]);

  console.log(
    `Seed complete: ${projects} projects, ${services} services, ${plans} pricing plans, ${testimonials} testimonials.`,
  );
  console.log(
    'All seeded records are marked with isSample = true and can be replaced independently.',
  );
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
