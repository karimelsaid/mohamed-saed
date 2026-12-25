import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { environment } from '../../../environments/environment';

interface HomeContent {
  enabled: boolean;
  founderName: string;
  founderBio: string;
  founderImage: string;
  headlinePre: string;
  subHeadline: string;
  tagline: string;
  useLiveStats: boolean;
  statsOverride: {
    orders: number;
    products: number;
    customers: number;
    rating: number;
    since: number;
  };
}

@Component({
  selector: 'app-home-content-manager',
  standalone: true,
  imports: [CommonModule, FormsModule, FontAwesomeModule],
  templateUrl: './home-content-manager.component.html',
  styleUrls: ['./home-content-manager.component.css']
})
export class HomeContentManagerComponent implements OnInit {
  apiBaseUrl = environment.apiBaseUrl;

  content: HomeContent = {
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

  loading = true;
  saving = false;
  uploadingImage = false;
  message = '';
  messageType: 'success' | 'error' = 'success';
  selectedImage: File | null = null;
  imagePreview: string | null = null;

  constructor(private http: HttpClient) {}

  ngOnInit(): void {
    this.loadContent();
  }

  private hostUrl(path: string): string {
    if (!path) return '';
    if (path.startsWith('http')) return path;
    const host = this.apiBaseUrl.replace('/api', '');
    return host.includes('localhost') ? 'https://karamawy.com' + path : host + path;
  }

  get founderImageUrl(): string {
    if (this.imagePreview) return this.imagePreview;
    if (this.content.founderImage) return this.hostUrl(this.content.founderImage);
    return '/karim_mohamed.png';
  }

  loadContent(): void {
    this.loading = true;
    this.http.get<{ success: boolean; homeContent: HomeContent }>(`${this.apiBaseUrl}/admin/settings/home-content`).subscribe({
      next: (res) => {
        if (res.success && res.homeContent) {
          this.content = { ...this.content, ...res.homeContent, statsOverride: { ...this.content.statsOverride, ...(res.homeContent.statsOverride || {}) } };
        }
        this.loading = false;
      },
      error: (err) => {
        console.error('Error loading home content:', err);
        this.showMessage('فشل تحميل الإعدادات', 'error');
        this.loading = false;
      }
    });
  }

  onImageSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files[0]) {
      this.selectedImage = input.files[0];
      const reader = new FileReader();
      reader.onload = () => { this.imagePreview = reader.result as string; };
      reader.readAsDataURL(this.selectedImage);
    }
  }

  uploadImage(): void {
    if (!this.selectedImage) return;
    this.uploadingImage = true;
    const formData = new FormData();
    formData.append('image', this.selectedImage);
    this.http.post<{ success: boolean; imageUrl?: string; message?: string }>(
      `${this.apiBaseUrl}/admin/settings/home-content/image`, formData
    ).subscribe({
      next: (res) => {
        this.uploadingImage = false;
        if (res.success && res.imageUrl) {
          this.content.founderImage = res.imageUrl;
          this.imagePreview = null;
          this.selectedImage = null;
          this.showMessage('تم رفع الصورة بنجاح', 'success');
        } else {
          this.showMessage(res.message || 'فشل رفع الصورة', 'error');
        }
      },
      error: (err) => {
        this.uploadingImage = false;
        this.showMessage(err.error?.message || 'فشل رفع الصورة', 'error');
      }
    });
  }

  save(): void {
    this.saving = true;
    this.http.put<{ message?: string }>(`${this.apiBaseUrl}/admin/settings`, { homeContent: this.content }).subscribe({
      next: () => {
        this.saving = false;
        this.showMessage('تم حفظ إعدادات محتوى الرئيسية بنجاح', 'success');
      },
      error: (err) => {
        this.saving = false;
        this.showMessage(err.error?.message || 'فشل حفظ الإعدادات', 'error');
      }
    });
  }

  resetToDefaults(): void {
    this.content = {
      enabled: true,
      founderName: 'كريم محمد السعيد',
      founderBio: '',
      founderImage: '',
      headlinePre: 'تـم تنفيـذ أكثر من',
      subHeadline: 'طلبًا بنجاح',
      tagline: 'نفخر بثقـة آلاف العملاء في',
      useLiveStats: true,
      statsOverride: { orders: 0, products: 0, customers: 0, rating: 0, since: 0 }
    };
    this.imagePreview = null;
    this.selectedImage = null;
  }

  private showMessage(text: string, type: 'success' | 'error'): void {
    this.message = text;
    this.messageType = type;
    setTimeout(() => { this.message = ''; }, 4000);
  }
}
