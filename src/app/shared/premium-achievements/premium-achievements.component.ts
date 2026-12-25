import { Component, OnInit, OnDestroy, ChangeDetectorRef, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faCheckCircle, faStar, faBox, faBookOpen, faUsers, faCalendar, faShieldAlt } from '@fortawesome/free-solid-svg-icons';
import { StatisticsService, Statistics } from '../../services/statistics.service';
import { AnimatedCounterComponent } from '../animated-counter/animated-counter.component';
import { YoutubeCounterComponent } from '../youtube-counter/youtube-counter.component';
import { environment } from '../../../environments/environment';
import { take } from 'rxjs/operators';

@Component({
  selector: 'app-premium-achievements',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    FontAwesomeModule,
    AnimatedCounterComponent,
    YoutubeCounterComponent
  ],
  templateUrl: './premium-achievements.component.html',
  styleUrls: ['./premium-achievements.component.scss']
})
export class PremiumAchievementsComponent implements OnInit, OnDestroy {
  faCheckCircle = faCheckCircle;
  faStar = faStar;
  faBox = faBox;
  faBookOpen = faBookOpen;
  faUsers = faUsers;
  faCalendar = faCalendar;
  faShieldAlt = faShieldAlt;

  statistics: Statistics | null = null;
  loading: boolean = true;
  error: string | null = null;

  // Admin-managed home content config
  visible: boolean = true;
  content: any = {
    enabled: true,
    founderName: '',
    founderBio: '',
    founderImage: '',
    headlinePre: '',
    subHeadline: '',
    tagline: '',
    useLiveStats: true,
    statsOverride: { orders: 0, products: 0, customers: 0, rating: 0, since: 0 }
  };

  /** Responsive height for each digit slot in the YouTube-style hero counter */
  heroSlotHeight: number = this.calcSlotHeight();

  @HostListener('window:resize')
  onResize(): void {
    this.heroSlotHeight = this.calcSlotHeight();
    this.cdr.markForCheck();
  }

  private calcSlotHeight(): number {
    if (typeof window === 'undefined') return 80;
    const w = window.innerWidth;
    if (w >= 1280) return 100;
    if (w >= 1024) return 88;
    if (w >= 768)  return 72;
    if (w >= 480)  return 60;
    return 48;
  }

  // Founder data
  founder = {
    name: 'كريم محمد السعيد',
    description: 'مؤسس ومطور karamawy أسعي جاهدا لتلبية احتياجات القارئ وطالب العلم من الكتب عسي ان يجازيني الله خيرا',
    image: '/karim_mohamed.png'
  };

  constructor(
    private statisticsService: StatisticsService,
    private cdr: ChangeDetectorRef,
    private http: HttpClient
  ) {}

  ngOnInit() {
    this.loadHomeContent();
    this.loadStatistics();
  }

  private resolveAssetUrl(path: string): string {
    if (!path) return path;
    if (path.startsWith('http')) return path;
    const host = (environment.apiBaseUrl || '').replace('/api', '');
    const base = (!host || host.includes('localhost') || host.includes('127.0.0.1'))
      ? 'https://karamawy.com'
      : host;
    return base + path;
  }

  private loadHomeContent() {
    const apiBase = environment.apiBaseUrl || 'https://karamawy.com/api';
    this.http.get<{ success: boolean; homeContent: any }>(`${apiBase}/admin/settings/home-content`)
      .pipe(take(1))
      .subscribe({
        next: (res) => {
          const hc = res?.homeContent;
          if (!hc) return;
          this.content = { ...this.content, ...hc, statsOverride: { ...this.content.statsOverride, ...(hc.statsOverride || {}) } };
          this.visible = hc.enabled !== false;

          if (hc.founderName) this.founder.name = hc.founderName;
          if (hc.founderBio) this.founder.description = hc.founderBio;
          if (hc.founderImage) this.founder.image = this.resolveAssetUrl(hc.founderImage);

          this.applyStatsOverride();
          this.cdr.markForCheck();
        },
        error: (err) => console.warn('Home content config unavailable, using defaults:', err?.status || err?.message)
      });
  }

  private loadStatistics() {
    this.statisticsService.getStatistics()
      .pipe(take(1))
      .subscribe({
        next: (data) => {
          this.statistics = data;
          this.applyStatsOverride();
          this.loading = false;
          this.cdr.markForCheck();
        },
        error: (err) => {
          console.error('Failed to load statistics:', err);
          // Use fallback data if API fails
          this.statistics = {
            orders: 4827,
            products: 12000,
            customers: 3500,
            rating: 4.9,
            since: 2025
          };
          this.applyStatsOverride();
          this.loading = false;
          this.cdr.markForCheck();
        }
      });
  }

  private applyStatsOverride() {
    if (this.content?.useLiveStats !== false || !this.content?.statsOverride) return;
    const s = this.content.statsOverride;
    this.statistics = {
      orders: s.orders || this.statistics?.orders || 0,
      products: s.products || this.statistics?.products || 0,
      customers: s.customers || this.statistics?.customers || 0,
      rating: s.rating || this.statistics?.rating || 0,
      since: s.since || this.statistics?.since || 0
    };
  }

  ngOnDestroy() {
    // Cleanup if needed
  }
}
