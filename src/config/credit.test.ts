import { describe, expect, it } from 'vitest';
import { adjustProblem, closingCredit, creditExportRows, daysLabel, entryTitle, isPrepaid, leftLabel, MAX_TOPUP, MIN_ONLINE_TOPUP, onlineTopUpProblem, paymentTypeLabel, readingCost, refundProblem, TOPUP_PRESETS, topUpProblem, unitsFor } from './credit';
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

describe('onlineTopUpProblem', () => {
  it('accepts whole naira from the least to the most', () => {
    expect(onlineTopUpProblem(MIN_ONLINE_TOPUP)).toBeNull();
    expect(onlineTopUpProblem(MAX_TOPUP)).toBeNull();
    expect(onlineTopUpProblem(5_000)).toBeNull();
  });
  it('says the least when it is too small, and the most when it is too large', () => {
    expect(onlineTopUpProblem(MIN_ONLINE_TOPUP - 1)).toBe('The least you can top up online is ₦100.');
    expect(onlineTopUpProblem(0)).toContain('least');
    expect(onlineTopUpProblem(MAX_TOPUP + 1)).toBe('The most you can top up in one go is ₦10,000,000.');
  });
  it.each([12.5, Number.NaN, Number.POSITIVE_INFINITY])('refuses %s as not a whole number', (n) => expect(onlineTopUpProblem(n)).toBe('Enter a whole number of naira.'));
  it('offers presets that are all acceptable', () => {
    expect(TOPUP_PRESETS.length).toBeGreaterThan(0);
    for (const p of TOPUP_PRESETS) expect(onlineTopUpProblem(p)).toBeNull();
  });
});

describe('unitsFor', () => {
  it('says what an amount buys', () => {
    expect(unitsFor(6_000, 60)).toBe(100);
    expect(unitsFor(1_000, 60)).toBe(16.67);
  });
  it('says nothing without a rate or a positive amount', () => {
    expect(unitsFor(6_000, 0)).toBeNull();
    expect(unitsFor(6_000, -5)).toBeNull();
    expect(unitsFor(0, 60)).toBeNull();
    expect(unitsFor(-10, 60)).toBeNull();
    expect(unitsFor(Number.NaN, 60)).toBeNull();
  });
});

describe('paymentTypeLabel', () => {
  it('calls an online top-up "Meter credit" and spaces out every other type', () => {
    expect(paymentTypeLabel('meter-topup')).toBe('Meter credit');
    expect(paymentTypeLabel('security-deposit')).toBe('security deposit');
    expect(paymentTypeLabel('partial-rent')).toBe('partial rent');
    expect(paymentTypeLabel('rent')).toBe('rent');
  });
});

describe('closingCredit', () => {
  const m = (credit: number) => meter({ creditBalance: credit });

  it('uses part of the credit and leaves the rest to be given back', () => {
    expect(closingCredit(m(10_000), 110)).toEqual({ cost: 600, surplus: 9_400, shortfall: 0 });
  });
  it('uses exactly all of it', () => {
    expect(closingCredit(m(600), 110)).toEqual({ cost: 600, surplus: 0, shortfall: 0 });
  });
  it('goes past the credit, and says by how much, which is what is billed', () => {
    expect(closingCredit(m(300), 110)).toEqual({ cost: 600, surplus: 0, shortfall: 300 });
  });
  it('adds to a meter that is already overdrawn', () => {
    expect(closingCredit(m(-200), 110)).toEqual({ cost: 600, surplus: 0, shortfall: 800 });
  });
  it('uses nothing for a closing reading that is not above the last charge', () => {
    expect(closingCredit(m(5_000), 100)).toEqual({ cost: 0, surplus: 5_000, shortfall: 0 });
    expect(closingCredit(m(-50), 90)).toEqual({ cost: 0, surplus: 0, shortfall: 50 });
  });
  it('counts from where the meter was last charged, not its latest reading', () => {
    expect(closingCredit(meter({ creditBalance: 10_000, currentReading: 130, billedReading: 110 }), 140)).toEqual({ cost: 1_800, surplus: 8_200, shortfall: 0 });
  });
});

describe('refundProblem', () => {
  it('accepts a whole amount up to what the meter holds', () => {
    expect(refundProblem(1, 1_000)).toBeNull();
    expect(refundProblem(1_000, 1_000)).toBeNull();
  });
  it('refuses nothing, a fraction, or more than is on the meter, saying how much is', () => {
    expect(refundProblem(0, 1_000)).toContain('whole number');
    expect(refundProblem(12.5, 1_000)).toContain('whole number');
    expect(refundProblem(1_001, 1_000)).toBe('Only ₦1,000 is left on this meter to give back.');
    expect(refundProblem(5, -300)).toBe('Only ₦0 is left on this meter to give back.');
  });
  it('refuses more than the limit even when the meter somehow holds more', () => {
    expect(refundProblem(MAX_TOPUP + 1, MAX_TOPUP * 2)).toContain('cannot be more than');
  });
});
