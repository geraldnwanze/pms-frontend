/** A customer's own Paystack account, as the API describes it. The secret key is never part of it: only a hint. */
export interface PaystackConnection {
  connected: boolean;
  mode: 'live' | 'test' | null;
  publicKey: string | null;
  /** e.g. `sk_live_••••ab12` */
  secretHint: string | null;
  /** The address to give Paystack (Settings → API Keys & Webhooks) so it can tell us about payments. */
  webhookUrl: string | null;
  connectedAt: string | null;
}
