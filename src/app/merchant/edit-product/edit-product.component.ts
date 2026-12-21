import { Component, OnInit, ViewChild, ElementRef } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { MerchantAuthService } from '../../services/merchant-auth.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { DataService } from '../../services/data.service';

@Component({
  selector: 'app-edit-product',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './edit-product.component.html',
  styleUrls: ['./edit-product.component.css']
})
export class EditProductComponent implements OnInit {
  product: any = {
    copyType: '',
    condition: '',
    weight: 0,
    length: 0,
    width: 0,
    height: 0
  };
  loading = false;
  saving = false;
  productId: string = '';

  // Image handling
  selectedFiles: File[] = [];
  imagePreviews: string[] = [];
  imageUrls: string[] = []; // Existing image URLs

  // Camera handling
  showCameraModal = false;
  @ViewChild('video') videoElement!: ElementRef;
  @ViewChild('canvas') canvasElement!: ElementRef;
  stream: MediaStream | null = null;

  categories: string[] = [];

  generalCategories = [
    'كتب',
    'أدوات مكتبية',
    'إلكترونيات',
    'ملابس',
    'التجميل والعناية الشخصية',
    'أحذية',
    'أثاث وديكور المنزل',
    'هدية وألعاب',
    'أقمشة',
    'أخرى'
  ];

  private categoryAliasMap: { [key: string]: string } = {
    'تجميل': 'التجميل والعناية الشخصية',
    'احذية': 'أحذية',
    'اثاث': 'أثاث وديكور المنزل',
    'العاب': 'هدية وألعاب',
    'اقمشة': 'أقمشة'
  };

  private knownBookCategories = [
    'كتب', 'روايات وقصص', 'تطوير الذات وعلم النفس', 'كتب دينية',
    'أعمال وتسويق ومالية', 'صحة وطب وعلوم', 'تاريخ وسير ذاتية',
    'تربية وأطفال', 'فنون وحرف', 'قواميس ومراجع'
  ];

  generalCategory: string = '';

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private merchantAuthService: MerchantAuthService,
    private dataService: DataService
  ) { }

  ngOnInit(): void {
    this.productId = this.route.snapshot.params['id'];
    if (this.productId) {
      this.loadProduct();
      this.loadCategories();
    } else {
      alert('معرف المنتج غير صحيح');
      this.router.navigate(['/merchant/dashboard']);
    }
  }

  private loadCategories() {
    this.dataService.getAdminCategories().subscribe({
      next: (res) => {
        if (res.success && res.categories) {
          this.categories = res.categories
            .filter((c: any) => c.isActive)
            .map((c: any) => c.name);
          this.resolveGeneralCategory();
        }
      },
      error: (err) => {
        console.error('Error loading categories:', err);
      }
    });
  }

  private resolveGeneralCategory() {
    const cat = this.product?.product_category;
    if (!cat) return;
    const normalized = this.categoryAliasMap[cat] || cat;
    if (this.knownBookCategories.includes(normalized) || this.categories.includes(normalized)) {
      if (this.generalCategories.includes(normalized) && normalized !== 'كتب') {
        this.generalCategory = normalized;
      } else {
        this.generalCategory = 'كتب';
        this.product.book_category = normalized;
      }
    } else if (this.generalCategories.includes(normalized)) {
      this.generalCategory = normalized;
    } else {
      this.generalCategory = 'أخرى';
    }
  }

  loadProduct() {
    this.loading = true;
    this.merchantAuthService.getMerchantProducts().subscribe({
      next: (res: any) => {
        const products = res.products || [];
        this.product = products.find((p: any) => p._id === this.productId);
        if (!this.product) {
          alert('المنتج غير موجود');
          this.router.navigate(['/merchant/dashboard']);
          return;
        }

        if (this.product.images && this.product.images.length > 0) {
          this.imageUrls = [...this.product.images];
        } else if (this.product.product_image) {
          this.imageUrls = [this.product.product_image];
        }

        // Determine general category safely (avoids race condition with async loadCategories)
        this.resolveGeneralCategory();

        this.loading = false;
      },
      error: () => {
        alert('فشل في تحميل المنتج');
        this.loading = false;
        this.router.navigate(['/merchant/dashboard']);
      }
    });
  }

  private compressImageFile(file: File): Promise<File> {
    return new Promise((resolve) => {
      if (file.size <= 900 * 1024 && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        resolve(file);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const MAX_DIM = 800;
        let { width, height } = img;
        if (width > MAX_DIM || height > MAX_DIM) {
          const ratio = MAX_DIM / Math.max(width, height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d')!.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(img.src);
        canvas.toBlob((blob) => {
          if (!blob) { resolve(file); return; }
          const name = (file.name || 'product').replace(/\.\w+$/, '') + '.jpg';
          resolve(new File([blob], name, { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.85);
      };
      img.onerror = () => { URL.revokeObjectURL(img.src); resolve(file); };
      img.src = URL.createObjectURL(file);
    });
  }

  async handleFiles(files: FileList) {
    if (files.length + this.selectedFiles.length + this.imageUrls.length > 3) {
      alert('يمكنك إضافة حتى 3 صور فقط للمنتج');
      return;
    }

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.type || !file.type.startsWith('image/')) continue;
      const compressed = await this.compressImageFile(file);
      if (compressed.size > 1 * 1024 * 1024) { // 1MB limit
        alert(`حجم الصورة "${file.name}" يتجاوز 1 ميجابايت. يرجى اختيار صورة أصغر.`);
        continue;
      }
      this.selectedFiles.push(compressed);
      const reader = new FileReader();
      reader.onload = (e) => {
        this.imagePreviews.push(e.target?.result as string);
      };
      reader.readAsDataURL(compressed);
    }
  }

  onFilesSelected(event: any) {
    const files = event.target.files;
    if (files) {
      this.handleFiles(files);
    }
  }

  onFileDropped(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    const files = event.dataTransfer?.files;
    if (files) {
      this.handleFiles(files);
    }
  }

  removeExistingImage(index: number) {
    this.imageUrls.splice(index, 1);
  }

  removeNewImage(index: number) {
    this.selectedFiles.splice(index, 1);
    this.imagePreviews.splice(index, 1);
  }

  // Camera methods
  async startCamera() {
    this.showCameraModal = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      setTimeout(() => {
        if (this.videoElement) {
          this.videoElement.nativeElement.srcObject = this.stream;
        }
      }, 100);
    } catch (err) {
      console.error('Error accessing camera:', err);
      alert('تعذر الوصول إلى الكاميرا');
      this.showCameraModal = false;
    }
  }

  stopCamera() {
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
      this.stream = null;
    }
    this.showCameraModal = false;
  }

  captureImage() {
    const video = this.videoElement.nativeElement;
    const canvas = this.canvasElement.nativeElement;
    const MAX_DIM = 800;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > MAX_DIM || h > MAX_DIM) {
      const ratio = MAX_DIM / Math.max(w, h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob: Blob | null) => {
      if (blob) {
        const file = new File([blob], `camera_capture_${Date.now()}.jpg`, { type: 'image/jpeg' });
        this.selectedFiles.push(file);
        this.imagePreviews.push(canvas.toDataURL('image/jpeg'));
        this.stopCamera();
      }
    }, 'image/jpeg', 0.85);
  }

  getProductImageUrl(imagePath: string): string {
    if (!imagePath) return 'assets/image/book-placeholder.jpg';
    // If it's a full URL or blob
    if (imagePath.startsWith('http') || imagePath.startsWith('blob:') || imagePath.startsWith('data:')) {
      return imagePath;
    }
    const base = environment.uploadsBaseUrl || '/uploads/books';
    // If it's a relative path from the backend
    if (imagePath.startsWith('/uploads/')) {
      return imagePath;
    }
    if (imagePath.includes('/')) {
      return `${base}/${imagePath}`;
    }
    // Legacy support: relative path inside uploads/books/
    return `${base}/${imagePath}${imagePath.includes('.') ? '' : '.webp'}`;
  }

  saveProduct() {
    // Merge categories
    if (this.generalCategory === 'كتب') {
      if (!this.product.book_category) {
        alert('يرجى اختيار فئة الكتاب');
        return;
      }
      this.product.product_category = this.product.book_category;
    } else {
      if (!this.generalCategory) {
        alert('يرجى اختيار الفئة');
        return;
      }
      this.product.product_category = this.generalCategory;
    }

    if (!this.product.product_name || !this.product.product_quantity) {
      alert('يرجى ملء جميع الحقول المطلوبة');
      return;
    }

    this.saving = true;

    // Check if product is approved - if so, submit update request
    if (this.product.status === 'approved' || this.product.status === 'pending_update') {
      const formData = new FormData();
      formData.append('product_name', this.product.product_name);
      formData.append('product_quantity', parseInt(this.product.product_quantity, 10).toString());
      formData.append('product_category', this.product.product_category);
      formData.append('product_description', this.product.product_description || '');
      formData.append('product_price', (parseFloat(this.product.product_price) || 0).toString());
      formData.append('price_cost', (parseFloat(this.product.price_cost) || 0).toString());
      formData.append('copyType', this.product.copyType || '');
      formData.append('condition', this.product.condition || '');
      formData.append('weight', (parseFloat(this.product.weight) || 0).toString());
      formData.append('length', (parseFloat(this.product.length) || 0).toString());
      formData.append('width', (parseFloat(this.product.width) || 0).toString());
      formData.append('height', (parseFloat(this.product.height) || 0).toString());
      formData.append('productType', this.product.productType || 'physical');
      formData.append('amazonAsin', this.product.amazonAsin || '');
      
      // Send remaining existing images as a JSON string
      formData.append('existingImages', JSON.stringify(this.imageUrls));

      // Append new selected files
      this.selectedFiles.forEach((file) => {
        formData.append('images', file);
      });

      this.merchantAuthService.submitProductUpdateRequest(this.productId, formData).subscribe({
        next: (res: any) => {
          if (res.success) {
            alert('تم إرسال طلب تحديث المنتج بنجاح. سيتم مراجعته من قبل الإدارة.');
            this.saving = false;
            this.router.navigate(['/merchant/dashboard']);
          } else {
            alert('فشل في إرسال طلب التحديث: ' + (res.message || 'خطأ غير معروف'));
            this.saving = false;
          }
        },
        error: (error) => {
          console.error('Error submitting update request:', error);
          alert(error.error?.message || 'حدث خطأ أثناء إرسال طلب التحديث');
          this.saving = false;
        }
      });
    } else {
      // For pending products, show message that they need to wait for approval first
      alert('لا يمكن تعديل المنتج حتى يتم الموافقة عليه من قبل الإدارة');
      this.saving = false;
    }
  }

  cancel() {
    this.router.navigate(['/merchant/dashboard']);
  }
}
