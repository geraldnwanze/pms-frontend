import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { Provider } from 'react-redux';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRealtimeNotifications } from './useRealtimeNotifications';
import { makeTestStore } from '@/test/utils';
import { login } from '@/store/authSlice';
import { dataActions } from '@/store/dataSlice';
import type { User } from '@/types';

const channels: string[] = [];
vi.mock('@/lib/echo', () => ({
  realtimeEnabled: () => true,
  teardownEcho: vi.fn(),
  getEcho: () => ({ private: (name: string) => { channels.push(name); return { listen: vi.fn(), stopListening: vi.fn() }; } }),
}));
vi.mock('@/store/thunks', () => ({ fetchNotifications: vi.fn(() => ({ type: 'test/fetchNotifications' })) }));

const user = (over: Partial<User>): User => ({
  id: 'usr_1', name: 'Una', email: 'una@x.test', role: 'finance', avatarColor: '#000', twoFactorEnabled: false, status: 'active', ...over,
});

function mountAs(u: User) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({ users: [u] }));
  store.dispatch(login({ userId: u.id, token: 'tok' }));
  return renderHook(() => useRealtimeNotifications(), { wrapper: ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider> });
}

beforeEach(() => { channels.length = 0; });

describe('useRealtimeNotifications', () => {
  it('listens to the role and everyone channels of its own organization, never to a shared one', () => {
    mountAs(user({ organizationId: 'org_abc' }));

    expect(channels).toEqual(['notifications.user.usr_1', 'notifications.org.org_abc.role.finance', 'notifications.org.org_abc.all']);
    expect(channels).not.toContain('notifications.all');
    expect(channels.some((c) => c.startsWith('notifications.role.'))).toBe(false);
  });

  it('also listens to the tenant record of a portal user', () => {
    mountAs(user({ role: 'tenant', tenantId: 'ten_9', organizationId: 'org_abc' }));

    expect(channels).toContain('notifications.user.ten_9');
    expect(channels).toContain('notifications.org.org_abc.role.tenant');
  });

  it('listens to only its own channels when the organization is not known yet (and falls back to polling for the rest)', () => {
    mountAs(user({}));

    expect(channels).toEqual(['notifications.user.usr_1']);
  });
});
