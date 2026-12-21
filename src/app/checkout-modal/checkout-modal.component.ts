import { Component, Output, EventEmitter, OnInit, Input, ChangeDetectorRef } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { DataService } from '../services/data.service';
import { PaymentService } from '../services/payment.service';
import { map, take } from 'rxjs/operators';
import { forkJoin, of } from 'rxjs';
import { User } from '../auth/user.model';
import governoratesData from '../../../public/json/egypt-governorates.json';
import { faCheck, faHandPointRight } from '@fortawesome/free-solid-svg-icons';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { environment } from '../../environments/environment';
import { FreeShippingService, FreeShippingRules } from '../services/free-shipping.service';
import { PaymentModalComponent } from '../payment-modal/payment-modal.component';
import { PromotionService } from '../services/promotion.service';
import { HttpClient } from '@angular/common/http';
import { AnalyticsTrackingService } from '../services/analytics-tracking.service';

@Component({
  selector: 'app-checkout-modal',
  templateUrl: './checkout-modal.component.html',
  styleUrls: ['./checkout-modal.component.css'],
  standalone: true,
  imports: [CommonModule, FormsModule, FontAwesomeModule, PaymentModalComponent]
})
export class CheckoutModalComponent implements OnInit {
  uploadsBaseUrl = environment.uploadsBaseUrl;
  @Input() bookId?: string;
  @Input() customPackage?: { products: any[], totalPrice: number, name: string };
  @Output() close = new EventEmitter<void>();
  cartItems: any[] = [];
  totalPrice: number = 0;
  appliedCoupon: any = null;
  shippingCost: number = 0;
  isLoading = true;
  showSuccessMessage: boolean = false;
  showPurchaseConfirmation: boolean = false;
  activeBourseOffer: any = null;

  isInternalItem(item: any): boolean {
    // 1. If explicitly marked as 'knoozbook' shipping, it's ALWAYS internal for shipping rules
    if (item.shippingMethod === 'knoozbook') return true;
    
    // 2. If explicitly marked as 'merchant' shipping, it's ALWAYS external/independent
    if (item.shippingMethod === 'merchant') return false;

    // 3. Fallback logic for platform/admin identification
    const merchantId = item.merchantId;
    const name = (item.merchantName || item.name || '').toLowerCase();
    const role = (item.merchantRole || item.role || '').toLowerCase();

    if (!merchantId) return true;
    if (name === 'تاجر كرماوي' || name === 'كرماوي' || name === 'karamawy' || name === 'تاجر كنوز' || name === 'kenouz' || role === 'admin') return true;

    const internalIds = ['Kenouz', 'admin', 'admin__karim_mohamed__'];
    if (typeof merchantId === 'string') {
      const lowerId = merchantId.toLowerCase();
      if (internalIds.some(id => id.toLowerCase() === lowerId)) return true;
    }

    if (typeof merchantId === 'object') {
      const id = (merchantId._id || merchantId.id || '').toString().toLowerCase();
      const objRole = (merchantId.role || '').toLowerCase();
      if (role === 'admin' || objRole === 'admin' || internalIds.some(iid => iid.toLowerCase() === id)) return true;
    }

    return false;
  }

  get hasExternalMerchantProducts(): boolean {
    // Case 1: Custom Package
    if (this.customPackage) {
      if (this.customPackage.products && this.customPackage.products.length > 0) {
        return this.customPackage.products.some(p => !this.isInternalItem(p));
      }
      return false;
    }

    // Case 2: Regular Cart Items
    if (!this.cartItems || this.cartItems.length === 0) return false;

    return this.cartItems.some(item => !this.isInternalItem(item));
  }

  get checkOutItems(): any[] {
    if (this.customPackage && this.customPackage.products) {
      return this.customPackage.products;
    }
    return this.cartItems;
  }
  isProcessing: boolean = false;
  faCheck = faCheck;
  faHandPointRight = faHandPointRight
  // بيانات المستخدم
  userProfile: User | null = null;
  isAddressConfirmed: boolean = false;
  isEditingAddress: boolean = false;
  editedUserProfile: User | null = null;
  deliveryType: string = 'delivery';
  isPickup: boolean = false;
  pickupLocation: string = 'https://maps.app.goo.gl/Ms3sHBp6EDgjAb3G6';
  isPostOffice: boolean = false;
  postOfficeName: string = '';
  postOfficeGovernorate: string = '';
  postOfficeCity: string = '';
  postOfficeAddress: string = '';
  postOfficeCities: string[] = [];
  isEditingPostOffice: boolean = false;

  // New properties for Payment Modal
  showPaymentModal: boolean = false;

  paymentUrl: string = '';

  // Wallet
  useWallet: boolean = false;
  walletDiscount: number = 0;
  finalTotal: number = 0;

  // Cash on Delivery Fee
  codFee: number = 10;
  showCodConfirmation: boolean = false;
  merchantShippers: string[] = [];
  paymentMethod: string = 'online';

  isDigitalItem(item: any): boolean {
    if (!item) return false;
    return item.productType === 'digital' || 
           item.is_digital === true || 
           item.is_digital === 'true' || 
           (item.products_id && String(item.products_id).startsWith('DIG-')) ||
           (item.barcode && String(item.barcode).startsWith('DIG-'));
  }

  private cartItemsLoaded: boolean = false;
  private freeShippingRulesLoaded: boolean = false;

  private tryCalculateShippingCost(): void {
    if (this.cartItemsLoaded && this.freeShippingRulesLoaded) {
      this.calculateShippingCost();
    }
  }

  governorates: any[] = governoratesData.governorates;
  cities: string[] = [];

  phoneValid: boolean = true;
  phoneTouched: boolean = false;
  locationValid: boolean = true;
  errorMessage: string = '';
  currentStep: number = 1;

  freeShippingRules: FreeShippingRules = {
    minQuantity: 3,
    minOrderValue: 0,
    userGroups: [],
    includedProducts: [],
    includedCategories: [],
    includedGovernorates: [],
    freeShippingEnabled: true,
    codFee: 10,
    communityShippingCost: 70,
    swapShippingCost: 70,
    auctionShippingCost: 70,
    regionCosts: {}
  };

  constructor(
    private authService: AuthService,
    private dataService: DataService,
    private paymentService: PaymentService,
    private freeShippingService: FreeShippingService,
    private promotionService: PromotionService,
    private http: HttpClient,
    private cdr: ChangeDetectorRef,
    private analyticsTrackingService: AnalyticsTrackingService
  ) { }

  calculateDiscountedPrice(price: number, bookId?: string, quantity: number = 1): { discountedPrice: number, discountedQty: number } {
    if (!this.appliedCoupon) return { discountedPrice: price, discountedQty: quantity };

    // Check price range
    const min = this.appliedCoupon.minPrice;
    const max = this.appliedCoupon.maxPrice;
    if ((min && price < min) || (max && price > max)) {
      return { discountedPrice: price, discountedQty: 0 };
    }

    // Handle Quantity Limit Per Product
    let discountedQty = quantity;
    if (this.appliedCoupon.maxQtyPerProduct > 0) {
      discountedQty = Math.min(quantity, this.appliedCoupon.maxQtyPerProduct);
    }

    let finalDiscountedPrice = price;
    if (this.appliedCoupon.discountType === 'percentage') {
      finalDiscountedPrice = price * (1 - this.appliedCoupon.value / 100);
    } else {
      finalDiscountedPrice = Math.max(0, price - this.appliedCoupon.value);
    }

    return { discountedPrice: finalDiscountedPrice, discountedQty: discountedQty };
  }

  loadFreeShippingRules(): void {
    this.freeShippingService.getRules().subscribe({
      next: (rules) => {
        console.log('Free shipping rules loaded:', rules);
        this.freeShippingRules = rules;
        this.codFee = rules.codFee ?? 10;
        this.calculateShippingCost();
      },
      error: (error) => {
        console.error('Error loading free shipping rules:', error);
      }
    });
  }

  get freeShippingMessage(): string {
    if (!this.freeShippingRules.freeShippingEnabled) {
      return '';
    }
    const totalQuantity = this.cartItems.reduce((sum, item) => sum + (item.quantity || 1), 0);
    const totalPrice = this.cartItems.reduce((total, book) => {
      if (book.product_quantity > 0) {
        return total + (parseFloat(book.product_price) * (book.quantity || 1));
      }
      return total;
    }, 0);
    if (totalQuantity >= this.freeShippingRules.minQuantity && totalPrice >= this.freeShippingRules.minOrderValue) {
      return 'لقد حصلت على شحن مجاني';
    } else if (totalQuantity < this.freeShippingRules.minQuantity) {
      return `اشترِ ${this.freeShippingRules.minQuantity - totalQuantity} كتاب${this.freeShippingRules.minQuantity - totalQuantity > 1 ? 'ات' : ''} أو أكثر لتحصل على شحن مجاني`;
    } else if (totalPrice < this.freeShippingRules.minOrderValue) {
      const remainingAmount = this.freeShippingRules.minOrderValue - totalPrice;
      return `أضف ${remainingAmount.toFixed(2)} جنيهًا أو أكثر لتحصل على شحن مجاني`;
    } else {
      return '';
    }
  }

  get isAddressComplete(): boolean {
    if (this.isPickup) return true;
    if (this.isPostOffice) {
      return this.postOfficeGovernorate.trim().length > 0 &&
        this.postOfficeCity.trim().length > 0 &&
        this.postOfficeAddress.trim().length > 0;
    }
    if (!this.editedUserProfile) return false;
    const governorate = this.editedUserProfile?.governorate ?? '';
    const city = this.editedUserProfile?.city ?? '';
    const village = this.editedUserProfile?.village ?? '';
    const phone = this.editedUserProfile?.phone ?? '';
    const phoneValid = this.phoneValid && this.phoneTouched;
    const locationValid = this.locationValid;
    return (
      governorate.trim().length > 0 &&
      city.trim().length > 0 &&
      village.trim().length > 0 &&
      phone.trim().length > 0 &&
      phoneValid &&
      locationValid
    );
  }

  ngOnInit(): void {
    console.log('CheckoutModalComponent initialized');
    this.promotionService.activeCoupon$.subscribe(coupon => {
      this.appliedCoupon = coupon;
      this.calculateTotalPrice();
    });
    this.loadUserProfile();
    this.loadFreeShippingRules();
    this.loadCartItems();
    this.loadBourseOffer();
  }

  loadBourseOffer() {
    this.http.get<{active: boolean, offer?: any}>(`${environment.apiBaseUrl}/bourse/active`).subscribe({
      next: (res) => {
        if (res && res.active && res.offer) {
          this.activeBourseOffer = res.offer;
          
          if (this.cartItems && this.cartItems.some(item => item.isBourse)) {
            this.cartItems = this.cartItems.map(item => {
              if (item.isBourse && String(item.bourseOfferId) === String(res.offer._id)) {
                const bourseBookInfo = res.offer.books.find((b: any) => b.bookId === item.products_id.split(':')[0]);
                if (bourseBookInfo) {
                  item.product_price = bourseBookInfo.boursePrice;
                }
              }
              return item;
            });
            this.calculateShippingCost();
            this.calculateTotalPrice();
            this.cdr.markForCheck();
          }
        }
      },
      error: (err) => {
        console.warn('Failed to load bourse offer in background', err);
      }
    });
  }

  loadUserProfile() {
    this.authService.user$.pipe(take(1)).subscribe(currentUser => {
      if (currentUser && currentUser.id) {
        this.userProfile = currentUser;
        this.editedUserProfile = { ...currentUser };
        this.updateCities();
        this.validateLocation();
        this.calculateShippingCost();
        this.calculateTotalPrice();
        
        if (this.editedUserProfile && this.editedUserProfile.phone) {
          const arabicToEnglishMap: Record<string, string> = {
            '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
            '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
          };
          const normalizedPhone = this.editedUserProfile.phone.replace(/[٠١٢٣٤٥٦٧٨٩]/g, (match) => arabicToEnglishMap[match] || match);
          const egyptPhoneRegex = /^(010|011|012|015)[0-9]{8}$/;
          this.phoneTouched = egyptPhoneRegex.test(normalizedPhone);
          this.phoneValid = this.phoneTouched;
        }
        if (this.userProfile?.postOffice) {
          this.postOfficeGovernorate = this.userProfile.postOffice.governorate || '';
          this.postOfficeCity = this.userProfile.postOffice.city || '';
          this.postOfficeName = this.userProfile.postOffice.name || '';
          this.postOfficeAddress = this.userProfile.postOffice.address || '';
          this.onPostOfficeGovernorateChange();
        }
        this.cdr.markForCheck();

        this.authService.getUserProfile(currentUser.id).subscribe({
          next: (profile) => {
            if (profile) {
              this.userProfile = profile;
              this.editedUserProfile = { ...profile };
              this.updateCities();
              this.validateLocation();
              this.calculateShippingCost();
              this.calculateTotalPrice();
              if (this.editedUserProfile && this.editedUserProfile.phone) {
                const arabicToEnglishMap: Record<string, string> = {
                  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
                  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
                };
                const normalizedPhone = this.editedUserProfile.phone.replace(/[٠١٢٣٤٥٦٧٨٩]/g, (match) => arabicToEnglishMap[match]);
                const egyptPhoneRegex = /^(010|011|012|015)[0-9]{8}$/;
                this.phoneTouched = egyptPhoneRegex.test(normalizedPhone);
                this.phoneValid = this.phoneTouched;
              }
              if (this.userProfile?.postOffice) {
                this.postOfficeGovernorate = this.userProfile.postOffice.governorate || '';
                this.postOfficeCity = this.userProfile.postOffice.city || '';
                this.postOfficeName = this.userProfile.postOffice.name || '';
                this.postOfficeAddress = this.userProfile.postOffice.address || '';
                this.onPostOfficeGovernorateChange();
              }
              this.cdr.markForCheck();
            }
          },
          error: (err) => {
            console.warn('Error fetching user profile in background:', err);
            this.cdr.markForCheck();
          }
        });
      } else {
        this.cdr.markForCheck();
      }
    });
  }

  loadCartItems() {
    console.log('Loading cart items...');
    if (this.customPackage) {
      this.cartItems = this.customPackage.products.map(p => ({
        ...p,
        quantity: 1,
        // Ensure we use the promo context
        product_price: p.product_price // we will override total calculation anyway
      }));
      this.totalPrice = this.customPackage.totalPrice;
      this.isLoading = false;
      this.cdr.markForCheck();
    } else if (this.bookId) {
      this.dataService.getBookById(this.bookId).subscribe({
        next: (book) => {
          if (book) {
            this.cartItems = [{
              ...book,
              quantity: 1
            }];
          } else {
            this.cartItems = [];
          }
          this.calculateShippingCost();
          this.calculateTotalPrice();
          this.isLoading = false;
          this.cdr.markForCheck();
        },
        error: (err) => {
          console.error('Error loading book by id:', err);
          this.cartItems = [];
          this.isLoading = false;
          this.cdr.markForCheck();
        }
      });
    } else {
      this.authService.cartBookIds.subscribe(bookIds => {
        console.log('Received book IDs:', bookIds);
        if (bookIds.length > 0) {
          const uniqueRealIds = Array.from(new Set(bookIds.map(id => id.split(':')[0])));
          const requests = uniqueRealIds.map(id => this.dataService.getBookById(id));
          
          forkJoin(requests).subscribe({
            next: (booksList) => {
              const booksMap = new Map<string, any>();
              booksList.forEach(b => {
                if (b) booksMap.set(String(b.products_id), b);
              });

              const filteredBooks = bookIds.map(idInCart => {
                const isFree = idInCart.endsWith(':free');
                const isBourse = idInCart.includes(':bourse:');
                const realId = idInCart.split(':')[0];
                const bourseOfferId = isBourse ? idInCart.split(':bourse:')[1] : null;

                const bookMatch = booksMap.get(realId);
                if (bookMatch) {
                  let finalPrice = bookMatch.product_price;
                  
                  if (isFree) {
                    finalPrice = 0;
                  } else if (isBourse && this.activeBourseOffer && this.activeBourseOffer._id === bourseOfferId) {
                    const bourseBookInfo = this.activeBourseOffer.books.find((b: any) => b.bookId === realId);
                    if (bourseBookInfo) {
                      finalPrice = bourseBookInfo.boursePrice;
                    }
                  }

                  return {
                    ...bookMatch,
                    products_id: idInCart,
                    product_price: finalPrice,
                    isFree: isFree,
                    isBourse: isBourse,
                    bourseOfferId: bourseOfferId,
                    quantity: bookMatch.quantity ?? 1
                  };
                }
                return null;
              }).filter(b => b !== null);

              this.cartItems = filteredBooks.sort((a, b) => {
                const aQty = a.product_quantity || 0;
                const bQty = b.product_quantity || 0;
                if (aQty > 0 && bQty <= 0) return -1;
                if (aQty <= 0 && bQty > 0) return 1;
                return bQty - aQty;
              });
              this.isLoading = false;
              this.cartItemsLoaded = true;
              this.calculateShippingCost();
              this.calculateTotalPrice();
              this.cdr.markForCheck();
            },
            error: (err) => {
              console.error('Error loading cart items:', err);
              this.isLoading = false;
              this.cdr.markForCheck();
            }
          });
        } else {
          this.cartItems = [];
          this.isLoading = false;
          this.cdr.markForCheck();
        }
      });
    }
  }

  calculateShippingCost(): void {
    if (this.isPickup) {
      this.shippingCost = 0;
      this.calculateTotalPrice();
      return;
    }
    if (this.isPostOffice) {
      const governorateName = this.editedUserProfile?.governorate || this.userProfile?.governorate;
      if (governorateName) {
        const governorate = this.governorates.find(g => g.governorate_name === governorateName);
        if (governorate && governorate.post_office_cost) {
          this.shippingCost = parseFloat(governorate.post_office_cost);
        } else {
          this.shippingCost = 0;
        }
      } else {
        this.shippingCost = 0;
      }
      this.calculateTotalPrice();
      return;
    }
    

    const items = this.checkOutItems.filter(item => !this.isDigitalItem(item));
    console.log('[DEBUG-SHIPPING] Total physical items in checkout:', items.length);
    
    // Split items for free shipping check: only platform-shipped items (internal or knoozbook)
    const platformItems = items.filter(item => {
      // Platform items are:
      // 1. Items with 'knoozbook' method (even if from a merchant)
      // 2. Items with no method specified (defaults to platform)
      // 3. Internal items that ARE NOT explicitly marked as 'merchant' method
      const isExplicitMerchant = item.shippingMethod === 'merchant';
      const isKnoozMethod = item.shippingMethod === 'knoozbook' || !item.shippingMethod;
      const internal = this.isInternalItem(item);
      
      const isPlatform = isKnoozMethod || (internal && !isExplicitMerchant);
      
      console.log(`[DEBUG-SHIPPING] Item: ${item.product_name}, Internal: ${internal}, Method: ${item.shippingMethod}, IsPlatform: ${isPlatform}`);
      return isPlatform;
    });

    const platformQuantity = platformItems.reduce((sum, item) => sum + (item.quantity || 1), 0);
    const platformPrice = platformItems.reduce((total, book) => {
      return total + (parseFloat(book.product_price) * (book.quantity || 1));
    }, 0);

    const isPlatformShippingFree = (platformQuantity >= this.freeShippingRules.minQuantity && platformPrice >= this.freeShippingRules.minOrderValue);
    
    const governorateName = this.editedUserProfile?.governorate || this.userProfile?.governorate;
    if (!governorateName) {
      console.warn('Shipping calculation failed: governorateName is missing');
      this.shippingCost = 0;
      this.calculateTotalPrice();
      return;
    }

    // Calculate Platform Base Cost
    let platformShippingCost = 0;
    if (platformItems.length > 0) {
      platformShippingCost = isPlatformShippingFree ? 0 : this._getPlatformShippingRate(governorateName);
      console.log(`[DEBUG-SHIPPING] Platform base cost: ${platformShippingCost} (Free: ${isPlatformShippingFree})`);
    }

    // Handle Independent Merchants (Cumulative)
    this.handleMerchantShippingCumulative(items, governorateName, platformShippingCost);
  }

  private handleMerchantShippingCumulative(items: any[], governorateName: string, platformBaseCost: number): void {
    const uniqueMerchants = new Map<string, any>();
    this.merchantShippers = [];

    items.forEach(item => {
      const mid = item.merchantId;
      const id = typeof mid === 'object' ? (mid._id || mid.id || '').toString() : (mid || '').toString();
      const isInternal = this.isInternalItem(item);
      
      // An item ONLY triggers independent merchant shipping if:
      // 1. It is explicitly marked as 'merchant' shipping method
      // 2. AND it is NOT considered internal (isInternalItem handles 'knoozbook' method check)
      if (item.shippingMethod === 'merchant' && !isInternal) {
        const mName = item.merchantName || item.name || 'تاجر مستقل';
        
        // If it's internal (Kenouz/Admin) and they chose 'merchant' shipping,
        // we might want to skip the alert name per previous feedback, 
        // but for calculation it MUST be here.
        
        console.log(`[DEBUG-SHIPPING] Found merchant item: ${item.product_name}, Merchant: ${mName}, ID: ${id}`);
        if (!uniqueMerchants.has(id)) {
          uniqueMerchants.set(id, mid);
          // Only add to display list if it's NOT the platform/internal merchant
          // to avoid "Shipped by Kenouz" warning if they are just the admin.
          if (!isInternal && !this.merchantShippers.includes(mName)) {
            this.merchantShippers.push(mName);
          }
        }
      }
    });

    let totalShipping = platformBaseCost;
    console.log('[DEBUG-SHIPPING] Unique independent merchants found:', uniqueMerchants.size);

    if (uniqueMerchants.size > 0) {
      const profileRequests = Array.from(uniqueMerchants.values()).map(mid => this.authService.getUserProfile(mid));
      
      forkJoin(profileRequests).subscribe({
        next: (profiles: any[]) => {
          profiles.forEach((profile, index) => {
            const mName = this.merchantShippers[index] || 'Unknown Merchant';
            console.log(`[DEBUG-SHIPPING] Checking rates for ${mName}:`, profile?.shippingRates);
            console.log(`[DEBUG-SHIPPING] Looking for governorate: "${governorateName}"`);
            
            if (profile?.shippingRates?.length > 0) {
              const mRate = profile.shippingRates.find((r: any) => {
                const match = r.governorate === governorateName;
                console.log(`[DEBUG-SHIPPING] Comparing "${r.governorate}" vs "${governorateName}" -> ${match}`);
                return match;
              });
              
              if (mRate) {
                const rateVal = parseFloat(mRate.rate);
                console.log(`[DEBUG-SHIPPING] Found custom rate for ${mName}: ${rateVal}`);
                totalShipping += rateVal;
              } else {
                const fallback = this._getPlatformShippingRate(governorateName);
                console.log(`[DEBUG-SHIPPING] Merchant ${mName} has no rate for "${governorateName}", using fallback: ${fallback}`);
                totalShipping += fallback;
              }
            } else {
              const fallback = this._getPlatformShippingRate(governorateName);
              console.log(`[DEBUG-SHIPPING] Merchant ${mName} has no shipping rates defined, using fallback: ${fallback}`);
              totalShipping += fallback;
            }
          });
          console.log('[DEBUG-SHIPPING] Final calculated cumulative shippingCost:', totalShipping);
          this.shippingCost = totalShipping;
          this.calculateTotalPrice();
        },
        error: (err) => {
          console.error('[DEBUG-SHIPPING] Error fetching merchant profiles:', err);
          const fallbackTotal = totalShipping + (uniqueMerchants.size * this._getPlatformShippingRate(governorateName));
          this.shippingCost = fallbackTotal;
          this.calculateTotalPrice();
        }
      });
    } else {
      console.log('[DEBUG-SHIPPING] No independent merchants, using base cost:', totalShipping);
      this.shippingCost = totalShipping;
      this.calculateTotalPrice();
    }
  }



  private _getPlatformShippingRate(governorateName: string): number {
    const governorate = this.governorates.find(g => g.governorate_name === governorateName);
    if (governorate) {
      const region = governorate.region;
      if (region && this.freeShippingRules.regionCosts && this.freeShippingRules.regionCosts[region]) {
        return this.freeShippingRules.regionCosts[region];
      } else if (governorate.shipping_cost) {
        return parseFloat(governorate.shipping_cost);
      }
    }
    return 0;
  }

  private _applyDefaultShipping(governorateName: string): void {
    this.shippingCost = this._getPlatformShippingRate(governorateName);
    this.calculateTotalPrice();
  }

  calculateTotalPrice(): void {
    let discountedProductCount = 0;
    const maxProducts = this.appliedCoupon?.maxProducts || 0;

    const itemsTotal = this.customPackage ? this.customPackage.totalPrice : this.cartItems.reduce((total, book) => {
      if (book.isFree) {
        return total + 0;
      }

      // Bourse items: use bourse price directly, no coupon discount
      if (book.isBourse) {
        const price = parseFloat(book.product_price);
        const qty = book.quantity || 1;
        return total + (price * qty);
      }

      if (book.product_quantity > 0 || this.isDigitalItem(book)) {
        const price = parseFloat(book.product_price);
        const qty = book.quantity || 1;

        // If maxProducts limit reached, don't apply discount to this item
        if (this.appliedCoupon && maxProducts > 0 && discountedProductCount >= maxProducts) {
          return total + (price * qty);
        }

        const { discountedPrice, discountedQty } = this.calculateDiscountedPrice(price, book.products_id, qty);

        // If a discount was actually applied (price or qty changed)
        if (this.appliedCoupon && (discountedPrice !== price) && discountedQty > 0) {
          discountedProductCount++;
          const discountedPart = discountedPrice * discountedQty;
          const normalPart = price * (qty - discountedQty);
          return total + discountedPart + normalPart;
        }

        return total + (price * qty);
      }
      return total;
    }, 0);
    this.totalPrice = itemsTotal + this.shippingCost;

    // Wallet Logic
    if (this.useWallet && (this.userProfile?.referralBalance || 0) > 0) {
      this.walletDiscount = Math.min(this.totalPrice, this.userProfile!.referralBalance!);
      this.finalTotal = this.totalPrice - this.walletDiscount;
    } else {
      this.walletDiscount = 0;
      this.finalTotal = this.totalPrice;
    }
  }

  toggleWallet() {
    this.useWallet = !this.useWallet;
    this.calculateTotalPrice();
  }

  get hasPurchasableItems(): boolean {
    if (this.customPackage && this.customPackage.products && this.customPackage.products.length > 0) {
      return true;
    }
    return this.cartItems.some(item => item.product_quantity > 0 || this.isDigitalItem(item));
  }

  get hasMerchantProducts(): boolean {
    return this.checkOutItems.some(item => {
      // It's a merchant product if it's NOT internal
      const isInternal = (it: any): boolean => {
        const mid = it.merchantId;
        const mName = it.merchantName;
        const mRole = it.merchantRole;
        if (!mid) return true;
        if (mName === 'تاجر كرماوي' || mName === 'تاجر كنوز' || mRole === 'admin') return true;
        const internalIds = ['Kenouz', 'admin', 'admin__karim_mohamed__'];
        const id = typeof mid === 'object' ? (mid._id || mid.id || '').toString() : mid.toString();
        const role = (mid && typeof mid === 'object' ? mid.role : '') || mRole || '';
        if (role === 'admin') return true;
        return internalIds.some(iid => iid.toLowerCase() === id.toLowerCase());
      };
      return !isInternal(item);
    });
  }

  get pickupLocationText(): string {
    return this.hasMerchantProducts ? 'استلام مجاني من التاجر' : 'استلام مجاني من المكتبة';
  }

  onClose(): void {
    this.close.emit();
  }

  openAccountModal(): void {
    // Close checkout and let parent handle login/register modal
    this.onClose();
    // Trigger login modal via auth service or navigation
    setTimeout(() => {
      const loginBtn = document.querySelector('[data-action="open-login"]') as HTMLElement;
      if (loginBtn) loginBtn.click();
    }, 300);
  }

  navigateToLogin(): void {
    window.location.href = '/login';
  }

  decreaseQuantity(item: any): void {
    if (!item.quantity) item.quantity = 1;

    if (item.quantity <= 1) {
      this.showAlert(item, 'الحد الأدنى للكمية هو 1');
      return;
    }

    item.quantity--;
    this.calculateShippingCost();
    this.calculateTotalPrice();
  }

  increaseQuantity(item: any): void {
    if (!item.quantity) item.quantity = 1;

    // Allow increasing quantity beyond available stock with warning
    if (item.quantity >= item.product_quantity) {
      this.showAlert(item, 'تنبيه: الكمية المطلوبة تتجاوز المتوفر حالياً (' + item.product_quantity + '). قد يكون هناك تأخير في التوصيل.');
    }

    item.quantity++;
    this.calculateShippingCost();
    this.calculateTotalPrice();
  }

  showAlert(item: any, msg: string): void {
    if (!item) return;

    item.message = msg;
    item.showMessage = true;

    setTimeout(() => {
      if (item) {
        item.showMessage = false;
      }
    }, 2000);
  }

  onEditAddress() {
    this.isEditingAddress = true;
  }

  cancelEditAddress() {
    this.isEditingAddress = false;
    if (this.userProfile && this.editedUserProfile) {
      this.editedUserProfile = { ...this.userProfile };
      this.calculateShippingCost();
      this.calculateTotalPrice();
    }
  }

  onDeliveryTypeChange() {
    this.isPickup = this.deliveryType === 'pickup';
    this.isPostOffice = this.deliveryType === 'postOffice';
    if (this.isPostOffice && this.userProfile) {
      this.postOfficeGovernorate = this.userProfile!.governorate || '';
      this.postOfficeCity = this.userProfile!.city || '';
      this.onPostOfficeGovernorateChange();
      this.isEditingPostOffice = false;
    } else {
      this.postOfficeName = '';
      this.postOfficeGovernorate = '';
      this.postOfficeCity = '';
      this.postOfficeAddress = '';
      this.postOfficeCities = [];
      this.isEditingPostOffice = false;
    }
    this.calculateShippingCost();
    this.calculateTotalPrice();
    this.isAddressConfirmed = false;
  }

  onPostOfficeGovernorateChange() {
    const selectedGov = this.governorates.find(g => g.governorate_name === this.postOfficeGovernorate);
    this.postOfficeCities = selectedGov ? selectedGov.cities : [];
    if (!this.postOfficeCities.includes(this.postOfficeCity)) {
      this.postOfficeCity = '';
    }
  }

  onGovernorateChange() {
    if (this.editedUserProfile) {
      const selectedGov = this.governorates.find(g => g.governorate_name === this.editedUserProfile!.governorate);
      this.cities = selectedGov ? selectedGov.cities : [];
      if (!this.cities.includes(this.editedUserProfile.city)) {
        this.editedUserProfile.city = '';
      }
      this.validateLocation();
      this.calculateShippingCost();
      this.calculateTotalPrice();
    }
  }

  updateCities() {
    if (this.editedUserProfile) {
      const selectedGov = this.governorates.find(g => g.governorate_name === this.editedUserProfile!.governorate);
      this.cities = selectedGov ? selectedGov.cities : [];
    }
  }

  validatePhone() {
    if (!this.editedUserProfile) return;
    // Convert Arabic numerals to English numerals
    const arabicToEnglishMap: Record<string, string> = {
      '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
      '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
    };
    const normalizedPhone = this.editedUserProfile.phone.replace(/[٠١٢٣٤٥٦٧٨٩]/g, (match) => arabicToEnglishMap[match] || match);
    const egyptPhoneRegex = /^(010|011|012|015)[0-9]{8}$/;
    this.phoneTouched = true;
    this.phoneValid = egyptPhoneRegex.test(normalizedPhone);
  }

  validateLocation() {
    if (!this.editedUserProfile) return false;
    const govValid = this.governorates.some(g => g.governorate_name === this.editedUserProfile!.governorate);
    const cityValid = this.cities.includes(this.editedUserProfile.city);
    this.locationValid = govValid && cityValid;
    return this.locationValid;
  }

  saveEditAddress() {
    if (!this.editedUserProfile) return;

    this.errorMessage = '';
    this.validatePhone();
    this.validateLocation();

    if (!this.phoneValid || !this.locationValid) {
      return;
    }

    // Convert phone number to English numerals before saving
    const arabicToEnglishMap: Record<string, string> = {
      '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
      '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9'
    };
    this.editedUserProfile.phone = this.editedUserProfile.phone.replace(/[٠١٢٣٤٥٦٧٨٩]/g, (match) => arabicToEnglishMap[match] || match);

    this.userProfile = { ...this.editedUserProfile };
    this.isEditingAddress = false;

    this.dataService.updateUserProfile(this.userProfile).subscribe({
      next: () => {
        console.log('User profile updated successfully');
        this.errorMessage = '';
        if (this.isPostOffice) {
          this.postOfficeGovernorate = this.userProfile!.governorate || '';
          this.postOfficeCity = this.userProfile!.city || '';
          this.onPostOfficeGovernorateChange();
        }
      },
      error: (error: any) => {
        console.error('Error updating user profile:', error);
        this.errorMessage = 'حدث خطأ أثناء تحديث البيانات، يرجى المحاولة مرة أخرى';
      }
    });
  }

  onEditPostOffice() {
    this.isEditingPostOffice = true;
  }

  cancelEditPostOffice() {
    this.isEditingPostOffice = false;
    if (this.userProfile) {
      this.postOfficeGovernorate = this.userProfile.governorate || '';
      this.postOfficeCity = this.userProfile.city || '';
      this.onPostOfficeGovernorateChange();
    }
  }

  saveEditPostOffice() {
    if (!this.userProfile) return;

    const govValid = this.governorates.some(g => g.governorate_name === this.postOfficeGovernorate);
    const cityValid = this.postOfficeCities.includes(this.postOfficeCity);
    const addressValid = this.postOfficeAddress.trim().length > 0;
    const nameValid = this.postOfficeName.trim().length > 0;

    if (!govValid || !cityValid) {
      alert('يرجى اختيار محافظة ومدينة صحيحة');
      return;
    }

    if (!addressValid || !nameValid) {
      alert('يرجى إدخال اسم المكتب وعنوانه');
      return;
    }

    this.userProfile.postOffice = {
      name: this.postOfficeName,
      address: this.postOfficeAddress,
      governorate: this.postOfficeGovernorate,
      city: this.postOfficeCity
    };

    this.editedUserProfile = { ...this.userProfile };
    this.isEditingPostOffice = false;

    this.dataService.updateUserProfile(this.userProfile).subscribe({
      next: () => console.log('Post office details saved to user profile.'),
      error: (err: any) => console.error('Failed to save post office details:', err)
    });
  }

  confirmAndSubmitOrder(): void {
    if (this.isProcessing) return;
    
    this.errorMessage = '';

    if (!this.isPickup) {
      if (this.isPostOffice) {
        const govValid = this.governorates.some(g => g.governorate_name === this.postOfficeGovernorate);
        const cityValid = this.postOfficeCities.includes(this.postOfficeCity);
        const addressValid = this.postOfficeAddress.trim().length > 0;
        const nameValid = this.postOfficeName.trim().length > 0;

        if (!govValid || !cityValid || !addressValid || !nameValid) {
          this.errorMessage = 'يرجى إدخال جميع تفاصيل مكتب البريد بشكل صحيح.';
          return;
        }
        
        if (this.userProfile) {
          this.userProfile.postOffice = {
            name: this.postOfficeName,
            address: this.postOfficeAddress,
            governorate: this.postOfficeGovernorate,
            city: this.postOfficeCity
          };
        }
      } else {
        if (!this.editedUserProfile) return;
        this.validatePhone();
        this.validateLocation();
        
        if (!this.phoneValid) {
          this.errorMessage = 'رقم الهاتف غير صالح. يجب أن يتكون من 11 رقماً ويبدأ بـ 010 أو 011 أو 012 أو 015.';
          return;
        }
        
        if (!this.locationValid) {
          this.errorMessage = 'يرجى اختيار المحافظة والمدينة بشكل صحيح.';
          return;
        }
        
        if (!this.editedUserProfile.village || this.editedUserProfile.village.trim().length === 0) {
          this.errorMessage = 'يرجى إدخال تفاصيل العنوان (الشارع / المنطقة / رقم المنزل).';
          return;
        }

        this.userProfile = { ...this.editedUserProfile };
      }
    }

    this.isProcessing = true;

    // Save profile data to backend dynamically before placing the order
    if (this.userProfile && !this.isPickup) {
      this.dataService.updateUserProfile(this.userProfile).subscribe({
        next: () => {
          console.log('User profile updated successfully on order submit.');
          this.authService.setUser(this.userProfile);
          this.proceedToPurchase();
        },
        error: (error: any) => {
          console.error('Error updating user profile before order submit:', error);
          this.proceedToPurchase(); // Proceed with purchase anyway even if profile save fails
        }
      });
    } else {
      this.proceedToPurchase();
    }
  }

  private proceedToPurchase(): void {
    if (this.finalTotal <= 0) {
      this.executePurchase();
    } else if (this.paymentMethod === 'cod') {
      if (this.isPickup) {
        this.codFee = 0;
        this.finalConfirmCOD();
      } else {
        this.showCodConfirmation = true;
        this.isProcessing = false;
      }
    } else {
      this.executePurchase();
    }
  }

  completePurchase(): void {
    this.confirmAndSubmitOrder();
  }

  executePurchase(): void {
    this.showPurchaseConfirmation = false;

    // Use standardized checkOutItems getter supporting digital products
    const purchasedItems = this.checkOutItems.filter(item => (item.product_quantity > 0 || this.isDigitalItem(item) || this.customPackage));

    const purchasedBookIds = purchasedItems.map(item => item.products_id);

    this.authService.user$.pipe(take(1)).subscribe(currentUser => {
      if (currentUser) {
        console.log('[Checkout] Preparing order data...');
        const referralCode = localStorage.getItem('referralCode');
        const bookId = localStorage.getItem('referralBookId');
        console.log(`[Checkout] Retrieved from localStorage - referralCode: ${referralCode}, bookId: ${bookId}`);

        let address = '';
        if (this.isPickup) {
          address = this.pickupLocation;
        } else if (this.isPostOffice) {
          address = `شحن عبر مكاتب البريد: ${this.postOfficeGovernorate}, ${this.postOfficeCity}, ${this.postOfficeAddress}, اسم المكتب: ${this.postOfficeName}, رقم الهاتف: ${this.userProfile?.phone}`;
        } else {
          address = `${this.editedUserProfile?.governorate}, ${this.editedUserProfile?.city}, ${this.editedUserProfile?.village}, رقم الهاتف: ${this.userProfile?.phone}`;
        }

        const orderData = {
          userId: currentUser.id,
          products: purchasedItems.map(item => ({
            bookId: item.products_id,
            bookName: item.product_name,
            quantity: item.quantity || 1,
            price: item.isFree ? 0 : this.calculateDiscountedPrice(parseFloat(item.product_price), item.products_id, item.quantity || 1).discountedPrice
          })),
          shippingCost: this.shippingCost,
          totalAmount: this.totalPrice,
          merchantId: purchasedItems[0]?.merchantId || (this.customPackage ? 'Kenouz' : undefined),
          address: address,
          isPickup: this.isPickup,
          pickupLocation: this.isPickup ? this.pickupLocation : null,
          isPostOffice: this.isPostOffice,
          postOfficeGovernorate: this.isPostOffice ? this.postOfficeGovernorate : null,
          postOfficeCity: this.isPostOffice ? this.postOfficeCity : null,
          postOfficeAddress: this.isPostOffice ? this.postOfficeAddress : null,
          postOfficeName: this.isPostOffice ? this.postOfficeName : null,
          phone: this.userProfile?.phone,
          referralCode: referralCode,
          couponCode: this.appliedCoupon?.code,
          bookId: bookId,
          useWallet: this.useWallet,
          shippingMethod: purchasedItems[0]?.shippingMethod || 'knoozbook'
        };

        console.log('[Checkout] Submitting order with data:', orderData);
        this.dataService.submitOrder(orderData).subscribe({
          next: (response: any) => {
            if (referralCode) {
              localStorage.removeItem('referralCode');
              localStorage.removeItem('referralBookId');
            }

            const orderId = response.orderId;
            const currency = 'EGP';
            const merchantRedirect = environment.paymentCallbackUrl;


            if (orderId && this.userProfile && this.userProfile.email) {
              // FOR ZERO TOTAL ORDERS: Complete directly
              if (this.finalTotal <= 0) {
                console.log('[Checkout] Zero total detected, completing order skipping payment');
                if (referralCode) {
                  localStorage.removeItem('referralCode');
                  localStorage.removeItem('referralBookId');
                }
                this.promotionService.setActiveCoupon(null);
                this.isProcessing = false;
                this.showSuccessMessage = true;
                setTimeout(() => {
                  this.onClose();
                  window.location.href = '/requests';
                }, 2000);
                return;
              }

              this.paymentService.createPayment(orderId, this.finalTotal, currency, this.userProfile.email, merchantRedirect).subscribe({
                next: (paymentResponse: any) => {
                  if (paymentResponse.sessionUrl) {
                    this.paymentUrl = paymentResponse.sessionUrl;
                    this.showPaymentModal = true;
                    this.isProcessing = false;
                  } else {
                    console.error('[Payment] No sessionUrl in response:', paymentResponse);
                    this.errorMessage = 'فشل في الحصول على رابط الدفع. يرجى المحاولة مرة أخرى.';
                    this.isProcessing = false;
                  }
                },
                error: (paymentError: any) => {
                  // Log full error for debugging
                  console.error('[Payment] Error creating payment session:', paymentError);
                  const backendError = paymentError?.error;
                  if (backendError?.kashierError) {
                    console.error('[Payment] Kashier Error Details:', JSON.stringify(backendError.kashierError));
                    console.error('[Payment] Kashier HTTP Status:', backendError.kashierStatus);
                  }
                  
                  // Build user-friendly message
                  let msg = 'حدث خطأ أثناء إنشاء طلب الدفع، يرجى المحاولة مرة أخرى.';
                  if (backendError?.error === 'Invalid payment amount') {
                    msg = 'قيمة الطلب غير صحيحة. يرجى التحقق من السلة والمحاولة مجدداً.';
                  } else if (backendError?.error === 'User not found for this order') {
                    msg = 'لم يتم العثور على الطلب. يرجى تسجيل الدخول والمحاولة مجدداً.';
                  } else if (backendError?.error === 'Order not found') {
                    msg = 'لم يتم العثور على الطلب. يرجى المحاولة مجدداً.';
                  } else if (backendError?.error === 'Payment provider timeout. Please try again.') {
                    msg = 'انتهت مهلة الاتصال ببوابة الدفع. يرجى المحاولة مرة أخرى.';
                  } else if (backendError?.error === 'Kashier payment session failed') {
                    msg = 'فشل الاتصال ببوابة الدفع. يرجى المحاولة لاحقاً أو التواصل مع الدعم.';
                  } else if (paymentError?.status === 0 || paymentError?.status === 504) {
                    msg = 'لا يوجد اتصال بالسيرفر. يرجى التحقق من اتصال الإنترنت والمحاولة مجدداً.';
                  }
                  
                  this.errorMessage = msg;
                  this.isProcessing = false;
                }
              });
            } else {
              alert('بيانات الطلب غير مكتملة للدفع');
              this.isProcessing = false;
            }
          },
          error: (err) => {
            alert('حدث خطأ أثناء إتمام الشراء، يرجى المحاولة مرة أخرى');
            this.isProcessing = false;
          }
        });
      } else {
        alert('يجب تسجيل الدخول لإتمام الشراء');
      }
    });
  }

  cancelPurchase(): void {
    this.showPurchaseConfirmation = false;
    this.isProcessing = false;
  }

  executeCashOnDelivery(): void {
    if (this.isPickup) {
      // No COD fee for library pickup — proceed directly
      this.codFee = 0;
      this.finalConfirmCOD();
    } else {
      this.showCodConfirmation = true;
    }
  }

  cancelCodConfirmation(): void {
    this.showCodConfirmation = false;
  }

  finalConfirmCOD(): void {
    this.showCodConfirmation = false;
    this.showPurchaseConfirmation = false;
    this.isProcessing = true;

    // Use standardized checkOutItems getter supporting digital products
    const purchasedItems = this.checkOutItems.filter(item => (item.product_quantity > 0 || this.isDigitalItem(item) || this.customPackage));

    const purchasedBookIds = purchasedItems.map(item => item.products_id);

    this.authService.user$.pipe(take(1)).subscribe(currentUser => {
      if (currentUser) {
        console.log('[Checkout] Preparing COD order data...');
        const referralCode = localStorage.getItem('referralCode');
        const bookId = localStorage.getItem('referralBookId');
        console.log(`[Checkout] Retrieved from localStorage - referralCode: ${referralCode}, bookId: ${bookId}`);

        let address = '';
        if (this.isPickup) {
          address = this.pickupLocation;
        } else if (this.isPostOffice) {
          address = `شحن عبر مكاتب البريد: ${this.postOfficeGovernorate}, ${this.postOfficeCity}, ${this.postOfficeAddress}, اسم المكتب: ${this.postOfficeName}, رقم الهاتف: ${this.userProfile?.phone}`;
        } else {
          address = `${this.editedUserProfile?.governorate}, ${this.editedUserProfile?.city}, ${this.editedUserProfile?.village}, رقم الهاتف: ${this.userProfile?.phone}`;
        }

        const orderData = {
          userId: currentUser.id,
          products: purchasedItems.map(item => ({
            bookId: item.products_id,
            bookName: item.product_name,
            quantity: item.quantity || 1,
            price: item.isFree ? 0 : this.calculateDiscountedPrice(parseFloat(item.product_price), item.products_id, item.quantity || 1).discountedPrice
          })),
          shippingCost: this.shippingCost,
          merchantId: purchasedItems[0]?.merchantId || (this.customPackage ? 'Kenouz' : undefined),
          address: address,
          isPickup: this.isPickup,
          pickupLocation: this.isPickup ? this.pickupLocation : null,
          isPostOffice: this.isPostOffice,
          postOfficeGovernorate: this.isPostOffice ? this.postOfficeGovernorate : null,
          postOfficeCity: this.isPostOffice ? this.postOfficeCity : null,
          postOfficeAddress: this.isPostOffice ? this.postOfficeAddress : null,
          postOfficeName: this.isPostOffice ? this.postOfficeName : null,
          phone: this.userProfile?.phone,
          referralCode: referralCode,
          couponCode: this.appliedCoupon?.code,
          bookId: bookId,
          useWallet: this.useWallet,
          paymentMethod: 'cod',
          codFee: this.codFee,
          totalAmount: this.totalPrice + this.codFee,
          shippingMethod: purchasedItems[0]?.shippingMethod || 'knoozbook'
        };

        console.log('[Checkout] Submitting COD order with data:', orderData);
        this.dataService.submitOrder(orderData).subscribe({
          next: (response: any) => {
            if (referralCode) {
              localStorage.removeItem('referralCode');
              localStorage.removeItem('referralBookId');
            }
            this.onClose();
            window.location.href = '/requests';
          },
          error: (err) => {
            alert('حدث خطأ أثناء إتمام الشراء، يرجى المحاولة مرة أخرى');
            this.isProcessing = false;
          }
        });
      } else {
        alert('يجب تسجيل الدخول لإتمام الشراء');
      }
    });
  }

  getBookImageUrl(book: any): string {
    return this.dataService.getBookImageUrl(book);
  }

  onPaymentModalClose(): void {
    if (confirm('هل أنت متأكد من إلغاء عملية الدفع؟ سيظل طلبك معلقاً في قائمة الطلبات.')) {
      this.showPaymentModal = false;
      this.paymentUrl = '';
      this.onClose(); // Close the checkout modal too
      window.location.href = '/requests'; // Redirect to requests to see the pending order
    }
  }

  onPaymentComplete(success: boolean): void {
    this.showPaymentModal = false;
    this.paymentUrl = '';

    if (success) {
      alert('تم الدفع بنجاح! سيتم توجيهك إلى صفحة طلباتك.');
      this.onClose();
      window.location.href = '/requests';
    } else {
      alert('فشلت عملية الدفع أو تم إلغاؤها.');
    }
  }

}
