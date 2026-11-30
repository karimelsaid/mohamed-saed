import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Allocates the next human-readable document number for the current year, for
 * example `INV-2026-0007`. Must run inside the same transaction as the record
 * that consumes the number so a rollback also releases the increment.
 */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  key: string,
  prefix: string,
): Promise<string> {
  const year = new Date().getFullYear();
  const sequence = await tx.documentSequence.upsert({
    where: { key: `${key}:${year}` },
    create: { key: `${key}:${year}`, value: 1 },
    update: { value: { increment: 1 } },
  });

  return `${prefix}-${year}-${String(sequence.value).padStart(4, '0')}`;
}
