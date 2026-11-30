import { BadRequestException } from '@nestjs/common';

export interface DocumentLineInput {
  descriptionAr: string;
  descriptionEn: string;
  quantity?: number;
  unitPriceMinor?: number;
  sortOrder?: number;
}

export interface DocumentLineTotals {
  descriptionAr: string;
  descriptionEn: string;
  quantity: number;
  unitPriceMinor: bigint;
  totalMinor: bigint;
  sortOrder: number;
}

export interface DocumentTotals {
  subtotalMinor: bigint;
  discountMinor: bigint;
  taxRateBps: number;
  taxMinor: bigint;
  totalMinor: bigint;
  items: DocumentLineTotals[];
}

/**
 * Computes proposal and invoice totals in integer minor units. Tax is expressed
 * in basis points and rounded half-up: `(taxable * bps + 5000) / 10000`.
 */
export function computeDocumentTotals(
  items: DocumentLineInput[],
  discountMinor: number,
  taxRateBps: number,
): DocumentTotals {
  const normalized = items.map((item, index) => {
    const quantity = item.quantity ?? 1;
    const unitPriceMinor = BigInt(item.unitPriceMinor ?? 0);
    const totalMinor = unitPriceMinor * BigInt(quantity);

    return {
      descriptionAr: item.descriptionAr.trim(),
      descriptionEn: item.descriptionEn.trim(),
      quantity,
      unitPriceMinor,
      totalMinor,
      sortOrder: item.sortOrder ?? index + 1,
    };
  });

  const subtotalMinor = normalized.reduce((sum, item) => sum + item.totalMinor, 0n);
  const discount = BigInt(discountMinor);

  if (discount > subtotalMinor) {
    throw new BadRequestException('Discount cannot exceed the subtotal');
  }

  const taxable = subtotalMinor - discount;
  const taxMinor = (taxable * BigInt(taxRateBps) + 5000n) / 10_000n;

  return {
    subtotalMinor,
    discountMinor: discount,
    taxRateBps,
    taxMinor,
    totalMinor: taxable + taxMinor,
    items: normalized,
  };
}
