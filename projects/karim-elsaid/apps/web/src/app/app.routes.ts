import { Routes } from '@angular/router';
import {
  aboutResolver,
  blogArticleResolver,
  blogPreviewResolver,
  blogResolver,
  contactResolver,
  homeResolver,
  projectResolver,
  projectsResolver,
  servicesResolver,
} from './core/api/content.resolvers';
import { authGuard } from './core/auth/auth.guard';
import { AdminLayoutComponent } from './layout/admin/admin-layout';
import { PublicLayoutComponent } from './layout/public/public-layout';

export const routes: Routes = [
  {
    path: 'admin/login',
    title: 'Sign in | Karim Elsaid',
    loadComponent: () =>
      import('./features/admin/login/login-page').then((module) => module.LoginPageComponent),
  },
  {
    // Print preview is intentionally outside the admin shell so the printed
    // document never includes the sidebar or top bar.
    path: 'admin/proposals/:id/preview',
    title: 'Proposal preview | Karim Elsaid',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/admin/proposals/proposal-preview-page').then(
        (module) => module.ProposalPreviewPageComponent,
      ),
  },
  {
    path: 'admin',
    component: AdminLayoutComponent,
    canActivate: [authGuard],
    children: [
      {
        path: '',
        title: 'Dashboard | Karim Elsaid',
        data: { titleKey: 'admin.nav.dashboard' },
        loadComponent: () =>
          import('./features/admin/dashboard/dashboard-page').then(
            (module) => module.DashboardPageComponent,
          ),
      },
      {
        path: 'analytics',
        title: 'Analytics | Karim Elsaid',
        data: { titleKey: 'admin.nav.analytics' },
        loadComponent: () =>
          import('./features/admin/analytics/analytics-page').then(
            (module) => module.AnalyticsPageComponent,
          ),
      },
      {
        path: 'notifications',
        title: 'Notifications | Karim Elsaid',
        data: { titleKey: 'admin.nav.notifications' },
        loadComponent: () =>
          import('./features/admin/notifications/notifications-page').then(
            (module) => module.NotificationsPageComponent,
          ),
      },
      {
        path: 'activity',
        title: 'Activity log | Karim Elsaid',
        data: { titleKey: 'admin.nav.activity' },
        loadComponent: () =>
          import('./features/admin/activity/activity-page').then(
            (module) => module.ActivityPageComponent,
          ),
      },
      {
        path: 'settings',
        title: 'Settings | Karim Elsaid',
        data: { titleKey: 'admin.nav.settings' },
        loadComponent: () =>
          import('./features/admin/settings/settings-page').then(
            (module) => module.SettingsPageComponent,
          ),
      },
      {
        path: 'leads',
        title: 'Lead pipeline | Karim Elsaid',
        data: { titleKey: 'admin.nav.leads' },
        loadComponent: () =>
          import('./features/admin/leads/leads-page').then((module) => module.LeadsPageComponent),
      },
      {
        path: 'clients',
        title: 'Clients | Karim Elsaid',
        data: { titleKey: 'admin.nav.clients' },
        loadComponent: () =>
          import('./features/admin/clients/clients-page').then(
            (module) => module.ClientsPageComponent,
          ),
      },
      {
        path: 'projects',
        title: 'Portfolio content | Karim Elsaid',
        data: { titleKey: 'admin.nav.projects' },
        loadComponent: () =>
          import('./features/admin/projects/projects-page').then(
            (module) => module.ProjectsPageComponent,
          ),
      },
      {
        path: 'users',
        title: 'Users | Karim Elsaid',
        data: { titleKey: 'admin.nav.users' },
        loadComponent: () =>
          import('./features/admin/users/users-page').then((module) => module.UsersPageComponent),
      },
      {
        path: 'account',
        title: 'Account | Karim Elsaid',
        data: { titleKey: 'admin.nav.account' },
        loadComponent: () =>
          import('./features/admin/account/account-page').then(
            (module) => module.AccountPageComponent,
          ),
      },
      {
        path: 'services',
        title: 'Services and pricing | Karim Elsaid',
        data: { titleKey: 'admin.nav.services' },
        loadComponent: () =>
          import('./features/admin/services/services-page').then(
            (module) => module.ServicesPageComponent,
          ),
      },
      {
        path: 'proposals',
        title: 'Proposals | Karim Elsaid',
        data: { titleKey: 'admin.nav.proposals' },
        loadComponent: () =>
          import('./features/admin/proposals/proposals-page').then(
            (module) => module.ProposalsPageComponent,
          ),
      },
      {
        path: 'proposals/new',
        title: 'New proposal | Karim Elsaid',
        data: { titleKey: 'admin.nav.proposals' },
        loadComponent: () =>
          import('./features/admin/proposals/proposal-builder-page').then(
            (module) => module.ProposalBuilderPageComponent,
          ),
      },
      {
        path: 'proposals/:id/edit',
        title: 'Edit proposal | Karim Elsaid',
        data: { titleKey: 'admin.nav.proposals' },
        loadComponent: () =>
          import('./features/admin/proposals/proposal-builder-page').then(
            (module) => module.ProposalBuilderPageComponent,
          ),
      },
      {
        path: 'proposals/:id',
        title: 'Proposal | Karim Elsaid',
        data: { titleKey: 'admin.nav.proposals' },
        loadComponent: () =>
          import('./features/admin/proposals/proposal-detail-page').then(
            (module) => module.ProposalDetailPageComponent,
          ),
      },
      {
        path: 'delivery',
        title: 'Delivery projects | Karim Elsaid',
        data: { titleKey: 'admin.nav.delivery' },
        loadComponent: () =>
          import('./features/admin/delivery/delivery-page').then(
            (module) => module.DeliveryPageComponent,
          ),
      },
      {
        path: 'delivery/:id',
        title: 'Delivery project | Karim Elsaid',
        data: { titleKey: 'admin.nav.delivery' },
        loadComponent: () =>
          import('./features/admin/delivery/delivery-detail-page').then(
            (module) => module.DeliveryDetailPageComponent,
          ),
      },
      {
        path: 'finance',
        title: 'Finance | Karim Elsaid',
        data: { titleKey: 'admin.nav.finance' },
        loadComponent: () =>
          import('./features/admin/finance/finance-dashboard-page').then(
            (module) => module.FinanceDashboardPageComponent,
          ),
      },
      {
        path: 'invoices',
        title: 'Invoices | Karim Elsaid',
        data: { titleKey: 'admin.nav.invoices' },
        loadComponent: () =>
          import('./features/admin/finance/invoices-page').then(
            (module) => module.InvoicesPageComponent,
          ),
      },
      {
        path: 'invoices/new',
        title: 'New invoice | Karim Elsaid',
        data: { titleKey: 'admin.nav.invoices' },
        loadComponent: () =>
          import('./features/admin/finance/invoice-builder-page').then(
            (module) => module.InvoiceBuilderPageComponent,
          ),
      },
      {
        path: 'invoices/:id/edit',
        title: 'Edit invoice | Karim Elsaid',
        data: { titleKey: 'admin.nav.invoices' },
        loadComponent: () =>
          import('./features/admin/finance/invoice-builder-page').then(
            (module) => module.InvoiceBuilderPageComponent,
          ),
      },
      {
        path: 'invoices/:id',
        title: 'Invoice | Karim Elsaid',
        data: { titleKey: 'admin.nav.invoices' },
        loadComponent: () =>
          import('./features/admin/finance/invoice-detail-page').then(
            (module) => module.InvoiceDetailPageComponent,
          ),
      },
      {
        path: 'expenses',
        title: 'Expenses | Karim Elsaid',
        data: { titleKey: 'admin.nav.expenses' },
        loadComponent: () =>
          import('./features/admin/finance/expenses-page').then(
            (module) => module.ExpensesPageComponent,
          ),
      },
      {
        path: 'tasks',
        title: 'Tasks | Karim Elsaid',
        data: { titleKey: 'admin.nav.tasks' },
        loadComponent: () =>
          import('./features/admin/tasks/tasks-page').then((module) => module.TasksPageComponent),
      },
      {
        path: 'calendar',
        title: 'Calendar | Karim Elsaid',
        data: { titleKey: 'admin.nav.calendar' },
        loadComponent: () =>
          import('./features/admin/calendar/calendar-page').then(
            (module) => module.CalendarPageComponent,
          ),
      },
      {
        path: 'blog',
        title: 'Articles | Karim Elsaid',
        data: { titleKey: 'admin.nav.blog' },
        loadComponent: () =>
          import('./features/admin/blog/blog-list-page').then(
            (module) => module.BlogListPageComponent,
          ),
      },
      {
        path: 'blog/new',
        title: 'New article | Karim Elsaid',
        data: { titleKey: 'admin.nav.blog' },
        loadComponent: () =>
          import('./features/admin/blog/blog-editor-page').then(
            (module) => module.BlogEditorPageComponent,
          ),
      },
      {
        path: 'blog/taxonomy',
        title: 'Categories and tags | Karim Elsaid',
        data: { titleKey: 'admin.nav.blog' },
        loadComponent: () =>
          import('./features/admin/blog/blog-taxonomy-page').then(
            (module) => module.BlogTaxonomyPageComponent,
          ),
      },
      {
        path: 'blog/:id',
        title: 'Article | Karim Elsaid',
        data: { titleKey: 'admin.nav.blog' },
        loadComponent: () =>
          import('./features/admin/blog/blog-editor-page').then(
            (module) => module.BlogEditorPageComponent,
          ),
      },
      {
        path: 'media',
        title: 'Media library | Karim Elsaid',
        data: { titleKey: 'admin.nav.media' },
        loadComponent: () =>
          import('./features/admin/media/media-page').then((module) => module.MediaPageComponent),
      },
    ],
  },
  {
    // Client-facing proposal is standalone: no site chrome, printable, and
    // reachable only with the opaque token.
    path: 'proposal/:token',
    title: 'Proposal | Karim Elsaid',
    loadComponent: () =>
      import('./features/public/proposal/public-proposal-page').then(
        (module) => module.PublicProposalPageComponent,
      ),
  },
  {
    path: '',
    component: PublicLayoutComponent,
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'Karim Elsaid — Software Engineer',
        resolve: { home: homeResolver },
        loadComponent: () =>
          import('./features/public/home/home-page').then((module) => module.HomePageComponent),
      },
      {
        path: 'work',
        title: 'Work | Karim Elsaid',
        resolve: { projects: projectsResolver },
        loadComponent: () =>
          import('./features/public/work/work-page').then((module) => module.WorkPageComponent),
      },
      {
        path: 'work/:slug',
        title: 'Case study | Karim Elsaid',
        resolve: { project: projectResolver },
        loadComponent: () =>
          import('./features/public/work/project-page').then(
            (module) => module.ProjectPageComponent,
          ),
      },
      {
        path: 'services',
        title: 'Services | Karim Elsaid',
        resolve: { services: servicesResolver },
        loadComponent: () =>
          import('./features/public/services/services-page').then(
            (module) => module.ServicesPageComponent,
          ),
      },
      {
        path: 'about',
        title: 'About | Karim Elsaid',
        resolve: { about: aboutResolver },
        loadComponent: () =>
          import('./features/public/about/about-page').then((module) => module.AboutPageComponent),
      },
      {
        path: 'contact',
        title: 'Contact | Karim Elsaid',
        resolve: { contact: contactResolver },
        loadComponent: () =>
          import('./features/public/contact/contact-page').then(
            (module) => module.ContactPageComponent,
          ),
      },
      {
        path: 'blog',
        title: 'Insights | Karim Elsaid',
        resolve: { blog: blogResolver },
        runGuardsAndResolvers: 'paramsOrQueryParamsChange',
        loadComponent: () =>
          import('./features/public/blog/blog-page').then((module) => module.BlogPageComponent),
      },
      {
        path: 'blog/preview/:token',
        title: 'Article preview | Karim Elsaid',
        resolve: { article: blogPreviewResolver },
        loadComponent: () =>
          import('./features/public/blog/article-page').then(
            (module) => module.BlogArticlePageComponent,
          ),
      },
      {
        path: 'blog/:slug',
        title: 'Article | Karim Elsaid',
        resolve: { article: blogArticleResolver },
        loadComponent: () =>
          import('./features/public/blog/article-page').then(
            (module) => module.BlogArticlePageComponent,
          ),
      },
      {
        path: '**',
        title: 'Page not found | Karim Elsaid',
        loadComponent: () =>
          import('./features/public/not-found/not-found-page').then(
            (module) => module.NotFoundPageComponent,
          ),
      },
    ],
  },
];
