import fs from "node:fs"
import path from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  prepareWhisper,
  transcribeWithWhisper,
  voiceReadyLabel,
} from "@/components/thread/dictation"
import type { WhisperStatus } from "@/lib/voice/whisper"

const ROOT = path.join(__dirname, "..")
const read = (file: string) => fs.readFileSync(path.join(ROOT, file), "utf8")

function makeStatus(overrides: Partial<WhisperStatus>): WhisperStatus {
  return {
    state: "idle",
    progress: 0,
    file: null,
    model: "Xenova/whisper-medium",
    error: null,
    ...overrides,
  }
}

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    json: async () => body,
  } as Response
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("voiceReadyLabel", () => {
  it("formats progress with an ellipsis", () => {
    expect(voiceReadyLabel({ progress: 12 })).toBe("Getting voice ready… 12%")
    expect(voiceReadyLabel({ progress: 0 })).toBe("Getting voice ready… 0%")
    expect(voiceReadyLabel(null)).toBe("Getting voice ready… 0%")
  })
})

describe("prepareWhisper", () => {
  it("resolves right away with one ?ensure=1 call when the model is ready", async () => {
    const ready = makeStatus({ state: "ready", progress: 100 })
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(ready))
    vi.stubGlobal("fetch", fetchMock)
    const onProgress = vi.fn()

    const result = await prepareWhisper({ onProgress, pollMs: 10 })

    expect(result).toEqual(ready)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith("/api/voice/whisper?ensure=1")
    expect(onProgress).not.toHaveBeenCalled()
  })

  it("resolves right away with one ?ensure=1 call when the model is loading from disk", async () => {
    const loading = makeStatus({ state: "loading", progress: 0 })
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(loading))
    vi.stubGlobal("fetch", fetchMock)
    const onProgress = vi.fn()

    const result = await prepareWhisper({ onProgress, pollMs: 10 })

    expect(result).toEqual(loading)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith("/api/voice/whisper?ensure=1")
    expect(onProgress).not.toHaveBeenCalled()
  })

  it("reports download progress and resolves when status moves to loading", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(makeStatus({ state: "downloading", progress: 12 }))
      )
      .mockResolvedValueOnce(
        jsonResponse(makeStatus({ state: "downloading", progress: 60 }))
      )
      .mockResolvedValueOnce(
        jsonResponse(makeStatus({ state: "loading", progress: 100 }))
      )
    vi.stubGlobal("fetch", fetchMock)

    const seen: number[] = []
    const result = await prepareWhisper({
      pollMs: 5,
      onProgress: (status) => seen.push(status.progress),
    })

    expect(seen).toEqual([12, 60])
    expect(result).toMatchObject({ state: "loading", progress: 100 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[0][0]).toBe("/api/voice/whisper?ensure=1")
    expect(fetchMock.mock.calls[1][0]).toBe("/api/voice/whisper")
    expect(fetchMock.mock.calls[2][0]).toBe("/api/voice/whisper")
  })

  it("rejects with status.error when the download fails", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(makeStatus({ state: "downloading", progress: 25 }))
      )
      .mockResolvedValueOnce(
        jsonResponse(
          makeStatus({ state: "error", error: "Couldn't load Whisper medium: offline" })
        )
      )
    vi.stubGlobal("fetch", fetchMock)

    await expect(prepareWhisper({ pollMs: 5 })).rejects.toThrow(
      "Couldn't load Whisper medium: offline"
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("stops polling immediately when its signal aborts", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(makeStatus({ state: "downloading", progress: 18 })))
    vi.stubGlobal("fetch", fetchMock)

    const controller = new AbortController()
    const seen: number[] = []
    const promise = prepareWhisper({
      signal: controller.signal,
      pollMs: 5_000,
      onProgress: (status) => {
        seen.push(status.progress)
        controller.abort()
      },
    })

    await expect(promise).resolves.toBeNull()
    expect(seen).toEqual([18])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("does not fetch when called with an already-aborted signal", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const controller = new AbortController()
    controller.abort()

    await expect(prepareWhisper({ signal: controller.signal })).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("transcribeWithWhisper while downloading", () => {
  it("throws the voiceReadyLabel message instead of the old download string", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(makeStatus({ state: "downloading", progress: 42 }))
      )
    vi.stubGlobal("fetch", fetchMock)

    await expect(transcribeWithWhisper(new Float32Array(16))).rejects.toThrow(
      "Getting voice ready… 42%"
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith("/api/voice/whisper")
  })
})

describe("voice lazy-download source guards", () => {
  it("never calls fetchWhisperStatus(true) in useDictation mount effect", () => {
    const dictation = read("components/thread/dictation.ts")
    const hookStart = dictation.indexOf("export function useDictation(")
    expect(hookStart).toBeGreaterThan(-1)
    const hookSource = dictation.slice(hookStart)
    expect(hookSource).not.toContain("fetchWhisperStatus(true)")
    expect(dictation).not.toContain("Downloading Whisper medium")
    expect(dictation).not.toContain("whisperDownloadMessage")
  })

  it("shows no Downloading Whisper medium string in composer or voice call bar", () => {
    const composer = read("components/thread/composer.tsx")
    const voiceCall = read("components/ghost/voice-call-bar.tsx")
    expect(composer).not.toContain("Downloading Whisper medium")
    expect(composer).not.toContain("fetchWhisperStatus(true)")
    expect(voiceCall).not.toContain("Downloading Whisper medium")
    expect(voiceCall).not.toContain("whisperDownloadMessage")
    expect(voiceCall).toContain("prepareWhisper")
    expect(voiceCall).toContain("voiceReadyLabel")
  })
})
