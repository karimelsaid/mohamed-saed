import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';

// Guards
import { MerchantAuthGuard } from './guards/merchant-auth.guard';
import { AdminAuthGuard } from './guards/admin-auth.guard';
import { MarketerAuthGuard } from './guards/marketer-auth.guard';

// Static components (lightweight shell / auth / SSR-critical)
import { LoginComponent } from './auth/login/login.component';
import { RegisterComponent } from './auth/register/register.component';
import { AboutComponent } from './about/about.component';
import { PrivacyPolicyComponent } from './privacy-policy/privacy-policy.component';
import { TermsConditionsComponent } from './terms-conditions/terms-conditions.component';
import { ForgotPasswordComponent } from './auth/forgot-password/forgot-password.component';
import { ResetPasswordComponent } from './auth/reset-password/reset-password.component';
import { MerchantProfileComponent } from './merchant/merchant-profile/merchant-profile.component';
import { NotFoundComponent } from './not-found/not-found.component';

// ✅ Standalone components imported for SSR compatibility
import { HomePageComponent } from './home-page/home-page.component';
import { BookDetailsComponent } from './book-details/book-details.component';
import { BookResolver } from './book.resolver';

const routes: Routes = [
  {
    path: 'merchant',
    children: [
      { path: 'dashboard', loadComponent: () => import('./merchant/dashboard/dashboard.component').then(m => m.MerchantDashboardComponent), canActivate: [MerchantAuthGuard] },
      {
        path: 'add-product',
        loadComponent: () => import('./merchant/add-product/add-product.component').then(m => m.AddProductComponent),
        canActivate: [MerchantAuthGuard],
        data: {
          requiresApproval: true,
          title: 'إضافة منتج',
          description: 'صفحة إضافة منتج جديد - متاحة للتجار المعتمدين فقط'
        }
      },
      {
        path: 'edit-product/:id',
        loadComponent: () => import('./merchant/edit-product/edit-product.component').then(m => m.EditProductComponent),
        canActivate: [MerchantAuthGuard],
        data: {
          requiresApproval: true,
          title: 'تعديل منتج',
          description: 'صفحة تعديل المنتجات - متاحة للتجار المعتمدين فقط'
        }
      },
    ]
  },
  // ✅ SSR-compatible: static import + resolver يجيب البيانات قبل الـ render
  { path: 'Home', component: HomePageComponent },
  { path: 'book/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'book/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'product/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'product/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'others/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'others/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'electronics/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'electronics/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'clothing/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'clothing/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'cosmetics/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'cosmetics/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'shoes/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'shoes/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'furniture/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'furniture/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'games/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'games/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'fabrics/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'fabrics/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'office-supplies/:id', component: BookDetailsComponent, resolve: { book: BookResolver } },
  { path: 'office-supplies/:id/:name', component: BookDetailsComponent, resolve: { book: BookResolver } },

  { path: 'exchange', loadComponent: () => import('./features/reader-community/reader-community.component').then(m => m.ReaderCommunityComponent) },
  { path: 'auctions', loadComponent: () => import('./features/reader-community/reader-community.component').then(m => m.ReaderCommunityComponent) },
  { path: 'bundles', redirectTo: '/promotions', pathMatch: 'full' },
  { path: 'books', loadComponent: () => import('./book-list/books/books.component').then(m => m.BooksComponent) },
  { path: 'Business-Marketing-Finance', redirectTo: '/category/أعمال وتسويق ومالية', pathMatch: 'full' },
  { path: 'Education-children', redirectTo: '/category/تربية وأطفال', pathMatch: 'full' },
  { path: 'Arts-crafts', redirectTo: '/category/فنون وحرف', pathMatch: 'full' },
  { path: 'HealthMedicineScience', redirectTo: '/category/صحة وطب وعلوم', pathMatch: 'full' },
  { path: 'Islamic', redirectTo: '/category/كتب دينية', pathMatch: 'full' },
  { path: 'Novels-stories', redirectTo: '/category/روايات وقصص', pathMatch: 'full' },
  { path: 'Self-development-psychology', redirectTo: '/category/تطوير الذات وعلم النفس', pathMatch: 'full' },
  { path: 'History-Biographies', redirectTo: '/category/تاريخ وسير ذاتية', pathMatch: 'full' },
  { path: 'Dictionaries-References', redirectTo: '/category/قواميس ومراجع', pathMatch: 'full' },
  { path: 'office-supplies', redirectTo: '/category/أدوات مكتبية', pathMatch: 'full' },
  { path: 'category/:name', loadComponent: () => import('./book-list/books/books.component').then(m => m.BooksComponent) },
  {
    path: 'ControlPanel',
    loadChildren: () => import('./admin/admin.module').then(m => m.AdminModule),
    canActivate: [AdminAuthGuard]
  },
  {
    path: '',
    loadComponent: () => import('./core/components/landing/landing.component').then(m => m.LandingComponent),
    pathMatch: 'full'
  },
  { path: 'research', loadComponent: () => import('./search-results/search-results.component').then(m => m.SearchResultsComponent) },
  { path: 'basket', loadComponent: () => import('./cart/cart.component').then(m => m.CartComponent) },
  { path: 'promotions', loadChildren: () => import('./features/promotions/promotions.module').then(m => m.PromotionsModule) },
  { path: 'bourse', loadComponent: () => import('./bourse/bourse.component').then(m => m.BourseComponent) },
  { path: 'favorites', loadComponent: () => import('./favorites/favorites.component').then(m => m.FavoritesComponent) },
  { path: 'login', component: LoginComponent },
  { path: 'register', component: RegisterComponent },
  { path: 'forgot-password', component: ForgotPasswordComponent },
  { path: 'account', redirectTo: '/profile', pathMatch: 'full' },
  { path: 'profile', loadComponent: () => import('./auth/user-profile/user-profile.component').then(m => m.UserProfileComponent) },
  { path: 'profile/:id', loadComponent: () => import('./auth/user-profile/user-profile.component').then(m => m.UserProfileComponent) },
  { path: 'reset-password', component: ResetPasswordComponent },
  { path: 'requests', loadComponent: () => import('./user-orders/user-orders.component').then(m => m.UserOrdersComponent) },
  { path: 'referrals', loadComponent: () => import('./referrals/referrals.component').then(m => m.ReferralsComponent) },
  { path: 'print', loadComponent: () => import('./print/print.component').then(m => m.PrintComponent) },
  { path: 'library/:bookId', loadComponent: () => import('./library/library.component').then(m => m.LibraryComponent) },
  { path: 'library', loadComponent: () => import('./library/library.component').then(m => m.LibraryComponent) },
  { path: 'reader/:ebookId', loadComponent: () => import('./epub-reader/epub-reader.component').then(m => m.EpubReaderComponent) },
  { path: 'subscription', loadComponent: () => import('./subscription/subscription.component').then(m => m.SubscriptionComponent) },
  { path: 'downloads', loadComponent: () => import('./downloads/downloads.component').then(m => m.DownloadsComponent) },
  { path: 'subscription/callback', loadComponent: () => import('./subscription/subscription-callback/subscription-callback.component').then(m => m.SubscriptionCallbackComponent) },
  { path: 'order/callback', loadComponent: () => import('./checkout-modal/order-callback/order-callback.component').then(m => m.OrderCallbackComponent) },
  { path: 'electronics', redirectTo: '/category/إلكترونيات', pathMatch: 'full' },
  { path: 'clothing', redirectTo: '/category/ملابس', pathMatch: 'full' },
  { path: 'cosmetics', redirectTo: '/category/التجميل والعناية الشخصية', pathMatch: 'full' },
  { path: 'shoes', redirectTo: '/category/أحذية', pathMatch: 'full' },
  { path: 'furniture', redirectTo: '/category/أثاث وديكور المنزل', pathMatch: 'full' },
  { path: 'games', redirectTo: '/category/هدية وألعاب', pathMatch: 'full' },
  { path: 'fabrics', redirectTo: '/category/أقمشة', pathMatch: 'full' },
  { path: 'others', redirectTo: '/category/أخرى', pathMatch: 'full' },
  { path: 'عن-الموقع', component: AboutComponent },
  { path: 'سياسة-الخصوصية', component: PrivacyPolicyComponent },
  { path: 'privacy-policy', component: PrivacyPolicyComponent },
  { path: 'الشروط-والاحكام', component: TermsConditionsComponent },
  { path: 'terms-and-conditions', component: TermsConditionsComponent },
  { path: 'achievements', loadComponent: () => import('./gamification/dashboard/dashboard.component').then(m => m.GamificationDashboardComponent) },
  { path: 'earn', loadComponent: () => import('./pages/how-to-earn/how-to-earn.component').then(m => m.HowToEarnComponent) },
  { path: 'partnership', loadComponent: () => import('./partnership/landing/landing.component').then(m => m.LandingComponent) },
  { path: 'partner-dashboard', loadComponent: () => import('./partnership/partner-dashboard/partner-dashboard.component').then(m => m.PartnerDashboardComponent) },
  { path: 'marketer-hub', loadComponent: () => import('./marketer-hub/marketer-hub.component').then(m => m.MarketerHubComponent), canActivate: [MarketerAuthGuard] },
  { path: 'recommendations', loadComponent: () => import('./recommendations/recommendations.component').then(m => m.RecommendationsComponent) },
  { path: 'amazon-integration', loadComponent: () => import('./pages/amazon-seller-services/amazon-seller-services.component').then(m => m.AmazonSellerServicesComponent) },
  {
    path: 'community',
    children: [
      { path: '', loadComponent: () => import('./features/community/community.component').then(m => m.CommunityComponent) },
      { path: 'halaqa/:id', loadComponent: () => import('./features/community/halaqa-details/halaqa-details.component').then(m => m.HalaqaDetailsComponent) },
      { path: ':id', loadComponent: () => import('./features/community/halaqa-details/halaqa-details.component').then(m => m.HalaqaDetailsComponent) }
    ]
  },
  { path: 'reader-community', loadComponent: () => import('./features/reader-community/reader-community.component').then(m => m.ReaderCommunityComponent) },
  { path: ':username', component: MerchantProfileComponent },
  { path: '**', component: NotFoundComponent }
];

@NgModule({
  imports: [RouterModule.forRoot(routes, {
    initialNavigation: 'enabledBlocking', // ✅ مطلوب لـ SSR - بيخلي Angular Universal ينتظر الـ routing قبل ما يرسل الـ HTML
    scrollPositionRestoration: 'enabled'
  })],
  exports: [RouterModule]
})
export class AppRoutingModule { }