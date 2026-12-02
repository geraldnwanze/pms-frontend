import { describe, expect, it } from 'vitest';
import { amountSummary, canManageLevies, levyFormProblem, levyPayload, type LevyForm } from './levies';

const form = (over: Partial<LevyForm> = {}): LevyForm => ({
  propertyId: 'p1', name: 'Service charge', basis: 'flat', amount: '120000', typeRates: {}, cycle: 'monthly', startDate: '2026-11-01', endDate: '', ...over,
});

describe('levyFormProblem', () => {
  it('accepts a complete form', () => expect(levyFormProblem(form())).toBeNull());

  it.each([
    [{ propertyId: '' }, 'Choose a property.'],
    [{ name: '  ' }, 'Give the charge a name.'],
    [{ startDate: '' }, 'Say when it starts.'],
    [{ endDate: '2026-10-31' }, 'It cannot end before it starts.'],
    [{ amount: '' }, 'Give the yearly amount.'],
    [{ basis: 'budget', amount: '0' }, 'Give the yearly amount.'],
    [{ basis: 'by-type', typeRates: {} }, 'Price at least one unit type.'],
    [{ basis: 'by-type', typeRates: { Studio: '0', Flat: '' } }, 'Price at least one unit type.'],
  ] as [Partial<LevyForm>, string][])('refuses %o', (over, message) => expect(levyFormProblem(form(over))).toBe(message));

  it('needs no amount for a unit’s own service charge, and one priced type is enough by type', () => {
    expect(levyFormProblem(form({ basis: 'unit-figure', amount: '' }))).toBeNull();
    expect(levyFormProblem(form({ basis: 'by-type', amount: '', typeRates: { Studio: '50000' } }))).toBeNull();
  });
});

describe('levyPayload', () => {
  it('sends only what the chosen basis uses', () => {
    expect(levyPayload(form())).toEqual({ propertyId: 'p1', name: 'Service charge', basis: 'flat', amount: 120000, typeRates: null, cycle: 'monthly', startDate: '2026-11-01', endDate: null });
    expect(levyPayload(form({ basis: 'by-type', amount: '999', typeRates: { Studio: '50000', Flat: '0', Empty: '' } })))
      .toMatchObject({ basis: 'by-type', amount: null, typeRates: { Studio: 50000 } });
    expect(levyPayload(form({ basis: 'unit-figure', amount: '5', endDate: '2027-01-01' }))).toMatchObject({ amount: null, typeRates: null, endDate: '2027-01-01' });
  });

  it('trims the name', () => expect(levyPayload(form({ name: '  Security  ' })).name).toBe('Security'));
});

describe('amountSummary', () => {
  it('says what each kind bills', () => {
    expect(amountSummary({ basis: 'flat', amount: 120000, typeRates: null })).toBe('₦120,000 a year per unit');
    expect(amountSummary({ basis: 'per-sqm', amount: 1500, typeRates: null })).toBe('₦1,500 a year per m²');
    expect(amountSummary({ basis: 'budget', amount: 5000000, typeRates: null })).toBe('₦5,000,000 a year, shared by floor area');
    expect(amountSummary({ basis: 'by-type', amount: null, typeRates: { A: 1, B: 2 } })).toBe('2 unit types priced');
    expect(amountSummary({ basis: 'by-type', amount: null, typeRates: { A: 1 } })).toBe('1 unit type priced');
    expect(amountSummary({ basis: 'unit-figure', amount: null, typeRates: null })).toBe('Each unit’s own service charge');
  });
});

describe('canManageLevies', () => {
  it('is for administrators, managers and finance, not owners, tenants or nobody', () => {
    for (const r of ['admin', 'manager', 'finance'] as const) expect(canManageLevies(r)).toBe(true);
    for (const r of ['owner', 'tenant', 'agent', 'maintenance', 'operator', undefined, null] as const) expect(canManageLevies(r as never)).toBe(false);
  });
});
