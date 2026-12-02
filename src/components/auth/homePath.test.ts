import { describe, expect, it } from 'vitest';
import { homePath } from './guards';

describe('homePath', () => {
  it('sends an operator to the platform console, a tenant to the portal and everyone else to the dashboard', () => {
    expect(homePath('operator')).toBe('/platform');
    expect(homePath('tenant')).toBe('/portal');
    for (const role of ['superadmin', 'admin', 'owner', 'manager', 'finance', 'agent', 'maintenance', 'user'] as const) {
      expect(homePath(role), role).toBe('/dashboard');
    }
  });
});
