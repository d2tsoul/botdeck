import { NextResponse } from "next/server"

import { buildSpotifyAuthUrl, SpotifyError } from "@/lib/spotify"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Starts the PKCE flow. `?redirect=1` sends the browser straight to Spotify;
// otherwise returns `{ url }` for the client to open.
export async function GET(req: Request) {
  try {
    const url = buildSpotifyAuthUrl()
    if (new URL(req.url).searchParams.get("redirect") === "1") {
      return NextResponse.redirect(url)
    }
    return NextResponse.json({ url })
  } catch (error) {
    const status = error instanceof SpotifyError ? error.status : 500
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status })
  }
}
