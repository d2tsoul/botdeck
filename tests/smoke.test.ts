import Database from "better-sqlite3"
import { describe, expect, it } from "vitest"

describe("BotDeck runtime smoke", () => {
  it("opens an in-memory SQLite database cleanly", () => {
    const db = new Database(":memory:")
    const row = db.prepare("SELECT 1 + 1 AS sum").get() as { sum: number }
    expect(row.sum).toBe(2)
    db.close()
  })
})
