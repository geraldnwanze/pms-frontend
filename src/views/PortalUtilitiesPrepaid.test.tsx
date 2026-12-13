import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalUtilities } from './PortalUtilities';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';
import { login } from '@/store/authSlice';

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { meterCredit: vi.fn() } }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/portal/utilities' }));
vi.mock('@/lib/router', () => ({ Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>, useNavigate: () => vi.fn(), useParams: () => ({}) }));
import { api } from '@/lib/api';

const prepaid = (over: object = {}) => ({
  id: 'e', propertyId: 'p1', unitId: 'u1', type: 'electricity', meterNumber: 'E-100', unitOfMeasure: 'kWh', previousReading: 90, currentReading: 400, billedReading: 400, ratePerUnit: 60,
  history: [{ date: '2026-11-10', value: 100 }, { date: '2026-11-20', value: 400 }], prepaid: true, creditBalance: 9000, remainingUnits: 150, dailyUse: 30, daysLeft: 5, creditState: 'ok', creditAsOf: '2026-11-20', ...over,
});
const postpaid = (over: object = {}) => ({
  id: 'w', propertyId: 'p1', unitId: 'u1', type: 'water', meterNumber: 'W-1', unitOfMeasure: 'm³', previousReading: 200, currentReading: 214, ratePerUnit: 350, history: [], prepaid: false, ...over,
});

function setup(meters: object[], integrations: object = {}) {
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({
    users: [{ id: 'tu', role: 'tenant', name: 'Ada Obi', email: 'a@x.test', tenantId: 't1' }],
    properties: [{ id: 'p1', name: 'Alpha', owners: [], amenities: [] }],
    units: [{ id: 'u1', propertyId: 'p1', code: 'A01' }],
    tenants: [{ id: 't1', name: 'Ada Obi' }],
    leases: [{ id: 'l1', code: 'LSE-1', propertyId: 'p1', unitId: 'u1', tenantId: 't1', status: 'active', startDate: '2026-01-01', endDate: '2999-12-31' }],
    meters, integrations,
  } as never));
  store.dispatch(login({ userId: 'tu', token: 't' }));
  renderWithStore(<PortalUtilities />, store);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.meterCredit).mockResolvedValue([
    { id: 'c2', kind: 'usage', amount: -1200, balanceAfter: 9000, units: 20, rate: 60, fromReading: 380, reading: 400, date: '2026-11-20', method: null, reference: null, note: null },
    { id: 'c1', kind: 'topup', amount: 10200, balanceAfter: 10200, units: null, rate: null, fromReading: null, reading: null, date: '2026-11-18', method: 'cash', reference: 'REC-9', note: null },
  ]);
});

describe('tenant utilities page: prepaid meters', () => {
  it('shows what is left on the meter, in units and naira, with about how long it lasts', async () => {
    setup([prepaid()]);

    expect(screen.getByTestId('credit-left')).toHaveTextContent('150 kWh left');
    expect(screen.getByTestId('credit-naira')).toHaveTextContent('₦9,000');
    expect(screen.getByTestId('credit-days')).toHaveTextContent('About 5 days at your recent use');
    expect(screen.getByTestId('credit-asof')).toHaveTextContent('As of the reading on 20 Nov 2026');
    await screen.findAllByTestId('credit-row');
  });

  it('headlines the credit across prepaid meters, and says how to add more', () => {
    setup([prepaid(), prepaid({ id: 'e2', meterNumber: 'E-200', creditBalance: 1000, remainingUnits: 16.67 })]);

    const total = screen.getByTestId('credit-total');
    expect(total).toHaveTextContent('Credit across your prepaid meters');
    expect(total).toHaveTextContent('₦10,000');
    expect(total).toHaveTextContent('pay your property manager and ask them to record it');
  });

  it('says "Credit on your prepaid meter" for one, and shows no "used since your last bill" card', () => {
    setup([prepaid()]);

    expect(screen.getByTestId('credit-total')).toHaveTextContent('Credit on your prepaid meter');
    expect(screen.queryByTestId('unbilled-total')).not.toBeInTheDocument();
    expect(screen.queryByText('Used since last bill')).not.toBeInTheDocument();
    expect(screen.queryByText('Not yet billed')).not.toBeInTheDocument();
  });

  it('warns when the credit is running low or gone', () => {
    setup([prepaid({ creditBalance: 100, remainingUnits: 1.67, daysLeft: 0, creditState: 'low' }), prepaid({ id: 'e2', meterNumber: 'E-200', creditBalance: 0, remainingUnits: 0, daysLeft: 0, creditState: 'out' })]);

    expect(screen.getByText('Running low')).toBeInTheDocument();
    expect(screen.getByText('Out of credit')).toBeInTheDocument();
    expect(screen.getByText('No credit left')).toBeInTheDocument();
  });

  it('says what is owed when the meter was used past its credit, in the headline too', () => {
    setup([prepaid({ creditBalance: -300, remainingUnits: 0, daysLeft: 0, creditState: 'out' })]);

    expect(screen.getByTestId('credit-total')).toHaveTextContent('You owe ₦300');
    expect(screen.getByTestId('credit-overdrawn')).toBeInTheDocument();
  });

  it('lists the top-ups and use on the meter, and keeps the reading, the rate and past use', async () => {
    setup([prepaid()]);

    const rows = await screen.findAllByTestId('credit-row');
    expect(rows[0]).toHaveTextContent('Used 20 kWh');
    expect(rows[1]).toHaveTextContent('Top-up (cash)');
    expect(rows[1]).toHaveTextContent('REC-9');
    expect(api.meterCredit).toHaveBeenCalledWith('e', 6);
    expect(screen.getByText('400 kWh')).toBeInTheDocument();
    expect(screen.getByText('₦60 per kWh')).toBeInTheDocument();
    expect(screen.getByText('Past use')).toBeInTheDocument();
  });

  it('does not fetch a credit history for a meter that is not prepaid', () => {
    setup([postpaid()]);

    expect(api.meterCredit).not.toHaveBeenCalled();
  });

  it('shows no credit card when none of the meters is prepaid', () => {
    setup([postpaid()]);

    expect(screen.queryByTestId('credit-total')).not.toBeInTheDocument();
    expect(screen.getByTestId('unbilled-total')).toBeInTheDocument();
  });

  it('keeps the old figures for a meter still billed by invoice, beside a prepaid one', async () => {
    setup([prepaid({ billedReading: 399 }), postpaid()]);      // 1 unit of the prepaid meter's use is still waiting to reach its credit

    expect(screen.getByTestId('credit-total')).toBeInTheDocument();
    const unbilled = screen.getByTestId('unbilled-total');
    expect(unbilled).toHaveTextContent('Used since your last utility bill');
    expect(unbilled).toHaveTextContent('₦4,900');                       // water only: 14 × 350; the prepaid meter's ₦60 is not in it
    expect(screen.getAllByText('Used since last bill')).toHaveLength(1);
    await screen.findAllByTestId('credit-row');
    expect(screen.getAllByTestId('credit-panel')).toHaveLength(1);                  // only the prepaid meter has one
  });
});

describe('tenant utilities page: topping up', () => {
  const online = { paystack: { configured: true } };

  it('offers to top up online when the customer has connected Paystack, and says so in the headline', () => {
    setup([prepaid()], online);

    expect(screen.getByTestId('topup-button')).toBeInTheDocument();
    expect(screen.getByTestId('credit-howto')).toHaveTextContent('Top up online, or pay your property manager and ask them to record it.');
  });

  it('offers no button, and only the property manager route, when online payments are not connected', () => {
    setup([prepaid()], { paystack: { configured: false } });

    expect(screen.queryByTestId('topup-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('credit-howto')).toHaveTextContent('To add credit, pay your property manager and ask them to record it.');
    expect(screen.getByTestId('credit-howto')).not.toHaveTextContent('online');
  });

  it('offers no button before the settings have loaded at all', () => {
    setup([prepaid()]);

    expect(screen.queryByTestId('topup-button')).not.toBeInTheDocument();
  });

  it('opens the top-up dialog for that meter, and closes it again', async () => {
    setup([prepaid({ id: 'e1', meterNumber: 'E-100' }), prepaid({ id: 'e2', meterNumber: 'E-200' })], online);

    await userEvent.click(screen.getAllByTestId('topup-button')[1]);

    expect(screen.getByRole('dialog')).toHaveTextContent('Top up · E-200');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('puts the button on each prepaid meter and on no postpaid one', () => {
    setup([prepaid(), postpaid()], online);

    expect(screen.getAllByTestId('topup-button')).toHaveLength(1);
  });
});
