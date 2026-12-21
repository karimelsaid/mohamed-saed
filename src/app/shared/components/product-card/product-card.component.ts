import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faCartPlus, faCheck, faCoins, faHeart, faShareAlt, faStar } from '@fortawesome/free-solid-svg-icons';
import { faHeart as faHeartRegular, faStar as faStarRegular } from '@fortawesome/free-regular-svg-icons';
import { Book } from '../../../book';

@Component({
  selector: 'app-product-card',
  standalone: true,
  imports: [CommonModule, RouterModule, FontAwesomeModule],
  templateUrl: './product-card.component.html',
  styles: [`
    :host {
      display: block;
      height: 100%;
    }
  `]
})
export class ProductCardComponent {
  @Input({ required: true }) product!: Book;
  @Input({ required: true }) imageUrl: string = 'assets/image/book-placeholder.jpg';
  @Input({ required: true }) route: any[] = ['/'];

  @Input() averageRating: number = 0;
  @Input() ratingCount: number = 0;
  @Input() showRating: boolean = true;
  @Input() isFavorite: boolean = false;
  @Input() isInCart: boolean = false;
  @Input() isAffiliate: boolean = false;
  @Input() showShare: boolean = false;
  @Input() showMerchant: boolean = false;
  @Input() merchantLogoUrl: string = '';
  @Input() showPublisher: boolean = false;
  @Input() displayPrice?: number;
  @Input() originalPrice?: number;
  @Input() coins?: number;
  @Input() badgeLabel?: string;
  @Input() showCoins: boolean = true;

  @Output() cardClick = new EventEmitter<Book>();
  @Output() favoriteClick = new EventEmitter<string>();
  @Output() cartClick = new EventEmitter<string>();
  @Output() shareClick = new EventEmitter<Book>();
  @Output() affiliateClick = new EventEmitter<{ product: Book; event: MouseEvent }>();

  faHeart = faHeart;
  faHeartRegular = faHeartRegular;
  faCartPlus = faCartPlus;
  faCheck = faCheck;
  faStar = faStar;
  faStarRegular = faStarRegular;
  faShareAlt = faShareAlt;
  faCoins = faCoins;

  readonly stars = [1, 2, 3, 4, 5];

  get effectivePrice(): number {
    return this.displayPrice !== undefined ? this.displayPrice : Number(this.product?.product_price) || 0;
  }

  get effectiveOriginalPrice(): number {
    if (this.originalPrice !== undefined) {
      return this.originalPrice;
    }
    return Number(this.product?.product_price_before_discount) || 0;
  }

  get hasDiscountPrice(): boolean {
    return this.effectiveOriginalPrice > this.effectivePrice;
  }

  get merchantRoute(): string[] {
    const clean = (this.product?.merchantName || '').trim().split(' ').join('');
    return ['/', clean];
  }

  onCardClick(): void {
    this.cardClick.emit(this.product);
  }

  onFavoriteClick(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    this.favoriteClick.emit(this.product.products_id);
  }

  onCartClick(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    this.cartClick.emit(this.product.products_id);
  }

  onShareClick(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    this.shareClick.emit(this.product);
  }

  onAffiliateClick(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    this.affiliateClick.emit({ product: this.product, event });
  }

  onImageError(event: Event): void {
    const img = event.target as HTMLImageElement | null;
    if (img && !img.src.includes('book-placeholder.jpg')) {
      img.src = 'assets/image/book-placeholder.jpg';
    }
  }
}
