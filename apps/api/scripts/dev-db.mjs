// Starts/stops the isolated development PostgreSQL cluster in apps/api/.local/pgdata
// (port 5433). Set PG_BIN if pg_ctl is not under the default Windows install path.
//   node scripts/dev-db.mjs start | stop | status
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const action = process.argv[2] ?? 'status';
const candidates = [
  process.env.PG_BIN,
  'C:/Program Files/PostgreSQL/18/bin',
  '/usr/lib/postgresql/18/bin',
  '/opt/homebrew/opt/postgresql@18/bin',
].filter(Boolean);
const bin = candidates.find((d) => existsSync(path.join(d, process.platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl')));
if (!bin) {
  console.error('pg_ctl not found. Set PG_BIN to your PostgreSQL bin directory.');
  process.exit(1);
}
const data = path.resolve('.local/pgdata');
if (!existsSync(data)) {
  console.error(`No cluster at ${data}. See crm/README.md ("Local development").`);
  process.exit(1);
}
const args =
  action === 'start'
    ? ['-D', data, '-l', path.resolve('.local/postgres.log'), 'start', '-w']
    : action === 'stop'
      ? ['-D', data, 'stop', '-m', 'fast']
      : ['-D', data, 'status'];
const r = spawnSync(path.join(bin, 'pg_ctl'), args, { stdio: 'inherit', detached: action === 'start' });
process.exit(r.status ?? 0);
