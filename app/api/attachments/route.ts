import fs from "node:fs"
import path from "node:path"

import { nanoid } from "nanoid"

import { DATA_DIR } from "@/db"
import { MAX_PICTURE_BYTES, PICTURE_NOTES, sniffPictureType } from "@/lib/attachments"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Pictures pasted or dropped into the composer. Saved once as
// data/uploads/<nanoid>.<ext> and served back through /api/media/uploads/….

const fail = (error: string, status = 400) => Response.json({ error }, { status })

export async function POST(request: Request) {
  const form = await request.formData().catch(() => null)
  const file = form?.get("file")
  if (!file || typeof file === "string")
    return fail('Send the picture in a "file" field.')
  if (file.size > MAX_PICTURE_BYTES) return fail(PICTURE_NOTES.size, 413)
  const bytes = Buffer.from(await file.arrayBuffer())
  if (bytes.length === 0) return fail("The picture is empty.")
  if (bytes.length > MAX_PICTURE_BYTES) return fail(PICTURE_NOTES.size, 413)
  const type = sniffPictureType(bytes)
  if (!type) return fail(PICTURE_NOTES.type, 415)

  const dir = path.join(DATA_DIR, "uploads")
  fs.mkdirSync(dir, { recursive: true })
  const saved = `${nanoid()}.${type.ext}`
  fs.writeFileSync(path.join(dir, saved), bytes, { flag: "wx" })
  return Response.json(
    {
      url: `/api/media/uploads/${saved}`,
      mediaType: type.mediaType,
      filename: (file.name || saved).slice(0, 200),
    },
    { status: 201 }
  )
}
