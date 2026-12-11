import { NextResponse } from "next/server"
import { z } from "zod"

import {
  controlSpotifyPlayback,
  disconnectSpotify,
  SPOTIFY_ACTIONS,
  SpotifyError,
} from "@/lib/spotify"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const bodySchema = z.object({ action: z.enum([...SPOTIFY_ACTIONS, "disconnect"]) })

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: "action must be play, pause, next, previous or disconnect" },
      { status: 400 }
    )
  }
  const { action } = parsed.data
  try {
    if (action === "disconnect") disconnectSpotify()
    else await controlSpotifyPlayback(action)
    return NextResponse.json({ ok: true })
  } catch (error) {
    const status = error instanceof SpotifyError ? error.status : 500
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status })
  }
}
