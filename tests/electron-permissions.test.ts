import { describe, expect, it } from "vitest"

import {
  isLoopbackOrigin,
  isPermissionAllowed,
  permissionRequestDecision,
  // @ts-expect-error -- plain ESM module for the Electron main process, no type declarations
} from "../electron/permissions.mjs"

const LOOPBACK = ["http://127.0.0.1:6796", "http://localhost:6796", "http://[::1]:6796"]
const NOT_LOOPBACK = ["https://example.com", "http://192.168.1.5:6796", "", "not a url"]
const MEDIA = ["media", "microphone", "audioCapture"]

describe("isLoopbackOrigin", () => {
  it.each(LOOPBACK)("accepts %s", (origin) => expect(isLoopbackOrigin(origin)).toBe(true))
  it.each(NOT_LOOPBACK)("rejects %j", (origin) =>
    expect(isLoopbackOrigin(origin)).toBe(false)
  )
})

describe("isPermissionAllowed", () => {
  it.each(LOOPBACK)("allows clipboard-sanitized-write on %s", (origin) =>
    expect(isPermissionAllowed("clipboard-sanitized-write", origin)).toBe(true)
  )
  it.each(NOT_LOOPBACK)("denies clipboard-sanitized-write on %j", (origin) =>
    expect(isPermissionAllowed("clipboard-sanitized-write", origin)).toBe(false)
  )
  it.each(["clipboard-read", "notifications", "geolocation"])(
    "denies %s on every origin, including loopback",
    (permission) => {
      for (const origin of [...LOOPBACK, ...NOT_LOOPBACK])
        expect(isPermissionAllowed(permission, origin)).toBe(false)
    }
  )
  it.each(MEDIA)("allows %s only on loopback", (permission) => {
    for (const origin of LOOPBACK)
      expect(isPermissionAllowed(permission, origin)).toBe(true)
    for (const origin of NOT_LOOPBACK)
      expect(isPermissionAllowed(permission, origin)).toBe(false)
  })
})

describe("permissionRequestDecision", () => {
  const origin = "http://127.0.0.1:6796"

  it("grants clipboard-sanitized-write on loopback and denies it elsewhere", () => {
    for (const o of LOOPBACK)
      expect(permissionRequestDecision("clipboard-sanitized-write", o, {})).toBe("grant")
    for (const o of NOT_LOOPBACK)
      expect(permissionRequestDecision("clipboard-sanitized-write", o, {})).toBe("deny")
  })

  it("denies clipboard-read and notifications even on loopback", () => {
    expect(permissionRequestDecision("clipboard-read", origin, {})).toBe("deny")
    expect(permissionRequestDecision("notifications", origin, {})).toBe("deny")
  })

  it("routes allowed media requests through the microphone prompt", () => {
    expect(permissionRequestDecision("media", origin, { mediaTypes: ["audio"] })).toBe(
      "ask-microphone"
    )
    expect(permissionRequestDecision("media", origin, {})).toBe("ask-microphone")
    expect(permissionRequestDecision("media", origin, undefined)).toBe("ask-microphone")
    expect(permissionRequestDecision("microphone", origin, {})).toBe("ask-microphone")
    expect(permissionRequestDecision("audioCapture", origin, {})).toBe("ask-microphone")
  })

  it("denies media requests without audio or from non-loopback origins", () => {
    expect(permissionRequestDecision("media", origin, { mediaTypes: ["video"] })).toBe(
      "deny"
    )
    expect(
      permissionRequestDecision("media", "https://example.com", { mediaTypes: ["audio"] })
    ).toBe("deny")
  })
})
