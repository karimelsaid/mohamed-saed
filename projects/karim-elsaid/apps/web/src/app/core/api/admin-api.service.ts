import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';
import { ApiSuccessResponse } from './api.models';
import {
  ActivityList,
  ActivityListParams,
  AdminOverview,
  AdminUser,
  AdminUserPayload,
  AdminUserUpdatePayload,
  AnalyticsSummary,
  ArticleCategory,
  ArticleDetail,
  ArticleList,
  ArticleListParams,
  ArticlePayload,
  ArticleRevisionList,
  ArticleUpdatePayload,
  CalendarEvent,
  CalendarEventPayload,
  CalendarEventUpdatePayload,
  CalendarRange,
  CategoryPayload,
  CategoryUpdatePayload,
  Client,
  ClientContact,
  ClientContactPayload,
  ClientContactUpdatePayload,
  ClientDetail,
  ClientListParams,
  ClientNote,
  ClientUpdatePayload,
  ConversionResult,
  DeliveryListParams,
  DeliveryMilestone,
  DeliveryProjectDetail,
  DeliveryUpdatePayload,
  Expense,
  ExpenseCategory,
  ExpenseCategoryPayload,
  ExpenseCategoryUpdatePayload,
  ExpenseListParams,
  ExpensePayload,
  ExpenseUpdatePayload,
  FinanceMonthlyReport,
  FinanceSummary,
  InvoiceDetail,
  InvoiceListParams,
  InvoicePayload,
  InvoiceUpdatePayload,
  LeadBoard,
  LeadDetail,
  LeadListParams,
  LeadMetrics,
  LeadNote,
  LeadUpdatePayload,
  MilestonePayload,
  MediaAsset,
  MediaList,
  MediaListParams,
  NotificationList,
  NotificationListParams,
  PaginatedClients,
  PaginatedDeliveryProjects,
  PaginatedExpenses,
  PaginatedInvoices,
  PaginatedLeads,
  PaginatedProposals,
  PaginatedTasks,
  PreviewToken,
  PricingPlan,
  PricingPlanPayload,
  Project,
  ProjectFile,
  ProjectFilePayload,
  ProposalDetail,
  ProposalListParams,
  ProposalPayload,
  ProposalSendPayload,
  ProposalSendResult,
  ProposalUpdatePayload,
  ProjectPayload,
  Service,
  ServicePayload,
  SettingsUpdatePayload,
  SiteProfile,
  SiteProfileUpdatePayload,
  SiteSettings,
  Tag,
  TagPayload,
  TagUpdatePayload,
  TaskBoard,
  Testimonial,
  TestimonialPayload,
  TaskBoardParams,
  TaskDetail,
  TaskListParams,
  TaskMetrics,
  TaskPayload,
  TaskReminderList,
  TaskSummary,
  TaskUpdatePayload,
  TeamMember,
  TransactionPayload,
} from './content.models';

/**
 * Admin data access. Authentication is attached by `authInterceptor`, so this
 * service only describes endpoints and maps the response envelope.
 */
@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  getOverview(): Observable<AdminOverview> {
    return this.http
      .get<ApiSuccessResponse<AdminOverview>>(`${this.baseUrl}/admin/overview`)
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------------------ leads

  getLeads(params: LeadListParams): Observable<PaginatedLeads> {
    return this.http
      .get<ApiSuccessResponse<PaginatedLeads>>(`${this.baseUrl}/admin/leads`, {
        params: this.leadParams(params)
          .set('page', String(params.page ?? 1))
          .set('pageSize', String(params.pageSize ?? 20)),
      })
      .pipe(map((response) => response.data));
  }

  getLeadBoard(params: LeadListParams): Observable<LeadBoard> {
    return this.http
      .get<ApiSuccessResponse<LeadBoard>>(`${this.baseUrl}/admin/leads/board`, {
        params: this.leadParams(params),
      })
      .pipe(map((response) => response.data));
  }

  getLeadMetrics(): Observable<LeadMetrics> {
    return this.http
      .get<ApiSuccessResponse<LeadMetrics>>(`${this.baseUrl}/admin/leads/metrics`)
      .pipe(map((response) => response.data));
  }

  getAssignees(): Observable<TeamMember[]> {
    return this.http
      .get<ApiSuccessResponse<TeamMember[]>>(`${this.baseUrl}/admin/leads/assignees`)
      .pipe(map((response) => response.data));
  }

  getLead(id: string): Observable<LeadDetail> {
    return this.http
      .get<ApiSuccessResponse<LeadDetail>>(`${this.baseUrl}/admin/leads/${id}`)
      .pipe(map((response) => response.data));
  }

  updateLead(id: string, payload: LeadUpdatePayload): Observable<LeadDetail> {
    return this.http
      .patch<ApiSuccessResponse<LeadDetail>>(`${this.baseUrl}/admin/leads/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  addLeadNote(id: string, body: string): Observable<LeadNote> {
    return this.http
      .post<ApiSuccessResponse<LeadNote>>(`${this.baseUrl}/admin/leads/${id}/notes`, { body })
      .pipe(map((response) => response.data));
  }

  convertLead(id: string, mergeIntoClientId?: string): Observable<ConversionResult> {
    return this.http
      .post<ApiSuccessResponse<ConversionResult>>(`${this.baseUrl}/admin/leads/${id}/convert`, {
        ...(mergeIntoClientId ? { mergeIntoClientId } : {}),
      })
      .pipe(map((response) => response.data));
  }

  // ---------------------------------------------------------------- clients

  getClients(params: ClientListParams): Observable<PaginatedClients> {
    let httpParams = new HttpParams();

    if (params.status) {
      httpParams = httpParams.set('status', params.status);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    httpParams = httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    return this.http
      .get<ApiSuccessResponse<PaginatedClients>>(`${this.baseUrl}/admin/clients`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getClient(id: string): Observable<ClientDetail> {
    return this.http
      .get<ApiSuccessResponse<ClientDetail>>(`${this.baseUrl}/admin/clients/${id}`)
      .pipe(map((response) => response.data));
  }

  updateClient(id: string, payload: ClientUpdatePayload): Observable<Client> {
    return this.http
      .patch<ApiSuccessResponse<Client>>(`${this.baseUrl}/admin/clients/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  addClientContact(id: string, payload: ClientContactPayload): Observable<ClientContact> {
    return this.http
      .post<ApiSuccessResponse<ClientContact>>(
        `${this.baseUrl}/admin/clients/${id}/contacts`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  updateClientContact(
    id: string,
    contactId: string,
    payload: ClientContactUpdatePayload,
  ): Observable<ClientContact> {
    return this.http
      .patch<ApiSuccessResponse<ClientContact>>(
        `${this.baseUrl}/admin/clients/${id}/contacts/${contactId}`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  removeClientContact(id: string, contactId: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/clients/${id}/contacts/${contactId}`,
      )
      .pipe(map((response) => response.data));
  }

  addClientNote(id: string, body: string): Observable<ClientNote> {
    return this.http
      .post<ApiSuccessResponse<ClientNote>>(`${this.baseUrl}/admin/clients/${id}/notes`, { body })
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------ services & pricing

  getAdminServices(): Observable<Service[]> {
    return this.http
      .get<ApiSuccessResponse<Service[]>>(`${this.baseUrl}/admin/content/services`)
      .pipe(map((response) => response.data));
  }

  createService(payload: ServicePayload): Observable<Service> {
    return this.http
      .post<ApiSuccessResponse<Service>>(`${this.baseUrl}/admin/content/services`, payload)
      .pipe(map((response) => response.data));
  }

  updateService(id: string, payload: Partial<ServicePayload>): Observable<Service> {
    return this.http
      .patch<ApiSuccessResponse<Service>>(`${this.baseUrl}/admin/content/services/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteService(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/content/services/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  getAdminPricing(): Observable<PricingPlan[]> {
    return this.http
      .get<ApiSuccessResponse<PricingPlan[]>>(`${this.baseUrl}/admin/content/pricing`)
      .pipe(map((response) => response.data));
  }

  createPricingPlan(payload: PricingPlanPayload): Observable<PricingPlan> {
    return this.http
      .post<ApiSuccessResponse<PricingPlan>>(`${this.baseUrl}/admin/content/pricing`, payload)
      .pipe(map((response) => response.data));
  }

  updatePricingPlan(id: string, payload: Partial<PricingPlanPayload>): Observable<PricingPlan> {
    return this.http
      .patch<ApiSuccessResponse<PricingPlan>>(
        `${this.baseUrl}/admin/content/pricing/${id}`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  deletePricingPlan(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/content/pricing/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------- portfolio content

  getAdminProjects(): Observable<Project[]> {
    return this.http
      .get<ApiSuccessResponse<Project[]>>(`${this.baseUrl}/admin/content/projects`)
      .pipe(map((response) => response.data));
  }

  createProject(payload: ProjectPayload): Observable<Project> {
    return this.http
      .post<ApiSuccessResponse<Project>>(`${this.baseUrl}/admin/content/projects`, payload)
      .pipe(map((response) => response.data));
  }

  updateProject(id: string, payload: Partial<ProjectPayload>): Observable<Project> {
    return this.http
      .patch<ApiSuccessResponse<Project>>(`${this.baseUrl}/admin/content/projects/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteProject(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/content/projects/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  getAdminTestimonials(): Observable<Testimonial[]> {
    return this.http
      .get<ApiSuccessResponse<Testimonial[]>>(`${this.baseUrl}/admin/content/testimonials`)
      .pipe(map((response) => response.data));
  }

  createTestimonial(payload: TestimonialPayload): Observable<Testimonial> {
    return this.http
      .post<ApiSuccessResponse<Testimonial>>(`${this.baseUrl}/admin/content/testimonials`, payload)
      .pipe(map((response) => response.data));
  }

  updateTestimonial(id: string, payload: Partial<TestimonialPayload>): Observable<Testimonial> {
    return this.http
      .patch<ApiSuccessResponse<Testimonial>>(
        `${this.baseUrl}/admin/content/testimonials/${id}`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  deleteTestimonial(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/content/testimonials/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  // ----------------------------------------------------------------- users

  getAdminUsers(): Observable<AdminUser[]> {
    return this.http
      .get<ApiSuccessResponse<AdminUser[]>>(`${this.baseUrl}/admin/users`)
      .pipe(map((response) => response.data));
  }

  createUser(payload: AdminUserPayload): Observable<AdminUser> {
    return this.http
      .post<ApiSuccessResponse<AdminUser>>(`${this.baseUrl}/admin/users`, payload)
      .pipe(map((response) => response.data));
  }

  updateUser(id: string, payload: AdminUserUpdatePayload): Observable<AdminUser> {
    return this.http
      .patch<ApiSuccessResponse<AdminUser>>(`${this.baseUrl}/admin/users/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteUser(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/users/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  resetUserPassword(id: string, password: string): Observable<{ id: string; reset: boolean }> {
    return this.http
      .post<ApiSuccessResponse<{ id: string; reset: boolean }>>(
        `${this.baseUrl}/admin/users/${id}/reset-password`,
        { password },
      )
      .pipe(map((response) => response.data));
  }

  // --------------------------------------------------------------- proposals

  getProposals(params: ProposalListParams): Observable<PaginatedProposals> {
    let httpParams = new HttpParams();

    if (params.status) {
      httpParams = httpParams.set('status', params.status);
    }

    if (params.clientId) {
      httpParams = httpParams.set('clientId', params.clientId);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    httpParams = httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    return this.http
      .get<ApiSuccessResponse<PaginatedProposals>>(`${this.baseUrl}/admin/proposals`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getProposal(id: string): Observable<ProposalDetail> {
    return this.http
      .get<ApiSuccessResponse<ProposalDetail>>(`${this.baseUrl}/admin/proposals/${id}`)
      .pipe(map((response) => response.data));
  }

  createProposal(payload: ProposalPayload): Observable<ProposalDetail> {
    return this.http
      .post<ApiSuccessResponse<ProposalDetail>>(`${this.baseUrl}/admin/proposals`, payload)
      .pipe(map((response) => response.data));
  }

  updateProposal(id: string, payload: ProposalUpdatePayload): Observable<ProposalDetail> {
    return this.http
      .patch<ApiSuccessResponse<ProposalDetail>>(`${this.baseUrl}/admin/proposals/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  sendProposal(id: string, payload: ProposalSendPayload): Observable<ProposalSendResult> {
    return this.http
      .post<ApiSuccessResponse<ProposalSendResult>>(
        `${this.baseUrl}/admin/proposals/${id}/send`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  rejectProposal(id: string): Observable<ProposalDetail> {
    return this.http
      .post<ApiSuccessResponse<ProposalDetail>>(`${this.baseUrl}/admin/proposals/${id}/reject`, {})
      .pipe(map((response) => response.data));
  }

  convertProposal(id: string): Observable<DeliveryProjectDetail> {
    return this.http
      .post<ApiSuccessResponse<DeliveryProjectDetail>>(
        `${this.baseUrl}/admin/proposals/${id}/convert`,
        {},
      )
      .pipe(map((response) => response.data));
  }

  deleteProposal(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/proposals/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------- delivery projects

  getDeliveryProjects(params: DeliveryListParams): Observable<PaginatedDeliveryProjects> {
    let httpParams = new HttpParams();

    if (params.status) {
      httpParams = httpParams.set('status', params.status);
    }

    if (params.clientId) {
      httpParams = httpParams.set('clientId', params.clientId);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    httpParams = httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    return this.http
      .get<ApiSuccessResponse<PaginatedDeliveryProjects>>(
        `${this.baseUrl}/admin/delivery-projects`,
        { params: httpParams },
      )
      .pipe(map((response) => response.data));
  }

  getDeliveryProject(id: string): Observable<DeliveryProjectDetail> {
    return this.http
      .get<ApiSuccessResponse<DeliveryProjectDetail>>(
        `${this.baseUrl}/admin/delivery-projects/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  updateDeliveryProject(
    id: string,
    payload: DeliveryUpdatePayload,
  ): Observable<DeliveryProjectDetail> {
    return this.http
      .patch<ApiSuccessResponse<DeliveryProjectDetail>>(
        `${this.baseUrl}/admin/delivery-projects/${id}`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  archiveDeliveryProject(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/delivery-projects/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  addMilestone(projectId: string, payload: MilestonePayload): Observable<DeliveryMilestone> {
    return this.http
      .post<ApiSuccessResponse<DeliveryMilestone>>(
        `${this.baseUrl}/admin/delivery-projects/${projectId}/milestones`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  updateMilestone(
    projectId: string,
    milestoneId: string,
    payload: Partial<MilestonePayload>,
  ): Observable<DeliveryMilestone> {
    return this.http
      .patch<ApiSuccessResponse<DeliveryMilestone>>(
        `${this.baseUrl}/admin/delivery-projects/${projectId}/milestones/${milestoneId}`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  removeMilestone(
    projectId: string,
    milestoneId: string,
  ): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/delivery-projects/${projectId}/milestones/${milestoneId}`,
      )
      .pipe(map((response) => response.data));
  }

  addProjectFile(projectId: string, payload: ProjectFilePayload): Observable<ProjectFile> {
    return this.http
      .post<ApiSuccessResponse<ProjectFile>>(
        `${this.baseUrl}/admin/delivery-projects/${projectId}/files`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  removeProjectFile(
    projectId: string,
    fileId: string,
  ): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/delivery-projects/${projectId}/files/${fileId}`,
      )
      .pipe(map((response) => response.data));
  }

  // ---------------------------------------------------------------- invoices

  getInvoices(params: InvoiceListParams): Observable<PaginatedInvoices> {
    let httpParams = new HttpParams();

    if (params.status) {
      httpParams = httpParams.set('status', params.status);
    }

    if (params.clientId) {
      httpParams = httpParams.set('clientId', params.clientId);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    httpParams = httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    return this.http
      .get<ApiSuccessResponse<PaginatedInvoices>>(`${this.baseUrl}/admin/invoices`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getInvoice(id: string): Observable<InvoiceDetail> {
    return this.http
      .get<ApiSuccessResponse<InvoiceDetail>>(`${this.baseUrl}/admin/invoices/${id}`)
      .pipe(map((response) => response.data));
  }

  createInvoice(payload: InvoicePayload): Observable<InvoiceDetail> {
    return this.http
      .post<ApiSuccessResponse<InvoiceDetail>>(`${this.baseUrl}/admin/invoices`, payload)
      .pipe(map((response) => response.data));
  }

  updateInvoice(id: string, payload: InvoiceUpdatePayload): Observable<InvoiceDetail> {
    return this.http
      .patch<ApiSuccessResponse<InvoiceDetail>>(`${this.baseUrl}/admin/invoices/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  issueInvoice(id: string): Observable<InvoiceDetail> {
    return this.http
      .post<ApiSuccessResponse<InvoiceDetail>>(`${this.baseUrl}/admin/invoices/${id}/issue`, {})
      .pipe(map((response) => response.data));
  }

  voidInvoice(id: string): Observable<InvoiceDetail> {
    return this.http
      .post<ApiSuccessResponse<InvoiceDetail>>(`${this.baseUrl}/admin/invoices/${id}/void`, {})
      .pipe(map((response) => response.data));
  }

  deleteInvoice(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/invoices/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  recordTransaction(
    id: string,
    payload: TransactionPayload,
    idempotencyKey?: string,
  ): Observable<InvoiceDetail> {
    const headers = idempotencyKey
      ? new HttpHeaders({ 'Idempotency-Key': idempotencyKey })
      : undefined;

    return this.http
      .post<ApiSuccessResponse<InvoiceDetail>>(
        `${this.baseUrl}/admin/invoices/${id}/transactions`,
        payload,
        { headers },
      )
      .pipe(map((response) => response.data));
  }

  // ---------------------------------------------------------------- expenses

  getExpenseCategories(): Observable<ExpenseCategory[]> {
    return this.http
      .get<ApiSuccessResponse<ExpenseCategory[]>>(`${this.baseUrl}/admin/expenses/categories`)
      .pipe(map((response) => response.data));
  }

  createExpenseCategory(payload: ExpenseCategoryPayload): Observable<ExpenseCategory> {
    return this.http
      .post<ApiSuccessResponse<ExpenseCategory>>(
        `${this.baseUrl}/admin/expenses/categories`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  updateExpenseCategory(
    id: string,
    payload: ExpenseCategoryUpdatePayload,
  ): Observable<ExpenseCategory> {
    return this.http
      .patch<ApiSuccessResponse<ExpenseCategory>>(
        `${this.baseUrl}/admin/expenses/categories/${id}`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  deleteExpenseCategory(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/expenses/categories/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  getExpenses(params: ExpenseListParams): Observable<PaginatedExpenses> {
    let httpParams = new HttpParams();

    if (params.categoryId) {
      httpParams = httpParams.set('categoryId', params.categoryId);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    if (params.from) {
      httpParams = httpParams.set('from', params.from);
    }

    if (params.to) {
      httpParams = httpParams.set('to', params.to);
    }

    httpParams = httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    return this.http
      .get<ApiSuccessResponse<PaginatedExpenses>>(`${this.baseUrl}/admin/expenses`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  createExpense(payload: ExpensePayload): Observable<Expense> {
    return this.http
      .post<ApiSuccessResponse<Expense>>(`${this.baseUrl}/admin/expenses`, payload)
      .pipe(map((response) => response.data));
  }

  updateExpense(id: string, payload: ExpenseUpdatePayload): Observable<Expense> {
    return this.http
      .patch<ApiSuccessResponse<Expense>>(`${this.baseUrl}/admin/expenses/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteExpense(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/expenses/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  // ---------------------------------------------------------- finance reports

  getFinanceSummary(from?: string, to?: string): Observable<FinanceSummary> {
    let httpParams = new HttpParams();

    if (from) {
      httpParams = httpParams.set('from', from);
    }

    if (to) {
      httpParams = httpParams.set('to', to);
    }

    return this.http
      .get<ApiSuccessResponse<FinanceSummary>>(`${this.baseUrl}/admin/finance/summary`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getFinanceMonthly(year?: number): Observable<FinanceMonthlyReport> {
    let httpParams = new HttpParams();

    if (year) {
      httpParams = httpParams.set('year', String(year));
    }

    return this.http
      .get<ApiSuccessResponse<FinanceMonthlyReport>>(`${this.baseUrl}/admin/finance/monthly`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  // -------------------------------------------------------- tasks & calendar

  getTasks(params: TaskListParams): Observable<PaginatedTasks> {
    let httpParams = new HttpParams();

    if (params.status) {
      httpParams = httpParams.set('status', params.status);
    }

    if (params.priority) {
      httpParams = httpParams.set('priority', params.priority);
    }

    if (params.due) {
      httpParams = httpParams.set('due', params.due);
    }

    if (params.assigneeId) {
      httpParams = httpParams.set('assigneeId', params.assigneeId);
    }

    if (params.clientId) {
      httpParams = httpParams.set('clientId', params.clientId);
    }

    if (params.projectId) {
      httpParams = httpParams.set('projectId', params.projectId);
    }

    if (params.leadId) {
      httpParams = httpParams.set('leadId', params.leadId);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    httpParams = httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    return this.http
      .get<ApiSuccessResponse<PaginatedTasks>>(`${this.baseUrl}/admin/tasks`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getTaskBoard(params: TaskBoardParams): Observable<TaskBoard> {
    let httpParams = new HttpParams();

    if (params.priority) {
      httpParams = httpParams.set('priority', params.priority);
    }

    if (params.assigneeId) {
      httpParams = httpParams.set('assigneeId', params.assigneeId);
    }

    if (params.clientId) {
      httpParams = httpParams.set('clientId', params.clientId);
    }

    if (params.projectId) {
      httpParams = httpParams.set('projectId', params.projectId);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    return this.http
      .get<ApiSuccessResponse<TaskBoard>>(`${this.baseUrl}/admin/tasks/board`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getTaskMetrics(): Observable<TaskMetrics> {
    return this.http
      .get<ApiSuccessResponse<TaskMetrics>>(`${this.baseUrl}/admin/tasks/metrics`)
      .pipe(map((response) => response.data));
  }

  getTaskReminders(): Observable<TaskReminderList> {
    return this.http
      .get<ApiSuccessResponse<TaskReminderList>>(`${this.baseUrl}/admin/tasks/reminders`)
      .pipe(map((response) => response.data));
  }

  getTask(id: string): Observable<TaskDetail> {
    return this.http
      .get<ApiSuccessResponse<TaskDetail>>(`${this.baseUrl}/admin/tasks/${id}`)
      .pipe(map((response) => response.data));
  }

  createTask(payload: TaskPayload): Observable<TaskSummary> {
    return this.http
      .post<ApiSuccessResponse<TaskSummary>>(`${this.baseUrl}/admin/tasks`, payload)
      .pipe(map((response) => response.data));
  }

  updateTask(id: string, payload: TaskUpdatePayload): Observable<TaskSummary> {
    return this.http
      .patch<ApiSuccessResponse<TaskSummary>>(`${this.baseUrl}/admin/tasks/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteTask(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/tasks/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  getCalendar(from: string, to: string): Observable<CalendarRange> {
    const httpParams = new HttpParams().set('from', from).set('to', to);

    return this.http
      .get<ApiSuccessResponse<CalendarRange>>(`${this.baseUrl}/admin/calendar`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  createCalendarEvent(payload: CalendarEventPayload): Observable<CalendarEvent> {
    return this.http
      .post<ApiSuccessResponse<CalendarEvent>>(`${this.baseUrl}/admin/calendar`, payload)
      .pipe(map((response) => response.data));
  }

  updateCalendarEvent(id: string, payload: CalendarEventUpdatePayload): Observable<CalendarEvent> {
    return this.http
      .patch<ApiSuccessResponse<CalendarEvent>>(`${this.baseUrl}/admin/calendar/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteCalendarEvent(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/calendar/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------------------- blog

  getArticles(params: ArticleListParams): Observable<ArticleList> {
    let httpParams = new HttpParams()
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    if (params.status) {
      httpParams = httpParams.set('status', params.status);
    }
    if (params.categoryId) {
      httpParams = httpParams.set('categoryId', params.categoryId);
    }
    if (params.tagId) {
      httpParams = httpParams.set('tagId', params.tagId);
    }
    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }
    if (params.sort) {
      httpParams = httpParams.set('sort', params.sort);
    }

    return this.http
      .get<ApiSuccessResponse<ArticleList>>(`${this.baseUrl}/admin/articles`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getArticle(id: string): Observable<ArticleDetail> {
    return this.http
      .get<ApiSuccessResponse<ArticleDetail>>(`${this.baseUrl}/admin/articles/${id}`)
      .pipe(map((response) => response.data));
  }

  createArticle(payload: ArticlePayload): Observable<ArticleDetail> {
    return this.http
      .post<ApiSuccessResponse<ArticleDetail>>(`${this.baseUrl}/admin/articles`, payload)
      .pipe(map((response) => response.data));
  }

  updateArticle(id: string, payload: ArticleUpdatePayload): Observable<ArticleDetail> {
    return this.http
      .patch<ApiSuccessResponse<ArticleDetail>>(`${this.baseUrl}/admin/articles/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteArticle(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/articles/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  publishArticle(id: string): Observable<ArticleDetail> {
    return this.http
      .post<ApiSuccessResponse<ArticleDetail>>(`${this.baseUrl}/admin/articles/${id}/publish`, {})
      .pipe(map((response) => response.data));
  }

  scheduleArticle(id: string, scheduledFor: string): Observable<ArticleDetail> {
    return this.http
      .post<ApiSuccessResponse<ArticleDetail>>(`${this.baseUrl}/admin/articles/${id}/schedule`, {
        scheduledFor,
      })
      .pipe(map((response) => response.data));
  }

  unpublishArticle(id: string): Observable<ArticleDetail> {
    return this.http
      .post<ApiSuccessResponse<ArticleDetail>>(`${this.baseUrl}/admin/articles/${id}/unpublish`, {})
      .pipe(map((response) => response.data));
  }

  archiveArticle(id: string): Observable<ArticleDetail> {
    return this.http
      .post<ApiSuccessResponse<ArticleDetail>>(`${this.baseUrl}/admin/articles/${id}/archive`, {})
      .pipe(map((response) => response.data));
  }

  getArticleRevisions(id: string): Observable<ArticleRevisionList> {
    return this.http
      .get<ApiSuccessResponse<ArticleRevisionList>>(
        `${this.baseUrl}/admin/articles/${id}/revisions`,
      )
      .pipe(map((response) => response.data));
  }

  restoreArticleRevision(id: string, revisionId: string): Observable<ArticleDetail> {
    return this.http
      .post<ApiSuccessResponse<ArticleDetail>>(
        `${this.baseUrl}/admin/articles/${id}/revisions/${revisionId}/restore`,
        {},
      )
      .pipe(map((response) => response.data));
  }

  createPreviewToken(id: string, expiresInHours = 72): Observable<PreviewToken> {
    return this.http
      .post<ApiSuccessResponse<PreviewToken>>(
        `${this.baseUrl}/admin/articles/${id}/preview-token`,
        { expiresInHours },
      )
      .pipe(map((response) => response.data));
  }

  previewMarkdown(content: string): Observable<{ html: string }> {
    return this.http
      .post<ApiSuccessResponse<{ html: string }>>(`${this.baseUrl}/admin/articles/preview`, {
        content,
      })
      .pipe(map((response) => response.data));
  }

  getArticleCategories(): Observable<ArticleCategory[]> {
    return this.http
      .get<ApiSuccessResponse<ArticleCategory[]>>(`${this.baseUrl}/admin/blog/categories`)
      .pipe(map((response) => response.data));
  }

  createArticleCategory(payload: CategoryPayload): Observable<ArticleCategory> {
    return this.http
      .post<ApiSuccessResponse<ArticleCategory>>(`${this.baseUrl}/admin/blog/categories`, payload)
      .pipe(map((response) => response.data));
  }

  updateArticleCategory(id: string, payload: CategoryUpdatePayload): Observable<ArticleCategory> {
    return this.http
      .patch<ApiSuccessResponse<ArticleCategory>>(
        `${this.baseUrl}/admin/blog/categories/${id}`,
        payload,
      )
      .pipe(map((response) => response.data));
  }

  deleteArticleCategory(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/blog/categories/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  getTags(): Observable<Tag[]> {
    return this.http
      .get<ApiSuccessResponse<Tag[]>>(`${this.baseUrl}/admin/blog/tags`)
      .pipe(map((response) => response.data));
  }

  createTag(payload: TagPayload): Observable<Tag> {
    return this.http
      .post<ApiSuccessResponse<Tag>>(`${this.baseUrl}/admin/blog/tags`, payload)
      .pipe(map((response) => response.data));
  }

  updateTag(id: string, payload: TagUpdatePayload): Observable<Tag> {
    return this.http
      .patch<ApiSuccessResponse<Tag>>(`${this.baseUrl}/admin/blog/tags/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteTag(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/blog/tags/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------------------ media

  getMedia(params: MediaListParams): Observable<MediaList> {
    let httpParams = new HttpParams()
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 24));

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    return this.http
      .get<ApiSuccessResponse<MediaList>>(`${this.baseUrl}/admin/media`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  uploadMedia(file: File): Observable<MediaAsset> {
    const body = new FormData();
    body.append('file', file);

    return this.http
      .post<ApiSuccessResponse<MediaAsset>>(`${this.baseUrl}/admin/media`, body)
      .pipe(map((response) => response.data));
  }

  updateMedia(
    id: string,
    payload: {
      altAr?: string | null;
      altEn?: string | null;
      captionAr?: string | null;
      captionEn?: string | null;
    },
  ): Observable<MediaAsset> {
    return this.http
      .patch<ApiSuccessResponse<MediaAsset>>(`${this.baseUrl}/admin/media/${id}`, payload)
      .pipe(map((response) => response.data));
  }

  deleteMedia(id: string): Observable<{ id: string; deleted: boolean }> {
    return this.http
      .delete<ApiSuccessResponse<{ id: string; deleted: boolean }>>(
        `${this.baseUrl}/admin/media/${id}`,
      )
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------------ notifications

  getNotifications(params: NotificationListParams): Observable<NotificationList> {
    let httpParams = new HttpParams();

    if (params.unread) {
      httpParams = httpParams.set('unread', 'true');
    }

    httpParams = httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 20));

    return this.http
      .get<ApiSuccessResponse<NotificationList>>(`${this.baseUrl}/admin/notifications`, {
        params: httpParams,
      })
      .pipe(map((response) => response.data));
  }

  getUnreadNotificationCount(): Observable<{ unread: number }> {
    return this.http
      .get<ApiSuccessResponse<{ unread: number }>>(
        `${this.baseUrl}/admin/notifications/unread-count`,
      )
      .pipe(map((response) => response.data));
  }

  markNotificationRead(id: string): Observable<{ unread: number }> {
    return this.http
      .post<ApiSuccessResponse<{ unread: number }>>(
        `${this.baseUrl}/admin/notifications/${id}/read`,
        {},
      )
      .pipe(map((response) => response.data));
  }

  markAllNotificationsRead(): Observable<{ updated: number; unread: number }> {
    return this.http
      .post<ApiSuccessResponse<{ updated: number; unread: number }>>(
        `${this.baseUrl}/admin/notifications/read-all`,
        {},
      )
      .pipe(map((response) => response.data));
  }

  // ----------------------------------------------------------------- activity

  getActivity(params: ActivityListParams): Observable<ActivityList> {
    return this.http
      .get<ApiSuccessResponse<ActivityList>>(`${this.baseUrl}/admin/activity`, {
        params: this.activityParams(params),
      })
      .pipe(map((response) => response.data));
  }

  downloadActivityCsv(params: ActivityListParams): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/admin/activity/export`, {
      params: this.activityParams(params),
      responseType: 'blob',
    });
  }

  // ---------------------------------------------------------------- analytics

  getAnalytics(from?: string, to?: string): Observable<AnalyticsSummary> {
    return this.http
      .get<ApiSuccessResponse<AnalyticsSummary>>(`${this.baseUrl}/admin/analytics`, {
        params: this.rangeParams(from, to),
      })
      .pipe(map((response) => response.data));
  }

  downloadAnalyticsCsv(from?: string, to?: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/admin/analytics/export`, {
      params: this.rangeParams(from, to),
      responseType: 'blob',
    });
  }

  // ----------------------------------------------------------------- settings

  getSettings(): Observable<SiteSettings> {
    return this.http
      .get<ApiSuccessResponse<SiteSettings>>(`${this.baseUrl}/admin/settings`)
      .pipe(map((response) => response.data));
  }

  updateSettings(payload: SettingsUpdatePayload): Observable<SiteSettings> {
    return this.http
      .patch<ApiSuccessResponse<SiteSettings>>(`${this.baseUrl}/admin/settings`, payload)
      .pipe(map((response) => response.data));
  }

  // ------------------------------------------------------------- site profile

  getSiteProfile(): Observable<SiteProfile> {
    return this.http
      .get<ApiSuccessResponse<SiteProfile>>(`${this.baseUrl}/admin/site`)
      .pipe(map((response) => response.data));
  }

  updateSiteProfile(payload: SiteProfileUpdatePayload): Observable<SiteProfile> {
    return this.http
      .patch<ApiSuccessResponse<SiteProfile>>(`${this.baseUrl}/admin/site`, payload)
      .pipe(map((response) => response.data));
  }

  private activityParams(params: ActivityListParams): HttpParams {
    let httpParams = new HttpParams();

    if (params.actorId) {
      httpParams = httpParams.set('actorId', params.actorId);
    }

    if (params.action) {
      httpParams = httpParams.set('action', params.action);
    }

    if (params.entityType) {
      httpParams = httpParams.set('entityType', params.entityType);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    if (params.from) {
      httpParams = httpParams.set('from', params.from);
    }

    if (params.to) {
      httpParams = httpParams.set('to', params.to);
    }

    return httpParams
      .set('page', String(params.page ?? 1))
      .set('pageSize', String(params.pageSize ?? 25));
  }

  private rangeParams(from?: string, to?: string): HttpParams {
    let httpParams = new HttpParams();

    if (from) {
      httpParams = httpParams.set('from', from);
    }

    if (to) {
      httpParams = httpParams.set('to', to);
    }

    return httpParams;
  }

  private leadParams(params: LeadListParams): HttpParams {
    let httpParams = new HttpParams();

    if (params.status) {
      httpParams = httpParams.set('status', params.status);
    }

    if (params.source) {
      httpParams = httpParams.set('source', params.source);
    }

    if (params.assignedToId) {
      httpParams = httpParams.set('assignedToId', params.assignedToId);
    }

    if (params.assignment) {
      httpParams = httpParams.set('assignment', params.assignment);
    }

    if (params.followUp) {
      httpParams = httpParams.set('followUp', params.followUp);
    }

    if (params.search?.trim()) {
      httpParams = httpParams.set('search', params.search.trim());
    }

    return httpParams;
  }
}
