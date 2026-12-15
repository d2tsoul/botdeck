import fs from "node:fs"
import path from "node:path"

import Database from "better-sqlite3"
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"

import { mergeIntoOneChat } from "@/lib/one-chat"

import * as schema from "./schema"

// Everything Xiryn stores lives in one directory on your machine
// Resolved at runtime, never traced into the build
export const DATA_DIR = path.resolve(
  /*turbopackIgnore: true*/ process.env.XIRYN_DATA_DIR || "data"
)
export const DB_PATH = path.join(DATA_DIR, "xiryn.db")

// Spelled out rather than inferred from `open()`, which hands the database to
// `mergeIntoOneChat(db: DB)` and would otherwise make the type circular
export type DB = BetterSQLite3Database<typeof schema> & {
  $client: Database.Database
}

function open(): { sqlite: Database.Database; db: DB } {
  fs.mkdirSync(DATA_DIR, { recursive: true })

  const sqlite = new Database(DB_PATH)
  // First, so a second process opening the database waits for the lock
  // instead of failing
  sqlite.pragma("busy_timeout = 5000")
  sqlite.pragma("journal_mode = WAL")
  sqlite.pragma("synchronous = NORMAL")
  sqlite.pragma("foreign_keys = ON")

  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })

  // Schema upgrades ship with the code and apply themselves on boot
  migrate(db, {
    migrationsFolder: path.join(
      /*turbopackIgnore: true*/ process.cwd(),
      "db",
      "migrations"
    ),
  })
  // Folds every bot's and squad's old threads into its one chat; a no-op
  // once done
  mergeIntoOneChat(db)

  return { sqlite, db }
}

// One connection per process, kept across dev-server hot reloads
const globalForDb = globalThis as unknown as {
  __xiryn?: ReturnType<typeof open>
}

// Opens the database (and applies migrations) the first time it's used, not
// when this module is imported: `next build` imports every route in parallel
// workers and must not touch the database at all
export function connect() {
  return (globalForDb.__xiryn ??= open())
}

function lazy<T extends object>(get: () => T): T {
  return new Proxy({} as T, {
    get(_, property) {
      const target = get()
      const value = Reflect.get(target, property, target)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
}

export const db: DB = lazy(() => connect().db)
export const sqlite = lazy(() => connect().sqlite)
