import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const databaseUrl = process.env['DATABASE_URL']?.trim();
    const useConnectionString = !process.env['SQL_HOST']?.trim() && Boolean(databaseUrl);

    global._postgresPool = new Pool(
      useConnectionString
        ? {
            connectionString: databaseUrl,
            max: 10,
            idleTimeoutMillis: 30_000,
            connectionTimeoutMillis: 15_000,
            statement_timeout: 15_000,
            query_timeout: 15_000,
            allowExitOnIdle: true,
          }
        : {
            host: process.env['SQL_HOST'],
            user: process.env['SQL_USER'],
            password: process.env['SQL_PASSWORD'],
            database: process.env['SQL_DB_NAME'],
            max: 10,
            idleTimeoutMillis: 30_000,
            connectionTimeoutMillis: 15_000,
            statement_timeout: 15_000,
            query_timeout: 15_000,
            allowExitOnIdle: true,
          },
    );

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', (err as Error).message);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

export async function checkDatabaseHealth(timeoutMs = 3500): Promise<{
  ok: boolean;
  latencyMs?: number;
  error?: string;
}> {
  const started = Date.now();
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Database readiness timeout')), timeoutMs)
      ),
    ]);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: (err as Error)?.message || 'Database unreachable',
    };
  }
}

export async function closeDatabasePool(): Promise<void> {
  if (global._postgresPool) {
    const p = global._postgresPool;
    global._postgresPool = undefined;
    await p.end();
  }
}
