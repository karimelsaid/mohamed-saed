// Modal & Confirmation Dialog System (AppModal & AppConfirmDialog)

class ModalManager {
  constructor() {
    this.activeModal = null;
    this.initKeyboardListener();
  }

  initKeyboardListener() {
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.activeModal) {
          this.close();
        }
      });
    }
  }

  ensureContainer() {
    if (typeof document === 'undefined') return null;
    let overlay = document.getElementById('modal-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'modal-overlay';
      overlay.className = 'modal-overlay';
      overlay.innerHTML = `
        <div class="modal-card" id="modal-card">
          <div class="modal-header">
            <h3 id="modal-title">العنوان</h3>
            <button class="modal-close-btn" onclick="AppModal.close()">×</button>
          </div>
          <div class="modal-body" id="modal-body"></div>
          <div class="modal-footer" id="modal-footer"></div>
        </div>
      `;
      document.body.appendChild(overlay);

      // Close on backdrop click: Save draft if any unsaved changes, then close
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          if (this.hasUnsavedChanges()) {
            this.saveCurrentDraft();
          }
          this.close();
        }
      });

      // Auto-close: أي زر إجراء (تأكيد/حفظ/إرسال) يقفل المودال تلقائياً بعد اكتمال العملية
      overlay.addEventListener('click', (e) => this._handleAutoCloseClick(e));
    }
    return overlay;
  }

  _handleAutoCloseClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const card = document.getElementById('modal-card');
    if (!card || !card.contains(btn)) return;
    if (btn.classList.contains('modal-close-btn')) return;

    const footer = document.getElementById('modal-footer');
    const inFooter = footer && footer.contains(btn);
    const actionClasses = ['btn-accent-action', 'btn-primary-action', 'btn-danger', 'btn-danger-action'];
    const inBody = !inFooter && actionClasses.some(c => btn.classList.contains(c));
    if (!inFooter && !inBody) return;

    const text = (btn.textContent || '').trim();
    const onclick = btn.getAttribute('onclick') || '';
    const cancelRe = /إلغاء|الغاء|إغلاق|رجوع|إخفاء|تراجع|close|cancel/i;
    if (cancelRe.test(text) || /AppModal\.close|AppConfirmDialog/.test(onclick)) return;
    if (btn.hasAttribute('data-no-autoclose') || btn.closest('[data-no-autoclose]')) return;

    const token = this.activeModal;
    if (!token) return;
    const clickTime = Date.now();
    const AUTO_CLOSE_DELAY = 1200;

    setTimeout(() => {
      // لا تغلق إذا المودال اتقفل أو اتبدل بمودال تاني
      if (this.activeModal !== token) return;
      // لا تغلق إذا ظهر خطأ/تحذير أثناء تنفيذ العملية (فشل تحقق أو حفظ)
      const toasts = document.querySelectorAll('#toast-container .toast-error, #toast-container .toast-warning');
      for (const t of toasts) {
        if (Number(t.dataset.ts || 0) >= clickTime - 50) return;
      }
      this.close();
    }, AUTO_CLOSE_DELAY);
  }

  open({ title, contentHtml, footerHtml = '', width = '550px', height = null, maxHeight = null, onClose = null, onBeforeClose = null }) {
    const overlay = this.ensureContainer();
    this.activeModal = { title, onClose, onBeforeClose };

    if (overlay) {
      document.getElementById('modal-title').textContent = title || '';
      const bodyEl = document.getElementById('modal-body');
      bodyEl.innerHTML = contentHtml || '';
      document.getElementById('modal-footer').innerHTML = footerHtml || '';
      const cardEl = document.getElementById('modal-card');
      cardEl.style.maxWidth = width;
      if (width && (width.includes('%') || width.includes('vw'))) {
        cardEl.style.width = width;
      } else {
        cardEl.style.width = '';
      }

      if (height) {
        cardEl.style.height = height;
        cardEl.style.maxHeight = height;
        cardEl.style.display = 'flex';
        cardEl.style.flexDirection = 'column';
        bodyEl.style.flex = '1';
        bodyEl.style.maxHeight = 'none';
        bodyEl.style.overflowY = 'auto';
      } else {
        cardEl.style.height = '';
        cardEl.style.maxHeight = '';
        cardEl.style.display = '';
        cardEl.style.flexDirection = '';
        bodyEl.style.flex = '';
        bodyEl.style.maxHeight = maxHeight || '70vh';
        bodyEl.style.overflowY = 'auto';
      }

      overlay.classList.add('active');
      document.body.classList.add('modal-open');

      // Bind auto-save listeners and restore draft if exists
      this.bindDraftListeners(bodyEl);
      this.restoreDraft(title);
    }

    return true;
  }

  getDraftKey(title) {
    return 'app_modal_draft_' + String(title || 'general').trim().replace(/[^a-zA-Z0-9_\u0600-\u06FF]/g, '_');
  }

  hasUnsavedChanges() {
    const bodyEl = document.getElementById('modal-body');
    if (!bodyEl) return false;
    const inputs = bodyEl.querySelectorAll('input:not([type="hidden"]), textarea, select');
    for (const inp of inputs) {
      if (inp.type === 'checkbox' || inp.type === 'radio') {
        if (inp.checked) return true;
      } else if (inp.value && String(inp.value).trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  saveCurrentDraft() {
    if (!this.activeModal || !this.activeModal.title) return;
    const bodyEl = document.getElementById('modal-body');
    if (!bodyEl) return;
    const key = this.getDraftKey(this.activeModal.title);
    const data = {};
    const inputs = bodyEl.querySelectorAll('input, textarea, select');
    inputs.forEach(inp => {
      if (inp.hasAttribute('data-no-draft')) return;
      if (inp.id) {
        if (inp.type === 'checkbox') data[inp.id] = inp.checked;
        else if (inp.type !== 'password') data[inp.id] = inp.value;
      }
    });
    try {
      sessionStorage.setItem(key, JSON.stringify(data));
    } catch (_) {}
  }

  restoreDraft(title) {
    if (!title) return;
    const key = this.getDraftKey(title);
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      setTimeout(() => {
        let restoredCount = 0;
        Object.entries(data).forEach(([id, val]) => {
          const el = document.getElementById(id);
          if (el && el.hasAttribute('data-no-draft')) return;
          if (el) {
            if (el.type === 'checkbox') el.checked = !!val;
            else if (el.type === 'password') { /* never restore passwords */ }
            else if (val !== undefined && val !== null && val !== '') {
              el.value = val;
              restoredCount++;
            }
          }
        });
        if (restoredCount > 0 && window.AppToast) {
          window.AppToast.info('تم استرجاع مسودة البيانات السابقة تلقائياً 💾', 2000);
        }
      }, 50);
    } catch (_) {}
  }

  clearDraft(title) {
    const t = title || this.activeModal?.title;
    if (!t) return;
    const key = this.getDraftKey(t);
    try {
      sessionStorage.removeItem(key);
    } catch (_) {}
  }

  bindDraftListeners(bodyEl) {
    if (!bodyEl) return;
    const handler = () => {
      this.saveCurrentDraft();
    };
    bodyEl.addEventListener('input', handler);
    bodyEl.addEventListener('change', handler);
  }

  close() {
    const token = this.activeModal;
    // onBeforeClose: إتاحة للنوافذ إلغاء الإغلاق (مثلاً تبويبات حجز غير مكتملة)
    if (token && typeof token.onBeforeClose === 'function') {
      try {
        if (token.onBeforeClose() === false) return;
      } catch (_) { }
    }
    const onClose = token && typeof token.onClose === 'function'
      ? token.onClose
      : null;
    this.activeModal = null;

    if (typeof document !== 'undefined') {
      const overlay = document.getElementById('modal-overlay');
      if (overlay) {
        overlay.classList.remove('active');
        document.body.classList.remove('modal-open');
        const cardEl = document.getElementById('modal-card');
        const bodyEl = document.getElementById('modal-body');
        if (cardEl) {
          cardEl.style.height = '';
          cardEl.style.maxHeight = '';
          cardEl.style.width = '';
          cardEl.style.maxWidth = '';
          cardEl.style.display = '';
          cardEl.style.flexDirection = '';
        }
        if (bodyEl) {
          bodyEl.style.flex = '';
          bodyEl.style.maxHeight = '';
          bodyEl.style.overflowY = '';
        }
      }
    }

    // Invoke onClose AFTER teardown so a modal reopened inside onClose is not hidden
    if (onClose) {
      onClose();
    }
  }
}

class ConfirmDialogManager {
  show({
    title = 'تأكيد العملية',
    message = 'هل أنت متأكد من تنفيذ هذا الإجراء؟',
    confirmText = 'تأكيد',
    cancelText = 'إلغاء',
    isDanger = false,
    onConfirm = () => {},
    onCancel = () => {}
  }) {
    const btnClass = isDanger ? 'btn-danger' : 'btn-accent-action';

    const contentHtml = `
      <div class="confirm-dialog-content">
        <div class="confirm-icon">${isDanger ? '⚠️' : '❓'}</div>
        <p class="confirm-message">${message}</p>
      </div>
    `;

    const footerHtml = `
      <button class="btn-secondary" onclick="(function(){var f=window._confirmCancel;AppModal.close();if(f)f();})()">${cancelText}</button>
      <button class="${btnClass}" onclick="(function(){var f=window._confirmOk;AppModal.close();if(f)f();})()">${confirmText}</button>
    `;

    const globalScope = typeof window !== 'undefined' ? window : global;
    globalScope._confirmOk = onConfirm;
    globalScope._confirmCancel = onCancel;

    return AppModal.open({
      title,
      contentHtml,
      footerHtml,
      width: '420px',
      onClose: () => {
        globalScope._confirmOk = null;
        globalScope._confirmCancel = null;
      }
    });
  }
}

const AppModal = new ModalManager();
const AppConfirmDialog = new ConfirmDialogManager();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { AppModal, AppConfirmDialog, ModalManager, ConfirmDialogManager };
} else {
  window.AppModal = AppModal;
  window.AppConfirmDialog = AppConfirmDialog;
}
