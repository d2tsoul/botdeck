import { NextResponse } from "next/server"

import { consumeSpotifyState, exchangeSpotifyCode } from "@/lib/spotify"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function back(req: Request, result: string) {
  const url = new URL("/settings", req.url)
  url.searchParams.set("section", "music")
  url.searchParams.set("spotify", result)
  return NextResponse.redirect(url)
}

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams
  const verifier = consumeSpotifyState(params.get("state"))
  if (!verifier) return back(req, "invalid_state")
  const code = params.get("code")
  if (params.get("error") || !code) return back(req, "denied")
  try {
    await exchangeSpotifyCode(code, verifier)
    return back(req, "connected")
  } catch {
    return back(req, "error")
  }
}
