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

// postgres.js reads TLS from these query parameters of the URL, else from PGSSL
const URL_TLS = /[?&](sslmode=|ssl=|sslrootcert=system\b)/;

const env = (name: string): string | undefined =>
  process.env[name]?.trim() || undefined;

export const postgresUrl = (): string => {
  const url = secret('POSTGRES')?.trim() || undefined;
  if (env('PGPASSWORD_FILE')) process.env.PGPASSWORD = secret('PGPASSWORD');
  // without a host, postgres.js connects to localhost as the OS user
  if (!url && !env('PGHOST')) {
    throw new Error('Set POSTGRES, or set PGHOST and the other PG* variables');
  }
  // libpq reads PGSSLMODE, postgres.js does not: without this check, the
  // connection is not encrypted and nothing tells the operator
  const sslmode = env('PGSSLMODE');
  if (
    sslmode &&
    sslmode !== 'disable' &&
    !env('PGSSL') &&
    !URL_TLS.test(url ?? '')
  ) {
    throw new Error(
      `The PostgreSQL driver ignores PGSSLMODE (got "${sslmode}"): ` +
        'set PGSSL, or sslmode in the POSTGRES URL',
    );
  }
  return url ?? 'postgres:///';
};
