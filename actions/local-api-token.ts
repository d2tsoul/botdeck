"use server"

import { revalidatePath } from "next/cache"

import { maskSecret } from "@/lib/config"
import {
  LOCAL_API_TOKEN_FILE,
  localApiToken,
  regenerateLocalApiToken as rotateLocalApiToken,
} from "@/lib/local-api-token"

export type LocalApiTokenView = { masked: string; path: string }

function view(token: string): LocalApiTokenView {
  return { masked: maskSecret(token) ?? "", path: LOCAL_API_TOKEN_FILE }
}

export async function getLocalApiTokenView() {
  return view(localApiToken())
}

// The only place the raw token leaves the server: the person's Copy button
export async function copyLocalApiToken() {
  return localApiToken()
}

export async function regenerateLocalApiToken() {
  const token = rotateLocalApiToken()
  revalidatePath("/settings")
  return view(token)
}
