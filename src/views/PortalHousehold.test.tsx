import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalHousehold } from './PortalHousehold';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';
import { api } from '@/lib/api';

const person = (over: object = {}) => ({
  id: 'mem_1', propertyId: 'p1', userId: null, email: 'mum@family.test', role: 'tenant', status: 'invited', household: true, relation: 'parent',
  invitedAt: '2026-12-01T10:00:00Z', ...over,
});

function setup(memberships: object[] = [{ id: 'own', propertyId: 'p1', role: 'tenant', status: 'active', household: false }]) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({
    users: [{ id: 'tu', role: 'tenant', name: 'Ada Obi', email: 'a@x.test', tenantId: 't1' }],
    memberships,
  } as never));
  store.dispatch(login({ userId: 'tu', token: 't' }));
  renderWithStore(<PortalHousehold />, store);
  return store;
}

beforeEach(() => vi.restoreAllMocks());

describe('tenant household', () => {
  it('lists the people the tenant has invited, with who has joined', async () => {
    vi.spyOn(api, 'household').mockResolvedValue([person(), person({ id: 'mem_2', email: 'dad@family.test', status: 'active' })] as never);
    setup();

    expect(await screen.findByText('mum@family.test')).toBeInTheDocument();
    expect(screen.getByText('People in your household (2 of 5)')).toBeInTheDocument();
    expect(screen.getByText('Joined')).toBeInTheDocument();
    expect(screen.getByText('Invited')).toBeInTheDocument();
  });

  it('sends an invitation with how they are related, then refreshes the list', async () => {
    const list = vi.spyOn(api, 'household').mockResolvedValue([] as never);
    const invite = vi.spyOn(api, 'inviteHousehold').mockResolvedValue(person() as never);
    setup();
    await screen.findByText('Just you so far');

    await userEvent.type(screen.getByRole('textbox', { name: 'Email address' }), 'mum@family.test');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Relationship' }), 'parent');
    await userEvent.click(screen.getByRole('button', { name: 'Send invitation' }));

    await waitFor(() => expect(invite).toHaveBeenCalledWith({ email: 'mum@family.test', relation: 'parent' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('stops at five people', async () => {
    vi.spyOn(api, 'household').mockResolvedValue(Array.from({ length: 5 }, (_, i) => person({ id: `m${i}`, email: `k${i}@family.test` })) as never);
    setup();

    await screen.findByText('k0@family.test');
    expect(screen.getByRole('button', { name: 'Send invitation' })).toBeDisabled();
    expect(screen.getByText(/Remove someone to invite another/)).toBeInTheDocument();
  });

  it('removes someone after confirming', async () => {
    vi.spyOn(api, 'household').mockResolvedValue([person()] as never);
    const remove = vi.spyOn(api, 'removeHousehold').mockResolvedValue({} as never);
    vi.spyOn(api, 'bootstrap').mockResolvedValue({} as never);
    setup();

    await userEvent.click(await screen.findByRole('button', { name: 'Remove mum@family.test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith('mem_1'));
  });

  it('shows a family member a leave button and no invitation form', async () => {
    const list = vi.spyOn(api, 'household');
    setup([{ id: 'mine', propertyId: 'p1', propertyName: 'Alpha Court', role: 'tenant', status: 'active', household: true }]);

    expect(screen.getByTestId('household-membership')).toHaveTextContent('Alpha Court');
    expect(screen.getByRole('button', { name: /Leave/ })).toBeInTheDocument();
    expect(screen.queryByText('Invite someone')).not.toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});
