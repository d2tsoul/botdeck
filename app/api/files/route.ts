import path from "node:path"
import { NextResponse } from "next/server"

import { FileAccessError, listWorkspaceFiles, readWorkspaceFile } from "@/lib/files"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const url = new URL(request.url)
  const rootDir = process.cwd()

  try {
    if (!url.searchParams.has("path")) {
      const entries = listWorkspaceFiles(rootDir)
      return NextResponse.json(
        {
          root: path.basename(rootDir) || rootDir,
          entries,
        },
        { status: 200 }
      )
    }

    const relPath = url.searchParams.get("path") ?? ""
    const file = readWorkspaceFile(relPath, rootDir)
    return NextResponse.json(file, { status: 200 })
  } catch (error) {
    if (error instanceof FileAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status })
    }
    return NextResponse.json({ error: "Failed to read workspace files" }, { status: 500 })
  }
}
