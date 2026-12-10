// Server-and-client-safe helpers for parsing /pet route parameters.
// Intentionally NOT a "use client" module so Server Components can call these.

export const DEFAULT_PET_ID = "verdia"
const PET_ID_PATTERN = /^[a-z0-9-]+$/
const PET_ID_MAX_LENGTH = 40

export type PetStageMode = "electron" | "floating"

export type PetStageRawParams =
  Record<string, string | string[] | undefined> | URLSearchParams | null | undefined

export type ResolvedPetStageParams = {
  mode: PetStageMode
  petId: string
}

/** Alias kept for callers that refer to the resolved shape as `PetStageParams`. */
export type PetStageParams = ResolvedPetStageParams

function readParam(params: PetStageRawParams, key: string): string | undefined {
  if (!params) return undefined
  if (params instanceof URLSearchParams) {
    return params.get(key) ?? undefined
  }
  const value = params[key]
  if (Array.isArray(value)) return value[0]
  return typeof value === "string" ? value : undefined
}

export function sanitizePetId(value: string | undefined): string {
  const normalized = value?.trim().toLowerCase()
  if (
    normalized &&
    normalized.length <= PET_ID_MAX_LENGTH &&
    PET_ID_PATTERN.test(normalized)
  ) {
    return normalized
  }
  return DEFAULT_PET_ID
}

export function resolvePetStageParams(
  params?: PetStageRawParams
): ResolvedPetStageParams {
  const rawMode = readParam(params, "mode")?.trim().toLowerCase()
  const mode: PetStageMode = rawMode === "electron" ? "electron" : "floating"
  const petId = sanitizePetId(readParam(params, "pet") ?? readParam(params, "petId"))
  return { mode, petId }
}
