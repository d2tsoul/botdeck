import { NextResponse } from "next/server"

import { latestUpdateInfo, type UpdateInfo } from "@/lib/updates"
import { version } from "@/package.json"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Answer when update checks are off or GitHub can't be reached
const NO_UPDATE: UpdateInfo = {
  available: false,
  currentVersion: version,
  latestVersion: null,
  dmgUrl: null,
  releaseUrl: null,
  stars: null,
  behind: null,
}

// GET /api/updates (?force=1 skips the short reuse window)
export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.get("force") === "1"
  try {
    return NextResponse.json((await latestUpdateInfo({ force })) ?? NO_UPDATE)
  } catch {
    return NextResponse.json(NO_UPDATE)
  }
}
