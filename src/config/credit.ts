import { formatCurrency } from '@/lib/format';
import type { Meter } from '@/types';

/** Prepaid meters (mirrors the backend's MeterCredit): credit goes in by top-up and comes off by reading. */
export type CreditKind = 'opening' | 'topup' | 'usage' | 'adjustment' | 'refund';
export type CreditState = 'ok' | 'low' | 'out';

export interface CreditEntry {
  id: string;
  kind: CreditKind;
  /** Signed naira: credit in is positive; use, and anything taken back, negative. */
  amount: number;
  balanceAfter: number;
  units: number | null;
  rate: number | null;
  fromReading: number | null;
  reading: number | null;
  date: string | null;
  method: string | null;
  reference: string | null;
  note: string | null;
}

export const TOPUP_METHODS: ReadonlyArray<{ key: 'cash' | 'transfer' | 'other'; label: string }> = [
  { key: 'cash', label: 'Cash' },
  { key: 'transfer', label: 'Bank transfer' },
  { key: 'other', label: 'Other' },
];

/** The most one top-up may be (the server's limit too), so a slipped digit cannot put millions on a meter. */
export const MAX_TOPUP = 10_000_000;

/** The least a tenant may pay online in one top-up (the server's limit too). */
export const MIN_ONLINE_TOPUP = 100;

/** Amounts offered as one tap on the top-up dialog. */
export const TOPUP_PRESETS: readonly number[] = [1_000, 2_000, 5_000, 10_000];

export const STATE_LABEL: Record<CreditState, string> = { ok: 'Credit OK', low: 'Running low', out: 'Out of credit' };

export const isPrepaid = (m: Pick<Meter, 'prepaid'>) => !!m.prepaid;
export const creditOf = (m: Pick<Meter, 'creditBalance'>) => m.creditBalance ?? 0;

const num = (n: number) => n.toLocaleString('en-NG', { maximumFractionDigits: 2 });

/** "412 kWh left", or what is wrong with the credit when there is none. */
export function leftLabel(m: Pick<Meter, 'creditBalance' | 'remainingUnits' | 'unitOfMeasure'>): string {
  const balance = creditOf(m);
  if (balance < 0) return `Overdrawn by ${formatCurrency(-balance)}`;
  if (balance === 0) return 'No credit left';
  if (m.remainingUnits == null) return `${formatCurrency(balance)} of credit`;
  return `${num(m.remainingUnits)} ${m.unitOfMeasure} left`;
}

/** "About 5 days at your recent use", or null when it cannot be told (fewer than two readings, or no use). */
export function daysLabel(m: Pick<Meter, 'creditBalance' | 'daysLeft'>): string | null {
  if (creditOf(m) <= 0 || m.daysLeft == null) return null;
  if (m.daysLeft < 1) return 'Less than a day at your recent use';

  return `About ${m.daysLeft} day${m.daysLeft === 1 ? '' : 's'} at your recent use`;
}

/** What taking a reading of `value` would cost, from the reading the meter was last charged up to. Zero when it is not above that. */
export function readingCost(m: Pick<Meter, 'billedReading' | 'currentReading' | 'ratePerUnit'>, value: number): number {
  const from = m.billedReading ?? m.currentReading;
  if (!Number.isFinite(value) || value <= from) return 0;

  return Math.round((value - from) * m.ratePerUnit);
}

export function entryTitle(e: Pick<CreditEntry, 'kind' | 'units' | 'method'>, unitOfMeasure: string): string {
  switch (e.kind) {
    case 'topup': return `Top-up${e.method ? ` (${TOPUP_METHODS.find((x) => x.key === e.method)?.label.toLowerCase() ?? e.method})` : ''}`;
    case 'usage': return e.units != null ? `Used ${num(e.units)} ${unitOfMeasure}` : 'Use';
    case 'adjustment': return 'Adjustment';
    case 'refund': return 'Refund';
    default: return 'Switched to prepaid';
  }
}

/** The first thing wrong with a top-up amount, in words, or null when it can be sent. */
export function topUpProblem(amount: number): string | null {
  if (!Number.isInteger(amount) || amount < 1) return 'Enter a whole number of naira, at least ₦1.';
  if (amount > MAX_TOPUP) return `A top-up cannot be more than ${formatCurrency(MAX_TOPUP)}.`;

  return null;
}

export function adjustProblem(amount: number, note: string): string | null {
  if (!Number.isInteger(amount) || amount === 0) return 'Enter the amount to add (or a minus to take away), in whole naira.';
  if (Math.abs(amount) > MAX_TOPUP) return `An adjustment cannot be more than ${formatCurrency(MAX_TOPUP)}.`;
  if (!note.trim()) return 'Say why the credit is being adjusted.';

  return null;
}

/** Plain rows for exporting the staff list of credit. */
export function creditExportRows(meters: Meter[], propName: (id: string) => string, unitCode: (id?: string) => string) {
  return meters.map((m) => ({
    Meter: m.meterNumber,
    Property: propName(m.propertyId),
    Unit: unitCode(m.unitId),
    Credit: isPrepaid(m) ? creditOf(m) : '',
    Left: isPrepaid(m) && m.remainingUnits != null ? m.remainingUnits : '',
    State: isPrepaid(m) && m.creditState ? STATE_LABEL[m.creditState] : isPrepaid(m) ? '' : 'Postpaid',
    'Last read': m.creditAsOf ?? '',
  }));
}

/** The first thing wrong with an amount to pay online, in words, or null when it can be sent. */
export function onlineTopUpProblem(amount: number): string | null {
  if (!Number.isInteger(amount)) return 'Enter a whole number of naira.';
  if (amount < MIN_ONLINE_TOPUP) return `The least you can top up online is ${formatCurrency(MIN_ONLINE_TOPUP)}.`;
  if (amount > MAX_TOPUP) return `The most you can top up in one go is ${formatCurrency(MAX_TOPUP)}.`;

  return null;
}

/** Units an amount buys at a rate, to a sensible precision; null when there is no rate to say. */
export function unitsFor(amount: number, ratePerUnit: number): number | null {
  if (!(ratePerUnit > 0) || !Number.isFinite(amount) || amount <= 0) return null;

  return Math.round((amount / ratePerUnit) * 100) / 100;
}

/** What a payment is for, in words ("Meter credit" for an online top-up rather than "meter topup"). */
export function paymentTypeLabel(type: string): string {
  return type === 'meter-topup' ? 'Meter credit' : type.replace(/-/g, ' ');
}

/** One of a lease's prepaid meters at move-out: credit still on it (to give back), use past it (to bill), or nothing either way. */
export interface SettlementRow {
  meterId: string;
  meterNumber: string;
  type: string;
  unitOfMeasure: string;
  balance: number;
  state: 'surplus' | 'shortfall' | 'settled';
}

/**
 * What a closing reading does to a prepaid meter's credit: what it uses, what is left afterwards to give back, or how far past the credit it
 * goes (which is billed to the leaving tenant). Worked out from the same reading the server will take.
 */
export function closingCredit(m: Pick<Meter, 'billedReading' | 'currentReading' | 'ratePerUnit' | 'creditBalance'>, closing: number): { cost: number; surplus: number; shortfall: number } {
  const cost = readingCost(m, closing);
  const after = creditOf(m) - cost;

  return { cost, surplus: Math.max(0, after), shortfall: Math.max(0, -after) };
}

/** The first thing wrong with a refund, in words, or null when it can be sent. */
export function refundProblem(amount: number, balance: number): string | null {
  if (!Number.isInteger(amount) || amount < 1) return 'Enter a whole number of naira, at least ₦1.';
  if (amount > balance) return `Only ${formatCurrency(Math.max(0, balance))} is left on this meter to give back.`;
  if (amount > MAX_TOPUP) return `A refund cannot be more than ${formatCurrency(MAX_TOPUP)}.`;

  return null;
}
