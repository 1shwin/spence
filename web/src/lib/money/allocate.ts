import { assertAmount, compareIds, MoneyError, toSafeNumber } from './number';

export type MemberId = string;

/**
 * Divides `total` in proportion to `weights` so the parts add up exactly.
 * Leftover units go to the largest fractional remainders, then by member ID.
 */
export function allocate(
  total: number,
  weights: ReadonlyMap<MemberId, bigint>,
): Map<MemberId, number> {
  assertAmount(total, 'Total');
  let weightSum = 0n;
  for (const weight of weights.values()) {
    if (weight < 0n) throw new MoneyError('Weights cannot be negative');
    weightSum += weight;
  }
  if (weightSum === 0n) throw new MoneyError('At least one person must have a share');

  const parts = [...weights].map(([id, weight]) => {
    const scaled = BigInt(total) * weight;
    return { id, amount: scaled / weightSum, remainder: scaled % weightSum };
  });
  let leftover = BigInt(total) - parts.reduce((sum, part) => sum + part.amount, 0n);

  const byRemainder = [...parts].sort((a, b) =>
    a.remainder === b.remainder
      ? compareIds(a.id, b.id)
      : a.remainder > b.remainder ? -1 : 1,
  );
  for (const part of byRemainder) {
    if (leftover === 0n) break;
    part.amount += 1n;
    leftover -= 1n;
  }
  return new Map(parts.map((part) => [part.id, toSafeNumber(part.amount)]));
}

export function allocateEvenly(total: number, members: MemberId[]): Map<MemberId, number> {
  return allocate(total, new Map(members.map((member) => [member, 1n])));
}
