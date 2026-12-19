import path from "node:path"

import Database from "better-sqlite3"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import * as schema from "@/db/schema"

function openTestDb() {
  const sqlite = new Database(":memory:")
  sqlite.pragma("foreign_keys = ON")
  const db = drizzle({ client: sqlite, schema, casing: "snake_case" })
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, "../db/migrations") })
  return { sqlite, db }
}

const current = vi.hoisted(() => ({
  conn: null as null | ReturnType<typeof openTestDb>,
  harness: null as null | { harness: "claude" | "agy"; model?: string },
  run: null as
    null | ((input: { prompt: string; systemPrompt?: string | null }) => unknown),
}))

vi.mock("@/db", () => ({
  get db() {
    return current.conn!.db
  },
  get sqlite() {
    return current.conn!.sqlite
  },
  DATA_DIR: "",
  DB_PATH: ":memory:",
}))
vi.mock("@/lib/agent/runtime", () => ({ resolveHarness: () => current.harness }))
vi.mock("@/lib/harnesses/runner", () => ({
  runHarnessTurn: (input: { prompt: string; systemPrompt?: string | null }) =>
    Promise.resolve(current.run!(input)),
}))

const voice = await import("@/lib/voice/elevenlabs")
const { POST: speak } = await import("@/app/api/voice/speak/route")
const { POST: turn } = await import("@/app/api/voice/turn/route")
const { POST: brief } = await import("@/app/api/voice/brief/route")
const { VoiceCallBarView, levelBarHeights, LEVEL_BAR_COUNT } =
  await import("@/components/ghost/voice-call-bar")

type FetchLike = (url: string, init: RequestInit) => Promise<Response>

const post = (body: unknown) =>
  new Request("http://localhost/api/voice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

function seed() {
  const { db } = current.conn!
  const agent = db
    .insert(schema.agents)
    .values({ name: "Mira", role: "a helpful assistant" })
    .returning()
    .get()
  const thread = db.insert(schema.threads).values({ agentId: agent.id }).returning().get()
  return { agent, thread }
}

beforeEach(() => {
  current.conn = openTestDb()
  current.harness = null
  current.run = null
  vi.stubEnv("ELEVENLABS_API_KEY", "")
})

afterEach(() => {
  current.conn?.sqlite.close()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("ElevenLabs Flash v2.5 client", () => {
  it("uses eleven_flash_v2_5 on the streaming MP3 endpoint", () => {
    expect(voice.ELEVENLABS_MODEL).toBe("eleven_flash_v2_5")
    expect(voice.elevenLabsStreamUrl("abc123XYZ9")).toBe(
      "https://api.elevenlabs.io/v1/text-to-speech/abc123XYZ9/stream?output_format=mp3_44100_128"
    )
  })

  it("maps every Ghost preset to its own voice, with custom overrides first", () => {
    const ids = voice.VOICE_PRESETS.map((preset) =>
      voice.resolveVoiceId({ voice: preset })
    )
    expect(new Set(ids).size).toBe(4)
    expect(voice.resolveVoiceId({ voice: "Male · Russian" })).toBe(
      voice.ELEVENLABS_PRESET_VOICES["Male · Russian"]
    )
    expect(voice.resolveVoiceId({ voice: "Robot · Klingon" })).toBe(
      voice.ELEVENLABS_PRESET_VOICES["Female · English"]
    )
    expect(
      voice.resolveVoiceId({ voice: "Male · English", override: "SettingsVoice01" })
    ).toBe("SettingsVoice01")
    expect(
      voice.resolveVoiceId({ voiceId: "RequestVoice01", override: "SettingsVoice01" })
    ).toBe("RequestVoice01")
    // Not a voice id: ignored rather than put into the URL
    expect(
      voice.resolveVoiceId({ voiceId: "../../admin", voice: "Male · English" })
    ).toBe(voice.ELEVENLABS_PRESET_VOICES["Male · English"])
  })

  it("prefers the key saved in settings over ELEVENLABS_API_KEY", () => {
    expect(voice.resolveElevenLabsKey("saved", "env")).toBe("saved")
    expect(voice.resolveElevenLabsKey(undefined, "env")).toBe("env")
    expect(voice.resolveElevenLabsKey("  ", undefined)).toBeNull()
  })

  it("prices Flash v2.5 at $0.00011 per character ($0.11 per 1,000)", () => {
    expect(voice.estimateElevenLabsCost(1000)).toBe(0.11)
    expect(voice.estimateElevenLabsCost(1)).toBe(0.00011)
    expect(voice.estimateElevenLabsCost(250)).toBe(0.0275)
    expect(voice.estimateElevenLabsCost(0)).toBe(0)
    expect(voice.estimateElevenLabsCost(-5)).toBe(0)
    expect(voice.estimateElevenLabsCost(Number.NaN)).toBe(0)
  })

  it("formats the Voice chat marker as MM:SS", () => {
    expect(voice.voiceChatMarker(0)).toBe("Voice chat · 00:00")
    expect(voice.voiceChatMarker(125)).toBe("Voice chat · 02:05")
    expect(voice.voiceChatMarker(3600)).toBe("Voice chat · 60:00")
  })

  it("strips markdown before a reply is spoken", () => {
    expect(voice.toSpokenText("## Plan\n- **Buy** milk\n- See [docs](http://x)")).toBe(
      "Plan Buy milk See docs"
    )
  })

  it("supports Ukrainian in VOICE_LANGUAGES and speechLocale", () => {
    expect(voice.VOICE_LANGUAGES.map((lang) => lang.id)).toContain("uk")
    expect(voice.speechLocale("uk")).toBe("uk-UA")
    expect(voice.speechLocale("auto", "uk-UA")).toBe("uk-UA")
  })
})

describe("isGoodbyePhrase", () => {
  it.each([
    "bye-bye",
    "Okay, bye-bye!",
    "Thanks, goodbye.",
    "alright bye",
    "Пока",
    "Ну всё, пока!",
    "До свидания",
    "Спасибо, до свидания, хорошего дня",
    "Заверши звонок, пожалуйста",
    "конец звонка",
    "До побачення",
    "Заверши дзвінок, будь ласка",
  ])("ends the call on %j", (text) => {
    expect(voice.isGoodbyePhrase(text)).toBe(true)
  })

  it.each([
    "",
    "maybe we should go by the park",
    "byebye is not a word",
    "Пока не знаю, что ответить",
    "покажи мне погоду",
    "goodbyes are hard sometimes but let's continue",
  ])("keeps the call going on %j", (text) => {
    expect(voice.isGoodbyePhrase(text)).toBe(false)
  })
})

describe("POST /api/voice/speak", () => {
  it("falls back to browser speech when no ElevenLabs key is configured", async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal("fetch", fetchSpy)
    const response = await speak(post({ text: "Hello there" }))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toMatchObject({ fallback: "browser", characters: 11, costUsd: 0 })
    expect(body.hint).toContain("Settings → Voice")
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("streams MP3 from ElevenLabs with provider, character and cost headers", async () => {
    current
      .conn!.db.insert(schema.settings)
      .values([
        { key: "elevenlabs_api_key", value: "xi-test-key" },
        { key: "elevenlabs_voice_id", value: "CustomVoice42" },
      ])
      .run()
    const fetchSpy = vi.fn<FetchLike>(
      async () =>
        new Response(new Uint8Array([0xff, 0xfb, 0x90]), {
          headers: { "content-type": "audio/mpeg" },
        })
    )
    vi.stubGlobal("fetch", fetchSpy)

    const text = "Привет! Hello there."
    const response = await speak(post({ text, voice: "Female · Russian" }))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("audio/mpeg")
    expect(response.headers.get("X-Voice-Provider")).toBe("elevenlabs")
    expect(response.headers.get("X-Voice-Characters")).toBe(String(text.length))
    expect(response.headers.get("X-Voice-Cost-Usd")).toBe(
      String(voice.estimateElevenLabsCost(text.length))
    )
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([0xff, 0xfb, 0x90])
    )

    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe(voice.elevenLabsStreamUrl("CustomVoice42"))
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("xi-test-key")
    expect(JSON.parse(init.body as string)).toEqual({
      text,
      model_id: "eleven_flash_v2_5",
    })
  })

  it("uses ELEVENLABS_API_KEY and the preset voice when nothing is saved", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "env-key")
    const fetchSpy = vi.fn<FetchLike>(async () => new Response("mp3"))
    vi.stubGlobal("fetch", fetchSpy)
    const response = await speak(post({ text: "Hi", voice: "Male · English" }))
    expect(response.headers.get("X-Voice-Provider")).toBe("elevenlabs")
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe(
      voice.elevenLabsStreamUrl(voice.ELEVENLABS_PRESET_VOICES["Male · English"])
    )
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("env-key")
  })

  it("tells the bar to use browser speech when ElevenLabs fails", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "env-key")
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("quota", { status: 401 }))
    )
    const response = await speak(post({ text: "Hi" }))
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ fallback: "browser", costUsd: 0 })
  })

  it("rejects empty text", async () => {
    expect((await speak(post({ text: "   " }))).status).toBe(400)
  })
})

describe("POST /api/voice/turn", () => {
  it("runs a short spoken turn on the bot's harness with its memory", async () => {
    const { agent, thread } = seed()
    current
      .conn!.db.insert(schema.memories)
      .values({ agentId: agent.id, scope: "bot", content: "User's name is Lena" })
      .run()
    current.harness = { harness: "claude" }
    let seen: { prompt: string; systemPrompt?: string | null } | null = null
    current.run = (input) => {
      seen = input
      return {
        text: "**Sure!** It is sunny.",
        sessionId: null,
        exitCode: 0,
        error: null,
        images: [],
      }
    }
    const response = await turn(
      post({
        agentId: agent.id,
        threadId: thread.id,
        text: "Какая погода?",
        history: [
          { role: "user", text: "Привет" },
          { role: "assistant", text: "Привет!" },
        ],
        language: "ru",
      })
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      reply: "Sure! It is sunny.",
      characters: 18,
      costUsd: voice.estimateElevenLabsCost(18),
    })
    expect(seen!.systemPrompt).toContain("User's name is Lena")
    expect(seen!.systemPrompt).toContain("No markdown")
    expect(seen!.systemPrompt).toContain("по-русски")
    expect(seen!.prompt).toContain("Mira: Привет!")
    expect(seen!.prompt).toContain("User just said: Какая погода?")
  })

  it("instructs the bot to reply in Ukrainian when language is uk", async () => {
    const { agent, thread } = seed()
    current.harness = { harness: "claude" }
    let seen: { prompt: string; systemPrompt?: string | null } | null = null
    current.run = (input) => {
      seen = input
      return {
        text: "Привіт! Сьогодні сонячно.",
        sessionId: null,
        exitCode: 0,
        error: null,
        images: [],
      }
    }
    const response = await turn(
      post({
        agentId: agent.id,
        threadId: thread.id,
        text: "Яка сьогодні погода?",
        history: [],
        language: "uk",
      })
    )
    expect(response.status).toBe(200)
    expect(seen!.systemPrompt).toContain("Відповідай українською.")
  })

  it("explains when no harness is available", async () => {
    const { agent } = seed()
    const response = await turn(post({ agentId: agent.id, text: "hi", history: [] }))
    expect(response.status).toBe(409)
  })
})

describe("POST /api/voice/brief", () => {
  const history = [
    { role: "user", text: "Remind me to call the dentist on Friday" },
    { role: "assistant", text: "Got it, Friday it is." },
    { role: "user", text: "Пока" },
  ]

  it("saves one marker message with a concise brief and a bot memory", async () => {
    const { agent, thread } = seed()
    current.harness = { harness: "claude" }
    current.run = () => ({
      text: "BRIEF:\n- You asked for a dentist reminder on Friday.\nFACTS:\n- Has a dentist appointment to book on Friday",
      sessionId: null,
      exitCode: 0,
      error: null,
      images: [],
    })
    const response = await brief(
      post({
        agentId: agent.id,
        threadId: thread.id,
        history,
        durationSec: 83,
        totalChars: 1000,
        totalCostUsd: 0.11,
      })
    )
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.marker).toBe("Voice chat · 01:23")
    expect(body.brief).toContain("- You asked for a dentist reminder on Friday.")
    expect(body.brief).toContain("Voice cost: $0.1100 · 1000 characters")

    const { db } = current.conn!
    const saved = db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.threadId, thread.id))
      .all()
    expect(saved).toHaveLength(1)
    expect(saved[0].role).toBe("assistant")
    expect(saved[0].parts).toEqual([{ type: "text", text: body.brief }])
    expect(saved[0].metadata).toMatchObject({
      voiceCall: { durationMs: 83_000, marker: "Voice chat · 01:23", costUsd: 0.11 },
    })
    // Never the raw transcript
    expect(JSON.stringify(saved[0].parts)).not.toContain("Got it, Friday it is.")

    const notes = db
      .select()
      .from(schema.memories)
      .where(eq(schema.memories.agentId, agent.id))
      .all()
    expect(notes).toHaveLength(1)
    expect(notes[0].scope).toBe("bot")
    expect(notes[0].content).toContain("Has a dentist appointment to book on Friday")
  })

  it("writes a short brief without a harness and leaves out a $0 cost", async () => {
    const { agent, thread } = seed()
    const response = await brief(
      post({
        agentId: agent.id,
        threadId: thread.id,
        history,
        durationSec: 5,
        totalChars: 40,
        totalCostUsd: 0,
      })
    )
    const body = await response.json()
    expect(body.marker).toBe("Voice chat · 00:05")
    expect(body.brief).toContain(
      "You brought up: Remind me to call the dentist on Friday"
    )
    expect(body.brief).not.toContain("Voice cost")
    const notes = current.conn!.db.select().from(schema.memories).all()
    expect(notes).toHaveLength(1)
    expect(notes[0].scope).toBe("bot")
  })

  it("rejects unknown threads", async () => {
    const { agent } = seed()
    const response = await brief(post({ agentId: agent.id, threadId: "nope", history }))
    expect(response.status).toBe(404)
  })
})

describe("VoiceCallBar", () => {
  const render = (state: "speaking" | "listening" | "muted", levels?: number[]) =>
    renderToStaticMarkup(
      React.createElement(VoiceCallBarView, { state, agentName: "Mira", levels })
    )

  it("floats a 64px pill 12px from the top centre with the four buttons in order", () => {
    const out = render("listening")
    expect(out).toContain("fixed top-3 left-1/2 z-50")
    expect(out).toContain("h-16")
    expect(out).toContain("bg-popover")
    expect(out).toContain("border-border")
    expect(out).toContain(
      "radial-gradient(circle_at_34%_28%,var(--foreground)_0%,var(--muted-foreground)_100%)"
    )
    const order = ["Call settings", "Show chat", '"Mute"', "End call"].map((label) =>
      out.indexOf(label)
    )
    expect(order.every((i) => i > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(out).toContain("bg-primary text-primary-foreground")
    expect(out.match(/data-bar=""/g)).toHaveLength(LEVEL_BAR_COUNT)
  })

  it("Speaking: foreground bars between 8 and 30px", () => {
    const out = render("speaking", [0, 1, 0.5])
    expect(out).toContain('data-state="speaking"')
    expect(out).toContain("Mira is speaking")
    expect(out).toContain("background:var(--foreground)")
    expect(levelBarHeights("speaking", [0, 1, 0.5]).slice(0, 3)).toEqual([8, 30, 19])
    expect(out).toContain('aria-pressed="false"')
  })

  it("Listening: muted-foreground bars between 4 and 14px", () => {
    const out = render("listening", [1])
    expect(out).toContain('data-state="listening"')
    expect(out).toContain("background:var(--muted-foreground)")
    expect(levelBarHeights("listening", [1, 0])).toEqual([14, ...Array(15).fill(4)])
  })

  it("Muted: 4px dots, dimmed orb and a pressed mic-off button", () => {
    const out = render("muted", [1, 1, 1])
    expect(out).toContain('data-state="muted"')
    expect(out).toContain("You are muted")
    expect(out).toContain("background:var(--border)")
    expect(out).toContain("opacity-50")
    expect(out).toContain('aria-pressed="true"')
    expect(out).toContain('aria-label="Unmute"')
    expect(out).toContain("bg-accent")
    expect(levelBarHeights("muted", [1, 1, 1])).toEqual(Array(16).fill(4))
  })
})
