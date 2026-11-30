export interface SocialLink {
  platform: string;
  label: string;
  url: string;
}

export interface SiteProfile {
  id: string;
  brandNameAr: string;
  brandNameEn: string;
  roleAr: string;
  roleEn: string;
  headlineAr: string;
  headlineEn: string;
  introAr: string;
  introEn: string;
  aboutAr: string;
  aboutEn: string;
  email: string;
  phone: string | null;
  locationAr: string;
  locationEn: string;
  availabilityAr: string;
  availabilityEn: string;
  yearsExperience: number;
  projectsCount: number;
  satisfaction: number;
  skills: string[];
  avatarUrl: string | null;
  socialLinks: SocialLink[] | null;
  isSample: boolean;
  updatedAt: string;
}

export type SiteProfileUpdatePayload = Partial<Omit<SiteProfile, 'id' | 'isSample' | 'updatedAt'>>;

export interface ProjectImage {
  id: string;
  projectId: string;
  url: string;
  altAr: string;
  altEn: string;
  width: number | null;
  height: number | null;
  sortOrder: number;
}

export interface Project {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string;
  categoryAr: string;
  categoryEn: string;
  summaryAr: string;
  summaryEn: string;
  descriptionAr: string;
  descriptionEn: string;
  technologies: string[];
  coverImageUrl: string | null;
  projectUrl: string | null;
  clientName: string | null;
  year: number | null;
  featured: boolean;
  sortOrder: number;
  isPublished: boolean;
  isSample: boolean;
  images?: ProjectImage[];
}

export interface ServiceFeature {
  id: string;
  serviceId: string;
  labelAr: string;
  labelEn: string;
  sortOrder: number;
}

export interface Service {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string;
  summaryAr: string;
  summaryEn: string;
  descriptionAr: string;
  descriptionEn: string;
  detailsAr: string | null;
  detailsEn: string | null;
  icon: string | null;
  sortOrder: number;
  isPublished: boolean;
  isSample: boolean;
  features: ServiceFeature[];
}

export type BillingPeriod = 'ONE_OFF' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'CUSTOM';

export interface PricingFeature {
  id: string;
  planId: string;
  labelAr: string;
  labelEn: string;
  isIncluded: boolean;
  sortOrder: number;
}

export interface PricingPlan {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  priceMinor: string | null;
  currency: string;
  billingPeriod: BillingPeriod;
  isFeatured: boolean;
  sortOrder: number;
  isPublished: boolean;
  isSample: boolean;
  features: PricingFeature[];
}

export interface Testimonial {
  id: string;
  clientName: string;
  clientRoleAr: string;
  clientRoleEn: string;
  quoteAr: string;
  quoteEn: string;
  rating: number | null;
  sortOrder: number;
  isPublished: boolean;
  isSample: boolean;
}

export type UserRole = 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER';

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AdminUserPayload {
  email: string;
  name: string;
  role: UserRole;
  password: string;
}

export interface AdminUserUpdatePayload {
  name?: string;
  role?: UserRole;
  isActive?: boolean;
}

// ------------------------------------------------------------------- CRM

export type LeadStatus = 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'WON' | 'LOST';
export type LeadSource = 'WEBSITE' | 'REFERRAL' | 'SOCIAL' | 'EMAIL' | 'OTHER';
export type ClientStatus = 'ACTIVE' | 'ON_HOLD' | 'ARCHIVED';
export type LeadFollowUpFilter = 'overdue' | 'today' | 'upcoming' | 'none';
export type LeadAssignmentFilter = 'assigned' | 'unassigned';

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER';
}

export interface LeadClientLink {
  id: string;
  name: string;
  status: ClientStatus;
}

export interface Lead {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  projectType: string | null;
  budgetMinor: string | null;
  budgetCurrency: string;
  message: string;
  locale: string;
  source: LeadSource;
  status: LeadStatus;
  assignedToId: string | null;
  assignedTo: TeamMember | null;
  followUpAt: string | null;
  convertedAt: string | null;
  clientId: string | null;
  client: LeadClientLink | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimelineEntry {
  id: string;
  kind: 'activity' | 'note';
  action: string;
  body: string | null;
  actor: { id: string; name: string } | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface LeadNote {
  id: string;
  leadId: string;
  body: string;
  authorId: string | null;
  author: { id: string; name: string } | null;
  createdAt: string;
}

export interface LeadDetail extends Lead {
  notes: LeadNote[];
  timeline: TimelineEntry[];
}

export interface PaginatedLeads {
  items: Lead[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface LeadBoardColumn {
  status: LeadStatus;
  total: number;
  items: Lead[];
}

export interface LeadBoard {
  columns: LeadBoardColumn[];
  scanned: number;
  limitPerColumn: number;
}

export interface LeadMetrics {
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
  generatedAt: string;
}

export interface LeadListParams {
  status?: LeadStatus | '';
  source?: LeadSource | '';
  assignedToId?: string;
  assignment?: LeadAssignmentFilter | '';
  followUp?: LeadFollowUpFilter | '';
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface LeadUpdatePayload {
  status?: LeadStatus;
  source?: LeadSource;
  assignedToId?: string | null;
  followUpAt?: string | null;
}

export interface ConversionResult {
  lead: Lead;
  client: Client;
  merged: boolean;
}

export interface DuplicateClientCandidate {
  id: string;
  name: string;
  company?: string | null;
  email: string;
  status?: ClientStatus;
  clientId?: string;
}

export interface Client {
  id: string;
  name: string;
  company: string | null;
  email: string;
  phone: string | null;
  website: string | null;
  source: LeadSource;
  status: ClientStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ClientListItem extends Client {
  contactsCount: number;
  leadsCount: number;
  wonLeads: number;
}

export interface ClientContact {
  id: string;
  clientId: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string | null;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClientNote {
  id: string;
  clientId: string;
  body: string;
  authorId: string | null;
  author: { id: string; name: string } | null;
  createdAt: string;
}

export interface ClientLeadSummary {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: LeadStatus;
  source: LeadSource;
  projectType: string | null;
  convertedAt: string | null;
  createdAt: string;
}

export interface ClientDetail extends Client {
  contacts: ClientContact[];
  notes: ClientNote[];
  leads: ClientLeadSummary[];
  timeline: TimelineEntry[];
}

export interface PaginatedClients {
  items: ClientListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ClientListParams {
  status?: ClientStatus | '';
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface ClientUpdatePayload {
  name?: string;
  company?: string | null;
  email?: string;
  phone?: string | null;
  website?: string | null;
  status?: ClientStatus;
}

export interface ClientContactPayload {
  name: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
  isPrimary?: boolean;
}

export interface ClientContactUpdatePayload {
  name?: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
  isPrimary?: boolean;
}

export interface AdminOverview {
  projects: number;
  services: number;
  pricingPlans: number;
  testimonials: number;
  leads: number;
  newLeads: number;
  clients: number;
  wonLeads: number;
  proposals: number;
  openProposals: number;
  deliveryProjects: number;
  activeProjects: number;
  invoices: number;
  openInvoices: number;
  overdueInvoices: number;
  expenses: number;
  tasksOpen: number;
  tasksToday: number;
  tasksOverdue: number;
  articles: number;
  publishedArticles: number;
  drafts: number;
  scheduledArticles: number;
  media: number;
}

// ------------------------------------------------------- services & pricing

export interface ServicePayload {
  slug: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  detailsAr?: string | null;
  detailsEn?: string | null;
  icon?: string | null;
  isPublished?: boolean;
  sortOrder?: number;
}

export interface PricingFeaturePayload {
  labelAr: string;
  labelEn: string;
  isIncluded?: boolean;
  sortOrder?: number;
}

export interface PricingPlanPayload {
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  priceMinor?: number | null;
  currency?: string;
  billingPeriod?: BillingPeriod;
  isFeatured?: boolean;
  sortOrder?: number;
  isPublished?: boolean;
  features?: PricingFeaturePayload[];
}

export interface ProjectPayload {
  slug: string;
  titleAr: string;
  titleEn: string;
  categoryAr: string;
  categoryEn: string;
  summaryAr: string;
  summaryEn: string;
  descriptionAr: string;
  descriptionEn: string;
  technologies?: string[];
  coverImageUrl?: string | null;
  projectUrl?: string | null;
  clientName?: string | null;
  year?: number | null;
  featured?: boolean;
  isPublished?: boolean;
  sortOrder?: number;
}

export interface TestimonialPayload {
  clientName: string;
  clientRoleAr: string;
  clientRoleEn: string;
  quoteAr: string;
  quoteEn: string;
  rating?: number | null;
  isPublished?: boolean;
  sortOrder?: number;
}

// --------------------------------------------------------------- proposals

export type ProposalStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
export type DeliveryStatus = 'PLANNED' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED';
export type MilestoneStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';

export interface ProposalItem {
  id: string;
  proposalId: string;
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPriceMinor: string;
  totalMinor: string;
  sortOrder: number;
}

export interface ProposalClient {
  id: string;
  name: string;
  company: string | null;
  email?: string;
  phone?: string | null;
  website?: string | null;
}

export interface ProposalLead {
  id: string;
  name: string;
  email?: string;
  status?: string;
}

export interface ProposalProjectLink {
  id: string;
  code: string;
  status: DeliveryStatus;
  dueAt?: string | null;
}

export interface ActivityEntry {
  id: string;
  action: string;
  metadata: Record<string, unknown> | null;
  actor: { id: string; name: string } | null;
  createdAt: string;
}

export interface ProposalSummary {
  id: string;
  number: string;
  status: ProposalStatus;
  titleAr: string;
  titleEn: string;
  summaryAr: string | null;
  summaryEn: string | null;
  termsAr: string | null;
  termsEn: string | null;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxRateBps: number;
  taxMinor: string;
  totalMinor: string;
  validUntil: string | null;
  sentAt: string | null;
  acceptedAt: string | null;
  rejectedAt: string | null;
  expiredAt: string | null;
  acceptedByName: string | null;
  createdAt: string;
  updatedAt: string;
  client: ProposalClient;
  lead: ProposalLead | null;
  createdBy?: { id: string; name: string } | null;
  project: ProposalProjectLink | null;
}

export interface ProposalListItem extends ProposalSummary {
  itemsCount: number;
}

export interface ProposalDetail extends ProposalSummary {
  items: ProposalItem[];
  timeline: ActivityEntry[];
}

export interface PaginatedProposals {
  items: ProposalListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ProposalListParams {
  status?: ProposalStatus | '';
  clientId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface ProposalItemPayload {
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPriceMinor: number;
  sortOrder?: number;
}

export interface ProposalPayload {
  clientId: string;
  leadId?: string | null;
  titleAr: string;
  titleEn: string;
  summaryAr?: string | null;
  summaryEn?: string | null;
  termsAr?: string | null;
  termsEn?: string | null;
  currency?: string;
  discountMinor?: number;
  taxRateBps?: number;
  validUntil?: string | null;
  items: ProposalItemPayload[];
}

export interface ProposalUpdatePayload {
  leadId?: string | null;
  titleAr?: string;
  titleEn?: string;
  summaryAr?: string | null;
  summaryEn?: string | null;
  termsAr?: string | null;
  termsEn?: string | null;
  currency?: string;
  discountMinor?: number;
  taxRateBps?: number;
  validUntil?: string | null;
  items?: ProposalItemPayload[];
}

export interface ProposalSendPayload {
  validUntil?: string;
}

export interface ProposalSendResult {
  proposal: ProposalDetail;
  publicToken: string;
  publicUrl: string;
  validUntil: string;
}

export interface PublicProposal {
  number: string;
  status: ProposalStatus;
  titleAr: string;
  titleEn: string;
  summaryAr: string | null;
  summaryEn: string | null;
  termsAr: string | null;
  termsEn: string | null;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxRateBps: number;
  taxMinor: string;
  totalMinor: string;
  validUntil: string | null;
  sentAt: string | null;
  acceptedAt: string | null;
  acceptedByName: string | null;
  client: { name: string; company: string | null };
  items: Array<{
    id: string;
    descriptionAr: string;
    descriptionEn: string;
    quantity: number;
    unitPriceMinor: string;
    totalMinor: string;
  }>;
}

// ------------------------------------------------------- delivery projects

export interface DeliveryMilestone {
  id: string;
  projectId: string;
  titleAr: string;
  titleEn: string;
  status: MilestoneStatus;
  dueAt: string | null;
  completedAt: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFile {
  id: string;
  projectId: string;
  labelAr: string;
  labelEn: string;
  url: string;
  createdAt: string;
}

export interface DeliveryProjectSummary {
  id: string;
  code: string;
  proposalId: string | null;
  clientId: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  status: DeliveryStatus;
  budgetMinor: string | null;
  currency: string;
  startAt: string | null;
  dueAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  client: { id: string; name: string; company: string | null };
  proposal: { id: string; number: string; status?: string; totalMinor?: string } | null;
}

export interface DeliveryProjectListItem extends DeliveryProjectSummary {
  milestonesCount: number;
  filesCount: number;
}

export interface DeliveryProjectDetail extends DeliveryProjectSummary {
  milestones: DeliveryMilestone[];
  files: ProjectFile[];
  timeline: ActivityEntry[];
}

export interface PaginatedDeliveryProjects {
  items: DeliveryProjectListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface DeliveryListParams {
  status?: DeliveryStatus | '';
  clientId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface DeliveryUpdatePayload {
  nameAr?: string;
  nameEn?: string;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  status?: DeliveryStatus;
  budgetMinor?: number | null;
  currency?: string;
  startAt?: string | null;
  dueAt?: string | null;
  completedAt?: string | null;
}

export interface MilestonePayload {
  titleAr: string;
  titleEn: string;
  status?: MilestoneStatus;
  dueAt?: string | null;
  completedAt?: string | null;
  sortOrder?: number;
}

export interface ProjectFilePayload {
  labelAr: string;
  labelEn: string;
  url: string;
}

// ------------------------------------------------------------------ finance

export type InvoiceStatus = 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'VOID';
export type TransactionType = 'PAYMENT' | 'REFUND' | 'REVERSAL' | 'ADJUSTMENT';
export type PaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'CARD' | 'WALLET' | 'OTHER';

export interface InvoiceItem {
  id: string;
  invoiceId: string;
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPriceMinor: string;
  totalMinor: string;
  sortOrder: number;
}

export interface InvoiceTransaction {
  id: string;
  invoiceId: string;
  type: TransactionType;
  method: PaymentMethod | null;
  amountMinor: string;
  currency: string;
  occurredAt: string;
  reference: string | null;
  note: string | null;
  reversesTransactionId: string | null;
  idempotencyKey: string | null;
  createdById: string | null;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
  reversesTransaction: { id: string; amountMinor: string } | null;
}

export interface InvoiceSummary {
  id: string;
  number: string;
  clientId: string;
  titleAr: string;
  titleEn: string;
  notesAr: string | null;
  notesEn: string | null;
  status: InvoiceStatus;
  currency: string;
  subtotalMinor: string;
  discountMinor: string;
  taxRateBps: number;
  taxMinor: string;
  totalMinor: string;
  issueDate: string | null;
  dueDate: string | null;
  issuedAt: string | null;
  paidAt: string | null;
  voidedAt: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  client: {
    id: string;
    name: string;
    company: string | null;
    email?: string;
    phone?: string | null;
  };
  createdBy?: { id: string; name: string } | null;
  paidMinor: string;
  balanceMinor: string;
}

export interface InvoiceListItem extends InvoiceSummary {
  itemsCount: number;
  transactionsCount: number;
}

export interface InvoiceDetail extends InvoiceSummary {
  items: InvoiceItem[];
  transactions: InvoiceTransaction[];
  timeline: ActivityEntry[];
}

export interface PaginatedInvoices {
  items: InvoiceListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface InvoiceListParams {
  status?: InvoiceStatus | '';
  clientId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface InvoiceItemPayload {
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPriceMinor: number;
  sortOrder?: number;
}

export interface InvoicePayload {
  clientId: string;
  titleAr: string;
  titleEn: string;
  notesAr?: string | null;
  notesEn?: string | null;
  currency?: string;
  discountMinor?: number;
  taxRateBps?: number;
  issueDate?: string | null;
  dueDate?: string | null;
  items: InvoiceItemPayload[];
}

export interface InvoiceUpdatePayload {
  titleAr?: string;
  titleEn?: string;
  notesAr?: string | null;
  notesEn?: string | null;
  currency?: string;
  discountMinor?: number;
  taxRateBps?: number;
  issueDate?: string | null;
  dueDate?: string | null;
  items?: InvoiceItemPayload[];
}

export interface TransactionPayload {
  type: TransactionType;
  method?: PaymentMethod;
  amountMinor?: number;
  occurredAt?: string;
  reference?: string | null;
  note?: string | null;
  reversesTransactionId?: string;
}

export interface ExpenseCategory {
  id: string;
  nameAr: string;
  nameEn: string;
  color: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExpenseCategoryPayload {
  nameAr: string;
  nameEn: string;
  color?: string | null;
}

export interface ExpenseCategoryUpdatePayload {
  nameAr?: string;
  nameEn?: string;
  color?: string | null;
  isActive?: boolean;
}

export interface Expense {
  id: string;
  categoryId: string | null;
  description: string;
  vendor: string | null;
  amountMinor: string;
  currency: string;
  incurredAt: string;
  notes: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  category: { id: string; nameAr: string; nameEn: string; color: string | null } | null;
  createdBy?: { id: string; name: string } | null;
}

export interface PaginatedExpenses {
  items: Expense[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalMinor: string;
}

export interface ExpenseListParams {
  categoryId?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface ExpensePayload {
  categoryId?: string | null;
  description: string;
  vendor?: string | null;
  amountMinor: number;
  currency?: string;
  incurredAt: string;
  notes?: string | null;
}

export interface ExpenseUpdatePayload {
  categoryId?: string | null;
  description?: string;
  vendor?: string | null;
  amountMinor?: number;
  currency?: string;
  incurredAt?: string;
  notes?: string | null;
}

export interface FinanceSummary {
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

export interface FinanceMonthlyBucket {
  month: string;
  collectedMinor: string;
  expensesMinor: string;
  netMinor: string;
}

export interface FinanceMonthlyReport {
  year: number;
  currency: string;
  months: FinanceMonthlyBucket[];
}

// ------------------------------------------------------ tasks and calendar

export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'BLOCKED' | 'DONE' | 'CANCELLED';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export type TaskDueFilter = 'today' | 'overdue' | 'week';
export type CalendarEventType = 'MEETING' | 'CALL' | 'DEADLINE' | 'REMINDER' | 'OTHER';

export interface TaskAssignee {
  id: string;
  name: string;
  email?: string;
}

export interface TaskClientLink {
  id: string;
  name: string;
  company: string | null;
}

export interface TaskProjectLink {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
}

export interface TaskLeadLink {
  id: string;
  name: string;
  email: string;
}

export interface TaskSummary {
  id: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueAt: string | null;
  reminderAt: string | null;
  completedAt: string | null;
  assigneeId: string | null;
  clientId: string | null;
  projectId: string | null;
  leadId: string | null;
  sortOrder: number;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  assignee: TaskAssignee | null;
  client: TaskClientLink | null;
  project: TaskProjectLink | null;
  lead?: TaskLeadLink | null;
  createdBy?: { id: string; name: string } | null;
}

export interface TaskDetail extends TaskSummary {
  timeline: ActivityEntry[];
}

export interface PaginatedTasks {
  items: TaskSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface TaskListParams {
  status?: TaskStatus | '';
  priority?: TaskPriority | '';
  due?: TaskDueFilter | '';
  assigneeId?: string;
  clientId?: string;
  projectId?: string;
  leadId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface TaskBoardColumn {
  status: TaskStatus;
  total: number;
  items: TaskSummary[];
}

export interface TaskMetrics {
  total: number;
  open: number;
  today: number;
  overdue: number;
  doneThisWeek: number;
  cancelled: number;
  generatedAt: string;
}

export interface TaskBoard {
  columns: TaskBoardColumn[];
  metrics: TaskMetrics;
  scanned: number;
  limitPerColumn: number;
  generatedAt: string;
}

export interface TaskReminderList {
  items: TaskSummary[];
  generatedAt: string;
}

export interface TaskPayload {
  titleAr: string;
  titleEn: string;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  dueAt?: string | null;
  reminderAt?: string | null;
  completedAt?: string | null;
  assigneeId?: string | null;
  clientId?: string | null;
  projectId?: string | null;
  leadId?: string | null;
  sortOrder?: number;
}

export type TaskUpdatePayload = Partial<TaskPayload>;

export interface TaskBoardParams {
  priority?: TaskPriority | '';
  assigneeId?: string;
  clientId?: string;
  projectId?: string;
  search?: string;
}

export interface CalendarEvent {
  id: string;
  titleAr: string;
  titleEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  type: CalendarEventType;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
  location: string | null;
  clientId: string | null;
  projectId: string | null;
  createdById: string | null;
  createdAt: string;
  updatedAt: string;
  client: TaskClientLink | null;
  project: TaskProjectLink | null;
  createdBy?: { id: string; name: string } | null;
}

export interface CalendarRange {
  from: string;
  to: string;
  events: CalendarEvent[];
  tasks: TaskSummary[];
}

export interface CalendarEventPayload {
  titleAr: string;
  titleEn: string;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  type?: CalendarEventType;
  startsAt: string;
  endsAt?: string | null;
  allDay?: boolean;
  location?: string | null;
  clientId?: string | null;
  projectId?: string | null;
}

export type CalendarEventUpdatePayload = Partial<CalendarEventPayload>;

export interface LeadSubmission {
  name: string;
  email: string;
  phone?: string;
  company?: string;
  projectType?: string;
  budgetMinor?: number;
  budgetCurrency?: string;
  message: string;
  locale: 'ar' | 'en';
  consent: boolean;
  website?: string;
}

export interface LeadSubmissionResult {
  id: string | null;
  received: boolean;
  duplicate: boolean;
}

// ------------------------------------------------------------- blog & media

export type ArticleStatus = 'DRAFT' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED';

export interface ArticleCategory {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  sortOrder: number;
  isActive: boolean;
  deletedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  articleCount?: number;
  publishedCount?: number;
}

export interface Tag {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  articleCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface MediaAsset {
  id: string;
  storageKey: string;
  originalName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  altAr: string | null;
  altEn: string | null;
  captionAr: string | null;
  captionEn: string | null;
  uploadedById: string | null;
  createdAt: string;
  updatedAt: string;
  url: string;
  usageCount: number;
}

export interface MediaList {
  items: MediaAsset[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ArticleCover {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
  altAr: string | null;
  altEn: string | null;
}

export interface ArticleTagLink {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
}

export interface ArticleCategoryLink {
  slug: string;
  nameAr: string;
  nameEn: string;
}

export interface ArticleSummary {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string;
  excerptAr: string | null;
  excerptEn: string | null;
  status: ArticleStatus;
  featured: boolean;
  readingMinutes: number;
  publishedAt: string | null;
  scheduledFor: string | null;
  categoryId: string | null;
  coverMediaId: string | null;
  category: ArticleCategory | null;
  cover: ArticleCover | null;
  tags: Tag[] | ArticleTagLink[];
  revisionCount: number;
  hasContent?: boolean;
  createdAt: string;
  updatedAt: string;
  author?: { id: string; name: string } | null;
}

export interface ArticleDetail extends ArticleSummary {
  contentAr: string;
  contentEn: string;
  excerptAr: string | null;
  excerptEn: string | null;
  seoTitleAr: string | null;
  seoTitleEn: string | null;
  seoDescriptionAr: string | null;
  seoDescriptionEn: string | null;
  authorId: string | null;
}

export interface ArticleList {
  items: ArticleSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface ArticlePayload {
  slug?: string;
  titleAr: string;
  titleEn: string;
  excerptAr?: string | null;
  excerptEn?: string | null;
  contentAr?: string;
  contentEn?: string;
  featured?: boolean;
  categoryId?: string | null;
  coverMediaId?: string | null;
  tagIds?: string[];
  seoTitleAr?: string | null;
  seoTitleEn?: string | null;
  seoDescriptionAr?: string | null;
  seoDescriptionEn?: string | null;
}

export type ArticleUpdatePayload = Partial<ArticlePayload>;

export interface ArticleRevision {
  id: string;
  articleId: string;
  titleAr: string;
  titleEn: string;
  excerptAr: string | null;
  excerptEn: string | null;
  contentAr: string;
  contentEn: string;
  status: ArticleStatus;
  note: string | null;
  createdById: string | null;
  createdAt: string;
  wordCount: number;
  createdBy?: { id: string; name: string } | null;
}

export interface ArticleRevisionList {
  items: ArticleRevision[];
  limit: number;
}

export interface PreviewToken {
  token: string;
  expiresAt: string;
  path: string;
}

export interface PublicArticleSummary {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string;
  excerptAr: string | null;
  excerptEn: string | null;
  featured: boolean;
  readingMinutes: number;
  publishedAt: string | null;
  category: ArticleCategoryLink | null;
  cover: ArticleCover | null;
  tags: ArticleTagLink[];
}

export interface PublicArticleDetail extends PublicArticleSummary {
  contentHtmlAr: string;
  contentHtmlEn: string;
  seo: {
    titleAr: string;
    titleEn: string;
    descriptionAr: string;
    descriptionEn: string;
  };
  author: string | null;
  preview?: boolean;
  status?: ArticleStatus;
}

export interface PublicArticleList {
  items: PublicArticleSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PublicTaxonomy extends ArticleCategoryLink {
  id: string;
  nameAr: string;
  nameEn: string;
  articleCount: number;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
}

export interface CategoryPayload {
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export type CategoryUpdatePayload = Partial<CategoryPayload>;

export interface TagPayload {
  slug: string;
  nameAr: string;
  nameEn: string;
}

export type TagUpdatePayload = Partial<TagPayload>;

export interface ArticleListParams {
  status?: ArticleStatus;
  categoryId?: string;
  tagId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  sort?: 'updated' | 'published' | 'title';
}

export interface MediaListParams {
  search?: string;
  page?: number;
  pageSize?: number;
}

// ------------------------------------------------------- phase 9: admin tools

export type NotificationType =
  | 'LEAD_CREATED'
  | 'LEAD_CONVERTED'
  | 'PROPOSAL_SENT'
  | 'PROPOSAL_ACCEPTED'
  | 'PROPOSAL_REJECTED'
  | 'INVOICE_ISSUED'
  | 'INVOICE_PAID'
  | 'INVOICE_OVERDUE'
  | 'TASK_REMINDER'
  | 'ARTICLE_PUBLISHED'
  | 'SYSTEM';

export interface AdminNotification {
  id: string;
  type: NotificationType;
  titleAr: string;
  titleEn: string;
  bodyAr: string | null;
  bodyEn: string | null;
  link: string | null;
  metadata: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  items: AdminNotification[];
  total: number;
  unread: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface NotificationListParams {
  unread?: boolean;
  page?: number;
  pageSize?: number;
}

export interface ActivityLogItem {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string } | null;
}

export interface ActivityList {
  items: ActivityLogItem[];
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

export interface ActivityListParams {
  actorId?: string;
  action?: string;
  entityType?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface AnalyticsSeriesPoint {
  date: string;
  leads: number;
  collectedMinor: string;
  expensesMinor: string;
}

export interface AnalyticsSummary {
  range: { from: string; to: string };
  currency: string;
  leads: {
    total: number;
    new: number;
    contacted: number;
    qualified: number;
    won: number;
    lost: number;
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
    openInvoices: number;
    overdueInvoices: number;
    transactionsCount: number;
    expensesCount: number;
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
  series: AnalyticsSeriesPoint[];
}

export interface SeoSettings {
  defaultTitleAr: string | null;
  defaultTitleEn: string | null;
  defaultDescriptionAr: string | null;
  defaultDescriptionEn: string | null;
  ogImageUrl: string | null;
  twitterHandle: string | null;
}

export interface FinanceSettings {
  currency: string;
  taxRateBps: number;
  paymentTermsDays: number;
  proposalValidityDays: number;
  invoicePrefix: string;
  proposalPrefix: string;
  fiscalYearStartMonth: number;
}

export interface SiteSettings {
  seo: SeoSettings;
  finance: FinanceSettings;
  updatedAt: { seo: string | null; finance: string | null };
}

export interface SettingsUpdatePayload {
  seo?: Partial<SeoSettings>;
  finance?: Partial<FinanceSettings>;
}

export interface PublicSeoSettings {
  seo: SeoSettings;
}
