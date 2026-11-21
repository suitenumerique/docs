// The PostgreSQL connection of the server, the worker and init-db. It is apart
// from config.ts because init-db must not run the checks of the server.
//
// @y/hub requires a URL. Without POSTGRES, 'postgres:///' lets postgres.js read
// its settings from the PG* variables.
//
// POSTGRES and PGPASSWORD can be read from a file (`*_FILE`), as the other
// secrets. postgres.js reads no file, so `postgresUrl()` copies the content of
// PGPASSWORD_FILE into PGPASSWORD. The init-db child gets it from that env.

import { secret } from './env.js';

const env = (name: string): string | undefined =>
  process.env[name]?.trim() || undefined;

export const postgresUrl = (): string => {
  const url = secret('POSTGRES')?.trim() || undefined;
  // Match postgres.js's multihost URL parsing before checking credentials.
  const host = url?.slice(url.indexOf('://') + 3).split(/[?/]/)[0];
  const hosts = host?.slice(host.indexOf('@') + 1);
  let parsed: URL | undefined;
  if (url && hosts !== undefined) {
    try {
      parsed = new URL(url.replace(hosts, hosts.split(',')[0]));
    } catch {
      throw new Error('Invalid POSTGRES connection URL');
    }
  }
  if (!parsed?.password && env('PGPASSWORD_FILE')) {
    process.env.PGPASSWORD = secret('PGPASSWORD');
  }
  // without a host, postgres.js connects to localhost as the OS user
  if (!url && !env('PGHOST')) {
    throw new Error('Set POSTGRES, or set PGHOST and the other PG* variables');
  }
  // libpq reads PGSSLMODE, postgres.js does not: without this check, the
  // connection is not encrypted and nothing tells the operator
  const sslmode = env('PGSSLMODE');
  const query = Object.fromEntries(parsed?.searchParams ?? []);
  const tls =
    query.sslrootcert === 'system'
      ? 'verify-full'
      : query.sslmode || (query.ssl ?? env('PGSSL'));
  if (
    sslmode &&
    sslmode !== 'disable' &&
    (!tls || tls === 'disable' || tls === 'false')
  ) {
    throw new Error(
      `The PostgreSQL driver ignores PGSSLMODE (got "${sslmode}"): ` +
        'set PGSSL, or sslmode in the POSTGRES URL',
    );
  }
  return url ?? 'postgres:///';
};
