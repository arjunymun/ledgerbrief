import fs from "fs";
import path from "path";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { runMigrations } from "./migrate";
import type { DbMode } from "@/lib/types";

export interface DbClient {
  mode: DbMode;
  label: "DB: PostgreSQL" | "DB: PGlite (Local)";
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

interface GlobalDbState {
  client?: DbClient;
  initPromise?: Promise<DbClient>;
}

declare global {
  var __ledgerbriefDbState: GlobalDbState | undefined;
}

function getGlobalState(): GlobalDbState {
  if (!globalThis.__ledgerbriefDbState) {
    globalThis.__ledgerbriefDbState = {};
  }
  return globalThis.__ledgerbriefDbState;
}

function createPgClient(connectionString: string): DbClient {
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    ssl:
      connectionString.includes("supabase") ||
      connectionString.includes("neon.tech") ||
      connectionString.includes("sslmode=require")
        ? { rejectUnauthorized: false }
        : undefined,
  });

  return {
    mode: "postgresql",
    label: "DB: PostgreSQL",
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const result = await pool.query(sql, params);
      return result.rows as T[];
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

function createPgliteClient(dataDir?: string): DbClient {
  const db = dataDir ? new PGlite(dataDir) : new PGlite();
  let readyPromise: Promise<void> | null = db.waitReady;

  const ensureReady = async () => {
    if (readyPromise) {
      await readyPromise;
      readyPromise = null;
    }
  };

  return {
    mode: "pglite",
    label: "DB: PGlite (Local)",
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      await ensureReady();
      const result = await db.query<T>(sql, params);
      return result.rows;
    },
    async exec(sql: string): Promise<void> {
      await ensureReady();
      await db.exec(sql);
    },
    async close(): Promise<void> {
      await ensureReady();
      await db.close();
    },
  };
}

export async function createInMemoryDb(): Promise<DbClient> {
  const client = createPgliteClient();
  await runMigrations(client);
  return client;
}

function shouldUseInMemoryPglite(): boolean {
  return (
    process.env.VERCEL === "1" ||
    process.env.NODE_ENV === "test" ||
    process.env.LEDGERBRIEF_IN_MEMORY === "1"
  );
}

export async function getDb(): Promise<DbClient> {
  const state = getGlobalState();
  if (state.client) return state.client;
  if (state.initPromise) return state.initPromise;

  state.initPromise = (async () => {
    const databaseUrl = process.env.DATABASE_URL?.trim();
    let client: DbClient;

    if (databaseUrl) {
      client = createPgClient(databaseUrl);
    } else if (shouldUseInMemoryPglite()) {
      client = createPgliteClient();
    } else {
      const dataDir =
        process.env.PGLITE_DATA_DIR?.trim() ||
        path.join(process.cwd(), ".ledgerbrief-data", "pglite");
      fs.mkdirSync(dataDir, { recursive: true });
      client = createPgliteClient(dataDir);
    }

    await runMigrations(client);
    state.client = client;
    return client;
  })();

  try {
    return await state.initPromise;
  } catch (err) {
    state.initPromise = undefined;
    throw err;
  }
}

export async function resetDbForTesting(): Promise<void> {
  const state = getGlobalState();
  if (state.client) {
    await state.client.close();
  }
  state.client = undefined;
  state.initPromise = undefined;
}

/**
 * Type coercion helpers guaranteeing identical shapes between pg and PGlite.
 */
export function toNum(value: unknown, fallback = 0): number {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "number") return Number.isFinite(value) ? value : fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function toNullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toIsoDate(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  const str = String(value);
  return str.length >= 10 ? str.slice(0, 10) : str;
}

export function toIsoTimestamp(value: unknown): string {
  if (value === null || value === undefined) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  return new Date(String(value)).toISOString();
}

export function toJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}
