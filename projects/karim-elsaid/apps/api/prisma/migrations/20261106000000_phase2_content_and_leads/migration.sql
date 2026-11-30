-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('WEBSITE', 'REFERRAL', 'SOCIAL', 'EMAIL', 'OTHER');

-- CreateEnum
CREATE TYPE "BillingPeriod" AS ENUM ('ONE_OFF', 'MONTHLY', 'QUARTERLY', 'YEARLY', 'CUSTOM');

-- CreateTable
CREATE TABLE "site_profiles" (
    "id" VARCHAR(32) NOT NULL DEFAULT 'main',
    "brand_name_ar" VARCHAR(120) NOT NULL,
    "brand_name_en" VARCHAR(120) NOT NULL,
    "role_ar" VARCHAR(160) NOT NULL,
    "role_en" VARCHAR(160) NOT NULL,
    "headline_ar" VARCHAR(240) NOT NULL,
    "headline_en" VARCHAR(240) NOT NULL,
    "intro_ar" TEXT NOT NULL,
    "intro_en" TEXT NOT NULL,
    "about_ar" TEXT NOT NULL,
    "about_en" TEXT NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "phone" VARCHAR(40),
    "location_ar" VARCHAR(120) NOT NULL,
    "location_en" VARCHAR(120) NOT NULL,
    "availability_ar" VARCHAR(160) NOT NULL,
    "availability_en" VARCHAR(160) NOT NULL,
    "years_experience" INTEGER NOT NULL DEFAULT 0,
    "projects_count" INTEGER NOT NULL DEFAULT 0,
    "satisfaction" INTEGER NOT NULL DEFAULT 0,
    "skills" TEXT[],
    "social_links" JSONB,
    "is_sample" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "site_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "projects" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "title_ar" VARCHAR(180) NOT NULL,
    "title_en" VARCHAR(180) NOT NULL,
    "category_ar" VARCHAR(80) NOT NULL,
    "category_en" VARCHAR(80) NOT NULL,
    "summary_ar" VARCHAR(400) NOT NULL,
    "summary_en" VARCHAR(400) NOT NULL,
    "description_ar" TEXT NOT NULL,
    "description_en" TEXT NOT NULL,
    "technologies" TEXT[],
    "cover_image_url" VARCHAR(500),
    "project_url" VARCHAR(500),
    "client_name" VARCHAR(160),
    "year" INTEGER,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "is_sample" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_images" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "alt_ar" VARCHAR(200) NOT NULL,
    "alt_en" VARCHAR(200) NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "project_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "services" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "title_ar" VARCHAR(180) NOT NULL,
    "title_en" VARCHAR(180) NOT NULL,
    "description_ar" VARCHAR(400) NOT NULL,
    "description_en" VARCHAR(400) NOT NULL,
    "details_ar" TEXT,
    "details_en" TEXT,
    "icon" VARCHAR(40),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "is_sample" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_plans" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "name_ar" VARCHAR(180) NOT NULL,
    "name_en" VARCHAR(180) NOT NULL,
    "description_ar" VARCHAR(400) NOT NULL,
    "description_en" VARCHAR(400) NOT NULL,
    "price_minor" BIGINT,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'EGP',
    "billing_period" "BillingPeriod" NOT NULL DEFAULT 'ONE_OFF',
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "is_sample" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "pricing_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_features" (
    "id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "label_ar" VARCHAR(200) NOT NULL,
    "label_en" VARCHAR(200) NOT NULL,
    "is_included" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "pricing_features_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "testimonials" (
    "id" UUID NOT NULL,
    "client_name" VARCHAR(160) NOT NULL,
    "client_role_ar" VARCHAR(160) NOT NULL,
    "client_role_en" VARCHAR(160) NOT NULL,
    "quote_ar" TEXT NOT NULL,
    "quote_en" TEXT NOT NULL,
    "rating" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "is_sample" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "testimonials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "phone" VARCHAR(40),
    "company" VARCHAR(160),
    "project_type" VARCHAR(140),
    "budget_minor" BIGINT,
    "budget_currency" VARCHAR(3) NOT NULL DEFAULT 'EGP',
    "message" TEXT NOT NULL,
    "locale" VARCHAR(5) NOT NULL DEFAULT 'ar',
    "source" "LeadSource" NOT NULL DEFAULT 'WEBSITE',
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "consent_at" TIMESTAMPTZ(3),
    "ip_address" VARCHAR(45),
    "user_agent" VARCHAR(512),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_notes" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "author_id" UUID,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "projects_slug_key" ON "projects"("slug");

-- CreateIndex
CREATE INDEX "projects_is_published_featured_sort_order_idx" ON "projects"("is_published", "featured", "sort_order");

-- CreateIndex
CREATE INDEX "projects_deleted_at_idx" ON "projects"("deleted_at");

-- CreateIndex
CREATE INDEX "project_images_project_id_sort_order_idx" ON "project_images"("project_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "services_slug_key" ON "services"("slug");

-- CreateIndex
CREATE INDEX "services_is_published_sort_order_idx" ON "services"("is_published", "sort_order");

-- CreateIndex
CREATE INDEX "services_deleted_at_idx" ON "services"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_plans_slug_key" ON "pricing_plans"("slug");

-- CreateIndex
CREATE INDEX "pricing_plans_is_published_sort_order_idx" ON "pricing_plans"("is_published", "sort_order");

-- CreateIndex
CREATE INDEX "pricing_plans_deleted_at_idx" ON "pricing_plans"("deleted_at");

-- CreateIndex
CREATE INDEX "pricing_features_plan_id_sort_order_idx" ON "pricing_features"("plan_id", "sort_order");

-- CreateIndex
CREATE INDEX "testimonials_is_published_sort_order_idx" ON "testimonials"("is_published", "sort_order");

-- CreateIndex
CREATE INDEX "testimonials_deleted_at_idx" ON "testimonials"("deleted_at");

-- CreateIndex
CREATE INDEX "leads_status_created_at_idx" ON "leads"("status", "created_at");

-- CreateIndex
CREATE INDEX "leads_email_idx" ON "leads"("email");

-- CreateIndex
CREATE INDEX "leads_created_at_idx" ON "leads"("created_at");

-- CreateIndex
CREATE INDEX "lead_notes_lead_id_created_at_idx" ON "lead_notes"("lead_id", "created_at");

-- AddForeignKey
ALTER TABLE "project_images" ADD CONSTRAINT "project_images_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_features" ADD CONSTRAINT "pricing_features_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "pricing_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_notes" ADD CONSTRAINT "lead_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
