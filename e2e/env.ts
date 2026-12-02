import path from 'node:path';

/** Where the end-to-end run lives. Its own ports and database, so it never touches a dev server or dev data. */
export const API_PORT = Number(process.env.E2E_API_PORT ?? 8011);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3021);
export const PAYSTACK_PORT = Number(process.env.E2E_PAYSTACK_PORT ?? 8099);
export const PAYSTACK_URL = `http://localhost:${PAYSTACK_PORT}`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const API_URL = `http://localhost:${API_PORT}/api/v1`;

/** The Laravel app this front end talks to. */
export const BACKEND_DIR = path.resolve(process.env.PMS_BACKEND_DIR ?? path.join(__dirname, '../../../laravel/pms-backend'));
