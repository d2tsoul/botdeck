import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const current = vi.hoisted(() => ({
  dataDir: "",
  turns: [] as unknown[],
}))

vi.mock("@/db", () => ({
  get DATA_DIR() {
    return current.dataDir
  },
  db: null,
  sqlite: null,
  DB_PATH: ":memory:",
}))

// The turn route only validates here; the turn itself is stubbed out
vi.mock("@/lib/agent/runtime", () => {
  class TurnError extends Error {
    status = 400
    missingHarness = null
  }
  return {
    TurnError,
    getActiveRun: () => null,
    steerRun: () => null,
    stopRun: () => false,
    subscribe: () => new ReadableStream({ start: (controller) => controller.close() }),
    startTurn: async (input: unknown) => {
      current.turns.push(input)
      return {}
    },
  }
})

const {
  MAX_PICTURE_BYTES,
  PICTURE_NOTES,
  acceptComposerImages,
  clipboardImageFiles,
  isUploadedPicturePart,
  sniffPictureType,
} = await import("@/lib/attachments")
const { POST: attach } = await import("@/app/api/attachments/route")
const { POST: turn } = await import("@/app/api/threads/[threadId]/turn/route")

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const file = (type: string, size = 1024, name = "x") => ({ type, size, name })

beforeEach(() => {
  current.dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xiryn-attachments-"))
  current.turns = []
})

afterEach(() => {
  fs.rmSync(current.dataDir, { recursive: true, force: true })
})

describe("composer pictures", () => {
  it("accepts an image file from the clipboard", () => {
    const png = file("image/png", 2048, "image.png")
    const pasted = clipboardImageFiles({ files: [png] })
    expect(pasted).toEqual([png])
    expect(acceptComposerImages([], pasted)).toEqual({ accepted: [png], note: null })
  })

  it("yields no pictures for a text-only clipboard", () => {
    expect(clipboardImageFiles({ files: [] })).toEqual([])
    expect(clipboardImageFiles(null)).toEqual([])
  })

  it("refuses an 11 MB image with a note", () => {
    const big = file("image/jpeg", 11 * 1024 * 1024)
    expect(acceptComposerImages([], [big])).toEqual({
      accepted: [],
      note: "Pictures can be up to 10 MB.",
    })
    // Exactly 10 MB still fits
    const edge = file("image/jpeg", MAX_PICTURE_BYTES)
    expect(acceptComposerImages([], [edge]).accepted).toEqual([edge])
  })

  it("refuses a 6th picture", () => {
    const five = Array.from({ length: 5 }, () => ({}))
    const sixth = file("image/webp")
    expect(acceptComposerImages(five, [sixth])).toEqual({
      accepted: [],
      note: PICTURE_NOTES.count,
    })
    // Within one drop too: the first that fits is kept
    const four = five.slice(1)
    const result = acceptComposerImages(four, [file("image/gif"), sixth])
    expect(result.accepted).toHaveLength(1)
    expect(result.note).toBe(PICTURE_NOTES.count)
  })

  it("refuses a text/plain file", () => {
    expect(acceptComposerImages([], [file("text/plain")])).toEqual({
      accepted: [],
      note: PICTURE_NOTES.type,
    })
    expect(acceptComposerImages([], [file("image/bmp")]).note).toBe(PICTURE_NOTES.type)
  })

  it("tells the type from the bytes", () => {
    const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))
    expect(sniffPictureType(PNG)?.mediaType).toBe("image/png")
    expect(sniffPictureType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe("jpg")
    expect(
      sniffPictureType(
        new Uint8Array([...ascii("RIFF"), 1, 2, 3, 4, ...ascii("WEBPVP8 ")])
      )?.ext
    ).toBe("webp")
    expect(sniffPictureType(new Uint8Array(ascii("GIF89a")))?.ext).toBe("gif")
    expect(sniffPictureType(new Uint8Array(ascii("RIFF....WAVE")))).toBeNull()
    expect(sniffPictureType(new Uint8Array(ascii("hello")))).toBeNull()
  })
})

describe("POST /api/attachments", () => {
  const upload = (bytes: Uint8Array, name = "a.png", type = "image/png") => {
    const form = new FormData()
    form.append("file", new File([new Uint8Array(bytes)], name, { type }))
    return attach(
      new Request("http://127.0.0.1/api/attachments", { method: "POST", body: form })
    )
  }

  it("returns 415 for non-image bytes, whatever the name says", async () => {
    const response = await upload(Buffer.from("just some text"), "fake.png")
    expect(response.status).toBe(415)
    expect(fs.existsSync(path.join(current.dataDir, "uploads"))).toBe(false)
  })

  it("returns 201 for a PNG and saves it under data/uploads", async () => {
    const response = await upload(PNG, "shot.png")
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body).toEqual({
      url: expect.stringMatching(/^\/api\/media\/uploads\/[A-Za-z0-9_-]+\.png$/),
      mediaType: "image/png",
      filename: "shot.png",
    })
    const saved = path.join(current.dataDir, "uploads", path.basename(body.url))
    expect(fs.readFileSync(saved).equals(PNG)).toBe(true)
    expect(isUploadedPicturePart({ url: body.url, mediaType: body.mediaType })).toBe(true)
  })

  it("returns 413 above 10 MB", async () => {
    const big = Buffer.alloc(MAX_PICTURE_BYTES + 1)
    PNG.copy(big)
    expect((await upload(big)).status).toBe(413)
  })
})

describe("POST /api/threads/[threadId]/turn with pictures", () => {
  const send = (parts: unknown[]) =>
    turn(
      new Request("http://127.0.0.1/api/threads/t1/turn", {
        method: "POST",
        body: JSON.stringify({ message: { id: "u1", role: "user", parts } }),
      }),
      { params: Promise.resolve({ threadId: "t1" }) }
    )
  const picture = (url: string, mediaType = "image/png") => ({
    type: "file",
    url,
    mediaType,
    filename: "a.png",
  })

  it("accepts an image-only message", async () => {
    const response = await send([picture("/api/media/uploads/abc_D-1.png")])
    expect(response.status).toBe(200)
    expect(current.turns).toHaveLength(1)
  })

  it("rejects a file part with a foreign URL", async () => {
    for (const url of [
      "https://evil.example/a.png",
      "/api/media/generated/abc.png",
      "/api/media/uploads/../db.png",
      "file:///etc/passwd",
      "data:image/png;base64,AAAA",
    ]) {
      expect((await send([picture(url)])).status).toBe(400)
    }
    expect((await send([picture("/api/media/uploads/a.png", "text/html")])).status).toBe(
      400
    )
    expect(current.turns).toHaveLength(0)
  })

  it("still refuses an empty message", async () => {
    expect((await send([{ type: "text", text: "   " }])).status).toBe(400)
  })
})
