import { describe, expect, it } from 'vitest';
import { planNotice, unitsLabel, unitsUsedPercent, type PlanSummary } from './plans';
import { makePlan } from '@/test/plan';

const plan = (over: Partial<PlanSummary> = {}): PlanSummary => makePlan({ state: 'subscribed', trialEndsAt: null, trialDaysLeft: null, units: { used: 10, limit: 50 }, canChoose: false, ...over });

describe('unitsUsedPercent / unitsLabel', () => {
  it('is the share of the cap in use, rounded, never over 100', () => {
    expect(unitsUsedPercent(plan({ units: { used: 10, limit: 50 } }))).toBe(20);
    expect(unitsUsedPercent(plan({ units: { used: 1, limit: 3 } }))).toBe(33);
    expect(unitsUsedPercent(plan({ units: { used: 60, limit: 50 } }))).toBe(100);
  });

  it('has no percentage when there is no cap', () => {
    expect(unitsUsedPercent(plan({ units: { used: 400, limit: null } }))).toBeNull();
  });

  it('says "N of M units", or just "N units" without a cap', () => {
    expect(unitsLabel(plan({ units: { used: 9, limit: 10 } }))).toBe('9 of 10 units');
    expect(unitsLabel(plan({ units: { used: 400, limit: null } }))).toBe('400 units');
  });
});

describe('planNotice', () => {
  it('says nothing without a plan summary', () => {
    expect(planNotice(null)).toBeNull();
    expect(planNotice(undefined)).toBeNull();
  });

  it('counts down the trial, calmly at first', () => {
    const n = planNotice(plan({ state: 'trialing', trialDaysLeft: 12, units: { used: 3, limit: 50 } }));

    expect(n).toEqual({ tone: 'info', message: 'Free trial: 12 days left on the Growth plan · 3 of 50 units.' });
  });

  it('turns to a warning in the last three days, and says "1 day" in the singular', () => {
    expect(planNotice(plan({ state: 'trialing', trialDaysLeft: 3 }))?.tone).toBe('warning');
    expect(planNotice(plan({ state: 'trialing', trialDaysLeft: 4 }))?.tone).toBe('info');
    expect(planNotice(plan({ state: 'trialing', trialDaysLeft: 1 }))?.message).toContain('1 day left');
  });

  it('warns during the trial when the unit cap is nearly reached', () => {
    expect(planNotice(plan({ state: 'trialing', trialDaysLeft: 10, units: { used: 45, limit: 50 } }))?.tone).toBe('warning');
  });

  it('is a red notice once the trial has ended, with or without a plan, and tells a cancelled subscription from a trial', () => {
    expect(planNotice(plan({ state: 'expired', trialEnded: true }))).toEqual({ tone: 'danger', message: 'Your free trial has ended. Subscribe to add more units.' });
    expect(planNotice(plan({ state: 'expired', trialEnded: false }))?.message).toBe('Your subscription has ended. Subscribe to add more units.');
    expect(planNotice(plan({ state: 'expired', plan: null, name: null }))?.message).toBe('Choose a plan to start adding units.');
  });

  it('warns that a payment failed while there is still time, and says by when to fix it', () => {
    expect(planNotice(plan({ state: 'past_due', restrictsOn: '2027-01-08' }))).toEqual({ tone: 'warning', message: 'Your subscription payment failed. Update your card before 2027-01-08 to keep adding units.' });
    expect(planNotice(plan({ state: 'past_due', restrictsOn: null }))?.message).toBe('Your subscription payment failed. Update your card to keep adding units.');
  });

  it('is red once the account is restricted, and says when it will be suspended', () => {
    expect(planNotice(plan({ state: 'lapsed', suspendsOn: '2027-01-15' }))).toEqual({ tone: 'danger', message: 'Your subscription payment is overdue, so you cannot add units. Update your card; the account is suspended on 2027-01-15.' });
    expect(planNotice(plan({ state: 'lapsed', suspendsOn: null }))?.message).toBe('Your subscription payment is overdue, so you cannot add units. Update your card.');
  });

  it('is quiet for a paying account with room to spare', () => {
    expect(planNotice(plan({ state: 'subscribed', units: { used: 10, limit: 50 } }))).toBeNull();
    expect(planNotice(plan({ state: 'subscribed', units: { used: 400, limit: null } }))).toBeNull();
  });

  it('warns a paying account that is at 90% of its cap or more', () => {
    expect(planNotice(plan({ units: { used: 45, limit: 50 } }))).toEqual({ tone: 'warning', message: 'You are using 45 of 50 units on the Growth plan. Upgrade to add more.' });
    expect(planNotice(plan({ units: { used: 44, limit: 50 } }))).toBeNull();
  });
});
