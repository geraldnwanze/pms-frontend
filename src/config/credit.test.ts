import { describe, expect, it } from 'vitest';
import { adjustProblem, creditExportRows, daysLabel, entryTitle, isPrepaid, leftLabel, MAX_TOPUP, readingCost, topUpProblem } from './credit';
import type { Meter } from '@/types';

const meter = (over: Partial<Meter> = {}) => ({ unitOfMeasure: 'kWh', currentReading: 100, billedReading: 100, ratePerUnit: 60, creditBalance: 0, ...over }) as Meter;

describe('leftLabel', () => {
  it('says how many units the credit buys', () => expect(leftLabel(meter({ creditBalance: 9000, remainingUnits: 150 }))).toBe('150 kWh left'));
  it('keeps decimals short', () => expect(leftLabel(meter({ creditBalance: 100, remainingUnits: 1.6667 }))).toBe('1.67 kWh left'));
  it('says so when there is none', () => expect(leftLabel(meter({ creditBalance: 0, remainingUnits: 0 }))).toBe('No credit left'));
  it('says how far past it a meter has been used, not negative units', () => expect(leftLabel(meter({ creditBalance: -300, remainingUnits: 0 }))).toBe('Overdrawn by ₦300'));
  it('falls back to the naira when there is no rate to turn them into units', () => expect(leftLabel(meter({ creditBalance: 2500, remainingUnits: null }))).toBe('₦2,500 of credit'));
});

describe('daysLabel', () => {
  it('gives an estimate in days', () => expect(daysLabel(meter({ creditBalance: 9000, daysLeft: 5 }))).toBe('About 5 days at your recent use'));
  it('uses the singular', () => expect(daysLabel(meter({ creditBalance: 100, daysLeft: 1 }))).toBe('About 1 day at your recent use'));
  it('says less than a day for under one', () => expect(daysLabel(meter({ creditBalance: 100, daysLeft: 0 }))).toBe('Less than a day at your recent use'));
  it('gives nothing when it cannot be told, or when the credit is already gone', () => {
    expect(daysLabel(meter({ creditBalance: 9000, daysLeft: null }))).toBeNull();
    expect(daysLabel(meter({ creditBalance: 0, daysLeft: 0 }))).toBeNull();
    expect(daysLabel(meter({ creditBalance: -5, daysLeft: 0 }))).toBeNull();
  });
});

describe('readingCost', () => {
  it('prices the use above the last charge at the rate', () => expect(readingCost(meter(), 120)).toBe(1200));
  it('starts from the reading it was last charged up to, not the latest reading', () => expect(readingCost(meter({ currentReading: 130, billedReading: 110 }), 140)).toBe(1800));
  it('starts from the current reading for a meter never charged', () => expect(readingCost(meter({ billedReading: null, currentReading: 100 }), 110)).toBe(600));
  it('is nothing for a reading that is not above it, or not a number', () => {
    expect(readingCost(meter(), 100)).toBe(0);
    expect(readingCost(meter(), 90)).toBe(0);
    expect(readingCost(meter(), Number.NaN)).toBe(0);
  });
  it('rounds to whole naira', () => expect(readingCost(meter({ ratePerUnit: 0.4 }), 103)).toBe(1));
});

describe('entryTitle', () => {
  it('names each kind', () => {
    expect(entryTitle({ kind: 'topup', units: null, method: 'transfer' }, 'kWh')).toBe('Top-up (bank transfer)');
    expect(entryTitle({ kind: 'topup', units: null, method: null }, 'kWh')).toBe('Top-up');
    expect(entryTitle({ kind: 'usage', units: 20, method: null }, 'kWh')).toBe('Used 20 kWh');
    expect(entryTitle({ kind: 'adjustment', units: null, method: null }, 'kWh')).toBe('Adjustment');
    expect(entryTitle({ kind: 'refund', units: null, method: null }, 'kWh')).toBe('Refund');
    expect(entryTitle({ kind: 'opening', units: null, method: null }, 'kWh')).toBe('Switched to prepaid');
  });
});

describe('topUpProblem', () => {
  it('accepts whole naira up to the limit', () => {
    expect(topUpProblem(1)).toBeNull();
    expect(topUpProblem(MAX_TOPUP)).toBeNull();
  });
  it.each([0, -5, 12.5, Number.NaN, MAX_TOPUP + 1])('refuses %s', (n) => expect(topUpProblem(n)).not.toBeNull());
  it('says why a very large one is refused', () => expect(topUpProblem(MAX_TOPUP + 1)).toContain('₦10,000,000'));
});

describe('adjustProblem', () => {
  it('accepts a reason with an amount either way', () => {
    expect(adjustProblem(500, 'Goodwill')).toBeNull();
    expect(adjustProblem(-300, 'Charged twice')).toBeNull();
  });
  it('refuses nothing, a fraction, too much, or no reason', () => {
    expect(adjustProblem(0, 'x')).not.toBeNull();
    expect(adjustProblem(1.5, 'x')).not.toBeNull();
    expect(adjustProblem(MAX_TOPUP + 1, 'x')).toContain('cannot be more');
    expect(adjustProblem(10, '   ')).toBe('Say why the credit is being adjusted.');
  });
});

describe('creditExportRows', () => {
  it('lists credit for prepaid meters and marks postpaid ones', () => {
    const rows = creditExportRows(
      [meter({ id: 'a', meterNumber: 'E1', propertyId: 'p1', unitId: 'u1', prepaid: true, creditBalance: 900, remainingUnits: 15, creditState: 'low', creditAsOf: '2026-11-20' }), meter({ id: 'b', meterNumber: 'E2', propertyId: 'p1', prepaid: false })],
      () => 'Palm', (id) => (id ? 'A01' : 'Common'),
    );
    expect(rows[0]).toEqual({ Meter: 'E1', Property: 'Palm', Unit: 'A01', Credit: 900, Left: 15, State: 'Running low', 'Last read': '2026-11-20' });
    expect(rows[1]).toMatchObject({ Meter: 'E2', Unit: 'Common', Credit: '', State: 'Postpaid' });
  });
  it('isPrepaid follows the flag', () => {
    expect(isPrepaid({ prepaid: true })).toBe(true);
    expect(isPrepaid({})).toBe(false);
  });
});
