// Starts the Laravel API for the end-to-end tests on a throwaway SQLite database that is rebuilt and seeded each run.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { backendEnv } from './backend-env.cjs';

const backend = process.env.PMS_BACKEND_DIR;
const port = process.env.E2E_API_PORT;
const database = path.join(backend, 'database', 'e2e.sqlite');

const env = backendEnv();
const artisan = (...args) => execFileSync('php', ['artisan', ...args], { cwd: backend, env, encoding: 'utf8' });

// The next step wipes a database, so first prove Laravel is really pointed at the throwaway one.
if (existsSync(path.join(backend, 'bootstrap/cache/config.php'))) {
  throw new Error('The backend has a cached config, which would ignore these settings. Run `php artisan config:clear` first.');
}
if (!existsSync(database)) writeFileSync(database, '');
const connection = artisan('config:show', 'database.default');
const file = artisan('config:show', 'database.connections.sqlite.database');
if (!/\bsqlite\b/.test(connection) || !file.includes('e2e.sqlite')) {
  throw new Error(`Refusing to reset the database: Laravel is not using ${database}.\n${connection}\n${file}`);
}
artisan('migrate:fresh', '--seed', '--force');

// --no-reload: otherwise `artisan serve` drops these settings before the request handler sees them.
const server = spawn('php', ['artisan', 'serve', `--port=${port}`, '--no-reload'], { cwd: backend, env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
server.on('exit', (code) => process.exit(code ?? 0));
