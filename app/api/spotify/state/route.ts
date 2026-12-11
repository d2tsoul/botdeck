import { NextResponse } from "next/server"

import { getSpotifyPlaybackState, isSpotifyConfigured } from "@/lib/spotify"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  try {
    return NextResponse.json(await getSpotifyPlaybackState())
  } catch (error) {
    // Still connected, just nothing we can show right now
    return NextResponse.json({
      connected: true,
      configured: isSpotifyConfigured(),
      isPlaying: false,
      track: null,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
