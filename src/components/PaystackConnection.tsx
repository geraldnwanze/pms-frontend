'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Copy, CreditCard, Loader2 } from 'lucide-react';
import { Card, Badge, ConfirmDialog, Field, Input } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatDate, uid } from '@/lib/format';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { selectCurrentUser } from '@/store/selectors';
import { bootstrap } from '@/store/thunks';
import { pushToast } from '@/store/uiSlice';
import type { PaystackConnection as Connection } from '@/config/paystack';

/**
 * The customer's own Paystack account: the one tenants' rent is paid into, so the platform never holds it. The superadmin connects (or
 * replaces) the keys here; an administrator can see whether it is connected. The secret key is typed once and never shown again: the
 * server keeps it encrypted and only ever sends back a hint of its last four characters.
 */
export function PaystackConnection() {
  const dispatch = useAppDispatch();
  const user = useAppSelector(selectCurrentUser);
  const [account, setAccount] = useState<Connection | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [publicKey, setPublicKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [errors, setErrors] = useState<{ publicKey?: string; secretKey?: string }>({});
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const isSuper = user?.role === 'superadmin';
  const toast = (kind: 'success' | 'error', message: string) => dispatch(pushToast({ id: uid('t'), kind, message }));

  const load = useCallback(() => {
    api.paystackAccount().then((a) => { setAccount(a); setFailed(false); }).catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrors({});
    try {
      const next = await api.connectPaystack(publicKey.trim(), secretKey.trim());
      setAccount(next);
      setEditing(false);
      setPublicKey('');
      setSecretKey('');                      // typed once: gone from the page as soon as it is sent
      toast('success', 'Paystack connected. Tenants can now pay online into your account.');
      void dispatch(bootstrap());
    } catch (err) {
      setSecretKey('');
      if (err instanceof ApiError && err.errors) {
        setErrors({ publicKey: err.errors.publicKey?.[0], secretKey: err.errors.secretKey?.[0] });
      } else {
        toast('error', err instanceof ApiError ? err.message : 'Could not connect Paystack.');
      }
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      setAccount(await api.disconnectPaystack());
      toast('success', 'Paystack disconnected.');
      void dispatch(bootstrap());
    } catch (err) {
      toast('error', err instanceof ApiError ? err.message : 'Could not disconnect Paystack.');
    } finally {
      setBusy(false);
      setConfirmDisconnect(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(account?.webhookUrl ?? '');
      toast('success', 'Webhook address copied.');
    } catch {
      toast('error', 'Could not copy. Select the address and copy it by hand.');
    }
  };

  const showForm = isSuper && (editing || (account !== null && !account.connected));

  return (
    <Card className="mb-6">
      <div data-testid="paystack-connection">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${account?.connected ? 'bg-brand-50 text-brand-600' : 'bg-ink-100 text-ink-400'}`}><CreditCard className="h-5 w-5" /></span>
            <div>
              <p className="font-semibold text-ink-800">Paystack: collect rent into your own account</p>
              <div className="mt-0.5 flex items-center gap-2">
                {account?.connected ? <Badge tone="green" dot>Connected</Badge> : <Badge tone="gray">Not connected</Badge>}
                {account?.mode === 'test' && <Badge tone="amber">Test mode</Badge>}
                {account?.mode === 'live' && <Badge tone="blue">Live</Badge>}
              </div>
            </div>
          </div>
        </div>

        <p className="mt-3 text-sm text-ink-500">
          Tenants pay their rent by card, bank transfer or USSD straight into <b>your</b> Paystack account. We never hold your money, and we only ever see the keys you give us here, kept encrypted.
        </p>

        {failed && <p role="alert" className="mt-3 text-sm text-red-600">Couldn’t load the Paystack settings. Try again in a moment.</p>}

        {account?.connected && (
          <div className="mt-4 space-y-3 text-sm">
            {account.mode === 'test' && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">These are Paystack test keys: payments will work, but no real money moves. Connect your live keys when you are ready.</p>
            )}
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink-400">Public key</dt><dd className="font-mono text-ink-700" data-testid="public-key">{account.publicKey}</dd></div>
              <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink-400">Secret key</dt><dd className="font-mono text-ink-700" data-testid="secret-hint">{account.secretHint}</dd></div>
              {account.connectedAt && <div><dt className="text-xs font-semibold uppercase tracking-wide text-ink-400">Connected</dt><dd className="text-ink-700">{formatDate(account.connectedAt)}</dd></div>}
            </dl>

            {isSuper && account.webhookUrl && (
              <Field label="Your webhook address" hint="In Paystack, open Settings → API Keys & Webhooks and paste this as the webhook URL. Paystack uses it to tell us about payments.">
                <div className="flex items-center gap-2">
                  <input readOnly value={account.webhookUrl} aria-label="Webhook address" className="input font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                  <button type="button" className="btn-secondary shrink-0" onClick={copy}><Copy className="h-4 w-4" /> Copy</button>
                </div>
              </Field>
            )}

            {isSuper && !editing && (
              <div className="flex flex-wrap gap-2">
                <button className="btn-secondary" onClick={() => setEditing(true)}>Replace keys</button>
                <button className="btn-secondary text-red-600" onClick={() => setConfirmDisconnect(true)} disabled={busy}>Disconnect</button>
              </div>
            )}
          </div>
        )}

        {!isSuper && account && !account.connected && (
          <p className="mt-3 text-sm text-ink-500">Your account owner has not connected Paystack yet, so tenants cannot pay online.</p>
        )}

        {showForm && (
          <form onSubmit={connect} className="mt-4 space-y-3" autoComplete="off">
            <p className="text-sm text-ink-600">
              In Paystack, open <b>Settings → API Keys & Webhooks</b> and copy your public and secret keys (both live, or both test).
            </p>
            <Field label="Public key" required error={errors.publicKey}>
              <Input value={publicKey} onChange={(e) => setPublicKey(e.target.value)} placeholder="pk_live_…" required spellCheck={false} autoComplete="off" />
            </Field>
            <Field label="Secret key" required error={errors.secretKey}>
              <Input type="password" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} placeholder="sk_live_…" required spellCheck={false} autoComplete="new-password" />
            </Field>
            <div className="flex gap-2">
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {account?.connected ? 'Replace keys' : 'Connect Paystack'}
              </button>
              {editing && <button type="button" className="btn-secondary" onClick={() => { setEditing(false); setErrors({}); setSecretKey(''); }}>Cancel</button>}
            </div>
            {account?.connected && <p className="text-xs text-ink-400">Replacing the keys with another Paystack account turns off any saved cards, because they belong to the old account.</p>}
          </form>
        )}

        {!account && !failed && <p className="mt-3 text-sm text-ink-400">Loading…</p>}
      </div>

      <ConfirmDialog
        open={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        onConfirm={() => void disconnect()}
        title="Disconnect Paystack?"
        confirmLabel="Disconnect"
        danger
        message={<>Tenants will no longer be able to pay online, and every saved card (auto-debit) is turned off and its tenant told. Payments already made are kept. You can connect again at any time.</>}
      />
    </Card>
  );
}
