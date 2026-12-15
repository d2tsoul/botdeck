import path from "node:path"

import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET as listRoute, POST as createRoute } from "@/app/api/milestones/route"
import * as schema from "@/db/schema"
import { subscribe, type XirynEvent } from "@/lib/events"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
}))

beforeEach(() => {
  current.conn = openTestDb()
})

afterEach(() => {
  current.conn!.sqlite.close()
  current.conn = null
})

const create = (body: unknown) =>
  createRoute(
    new Request("http://localhost/api/milestones", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    })
  )

describe("/api/milestones", () => {
  it("creates milestones and lists them oldest first", async () => {
    const first = await create({ name: "  Alpha  ", description: "First cut" })
    expect(first.status).toBe(201)
    const { milestone } = await first.json()
    expect(milestone).toMatchObject({ name: "Alpha", description: "First cut" })
    expect(milestone.id).toEqual(expect.any(String))

    await create({ name: "Beta" })
    const res = await listRoute()
    expect(res.status).toBe(200)
    const { milestones } = await res.json()
    expect(milestones.map((m: { name: string }) => m.name)).toEqual(["Alpha", "Beta"])
    expect(milestones[1].description).toBeNull()
  })

  it("returns 400 for a blank or too-long name and malformed JSON", async () => {
    const blank = await create({ name: "   " })
    expect(blank.status).toBe(400)
    expect(await blank.json()).toEqual({ error: "name: Give the milestone a name." })

    const long = await create({ name: "x".repeat(81) })
    expect(long.status).toBe(400)
    expect(await long.json()).toEqual({ error: "name: Keep it under 80 characters." })

    const badJson = await create("{")
    expect(badJson.status).toBe(400)
    expect(await badJson.json()).toEqual({ error: "Invalid JSON body." })

    expect((await (await listRoute()).json()).milestones).toEqual([])
  })

  it("emits issues-changed so open Issues tabs refresh", async () => {
    const events: XirynEvent[] = []
    const unsubscribe = subscribe((event) => events.push(event))
    try {
      await create({ name: "Alpha" })
      expect(events).toEqual([expect.objectContaining({ type: "issues-changed" })])
    } finally {
      unsubscribe()
    }
  })
})
