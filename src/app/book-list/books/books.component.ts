import { Component, ViewChild, OnInit, OnDestroy, Inject, PLATFORM_ID, ChangeDetectorRef } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { ActivatedRoute, Router } from '@angular/router';
import { DataService } from '../../services/data.service';
import { Book } from '../../book';
import { faHeart, faCartPlus, faShareAlt, faStar, faCoins } from '@fortawesome/free-solid-svg-icons';
import { faStar as faStarRegular } from '@fortawesome/free-regular-svg-icons';
import { AuthService } from '../../auth/auth.service';
import { AccountModalComponent } from '../../auth/account-modal/account-modal.component';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { GamificationService } from '../../services/gamification.service';
import { SeoService } from '../../services/seo.service';
import { forkJoin } from 'rxjs';
import { take } from 'rxjs/operators';
import { Meta } from '@angular/platform-browser';
import { AnalyticsTrackingService } from '../../services/analytics-tracking.service';
import { ProductCardComponent } from '../../shared/components/product-card/product-card.component';

@Component({
    selector: 'app-books',
    templateUrl: './books.component.html',
    styleUrls: ['./books.component.css'],
    standalone: true,
    imports: [CommonModule, RouterModule, FormsModule, FontAwesomeModule, AccountModalComponent, ProductCardComponent]
})
export class BooksComponent implements OnInit, OnDestroy {
    uploadsBaseUrl = environment.uploadsBaseUrl;
    @ViewChild(AccountModalComponent, { static: false }) accountModal?: AccountModalComponent;

    faHeart = faHeart;
    faCartPlus = faCartPlus;
    faStar = faStar;
    faStarRegular = faStarRegular;
    faShareAlt = faShareAlt;
    faCoins = faCoins;

    books: Book[] = [];
    paginatedBooks: Book[] = [];
    currentPage = 1;
    booksPerPage = 12;
    totalPages = 1;
    totalCount = 0;
    showLoginPrompt = false;
    private randomSeed: number = Math.floor(Date.now() / (10 * 60 * 1000));
    private priceFilterTouched = false;

    ratings: { [bookId: string]: any } = {};
    private countdownInterval: any;
    showCopySuccess: boolean = false;
    copiedBookId: string | null = null;
    isLoading: boolean = true;

    // Analytics tracking
    private trackedProducts = new Set<string>();
    private intersectionObserver: IntersectionObserver | null = null;

    // Filters
    selectedCategory: string = 'الكل';
    maxPrice: number = 2000;
    minPrice: number = 0;
    siteMaxPrice: number = 5000;
    sortOrder: string = 'random'; // Default to random

    // Categories to filter by (fallback if dynamic categories fail to load)
    bookCategories: string[] = [
        'كتب', 'روايات وقصص', 'تطوير الذات وعلم النفس', 'كتب دينية',
        'قواميس ومراجع', 'صحة وطب وعلوم', 'أعمال وتسويق ومالية',
        'فنون وحرف', 'تاريخ وسير ذاتية', 'تربية وأطفال', 'أدوات مكتبية',
        'إلكترونيات', 'ملابس', 'التجميل والعناية الشخصية', 'أحذية',
        'أثاث وديكور المنزل', 'هدية وألعاب', 'أقمشة', 'أخرى'
    ];

    allBooks: Book[] = []; // Store all fetched books

    constructor(
        private dataService: DataService,
        private route: ActivatedRoute,
        private router: Router,
        private authService: AuthService,
        private http: HttpClient,
        public gamificationService: GamificationService,
        private seoService: SeoService,
        private meta: Meta,
        private analyticsTrackingService: AnalyticsTrackingService,
        @Inject(PLATFORM_ID) private platformId: Object,
        private cdr: ChangeDetectorRef
    ) { }

    ngOnInit(): void {
        this.isLoading = true;

        // SSR CRITICAL: forkJoin on route.params + route.queryParams on the server
        // never completes because ActivatedRoute hot observables don't emit on SSR,
        // which blocks Zone.js stabilization and causes 30s timeout / 504 errors.
        // Solution: read snapshot synchronously on SSR (instant, no async needed),
        // and use the full async forkJoin only in the browser.
        if (!isPlatformBrowser(this.platformId)) {
            const params = this.route.snapshot.params;
            const queryParams = this.route.snapshot.queryParams;
            if (params['name']) this.selectedCategory = params['name'];
            else if (queryParams['category']) this.selectedCategory = queryParams['category'];
            this.currentPage = parseInt(queryParams['page'] || '1', 10);
            if (queryParams['maxPrice']) this.maxPrice = parseInt(queryParams['maxPrice'], 10);
            if (queryParams['sort']) this.sortOrder = queryParams['sort'] || 'random';
            this.loadBooks(); // will bail out immediately via isPlatformBrowser guard inside
            return;
        }

        // Browser: use forkJoin for reactivity
        forkJoin({
            params: this.route.params.pipe(take(1)),
            queryParams: this.route.queryParams.pipe(take(1))
        }).subscribe(({ params, queryParams }: { params: any, queryParams: any }) => {
            if (params['name']) {
                this.selectedCategory = params['name'];
            } else if (queryParams['category']) {
                this.selectedCategory = queryParams['category'];
            }

            this.currentPage = parseInt(queryParams['page'] || '1', 10);
            if (queryParams['maxPrice']) this.maxPrice = parseInt(queryParams['maxPrice'], 10);
            if (queryParams['sort']) this.sortOrder = params['sort'] || queryParams['sort'] || 'random';
            
            this.loadBooks();
        });

        // Also subscribe to changes for subsequent navigations (avoid duplicate initial fetch)
        this.route.params.subscribe(params => {
            if (params['name'] && params['name'] !== this.selectedCategory) {
                this.selectedCategory = params['name'];
                this.currentPage = 1;
                this.fetchCatalogPage();
            }
        });

        if (isPlatformBrowser(this.platformId)) {
            this.loadDynamicCategories();
        }
    }

    loadDynamicCategories(): void {
        this.dataService.getAdminCategories().subscribe({
            next: (res: any) => {
                if (res && res.success) {
                    const activeCategories = res.categories.filter((c: any) => c.isActive !== false);
                    if (activeCategories.length > 0) {
                        this.bookCategories = activeCategories.map((c: any) => c.name);
                        this.cdr.markForCheck();
                    }
                }
            },
            error: (err) => {
                console.error('Error loading dynamic categories:', err);
            }
        });
    }

    loadBooks(): void {
        // SSR optimization: set SEO tags immediately and skip fetching on server
        if (!isPlatformBrowser(this.platformId)) {
            this.updateSeoForCategory();
            this.isLoading = false;
            return;
        }

        this.fetchCatalogPage();
    }

    private fetchCatalogPage(): void {
        if (!isPlatformBrowser(this.platformId)) {
            return;
        }

        this.isLoading = true;
        const sortByMap: { [key: string]: string } = {
            'random': 'random',
            'price_asc': 'priceAsc',
            'price_desc': 'priceDesc',
            'priceAsc': 'priceAsc',
            'priceDesc': 'priceDesc',
            'newest': 'newest'
        };

        const params: any = {
            q: '',
            page: this.currentPage,
            limit: this.booksPerPage,
            category: this.selectedCategory === 'الكل' ? '' : this.selectedCategory,
            sortBy: sortByMap[this.sortOrder] || 'random',
            seed: this.randomSeed
        };

        if (this.priceFilterTouched && this.maxPrice < this.siteMaxPrice) {
            params.maxPrice = this.maxPrice;
        }
        if (this.minPrice > 0) {
            params.minPrice = this.minPrice;
        }

        this.dataService.search(params).subscribe({
            next: (res: any) => {
                if (res && res.success) {
                    const items = (res.items || []).map((b: any) => ({
                        ...b,
                        products_id: b.products_id || b.product_id || b._id
                    }));

                    if (res.siteMaxPrice && res.siteMaxPrice > 0) {
                        const prevMax = this.siteMaxPrice;
                        this.siteMaxPrice = Math.ceil(res.siteMaxPrice / 10) * 10;
                        if (!this.priceFilterTouched || this.maxPrice === prevMax || this.maxPrice > this.siteMaxPrice) {
                            this.maxPrice = this.siteMaxPrice;
                        }
                    }

                    const now = new Date().getTime();
                    this.books = items.map((book: Book) => {
                        if (book.promotionEndDate) {
                            const promoEnd = new Date(book.promotionEndDate).getTime();
                            book.rival = book.rival || promoEnd > now;
                        } else if (book.rival === undefined) {
                            book.rival = false;
                        }
                        book.product_discount_percent = Number(book.product_discount_percent) || 0;
                        return book;
                    });

                    this.paginatedBooks = this.books;
                    this.totalCount = res.totalCount || 0;
                    this.totalPages = res.totalPages || 1;
                    this.currentPage = res.page || 1;

                    this.updateSeoForCategory();
                    this.startCountdown();
                    this.fetchRatingsForBooks();
                    this.isLoading = false;
                    this.cdr.markForCheck();
                    this.setupIntersectionObserver();
                } else {
                    this.books = [];
                    this.paginatedBooks = [];
                    this.totalCount = 0;
                    this.totalPages = 1;
                    this.isLoading = false;
                    this.cdr.markForCheck();
                }
            },
            error: (err) => {
                console.error('Error loading catalog page:', err);
                this.books = [];
                this.paginatedBooks = [];
                this.totalCount = 0;
                this.totalPages = 1;
                this.isLoading = false;
                this.cdr.markForCheck();
            }
        });
    }

    /**
     * Sets category-specific SEO meta tags and handles pagination noindex.
     * Called after books load so we know the category and page number.
     */
    private updateSeoForCategory(): void {
        const category = this.selectedCategory;
        const page = this.currentPage;
        const isAllBooks = category === 'الكل';

        // Canonical always points to page 1 (no ?page= param)
        const canonicalUrl = isAllBooks
            ? 'https://karamawy.com/books'
            : `https://karamawy.com/category/${encodeURIComponent(category)}`;

        // For paginated pages beyond page 1: noindex, follow to save Crawl Budget
        if (page > 1) {
            this.meta.updateTag({ name: 'robots', content: 'noindex, follow' });
        } else {
            this.meta.updateTag({ name: 'robots', content: 'index, follow' });
        }

        // Category-specific descriptions
        const categoryDescriptions: { [key: string]: string } = {
            'روايات وقصص':             'تصفح أفضل الروايات والقصص العربية والمترجمة. اشتر كتابك المفضل بأسعار مميزة مع توصيل لجميع المحافظات.',
            'تطوير الذات وعلم النفس':  'اكتشف كتب تطوير الذات وعلم النفس. مجموعة متنوعة من أفضل الكتب العربية والمترجمة في التنمية البشرية.',
            'كتب دينية':               'كتب دينية إسلامية متنوعة: تفسير، فقه، سيرة، حديث، وعلوم القرآن. اطلب الآن مع توصيل سريع.',
            'أعمال وتسويق ومالية':    'كتب الأعمال والتسويق والمالية الشخصية. طوّر مسيرتك المهنية واقرأ من أفضل المراجع العربية والعالمية.',
            'تاريخ وسير ذاتية':       'كتب التاريخ والسير الذاتية: اكتشف قصص العظماء وحوادث التاريخ بأقلام أفضل المؤلفين العرب والأجانب.',
            'تربية وأطفال':           'كتب الأطفال وتربية الأبناء: قصص تعليمية وترفيهية ومراجع في التربية الحديثة. مناسبة لجميع الأعمار.',
            'صحة وطب وعلوم':         'كتب الصحة والطب والعلوم. ثقّف نفسك بأحدث المعرفة الطبية والعلمية بأسعار مناسبة.',
            'فنون وحرف':              'كتب الفنون والحرف اليدوية. تعلّم مهارات جديدة واستكشف عالم الإبداع مع مجموعتنا المتميزة.',
            'قواميس ومراجع':          'قواميس ومعاجم ومراجع علمية وأدبية. مجموعة شاملة من المراجع العربية والثنائية اللغة.',
            'أدوات مكتبية':           'أدوات مكتبية وقرطاسية عالية الجودة للدراسة والعمل بأسعار مناسبة مع توصيل لجميع المحافظات.',
            'إلكترونيات':             'تصفح أحدث الإلكترونيات والإكسسوارات بأسعار منافسة مع توصيل سريع لجميع المحافظات.',
            'ملابس':                  'تشكيلة متنوعة من الملابس العصرية للرجال والنساء والأطفال بأفضل الأسعار.',
            'التجميل والعناية الشخصية': 'منتجات التجميل والعناية الشخصية الأصلية بأسعار مميزة وتوصيل سريع.',
            'أحذية':                  'أحذية مريحة وعصرية لمختلف الأذواق والمقاسات بأسعار منافسة.',
            'أثاث وديكور المنزل':     'أثاث وديكور المنزل لإضفاء لمسة جمالية وعملية على مساحتك.',
            'هدية وألعاب':            'هدايا وألعاب مميزة ومناسبة لجميع الأعمار والمناسبات.',
            'أقمشة':                  'أقمشة ومفروشات متنوعة بجودة عالية وأسعار مناسبة.',
            'أخرى':                   'منتجات متنوعة مختارة بعناية من مختلف المتاجر والتجار على كرماوي.',
        };

        const categoryKeywords: { [key: string]: string } = {
            'روايات وقصص':             'روايات عربية, روايات مترجمة, قصص قصيرة, شراء روايات أونلاين, karamawy',
            'تطوير الذات وعلم النفس':  'كتب تطوير ذات, تنمية بشرية, علم النفس, كتب نفسية, karamawy',
            'كتب دينية':               'كتب إسلامية, كتب دينية, تفسير قرآن, سيرة نبوية, كتب فقه, karamawy',
            'أعمال وتسويق ومالية':    'كتب أعمال, تسويق, مالية شخصية, ريادة أعمال, karamawy',
            'تاريخ وسير ذاتية':       'كتب تاريخ, سير ذاتية, تراجم, حضارة إسلامية, karamawy',
            'تربية وأطفال':           'قصص أطفال, كتب تربية, تعليم الأطفال, كتب للأطفال, karamawy',
            'صحة وطب وعلوم':         'كتب طبية, صحة وتغذية, كتب علوم, طب بشري, karamawy',
            'فنون وحرف':              'كتب فنون, حرف يدوية, رسم, تصوير فوتوغرافي, karamawy',
            'قواميس ومراجع':          'قواميس عربية, معاجم, قاموس عربي إنجليزي, مراجع علمية, karamawy',
            'أدوات مكتبية':           'أدوات مكتبية, قرطاسية, مستلزمات دراسة, karamawy',
            'إلكترونيات':             'إلكترونيات, إكسسوارات, أجهزة ذكية, تسوق أونلاين, karamawy',
            'ملابس':                  'ملابس, أزياء, تسوق ملابس أونلاين, karamawy',
            'التجميل والعناية الشخصية': 'تجميل, عناية شخصية, مستحضرات تجميل, karamawy',
            'أحذية':                  'أحذية, شراء أحذية أونلاين, karamawy',
            'أثاث وديكور المنزل':     'أثاث, ديكور منزل, مستلزمات منزلية, karamawy',
            'هدية وألعاب':            'هدايا, ألعاب, ألعاب أطفال, karamawy',
            'أقمشة':                  'أقمشة, منسوجات, مفروشات, karamawy',
            'أخرى':                   'منتجات متنوعة, تسوق أونلاين, كرماوي, karamawy',
        };

        const title = isAllBooks
            ? 'كل المنتجات | karamawy'
            : `${category} | karamawy`;

        const description = isAllBooks
            ? 'تصفح مجموعة karamawy الكاملة من الكتب، الإلكترونيات، الملابس، الأدوات المكتبية والمنتجات المتنوعة بأسعار مميزة وتوصيل لجميع المحافظات.'
            : (categoryDescriptions[category] || `تصفح أفضل ${category} في karamawy. مجموعة متنوعة من المنتجات بأسعار مميزة مع توصيل لجميع المحافظات.`);

        const keywords = isAllBooks
            ? 'karamawy, كرماوي, تسوق أونلاين, منتجات متنوعة, كتب, إلكترونيات, ملابس, متجر إلكتروني'
            : (categoryKeywords[category] || `${category}, karamawy, كرماوي, تسوق أونلاين`);

        this.seoService.updateMetaTags({
            title: isAllBooks ? 'كل المنتجات' : category,
            description,
            keywords,
            url: canonicalUrl,
            type: 'website'
        });
    }

    applyFiltersAndSort(): void {
        this.fetchCatalogPage();
    }

    shuffleArray(array: any[]): any[] {
        const newArr = [...array];
        for (let i = newArr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [newArr[i], newArr[j]] = [newArr[j], newArr[i]];
        }
        return newArr;
    }

    trackByBook(index: number, item: any): string {
        return item.products_id || item._id || index.toString();
    }

    onFilterChange(): void {
        this.priceFilterTouched = this.maxPrice < this.siteMaxPrice;
        this.currentPage = 1;
        this.updateURL();
        this.fetchCatalogPage();
    }

    updatePage(): void {
        this.paginatedBooks = this.books;
    }

    onPageClick(page: number | string): void {
        if (typeof page === 'number' && page !== this.currentPage) {
            this.currentPage = page;
            this.scrollToTop();
            this.updateURL();
            this.fetchCatalogPage();
        }
    }

    changePage(direction: string): void {
        let changed = false;
        if (direction === 'previous' && this.currentPage > 1) {
            this.currentPage--;
            changed = true;
        } else if (direction === 'next' && this.currentPage < this.totalPages) {
            this.currentPage++;
            changed = true;
        }
        if (changed) {
            this.scrollToTop();
            this.updateURL();
            this.fetchCatalogPage();
        }
    }

    updateURL(): void {
        const queryParams: any = {};
        if (this.currentPage > 1) {
            queryParams.page = this.currentPage;
        }
        this.router.navigate([], {
            relativeTo: this.route,
            queryParams: queryParams,
            queryParamsHandling: 'merge'
        });
    }

    scrollToTop(): void {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    getProductRouteSegment(category?: string): string {
        const map: { [key: string]: string } = {
            'أدوات مكتبية': 'office-supplies',
            'إلكترونيات': 'electronics',
            'الكترونيات': 'electronics',
            'ملابس': 'clothing',
            'التجميل والعناية الشخصية': 'cosmetics',
            'تجميل': 'cosmetics',
            'أحذية': 'shoes',
            'احذية': 'shoes',
            'أثاث وديكور المنزل': 'furniture',
            'أثاث': 'furniture',
            'اثاث': 'furniture',
            'هدية وألعاب': 'games',
            'ألعاب': 'games',
            'العاب': 'games',
            'أقمشة': 'fabrics',
            'اقمشة': 'fabrics',
            'أخرى': 'others',
            'اخرى': 'others',
            'غير مصنف': 'others'
        };
        if (category && map[category]) {
            return map[category];
        }
        return 'book';
    }

    getProductRoute(book: any): string[] {
        const slug = this.getBookSlug(book.product_name || '');
        const segment = this.getProductRouteSegment(book.product_category);
        return [`/${segment}`, book.products_id, slug];
    }

    trackProductClick(book: any): void {
        this.analyticsTrackingService.trackClick(book.products_id, 'books_page');
    }

    navigateToProduct(book: any): void {
        // Track click event
        this.analyticsTrackingService.trackClick(book.products_id, 'books_page');
        this.router.navigate(this.getProductRoute(book));
    }

    // Helper methods
    getBookSlug(bookName: string): string {
        return bookName.trim().replace(/\s+/g, '-');
    }

    getBookImageUrl(book: any): string {
        return this.dataService.getBookImageUrl(book);
    }

    // Auth & Cart methods
    isFavorite(bookId: string): boolean {
        return this.authService.isFavorite(bookId);
    }

    isInCart(bookId: string): boolean {
        return this.authService.isInCart(bookId);
    }

    addToFavorites(bookId: string): void {
        const userData = JSON.parse(localStorage.getItem('user') || '{}');
        if (userData.id) {
            if (this.isFavorite(bookId)) {
                this.authService.removeFromFavorites(userData.id, bookId).subscribe(() => this.authService.loadUserData(userData.id));
            } else {
                this.authService.addToFavorites(userData.id, bookId).subscribe(() => this.authService.loadUserData(userData.id));
            }
        } else {
            this.showLoginPrompt = true;
        }
    }

    addToCart(bookId: string): void {
        const userData = JSON.parse(localStorage.getItem('user') || '{}');
        if (userData.id) {
            if (this.isInCart(bookId)) {
                this.authService.removeFromCart(userData.id, bookId).subscribe(() => this.authService.loadUserData(userData.id));
            } else {
                this.authService.addToCart(userData.id, bookId).subscribe(() => this.authService.loadUserData(userData.id));
            }
        } else {
            this.showLoginPrompt = true;
        }
    }

    copyBookLink(book: Book): void {
        if (!book) return;
        const segment = this.getProductRouteSegment(book.product_category);
        const url = `${window.location.origin}/${segment}/${book.products_id}/${this.getBookSlug(book.product_name)}`;
        navigator.clipboard.writeText(url).then(() => {
            this.showCopySuccess = true;
            this.copiedBookId = book.products_id;
            setTimeout(() => {
                this.showCopySuccess = false;
                this.copiedBookId = null;
            }, 2000);
        });
    }

    closeLoginPrompt(): void {
        this.showLoginPrompt = false;
    }

    openAccountModal() {
        if (this.accountModal) {
            this.accountModal.openModal();
        }
    }

    // Ratings & Countdown
    fetchRatingsForBooks(): void {
        const bookIds = this.books
            .map(b => b.products_id)
            .filter(id => !!id);

        if (bookIds.length === 0) return;

        this.http.post<Record<string, { averageRating: number; ratingCount: number }>>(
            `${environment.apiBaseUrl}/users/bulk-average-ratings`,
            { bookIds }
        ).subscribe({
            next: (res) => {
                this.ratings = { ...this.ratings, ...res };
            },
            error: (err) => {
                console.error('Error fetching bulk ratings:', err);
            }
        });
    }

    getAverageRating(book: Book): number {
        return this.ratings[book.products_id] ? Math.round(this.ratings[book.products_id].averageRating) : 0;
    }

    getRatingCount(book: Book): number {
        return this.ratings[book.products_id] ? this.ratings[book.products_id].ratingCount : 0;
    }

    startCountdown() {
        if (this.countdownInterval) {
            clearInterval(this.countdownInterval);
        }
        if (this.books.length === 0) return;
        this.countdownInterval = setInterval(() => {
            const now = new Date().getTime();
            this.books.forEach(book => {
                if (!book.promotionEndDate) {
                    book.remainingTime = '';
                    return;
                }
                const promoEndDate = new Date(book.promotionEndDate).getTime();
                const distance = promoEndDate - now;
                if (distance < 0) {
                    book.remainingTime = '';
                } else {
                    const days = Math.floor(distance / (1000 * 60 * 60 * 24));
                    const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
                    const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
                    const seconds = Math.floor((distance % (1000 * 60)) / 1000);
                    book.remainingTime = `${days} أيام ${hours} ساعة ${minutes} دقيقه ${seconds} ثواني`;
                }
            });
        }, 1000);
    }

    ngOnDestroy(): void {
        if (this.countdownInterval) clearInterval(this.countdownInterval);
        if (this.intersectionObserver) this.intersectionObserver.disconnect();
    }

    // Analytics: Setup intersection observer for impression tracking
    private setupIntersectionObserver(): void {
        if (!isPlatformBrowser(this.platformId) || typeof IntersectionObserver === 'undefined') {
            return;
        }

        this.intersectionObserver = new IntersectionObserver(
            (entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        const productId = entry.target.getAttribute('data-product-id');
                        if (productId && !this.trackedProducts.has(productId)) {
                            this.trackedProducts.add(productId);
                            this.analyticsTrackingService.trackImpression(productId, 'books_page');
                            // Stop observing after tracking once
                            this.intersectionObserver?.unobserve(entry.target);
                        }
                    }
                });
            },
            {
                threshold: 0.5, // Track when 50% of the element is visible
                rootMargin: '0px'
            }
        );

        // Observe product cards after a short delay to ensure DOM is ready
        setTimeout(() => {
            const productCards = document.querySelectorAll('[data-product-id]');
            productCards.forEach(card => {
                this.intersectionObserver?.observe(card);
            });
        }, 500);
    }

    getDisplayedPages(): (number | string)[] {
        const totalPages = this.totalPages || 1;
        const currentPage = this.currentPage || 1;
        const maxPagesToShow = 5;

        if (totalPages <= maxPagesToShow) {
            return Array.from({ length: totalPages }, (_, i) => i + 1);
        }

        const pages: (number | string)[] = [1];
        const leftOffset = Math.floor(maxPagesToShow / 2);
        const rightOffset = maxPagesToShow - leftOffset - 1;

        let startPage = Math.max(2, currentPage - leftOffset);
        let endPage = Math.min(totalPages - 1, currentPage + rightOffset);

        if (startPage > 2) pages.push('...');
        for (let i = startPage; i <= endPage; i++) pages.push(i);
        if (endPage < totalPages - 1) pages.push('...');
        if (totalPages > 1) pages.push(totalPages);

        return pages;
    }

    isAffiliateProduct(product: Book): boolean {
        if (!product) return false;
        return product.productType === 'affiliate' || !!(product.amazonAsin && product.amazonAsin.trim());
    }

    openAmazonAffiliateLink(product: Book, event?: MouseEvent): void {
        if (event) {
            event.stopPropagation();
            event.preventDefault();
        }
        if (!product) return;
        const asin = (product.amazonAsin || '').trim();
        const sellerId = product.merchantId || '';
        const productId = product.products_id;

        const trackPayload = {
            productId: productId,
            amazonAsin: asin,
            sellerId: sellerId
        };

        const backendUrl = environment.apiBaseUrl || '/api';
        this.http.post(`${backendUrl}/affiliate/track-click`, trackPayload).subscribe({
            next: (res: any) => {
                const affiliateUrl = res?.affiliateUrl || `https://www.amazon.eg/dp/${asin}/?tag=knoozbook-21`;
                if (isPlatformBrowser(this.platformId)) {
                    window.open(affiliateUrl, '_blank', 'noopener,noreferrer,sponsored');
                }
            },
            error: (err) => {
                const fallbackUrl = `https://www.amazon.eg/dp/${asin}/?tag=knoozbook-21`;
                if (isPlatformBrowser(this.platformId)) {
                    window.open(fallbackUrl, '_blank', 'noopener,noreferrer,sponsored');
                }
            }
        });
    }
}