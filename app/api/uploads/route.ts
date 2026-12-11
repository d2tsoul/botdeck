import fs from "node:fs"
import path from "node:path"

import { nanoid } from "nanoid"

import { DATA_DIR } from "@/db"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Avatars and other images the person uploads. Saved as
// data/uploads/<nanoid>.<ext>, served back through /api/media/uploads/….

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

// The bytes decide the type, never the name or the claimed content type
function imageExtension(bytes: Buffer): "png" | "jpg" | null {
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return "png"
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "jpg"
  return null
}

const fail = (error: string, status = 400) => Response.json({ error }, { status })

// multipart/form-data with a "file" field, or JSON { data: "<base64 or data: URL>" }
async function readUpload(request: Request): Promise<Buffer | string> {
  const type = request.headers.get("content-type") ?? ""
  if (type.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null)
    const file = form?.get("file")
    if (!file || typeof file === "string") return 'Send the image in a "file" field.'
    if (file.size > MAX_UPLOAD_BYTES) return "Images can be up to 5 MB."
    return Buffer.from(await file.arrayBuffer())
  }
  const body = (await request.json().catch(() => null)) as { data?: unknown } | null
  if (typeof body?.data !== "string") return 'Send multipart "file" or JSON { data }.'
  const base64 = body.data.replace(/^data:image\/[a-z+]+;base64,/i, "")
  // Base64 is 4/3 the size of its bytes: refuse before decoding
  if (base64.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4)
    return "Images can be up to 5 MB."
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return "That isn't valid base64."
  return Buffer.from(base64, "base64")
}

export async function POST(request: Request) {
  const upload = await readUpload(request)
  if (typeof upload === "string") return fail(upload)
  if (upload.length === 0) return fail("The image is empty.")
  if (upload.length > MAX_UPLOAD_BYTES) return fail("Images can be up to 5 MB.", 413)
  const ext = imageExtension(upload)
  if (!ext) return fail("Only PNG and JPG images can be uploaded.", 415)

  const dir = path.join(DATA_DIR, "uploads")
  fs.mkdirSync(dir, { recursive: true })
  const filename = `${nanoid()}.${ext}`
  fs.writeFileSync(path.join(dir, filename), upload, { flag: "wx" })
  return Response.json({ url: `/api/media/uploads/${filename}` }, { status: 201 })
}
