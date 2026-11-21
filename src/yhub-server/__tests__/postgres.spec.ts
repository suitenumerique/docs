// postgres.ts — the PostgreSQL URL given to yhub, and the settings it refuses.
// Some tests build a postgres.js client to show what the driver reads.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { postgresUrl } from '../src/postgres.js';

// the copy of postgres.js that @y/hub connects with: this package does not
// depend on it
const fromServer = createRequire(import.meta.url);
const postgres = createRequire(fromServer.resolve('@y/hub'))('postgres');

beforeEach(() => {
  vi.stubEnv('POSTGRES_FILE', '');
  vi.stubEnv('PGPASSWORD_FILE', '');
});

afterEach(() => vi.unstubAllEnvs());

describe('PostgreSQL connection settings', () => {
  it('uses the driver environment for a socket when POSTGRES is absent', async () => {
    vi.stubEnv('POSTGRES', undefined);
    vi.stubEnv('PGHOST', '/run/postgresql');
    vi.stubEnv('PGPORT', '6543');
    vi.stubEnv('PGDATABASE', 'yhub');
    vi.stubEnv('PGUSER', 'yhub-user');
    vi.stubEnv('PGPASSWORD', 'example');

    const sql = postgres(postgresUrl());
    expect(sql.options.path).toBe('/run/postgresql/.s.PGSQL.6543');
    expect(sql.options.database).toBe('yhub');
    expect(sql.options.user).toBe('yhub-user');
    expect(sql.options.pass).toBe('example');
    await sql.end();
  });

  it('does not expose malformed URL credentials in parse errors', () => {
    vi.stubEnv('POSTGRES', 'postgres://user:dummy/password@db.example/yhub');

    try {
      postgresUrl();
      expect.fail('Expected an invalid URL error');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('Invalid POSTGRES connection URL');
      expect((error as Error).cause).toBeUndefined();
      expect(inspect(error)).not.toContain('dummy');
    }
  });

  it('preserves an explicit POSTGRES URL over PG environment values', async () => {
    vi.stubEnv('POSTGRES', 'postgres://url-user@db.example:5433/url-db');
    vi.stubEnv('PGHOST', '/run/postgresql');
    vi.stubEnv('PGDATABASE', 'environment-db');
    vi.stubEnv('PGUSER', 'environment-user');

    const sql = postgres(postgresUrl());
    expect(sql.options.host).toEqual(['db.example']);
    expect(sql.options.port).toEqual([5433]);
    expect(sql.options.database).toBe('url-db');
    expect(sql.options.user).toBe('url-user');
    await sql.end();
  });
});

describe('no PostgreSQL configuration', () => {
  it.each([
    ['unset', undefined],
    ['blank', ' '],
  ])('is refused when POSTGRES and PGHOST are %s', (_, value) => {
    vi.stubEnv('POSTGRES', value);
    vi.stubEnv('PGHOST', value);

    expect(() => postgresUrl()).toThrow(/Set POSTGRES, or set PGHOST/);
  });

  it('defaults the URL when PGHOST is set', () => {
    vi.stubEnv('POSTGRES', '');
    vi.stubEnv('PGHOST', '/run/postgresql');

    expect(postgresUrl()).toBe('postgres:///');
  });
});

describe('TLS', () => {
  it('refuses PGSSLMODE, which the driver ignores', () => {
    vi.stubEnv('POSTGRES', 'postgres://db.example/yhub');
    vi.stubEnv('PGSSLMODE', 'require');
    vi.stubEnv('PGSSL', '');

    expect(() => postgresUrl()).toThrow(/ignores PGSSLMODE/);
  });

  it.each([
    ['PGSSL', 'postgres://db.example/yhub', 'require'],
    ['sslmode in the URL', 'postgres://db.example/yhub?sslmode=require', ''],
    ['ssl in the URL', 'postgres:///?ssl=verify-full', ''],
  ])('accepts PGSSLMODE when TLS is also set by %s', (_, url, pgssl) => {
    vi.stubEnv('POSTGRES', url);
    vi.stubEnv('PGSSLMODE', 'require');
    vi.stubEnv('PGSSL', pgssl);

    expect(postgresUrl()).toBe(url);
  });

  it.each([
    '?sslmode=disable',
    '?ssl=false',
    '?sslmode=require&sslmode=disable',
    '?ssl=disable&sslmode=disable',
  ])('refuses plaintext URL settings %s even with PGSSL', (query) => {
    vi.stubEnv('POSTGRES', `postgres://db.example/yhub${query}`);
    vi.stubEnv('PGSSLMODE', 'require');
    vi.stubEnv('PGSSL', 'require');

    expect(() => postgresUrl()).toThrow(/ignores PGSSLMODE/);
  });

  it('accepts PGSSLMODE=disable, which is what the driver does', () => {
    vi.stubEnv('POSTGRES', 'postgres://db.example/yhub');
    vi.stubEnv('PGSSLMODE', 'disable');

    expect(postgresUrl()).toBe('postgres://db.example/yhub');
  });

  it('encrypts with PGSSL when POSTGRES is unset', async () => {
    vi.stubEnv('POSTGRES', '');
    vi.stubEnv('PGHOST', 'db.example');
    vi.stubEnv('PGSSLMODE', '');
    vi.stubEnv('PGSSL', 'verify-full');

    const sql = postgres(postgresUrl());
    expect(sql.options.ssl).toBe('verify-full');
    await sql.end();
  });
});

describe('secret files', () => {
  let dir: string;
  const file = (name: string, content: string) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'yhub-postgres-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads POSTGRES from POSTGRES_FILE', () => {
    vi.stubEnv('POSTGRES', 'postgres://ignored/yhub');
    vi.stubEnv(
      'POSTGRES_FILE',
      file('url', 'postgres://user:secret@db.example/yhub\n'),
    );

    expect(postgresUrl()).toBe('postgres://user:secret@db.example/yhub');
  });

  it('does not read PGPASSWORD_FILE when the URL has a password', async () => {
    vi.stubEnv('POSTGRES', 'postgres://user:secret@db.example/yhub');
    vi.stubEnv('PGPASSWORD_FILE', join(dir, 'missing'));

    const sql = postgres(postgresUrl());
    expect(sql.options.pass).toBe('secret');
    await sql.end();
  });

  it('reads PGPASSWORD_FILE when the URL has no password', async () => {
    vi.stubEnv('POSTGRES', 'postgres://user@db.example/yhub');
    vi.stubEnv('PGPASSWORD_FILE', file('password', 'secret\n'));
    vi.stubEnv('PGPASSWORD', '');

    const sql = postgres(postgresUrl());
    expect(sql.options.pass).toBe('secret');
    await sql.end();
  });

  it('gives the driver the password of PGPASSWORD_FILE', async () => {
    vi.stubEnv('POSTGRES', '');
    vi.stubEnv('PGHOST', 'db.example');
    vi.stubEnv('PGPASSWORD', 'ignored');
    vi.stubEnv('PGPASSWORD_FILE', file('password', 'secret\n'));

    const sql = postgres(postgresUrl());
    expect(process.env.PGPASSWORD).toBe('secret');
    expect(sql.options.pass).toBe('secret');
    await sql.end();
  });
});
