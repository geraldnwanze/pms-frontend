import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminateLeaseModal } from './TerminateLeaseModal';
import { makeTestStore, renderWithStore } from '@/test/utils';
import { dataActions } from '@/store/dataSlice';

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: { terminateLease: vi.fn() } }));
vi.mock('@/store/thunks', () => ({ bootstrap: vi.fn(() => ({ type: 'test/bootstrap' })) }));
import { api, ApiError } from '@/lib/api';
import { bootstrap } from '@/store/thunks';

const lease = { id: 'l1', code: 'LSE-1', propertyId: 'p1', unitId: 'u1', tenantId: 't1', status: 'active', startDate: '2000-01-01', endDate: '2999-12-31' } as never;
const meter = (over: object) => ({ id: 'm1', propertyId: 'p1', unitId: 'u1', type: 'electricity', meterNumber: 'MTR-1', unitOfMeasure: 'kWh', previousReading: 100, currentReading: 250, billedReading: 250, ratePerUnit: 60, creditBalance: 10_000, history: [], ...over });

function open(meters: object[] = [meter({}), meter({ id: 'm2', type: 'water', meterNumber: 'WTR-2', unitOfMeasure: 'm³', previousReading: 10, currentReading: 20, billedReading: 20, ratePerUnit: 200, creditBalance: 1_000 })], extra: object = {}) {
  const onClose = vi.fn();
  const store = makeTestStore();
  store.dispatch(dataActions.hydrateAll({ meters, leases: [lease], ...extra } as never));
  renderWithStore(<TerminateLeaseModal lease={lease} unitCode="A01" tenantName="Ada Obi" onClose={onClose} />, store);
  return { onClose, store };
}
const field = (n: string) => screen.getByLabelText(new RegExp(n)) as HTMLInputElement;
const type = (n: string, v: string) => fireEvent.change(field(n), { target: { value: v } });
const toasts = (store: ReturnType<typeof makeTestStore>) => store.getState().ui.toasts.map((t) => `${t.kind}:${t.message}`);

beforeEach(() => vi.clearAllMocks());

describe('TerminateLeaseModal', () => {
  it('lists the unit’s meters with their current reading filled in, and owes nothing while credit covers the use', () => {
    open();

    expect(field('MTR-1').value).toBe('250');
    expect(field('WTR-2').value).toBe('20');
    expect(screen.getByTestId('shortfall-summary')).toHaveTextContent('Nothing is owed for meter use.');
    expect(screen.getByRole('button', { name: 'Terminate lease' })).toBeEnabled();
  });

  it('shows what a closing reading takes off the credit, and what is left to give back', () => {
    open();
    type('MTR-1', '300');

    const row = screen.getAllByTestId('closing-meter')[0];
    expect(screen.getAllByTestId('prepaid-line')[0]).toHaveTextContent('50 kWh × ₦60 = ₦3,000 off ₦10,000 credit');
    expect(row).toHaveTextContent('₦7,000 to give back');
    expect(screen.getByTestId('credit-left-summary')).toHaveTextContent('Credit left on the meters, to give back to Ada Obi');
    expect(screen.getByTestId('credit-left-summary')).toHaveTextContent('₦8,000');              // 7,000 on electricity + 1,000 on water
    expect(screen.getByRole('button', { name: 'Terminate lease' })).toBeEnabled();
  });

  it('bills only what goes past the credit', () => {
    open([meter({ creditBalance: 300 })]);
    type('MTR-1', '260');                                                                            // ₦600 used, ₦300 held

    expect(screen.getByTestId('closing-outcome')).toHaveTextContent('₦300 to bill');
    expect(screen.getByTestId('shortfall-summary')).toHaveTextContent('Meter use past the credit, billed to Ada Obi');
    expect(screen.getByTestId('shortfall-summary')).toHaveTextContent('₦300');
    expect(screen.queryByTestId('credit-left-summary')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Terminate & bill ₦300' })).toBeEnabled();
  });

  it('adds the shortfalls of several meters into one total', () => {
    open([meter({ creditBalance: 300 }), meter({ id: 'm2', type: 'water', meterNumber: 'WTR-2', unitOfMeasure: 'm³', previousReading: 10, currentReading: 20, billedReading: 20, ratePerUnit: 200, creditBalance: 100 })]);
    type('MTR-1', '260');                                                                            // ₦600 used, ₦300 held: ₦300 short
    type('WTR-2', '25');                                                                             // ₦1,000 used, ₦100 held: ₦900 short

    expect(screen.getByRole('button', { name: 'Terminate & bill ₦1,200' })).toBeEnabled();
    expect(screen.getAllByTestId('closing-outcome').map((e) => e.textContent)).toEqual(['₦300 to bill', '₦900 to bill']);
  });

  it('says nothing is left when the credit is used exactly', () => {
    open([meter({ creditBalance: 600 })]);
    type('MTR-1', '260');

    expect(screen.getByTestId('closing-outcome')).toHaveTextContent('Nothing left');
    expect(screen.queryByTestId('credit-left-summary')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Terminate lease' })).toBeInTheDocument();
  });

  it('counts from where the meter was last charged, not from its previous reading', () => {
    open([meter({ billedReading: 200, previousReading: 5, creditBalance: 10_000 })]);

    expect(screen.getAllByTestId('prepaid-line')[0]).toHaveTextContent('50 kWh × ₦60 = ₦3,000');      // 200 → 250, not 5 → 250
  });

  it('refuses a reading below the current one: it is flagged, not counted, and nothing can be confirmed', () => {
    open();

    type('MTR-1', '240');

    expect(field('MTR-1')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByTestId('closing-meter')[0]).toHaveTextContent('Not below the current reading (250 kWh).');
    expect(screen.getByRole('button', { name: /Terminate/ })).toBeDisabled();
    expect(screen.getAllByTestId('closing-meter')[0]).toHaveTextContent('—');                          // no amount for a wrong reading
    expect(screen.getByTestId('shortfall-summary')).toHaveTextContent('Correct the highlighted reading to see what is owed.');
    expect(screen.getByTestId('shortfall-summary')).not.toHaveTextContent('₦');                        // nothing is totalled while a reading is wrong
    expect(screen.queryByTestId('credit-left-summary')).not.toBeInTheDocument();
  });

  it('totals again as soon as the reading is corrected', () => {
    open([meter({ creditBalance: 300 })]);

    type('MTR-1', '240');
    type('MTR-1', '260');

    expect(field('MTR-1')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByRole('button', { name: 'Terminate & bill ₦300' })).toBeEnabled();
  });

  it('refuses an emptied field as well', () => {
    open();

    type('MTR-1', '');

    expect(screen.getByRole('button', { name: /Terminate/ })).toBeDisabled();
  });

  it('shows only the meters on this lease’s unit', () => {
    open([meter({}), meter({ id: 'm9', unitId: 'other', meterNumber: 'MTR-OTHER' })]);

    expect(screen.queryByLabelText(/MTR-OTHER/)).toBeNull();
    expect(screen.getAllByTestId('closing-meter')).toHaveLength(1);
  });

  describe('confirming', () => {
    it('sends only the readings that were changed, and tells staff about the invoice and the credit left to give back', async () => {
      vi.mocked(api.terminateLease).mockResolvedValue({
        data: {}, message: null,
        meta: {
          creditShortfall: { id: 'i2', code: 'INV-SF', total: 300 },
          meterCredit: [
            { meterId: 'm1', meterNumber: 'MTR-1', type: 'electricity', unitOfMeasure: 'kWh', balance: 9_400, state: 'surplus' },
            { meterId: 'm2', meterNumber: 'WTR-2', type: 'water', unitOfMeasure: 'm³', balance: 600, state: 'surplus' },
            { meterId: 'm3', meterNumber: 'GAS-3', type: 'gas', unitOfMeasure: 'kg', balance: 0, state: 'settled' },
          ],
        },
      } as never);
      const { onClose, store } = open([meter({ creditBalance: 300 }), meter({ id: 'm2', type: 'water', meterNumber: 'WTR-2', unitOfMeasure: 'm³', currentReading: 20, billedReading: 20, ratePerUnit: 200 })]);
      type('MTR-1', '260');                                                                           // the water meter is left as it is

      fireEvent.click(screen.getByRole('button', { name: /Terminate & bill/ }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(api.terminateLease).toHaveBeenCalledWith('l1', [{ meterId: 'm1', value: 260 }]);
      expect(toasts(store)).toHaveLength(1);
      expect(toasts(store)[0]).toContain('LSE-1 terminated.');
      expect(toasts(store)[0]).toContain('INV-SF for ₦300 raised for meter use past its credit.');
      expect(toasts(store)[0]).toContain('₦10,000 of credit is left on 2 meters: give it back to the tenant from the lease page.');
      expect(bootstrap).toHaveBeenCalled();                                                           // the store catches up with the server
    });

    it('sends no readings when none were changed', async () => {
      vi.mocked(api.terminateLease).mockResolvedValue({ data: {}, message: null, meta: { creditShortfall: null, meterCredit: [] } } as never);
      const { onClose } = open();

      fireEvent.click(screen.getByRole('button', { name: /Terminate/ }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(api.terminateLease).toHaveBeenCalledWith('l1', []);
    });

    it('says plainly that the lease ended when nothing is owed and nothing is left', async () => {
      vi.mocked(api.terminateLease).mockResolvedValue({ data: {}, message: null, meta: { creditShortfall: null, meterCredit: [] } } as never);
      const { onClose, store } = open();

      fireEvent.click(screen.getByRole('button', { name: /Terminate/ }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(toasts(store)).toEqual(['success:LSE-1 terminated.']);
    });

    it('says a single meter plainly', async () => {
      vi.mocked(api.terminateLease).mockResolvedValue({ data: {}, message: null, meta: { creditShortfall: null, meterCredit: [{ meterId: 'm1', meterNumber: 'MTR-1', type: 'electricity', unitOfMeasure: 'kWh', balance: 500, state: 'surplus' }] } } as never);
      const { store } = open();

      fireEvent.click(screen.getByRole('button', { name: /Terminate/ }));

      await waitFor(() => expect(toasts(store)).toHaveLength(1));
      expect(toasts(store)[0]).toContain('₦500 of credit is left on a meter');
    });

    it('keeps the dialog open and shows the server’s reason if it is refused', async () => {
      vi.mocked(api.terminateLease).mockRejectedValue(new ApiError('MTR-1: the closing reading (240) is lower than the current reading (250).', 422));
      const { onClose, store } = open();

      fireEvent.click(screen.getByRole('button', { name: /Terminate/ }));

      await waitFor(() => expect(toasts(store)).toEqual(['error:MTR-1: the closing reading (240) is lower than the current reading (250).']));
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: /Terminate/ })).toBeEnabled();
      expect(bootstrap).not.toHaveBeenCalled();
    });
  });

  describe('when there is nothing to settle', () => {
    it('offers a plain confirmation, without a readings section, when the unit has no meters', async () => {
      vi.mocked(api.terminateLease).mockResolvedValue({ data: {}, message: null, meta: { creditShortfall: null, meterCredit: [] } } as never);
      const { onClose } = open([]);

      expect(screen.queryByTestId('closing-meters')).toBeNull();
      expect(screen.getByTestId('shortfall-summary')).toHaveTextContent('There are no meters on this unit.');
      fireEvent.click(screen.getByRole('button', { name: 'Terminate lease' }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(api.terminateLease).toHaveBeenCalledWith('l1', []);
    });

    it('warns when someone else already holds the unit: the readings can still be taken, but nothing is billed', () => {
      const next = { id: 'l2', code: 'LSE-2', propertyId: 'p1', unitId: 'u1', tenantId: 't2', status: 'active', startDate: '2000-01-01', endDate: '2999-12-31' };
      open([meter({ creditBalance: 300 })], { leases: [lease, next] });
      type('MTR-1', '260');

      expect(screen.getByTestId('shortfall-summary')).toHaveTextContent('Someone else already holds this unit, so nothing is billed for meter use.');
      expect(screen.getByRole('button', { name: 'Terminate lease' })).toBeEnabled();
      expect(screen.getAllByTestId('closing-meter')).toHaveLength(1);
    });

    it('does not count a meter with no rate, and says why', () => {
      open([meter({ ratePerUnit: 0 })]);
      type('MTR-1', '260');

      expect(screen.getAllByTestId('closing-meter')[0]).toHaveTextContent("No rate is set, so this meter's use cannot be charged.");
      expect(screen.getByRole('button', { name: 'Terminate lease' })).toBeInTheDocument();
    });
  });

  it('can be cancelled without calling the server', () => {
    const { onClose } = open();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalled();
    expect(api.terminateLease).not.toHaveBeenCalled();
  });

  describe('when the Utilities module is off', () => {
    const utilitiesOff = { modules: { utilities: false } };

    it('is just a confirmation: no readings to take, nothing to settle, and it says why', () => {
      open(undefined, utilitiesOff);

      expect(screen.queryByTestId('closing-meters')).toBeNull();
      expect(screen.getByTestId('shortfall-summary')).toHaveTextContent('Utilities is turned off, so no meters are settled.');
      expect(screen.getByTestId('shortfall-summary')).not.toHaveTextContent('₦');
      expect(screen.getByRole('button', { name: 'Terminate lease' })).toBeEnabled();
    });

    it('ends the lease with no closing readings even though the unit has meters', async () => {
      vi.mocked(api.terminateLease).mockResolvedValue({ data: {}, message: null, meta: { creditShortfall: null, meterCredit: [] } } as never);
      const { onClose } = open(undefined, utilitiesOff);

      fireEvent.click(screen.getByRole('button', { name: 'Terminate lease' }));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(api.terminateLease).toHaveBeenCalledWith('l1', []);
    });

    it('is unaffected when some other module is the one that is off', () => {
      open(undefined, { modules: { maintenance: false } });

      expect(screen.getAllByTestId('closing-meter')).toHaveLength(2);
    });
  });
});
