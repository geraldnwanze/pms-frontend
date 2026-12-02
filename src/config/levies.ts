import { formatCurrency } from '@/lib/format';
import type { Role } from '@/types';

/** Levies (mirrors the backend's LevyCharge): recurring estate charges raised on each unit, apart from rent. */
export type LevyBasis = 'flat' | 'per-sqm' | 'by-type' | 'unit-figure' | 'budget';
export type LevyCycle = 'monthly' | 'quarterly' | 'half-yearly' | 'annual';

export interface LevyCharge {
  id: string;
  propertyId: string;
  name: string;
  basis: LevyBasis;
  /** Yearly naira: per unit (flat), per square metre (per-sqm), or the whole estate (budget). */
  amount: number | null;
  /** by-type: yearly naira per unit type. */
  typeRates: Record<string, number> | null;
  cycle: LevyCycle;
  startDate: string;
  endDate: string | null;
  active: boolean;
  replacesServiceCharge: boolean;
}

export type LevyProblem = 'exempt' | 'no charge' | 'no payer';

export interface LevyPreviewRow {
  unitId: string;
  unit: string;
  annual: number;
  amount: number;
  payer: { id: string; name: string } | null;
  problem: LevyProblem | null;
}

export interface LevyPreview {
  period: { start: string; end: string } | null;
  units: LevyPreviewRow[];
  totals: { billable: number; unbillable: number; amount: number };
}

export const LEVY_BASES: ReadonlyArray<{ key: LevyBasis; label: string; help: string }> = [
  { key: 'flat', label: 'Same for every unit', help: 'One yearly amount, charged to each unit.' },
  { key: 'per-sqm', label: 'By floor area', help: 'A yearly amount for each square metre of the unit.' },
  { key: 'by-type', label: 'By unit type', help: 'A different yearly amount for each type of unit.' },
  { key: 'budget', label: 'Share of a budget', help: 'A yearly budget for the whole estate, shared out by floor area.' },
  { key: 'unit-figure', label: 'Each unit’s own service charge', help: 'Uses the service charge set on each unit. It then stops being added to rent invoices.' },
];

export const LEVY_CYCLES: ReadonlyArray<{ key: LevyCycle; label: string }> = [
  { key: 'monthly', label: 'Monthly' },
  { key: 'quarterly', label: 'Quarterly' },
  { key: 'half-yearly', label: 'Every six months' },
  { key: 'annual', label: 'Yearly' },
];

export const cycleLabel = (c: LevyCycle) => LEVY_CYCLES.find((x) => x.key === c)?.label ?? c;
export const basisLabel = (b: LevyBasis) => LEVY_BASES.find((x) => x.key === b)?.label ?? b;

/** One line saying what a charge bills, e.g. "₦120,000 a year per unit". */
export function amountSummary(c: Pick<LevyCharge, 'basis' | 'amount' | 'typeRates'>): string {
  switch (c.basis) {
    case 'flat': return `${formatCurrency(c.amount ?? 0)} a year per unit`;
    case 'per-sqm': return `${formatCurrency(c.amount ?? 0)} a year per m²`;
    case 'budget': return `${formatCurrency(c.amount ?? 0)} a year, shared by floor area`;
    case 'by-type': {
      const n = Object.keys(c.typeRates ?? {}).length;
      return `${n} unit type${n === 1 ? '' : 's'} priced`;
    }
    default: return 'Each unit’s own service charge';
  }
}

export const PROBLEM_LABEL: Record<LevyProblem, string> = {
  exempt: 'Exempt',
  'no charge': 'Nothing to charge',
  'no payer': 'No one to bill',
};

/** Administrators, managers and finance set charges; owners may look. */
export const canManageLevies = (role: Role | undefined | null) => role === 'admin' || role === 'manager' || role === 'finance';

export interface LevyForm {
  propertyId: string;
  name: string;
  basis: LevyBasis;
  amount: string;
  typeRates: Record<string, string>;
  cycle: LevyCycle;
  startDate: string;
  endDate: string;
}

/** The first thing wrong with a form, in words, or null when it can be sent. */
export function levyFormProblem(f: LevyForm): string | null {
  if (!f.propertyId) return 'Choose a property.';
  if (!f.name.trim()) return 'Give the charge a name.';
  if (!f.startDate) return 'Say when it starts.';
  if (f.endDate && f.endDate < f.startDate) return 'It cannot end before it starts.';
  if (f.basis === 'by-type') {
    if (!Object.values(f.typeRates).some((v) => Number(v) > 0)) return 'Price at least one unit type.';
  } else if (f.basis !== 'unit-figure' && !(Number(f.amount) > 0)) {
    return 'Give the yearly amount.';
  }
  return null;
}

/** What the API expects for a form (only what the chosen basis uses). */
export function levyPayload(f: LevyForm) {
  const rates = Object.fromEntries(Object.entries(f.typeRates).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Math.round(Number(v))]));
  return {
    propertyId: f.propertyId,
    name: f.name.trim(),
    basis: f.basis,
    amount: f.basis === 'by-type' || f.basis === 'unit-figure' ? null : Math.round(Number(f.amount)),
    typeRates: f.basis === 'by-type' ? rates : null,
    cycle: f.cycle,
    startDate: f.startDate,
    endDate: f.endDate || null,
  };
}
