// A stand-in for the Paystack API for the end-to-end run. Nothing here touches the network or any real account.
//
// It serves the few endpoints the backend uses (start a checkout, verify, charge a saved card, refund, deactivate a card) and the
// hosted "checkout" page itself: opening it counts as the customer paying with a card, then sends them back to the callback URL.
// Tests steer it through POST /__control and read what the backend asked of it from GET /__calls.
import { createServer } from 'node:http';

const port = Number(process.env.E2E_PAYSTACK_PORT);
const transactions = new Map();
const calls = [];
let cardNo = 0;
let control = { charge: 'success' };

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const body = (req) => new Promise((resolve) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
});

/** The card a checkout produces: a new reusable card each time, so a replaced card is visibly a different one. */
function newCard() {
  cardNo += 1;
  const brands = ['visa', 'mastercard', 'verve'];
  return {
    authorization_code: `AUTH_e2e_${cardNo}`, reusable: true, channel: 'card', brand: brands[(cardNo - 1) % brands.length],
    last4: String(4080 + cardNo), exp_month: '12', exp_year: String(new Date().getFullYear() + 3), bank: 'TEST BANK', signature: `SIG_e2e_${cardNo}`,
  };
}

const view = (tx) => ({
  status: tx.status, reference: tx.reference, amount: tx.amount, channel: 'card', gateway_response: tx.status === 'success' ? 'Successful' : 'Declined',
  paid_at: new Date().toISOString(), customer: { email: tx.email }, ...(tx.authorization ? { authorization: tx.authorization } : {}),
});

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const path = url.pathname;

  if (req.method === 'POST' && path === '/__control') {
    control = { ...control, ...(await body(req)) };
    return json(res, 200, control);
  }
  if (req.method === 'GET' && path === '/__calls') return json(res, 200, calls);
  if (req.method === 'POST' && path === '/__reset') { calls.length = 0; control = { charge: 'success' }; return json(res, 200, {}); }

  const auth = req.headers.authorization ?? null;

  // Checking a secret key (a customer connecting its account): any key is good unless it says it is bad.
  if (req.method === 'GET' && path === '/balance') {
    calls.push({ path, data: {}, auth });
    return String(auth).includes('bad') ? json(res, 401, { status: false, message: 'Invalid key' }) : json(res, 200, { status: true, message: 'Balances retrieved', data: [] });
  }

  if (req.method === 'POST' && path === '/transaction/initialize') {
    const data = await body(req);
    calls.push({ path, data, auth });
    transactions.set(data.reference, { reference: data.reference, amount: data.amount, email: data.email, callback: data.callback_url, status: 'pending' });
    return json(res, 200, { status: true, message: 'Authorization URL created', data: { authorization_url: `http://localhost:${port}/checkout/${data.reference}`, access_code: 'ac_e2e', reference: data.reference } });
  }

  // The hosted page: the customer "pays" and is sent back where the backend said to.
  if (req.method === 'GET' && path.startsWith('/checkout/')) {
    const tx = transactions.get(decodeURIComponent(path.slice('/checkout/'.length)));
    if (!tx) return json(res, 404, { status: false, message: 'Unknown checkout' });
    tx.status = 'success';
    tx.authorization = newCard();
    res.writeHead(302, { Location: `${tx.callback}?reference=${encodeURIComponent(tx.reference)}&trxref=${encodeURIComponent(tx.reference)}` });
    return res.end();
  }

  if (req.method === 'GET' && path.startsWith('/transaction/verify/')) {
    calls.push({ path: '/transaction/verify', data: { reference: decodeURIComponent(path.slice('/transaction/verify/'.length)) }, auth });
    const tx = transactions.get(decodeURIComponent(path.slice('/transaction/verify/'.length)));
    return tx ? json(res, 200, { status: true, message: 'Verification successful', data: view(tx) }) : json(res, 404, { status: false, message: 'Transaction reference not found.' });
  }

  if (req.method === 'POST' && path === '/transaction/charge_authorization') {
    const data = await body(req);
    calls.push({ path, data, auth });
    const ok = control.charge === 'success';
    const tx = { reference: data.reference, amount: data.amount, email: data.email, status: ok ? 'success' : 'failed', authorization: ok ? { ...newCard(), authorization_code: data.authorization_code } : undefined };
    transactions.set(data.reference, tx);
    return json(res, 200, { status: true, message: 'Charge attempted', data: view(tx) });
  }

  if (req.method === 'POST' && (path === '/refund' || path === '/customer/deactivate_authorization')) {
    calls.push({ path, data: await body(req), auth });
    return json(res, 200, { status: true, message: 'OK' });
  }

  return json(res, 404, { status: false, message: `Not handled by the fake: ${req.method} ${path}` });
}).listen(port, () => console.log(`Fake Paystack listening on ${port}`));
