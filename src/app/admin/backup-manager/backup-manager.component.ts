import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { environment } from '../../../environments/environment';

interface BackupEntry {
  file: string;
  sizeBytes: number;
  createdAt: string;
  collectionCount: number;
  totalDocs: number;
  driveUploaded: boolean;
  driveLink: string | null;
  driveError?: string;
}

@Component({
  selector: 'app-backup-manager',
  standalone: true,
  imports: [CommonModule, FormsModule, FontAwesomeModule],
  templateUrl: './backup-manager.component.html',
  styleUrls: ['./backup-manager.component.css']
})
export class BackupManagerComponent implements OnInit {
  apiBaseUrl = environment.apiBaseUrl;

  backups: BackupEntry[] = [];
  loading = true;
  running = false;
  message = '';
  messageType: 'success' | 'error' = 'success';

  constructor(private http: HttpClient) {}

  ngOnInit(): void {
    this.loadBackups();
  }

  formatSize(bytes: number): string {
    if (!bytes) return '-';
    if (bytes > 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
    if (bytes > 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
    if (bytes > 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return bytes + ' B';
  }

  formatDate(iso: string): string {
    try {
      return new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return iso;
    }
  }

  loadBackups(): void {
    this.loading = true;
    this.http.get<{ success: boolean; backups: BackupEntry[] }>(`${this.apiBaseUrl}/admin/backup/list`).subscribe({
      next: (res) => {
        this.backups = res.backups || [];
        this.loading = false;
      },
      error: () => {
        this.showMessage('فشل تحميل قائمة النسخ الاحتياطية', 'error');
        this.loading = false;
      }
    });
  }

  runBackup(): void {
    this.running = true;
    this.showMessage('جاري إنشاء النسخة الاحتياطية... قد يستغرق', 'success');
    this.http.post<{ success: boolean; backup?: BackupEntry; message?: string }>(
      `${this.apiBaseUrl}/admin/backup/run`, {}
    ).subscribe({
      next: (res) => {
        this.running = false;
        if (res.success) {
          this.showMessage(
            res.backup?.driveUploaded
              ? `تم إنشاء النسخة ورفعها على Google Drive بنجاح (${this.formatSize(res.backup.sizeBytes)})`
              : `تم إنشاء النسخة محلياً لكن فشل الرفع على Drive${res.backup?.driveError ? ': ' + res.backup.driveError : ''}`,
            res.backup?.driveUploaded ? 'success' : 'error'
          );
          this.loadBackups();
        } else {
          this.showMessage(res.message || 'فشل إنشاء النسخة', 'error');
        }
      },
      error: (err) => {
        this.running = false;
        this.showMessage(err.error?.message || 'فشل إنشاء النسخة الاحتياطية', 'error');
      }
    });
  }

  downloadBackup(file: string): void {
    // admin.auth accepts ?token= query param; gather token with same fallbacks as AdminAuthInterceptor
    let token = '';
    try {
      const user = JSON.parse(localStorage.getItem('user') || 'null');
      token = user?.token || user?.accessToken || '';
    } catch {}
    if (!token) {
      token = localStorage.getItem('token') || localStorage.getItem('auth_token') || localStorage.getItem('merchant_token') || '';
    }
    const url = `${this.apiBaseUrl}/admin/backup/download/${encodeURIComponent(file)}?token=${encodeURIComponent(token)}`;
    window.open(url, '_blank');
  }

  private showMessage(text: string, type: 'success' | 'error'): void {
    this.message = text;
    this.messageType = type;
  }
}
