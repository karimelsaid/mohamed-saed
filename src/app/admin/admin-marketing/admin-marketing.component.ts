import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

interface AudienceMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  rawPhone: string;
  visitCount: number;
  lastVisitAt: string | null;
  ordersCount: number;
  totalSpent: number;
  segment: string;
  segmentLabel: string;
  isNewUser: boolean;
  source: string;
  selected?: boolean;
}

interface AudienceSummary {
  totalAudience: number;
  reachableWhatsApp: number;
  reachableEmail: number;
  newUsersCount: number;
  highIntentCount: number;
  vipCount: number;
  churnRiskCount: number;
  totalTrackedVisits: number;
}

interface WhatsAppStatus {
  status: 'disconnected' | 'connecting' | 'qr_ready' | 'connected';
  qrDataUrl: string | null;
  connectedUser: { id: string; phone: string; name: string } | null;
  lastError: string | null;
}

interface ReadyTemplate {
  id: string;
  segment: string;
  title: string;
  whatsapp: string;
  emailSubject: string;
  emailBody: string;
}

@Component({
  selector: 'app-admin-marketing',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-marketing.component.html'
})
export class AdminMarketingComponent implements OnInit, OnDestroy {
  private readonly baseUrl = `${environment.apiBaseUrl}/admin/marketing`;
  private readonly waApi = `${this.baseUrl}/whatsapp`;
  private readonly emailApi = `${this.baseUrl}/email`;

  private destroy$ = new Subject<void>();
  private waStatusPollTimer: any = null;
  private waCampaignPollTimer: any = null;
  private emailCampaignPollTimer: any = null;

  activeTab: 'whatsapp' | 'email' = 'whatsapp';

  // Audience Intelligence & Analytics
  summary: AudienceSummary = {
    totalAudience: 0,
    reachableWhatsApp: 0,
    reachableEmail: 0,
    newUsersCount: 0,
    highIntentCount: 0,
    vipCount: 0,
    churnRiskCount: 0,
    totalTrackedVisits: 0
  };
  audience: AudienceMember[] = [];
  loadingAudience = false;
  selectedSegment: 'all' | 'new_user' | 'high_intent' | 'vip' | 'churn_risk' | 'customer' = 'all';
  newUserDays = 14;
  minVisits = 0;
  audienceSearch = '';

  // AI & Ready Templates
  templates: ReadyTemplate[] = [];
  aiGoal = '';
  aiOfferDetails = '';
  aiTone: 'friendly' | 'formal' | 'urgent' = 'friendly';
  generatingAi = false;

  // WhatsApp Connection & Campaign
  waStatus: WhatsAppStatus = {
    status: 'disconnected',
    qrDataUrl: null,
    connectedUser: null,
    lastError: null
  };
  connectingWa = false;
  testPhone = '';
  testMessage = 'مرحباً! هذه رسالة تجريبية من منصة كرماوي.';
  sendingTest = false;

  messageTemplate = 'أهلاً {first_name} 👋\nيسعدنا في منصة كرماوي أن نشاركك أحدث عروضنا وخصوماتنا الحصرية!\nhttps://karamawy.com';
  waMinDelay = 10;
  waMaxDelay = 20;
  startingWaCampaign = false;
  waCampaign: any = null;

  // Email SMTP & Campaign
  showSmtpSettings = false;
  smtpConfig = {
    configured: false,
    host: '',
    port: 587,
    user: '',
    pass: '',
    hasPassword: false,
    fromName: 'منصة كرماوي',
    fromEmail: '',
    secure: false
  };
  savingSmtp = false;
  testEmailTo = '';
  sendingTestEmail = false;

  emailSubject = 'عروض كرماوي الحصرية بانتظارك يا {first_name}!';
  emailBody = 'مرحباً {name}،\n\nيسعدنا تواصلك الدائم وزياراتك لمنصة كرماوي ({visits} زيارات).\nجهزنا لك أحدث الإصدارات والعروض المميزة لتصفحها الآن.';
  emailMinDelay = 4;
  emailMaxDelay = 8;
  startingEmailCampaign = false;
  emailCampaign: any = null;

  // Toast
  toastMessage = '';
  toastType: 'success' | 'error' = 'success';

  constructor(private http: HttpClient) {}

  ngOnInit(): void {
    this.loadAudience();
    this.loadTemplates();
    this.fetchWaStatus();
    this.fetchWaCampaignStatus();
    this.fetchEmailConfig();
    this.fetchEmailCampaignStatus();
  }

  ngOnDestroy(): void {
    this.stopWaStatusPolling();
    this.stopWaCampaignPolling();
    this.stopEmailCampaignPolling();
    this.destroy$.next();
    this.destroy$.complete();
  }

  switchTab(tab: 'whatsapp' | 'email'): void {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    this.loadAudience();
  }

  get selectedMembers(): AudienceMember[] {
    return this.audience.filter(a => a.selected);
  }

  get selectedCount(): number {
    return this.selectedMembers.length;
  }

  get allSelected(): boolean {
    return this.audience.length > 0 && this.audience.every(a => a.selected);
  }

  get waProgressPercent(): number {
    if (!this.waCampaign || !this.waCampaign.total) return 0;
    if (this.waCampaign.status === 'completed') return 100;
    return Math.min(99, Math.round((this.waCampaign.processed / this.waCampaign.total) * 100));
  }

  get emailProgressPercent(): number {
    if (!this.emailCampaign || !this.emailCampaign.total) return 0;
    if (this.emailCampaign.status === 'completed') return 100;
    return Math.min(99, Math.round((this.emailCampaign.processed / this.emailCampaign.total) * 100));
  }

  showToast(msg: string, type: 'success' | 'error' = 'success'): void {
    this.toastMessage = msg;
    this.toastType = type;
    setTimeout(() => {
      if (this.toastMessage === msg) this.toastMessage = '';
    }, 4500);
  }

  // ─── Audience Intelligence ───────────────────────────────────
  loadAudience(): void {
    this.loadingAudience = true;
    const params = `?channel=${this.activeTab}&segment=${this.selectedSegment}&newUserDays=${this.newUserDays}&minVisits=${this.minVisits}&search=${encodeURIComponent(this.audienceSearch.trim())}`;
    this.http.get<{ success: boolean; summary: AudienceSummary; audience: AudienceMember[] }>(`${this.baseUrl}/audience${params}`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.loadingAudience = false;
          if (res?.summary) this.summary = res.summary;
          this.audience = (res?.audience || []).map(a => ({ ...a, selected: false }));
        },
        error: () => {
          this.loadingAudience = false;
          this.showToast('فشل تحميل بيانات الجمهور والزيارات', 'error');
        }
      });
  }

  selectSegmentAndLoad(seg: 'all' | 'new_user' | 'high_intent' | 'vip' | 'churn_risk' | 'customer'): void {
    this.selectedSegment = seg;
    this.loadAudience();
  }

  toggleSelectAll(): void {
    const target = !this.allSelected;
    this.audience.forEach(a => (a.selected = target));
  }

  insertPlaceholder(tag: string): void {
    if (this.activeTab === 'whatsapp') {
      this.messageTemplate = (this.messageTemplate || '') + ' ' + tag;
    } else {
      this.emailBody = (this.emailBody || '') + ' ' + tag;
    }
  }

  // ─── AI & Ready Templates ────────────────────────────────────
  loadTemplates(): void {
    this.http.get<{ success: boolean; data: ReadyTemplate[] }>(`${this.baseUrl}/templates`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.templates = res?.data || [];
        },
        error: () => {}
      });
  }

  applyTemplate(tpl: ReadyTemplate): void {
    if (this.activeTab === 'whatsapp') {
      this.messageTemplate = tpl.whatsapp;
    } else {
      this.emailSubject = tpl.emailSubject;
      this.emailBody = tpl.emailBody;
    }
    this.showToast(`تم تطبيق قالب "${tpl.title}"`, 'success');
  }

  generateAiCopy(): void {
    this.generatingAi = true;
    this.http.post<{ success: boolean; data: any }>(`${this.baseUrl}/ai/generate`, {
      channel: this.activeTab,
      segment: this.selectedSegment,
      goal: this.aiGoal.trim(),
      offerDetails: this.aiOfferDetails.trim(),
      tone: this.aiTone
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        this.generatingAi = false;
        const data = res?.data;
        if (!data) return;
        if (this.activeTab === 'whatsapp' && data.message) {
          this.messageTemplate = data.message;
        } else if (this.activeTab === 'email') {
          if (data.subject) this.emailSubject = data.subject;
          if (data.body) this.emailBody = data.body;
        }
        this.showToast('تم توليد الرسالة التسويقية الذكية بنجاح', 'success');
      },
      error: (err) => {
        this.generatingAi = false;
        this.showToast(err?.error?.message || 'تعذر توليد الرسالة', 'error');
      }
    });
  }

  // ─── WhatsApp Connection & Campaigns ─────────────────────────
  fetchWaStatus(): void {
    this.http.get<{ success: boolean; data: WhatsAppStatus }>(`${this.waApi}/status`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          if (res?.data) {
            this.waStatus = res.data;
            if (this.waStatus.status === 'connecting' || this.waStatus.status === 'qr_ready') {
              this.startWaStatusPolling();
            } else {
              this.stopWaStatusPolling();
            }
          }
        },
        error: () => {}
      });
  }

  connectWhatsApp(): void {
    this.connectingWa = true;
    this.http.post<{ success: boolean; data: WhatsAppStatus }>(`${this.waApi}/connect`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.connectingWa = false;
          if (res?.data) this.waStatus = res.data;
          this.startWaStatusPolling();
        },
        error: (err) => {
          this.connectingWa = false;
          this.showToast(err?.error?.message || 'فشل بدء ربط واتساب', 'error');
        }
      });
  }

  logoutWhatsApp(): void {
    if (!confirm('هل تريد قطع اتصال حساب الواتساب الحالي؟')) return;
    this.http.post<{ success: boolean; data: WhatsAppStatus }>(`${this.waApi}/logout`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          if (res?.data) this.waStatus = res.data;
          this.stopWaStatusPolling();
          this.showToast('تم فصل حساب الواتساب بنجاح', 'success');
        },
        error: () => this.showToast('تعذر فصل حساب الواتساب', 'error')
      });
  }

  private startWaStatusPolling(): void {
    if (this.waStatusPollTimer) return;
    this.waStatusPollTimer = setInterval(() => {
      this.http.get<{ success: boolean; data: WhatsAppStatus }>(`${this.waApi}/status`)
        .pipe(takeUntil(this.destroy$))
        .subscribe({
          next: (res) => {
            if (!res?.data) return;
            this.waStatus = res.data;
            if (this.waStatus.status === 'connected') {
              this.stopWaStatusPolling();
              this.showToast('تم ربط حساب الواتساب بنجاح!', 'success');
            }
          },
          error: () => {}
        });
    }, 2500);
  }

  private stopWaStatusPolling(): void {
    if (this.waStatusPollTimer) {
      clearInterval(this.waStatusPollTimer);
      this.waStatusPollTimer = null;
    }
  }

  sendTestWhatsApp(): void {
    if (!this.testPhone.trim() || !this.testMessage.trim()) {
      this.showToast('يرجى إدخال رقم الهاتف ونص الرسالة التجريبية', 'error');
      return;
    }
    this.sendingTest = true;
    this.http.post<{ success: boolean; message: string }>(`${this.waApi}/test`, {
      phone: this.testPhone.trim(),
      message: this.testMessage.trim()
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        this.sendingTest = false;
        this.showToast(res.message || 'تم إرسال الرسالة التجريبية بنجاح', 'success');
      },
      error: (err) => {
        this.sendingTest = false;
        this.showToast(err?.error?.message || 'فشل إرسال الرسالة التجريبية', 'error');
      }
    });
  }

  fetchWaCampaignStatus(): void {
    this.http.get<{ success: boolean; data: any }>(`${this.waApi}/campaign/status`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.waCampaign = res?.data || null;
          if (this.waCampaign?.status === 'running') {
            this.startWaCampaignPolling();
          } else {
            this.stopWaCampaignPolling();
          }
        },
        error: () => {}
      });
  }

  startWaCampaign(): void {
    if (this.waStatus.status !== 'connected') {
      this.showToast('يرجى ربط حساب الواتساب أولاً', 'error');
      return;
    }
    const recipients = this.selectedMembers.filter(m => !!m.phone);
    if (recipients.length === 0) {
      this.showToast('يرجى تحديد عميل واحد على الأقل لديه رقم واتساب', 'error');
      return;
    }
    if (!this.messageTemplate.trim()) {
      this.showToast('يرجى كتابة نص الرسالة التسويقية', 'error');
      return;
    }

    const minDelay = Math.max(2, Number(this.waMinDelay) || 10);
    const maxDelay = Math.max(minDelay, Number(this.waMaxDelay) || minDelay);

    this.startingWaCampaign = true;
    this.http.post<{ success: boolean; data: any; message: string }>(`${this.waApi}/campaign/start`, {
      recipients: recipients.map(r => ({
        name: r.name,
        phone: r.phone,
        email: r.email,
        visitCount: r.visitCount
      })),
      messageTemplate: this.messageTemplate.trim(),
      minDelaySeconds: minDelay,
      maxDelaySeconds: maxDelay
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        this.startingWaCampaign = false;
        this.waCampaign = res?.data || null;
        this.startWaCampaignPolling();
        this.showToast(res.message || 'تم بدء حملة الواتساب بنجاح', 'success');
      },
      error: (err) => {
        this.startingWaCampaign = false;
        this.showToast(err?.error?.message || 'فشل بدء الحملة', 'error');
      }
    });
  }

  pauseWaCampaign(): void {
    this.http.post<{ success: boolean; data: any }>(`${this.waApi}/campaign/pause`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.waCampaign = res?.data || this.waCampaign;
          this.stopWaCampaignPolling();
        }
      });
  }

  resumeWaCampaign(): void {
    this.http.post<{ success: boolean; data: any }>(`${this.waApi}/campaign/resume`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.waCampaign = res?.data || this.waCampaign;
          this.fetchWaStatus();
          if (this.waCampaign?.status === 'running') this.startWaCampaignPolling();
        },
        error: (err) => {
          this.fetchWaStatus();
          this.showToast(err?.error?.message || 'تعذر استئناف الحملة', 'error');
        }
      });
  }

  stopWaCampaign(): void {
    this.http.post<{ success: boolean; data: any }>(`${this.waApi}/campaign/stop`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.waCampaign = res?.data || this.waCampaign;
          this.stopWaCampaignPolling();
        }
      });
  }

  private startWaCampaignPolling(): void {
    if (this.waCampaignPollTimer) return;
    this.waCampaignPollTimer = setInterval(() => {
      this.http.get<{ success: boolean; data: any }>(`${this.waApi}/campaign/status`)
        .pipe(takeUntil(this.destroy$))
        .subscribe({
          next: (res) => {
            this.waCampaign = res?.data || null;
            if (!this.waCampaign || this.waCampaign.status !== 'running') {
              this.stopWaCampaignPolling();
              if (this.waCampaign?.status === 'completed') {
                this.showToast(`اكتملت حملة الواتساب! تم إرسال ${this.waCampaign.succeeded} رسالة.`, 'success');
              }
            }
          },
          error: () => {}
        });
    }, 1000);
  }

  private stopWaCampaignPolling(): void {
    if (this.waCampaignPollTimer) {
      clearInterval(this.waCampaignPollTimer);
      this.waCampaignPollTimer = null;
    }
  }

  // ─── Email SMTP & Campaigns ──────────────────────────────────
  fetchEmailConfig(): void {
    this.http.get<{ success: boolean; data: any }>(`${this.emailApi}/config`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          if (res?.data) {
            this.smtpConfig = { ...this.smtpConfig, ...res.data, pass: '' };
            if (!res.data.configured) {
              this.showSmtpSettings = true;
            }
          }
        },
        error: () => {}
      });
  }

  saveEmailConfig(): void {
    this.savingSmtp = true;
    this.http.post<{ success: boolean; message: string; data: any }>(`${this.emailApi}/config`, this.smtpConfig)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.savingSmtp = false;
          if (res?.data) this.smtpConfig = { ...this.smtpConfig, ...res.data, pass: '' };
          this.showSmtpSettings = false;
          this.showToast(res.message || 'تم حفظ إعدادات البريد الإلكتروني', 'success');
        },
        error: (err) => {
          this.savingSmtp = false;
          this.showToast(err?.error?.message || 'فشل حفظ إعدادات البريد', 'error');
        }
      });
  }

  sendTestEmail(): void {
    if (!this.testEmailTo.trim() || !this.emailSubject.trim() || !this.emailBody.trim()) {
      this.showToast('يرجى إدخال البريد المستلم والعنوان ونص الرسالة', 'error');
      return;
    }
    this.sendingTestEmail = true;
    this.http.post<{ success: boolean; message: string }>(`${this.emailApi}/test`, {
      to: this.testEmailTo.trim(),
      subject: this.emailSubject.trim(),
      body: this.emailBody.trim()
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        this.sendingTestEmail = false;
        this.showToast(res.message || 'تم إرسال البريد التجريبي بنجاح', 'success');
      },
      error: (err) => {
        this.sendingTestEmail = false;
        this.showToast(err?.error?.message || 'فشل إرسال البريد التجريبي', 'error');
      }
    });
  }

  fetchEmailCampaignStatus(): void {
    this.http.get<{ success: boolean; data: any }>(`${this.emailApi}/campaign/status`)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.emailCampaign = res?.data || null;
          if (this.emailCampaign?.status === 'running') {
            this.startEmailCampaignPolling();
          } else {
            this.stopEmailCampaignPolling();
          }
        },
        error: () => {}
      });
  }

  startEmailCampaign(): void {
    const recipients = this.selectedMembers.filter(m => m.email && m.email.includes('@'));
    if (recipients.length === 0) {
      this.showToast('يرجى تحديد عميل واحد على الأقل لديه بريد إلكتروني', 'error');
      return;
    }
    if (!this.emailSubject.trim() || !this.emailBody.trim()) {
      this.showToast('يرجى كتابة عنوان البريد ونص الرسالة', 'error');
      return;
    }

    const minDelay = Math.max(1, Number(this.emailMinDelay) || 4);
    const maxDelay = Math.max(minDelay, Number(this.emailMaxDelay) || minDelay);

    this.startingEmailCampaign = true;
    this.http.post<{ success: boolean; data: any; message: string }>(`${this.emailApi}/campaign/start`, {
      recipients: recipients.map(r => ({
        name: r.name,
        email: r.email,
        visitCount: r.visitCount
      })),
      subject: this.emailSubject.trim(),
      bodyTemplate: this.emailBody.trim(),
      minDelaySeconds: minDelay,
      maxDelaySeconds: maxDelay
    }).pipe(takeUntil(this.destroy$)).subscribe({
      next: (res) => {
        this.startingEmailCampaign = false;
        this.emailCampaign = res?.data || null;
        this.startEmailCampaignPolling();
        this.showToast(res.message || 'تم بدء حملة البريد الإلكتروني', 'success');
      },
      error: (err) => {
        this.startingEmailCampaign = false;
        this.showToast(err?.error?.message || 'فشل بدء حملة البريد', 'error');
      }
    });
  }

  pauseEmailCampaign(): void {
    this.http.post<{ success: boolean; data: any }>(`${this.emailApi}/campaign/pause`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.emailCampaign = res?.data || this.emailCampaign;
          this.stopEmailCampaignPolling();
        }
      });
  }

  resumeEmailCampaign(): void {
    this.http.post<{ success: boolean; data: any }>(`${this.emailApi}/campaign/resume`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.emailCampaign = res?.data || this.emailCampaign;
          this.startEmailCampaignPolling();
        },
        error: (err) => {
          this.showToast(err?.error?.message || 'تعذر استئناف حملة البريد', 'error');
        }
      });
  }

  stopEmailCampaign(): void {
    this.http.post<{ success: boolean; data: any }>(`${this.emailApi}/campaign/stop`, {})
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (res) => {
          this.emailCampaign = res?.data || this.emailCampaign;
          this.stopEmailCampaignPolling();
        }
      });
  }

  private startEmailCampaignPolling(): void {
    if (this.emailCampaignPollTimer) return;
    this.emailCampaignPollTimer = setInterval(() => {
      this.http.get<{ success: boolean; data: any }>(`${this.emailApi}/campaign/status`)
        .pipe(takeUntil(this.destroy$))
        .subscribe({
          next: (res) => {
            this.emailCampaign = res?.data || null;
            if (!this.emailCampaign || this.emailCampaign.status !== 'running') {
              this.stopEmailCampaignPolling();
              if (this.emailCampaign?.status === 'completed') {
                this.showToast(`اكتملت حملة البريد! تم إرسال ${this.emailCampaign.succeeded} بريد.`, 'success');
              }
            }
          },
          error: () => {}
        });
    }, 1000);
  }

  private stopEmailCampaignPolling(): void {
    if (this.emailCampaignPollTimer) {
      clearInterval(this.emailCampaignPollTimer);
      this.emailCampaignPollTimer = null;
    }
  }
}
