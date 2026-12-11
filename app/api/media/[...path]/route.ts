import fs from "node:fs"
import path from "node:path"

import { DATA_DIR } from "@/db"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Serves uploaded and generated images, and nothing else: exactly
// /api/media/<uploads|generated>/<file>, with a plain file name.

const ROOTS = ["uploads", "generated"] as const

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
}

const SAFE_NAME = /^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/

export async function GET(_: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const segments = (await ctx.params).path ?? []
  const [root, name] = segments
  if (
    segments.length !== 2 ||
    !(ROOTS as readonly string[]).includes(root) ||
    !SAFE_NAME.test(name)
  ) {
    return Response.json({ error: "Bad media path." }, { status: 400 })
  }
  const contentType = CONTENT_TYPES[path.extname(name).toLowerCase()]
  if (!contentType) return Response.json({ error: "Bad media path." }, { status: 400 })

  const dir = path.join(DATA_DIR, root)
  let file: string
  try {
    // Real paths, so a symlink can't lead outside the folder
    file = fs.realpathSync(path.join(dir, name))
    if (path.dirname(file) !== fs.realpathSync(dir) || !fs.statSync(file).isFile())
      throw new Error("outside")
  } catch {
    return Response.json({ error: "Not found." }, { status: 404 })
  }

  return new Response(new Uint8Array(fs.readFileSync(file)), {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
