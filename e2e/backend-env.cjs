const path = require('node:path');

/**
 * The settings the end-to-end API runs with: its own throwaway database, no real payment provider (the fake one instead), and
 * Cloudflare's public always-pass Turnstile keys. Shared by the script that starts the API and by tests that run `artisan` against it.
 */
function backendEnv(base = process.env) {
  const backend = base.PMS_BACKEND_DIR;
  return {
    ...base,
    APP_ENV: 'local',
    DB_CONNECTION: 'sqlite',
    DB_DATABASE: path.join(backend, 'database', 'e2e.sqlite'),
    DB_URL: '',
    CACHE_STORE: 'database',
    SESSION_DRIVER: 'array',
    QUEUE_CONNECTION: 'sync',
    MAIL_MAILER: 'array',
    BROADCAST_CONNECTION: 'log',
    PAYSTACK_PUBLIC_KEY: 'pk_test_e2e_fake',
    PAYSTACK_SECRET_KEY: 'sk_test_e2e_fake',
    PAYSTACK_BASE_URL: `http://localhost:${base.E2E_PAYSTACK_PORT}`,
    FRONTEND_URL: base.E2E_WEB_URL,
    FRONTEND_ORIGINS: base.E2E_WEB_URL,
    TURNSTILE_ENABLED: 'true',
    TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  };
}

module.exports = { backendEnv };
