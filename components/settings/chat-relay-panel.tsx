"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  HashIcon,
  KeyRoundIcon,
  Link2Icon,
  RefreshCwIcon,
  ServerIcon,
  ShieldCheckIcon,
  UnlinkIcon,
  UserPlusIcon,
} from "lucide-react"

import { Confirm } from "@/components/confirm"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import type { RelayRoom, RelayUser } from "@/lib/chat-relay/client"
import {
  parseInviteInput,
  type ChatRelayRoomsPayload,
  type ChatRelayStatusPayload,
} from "@/lib/chat-relay/invite-url"
import { cn } from "@/lib/utils"

const CHAT_RELAY_UPDATED_EVENT = "ghost:chat-relay-updated"

type SetupMode = "bootstrap" | "join-invite" | "configure"

const INPUT_CLASS =
  "h-8 min-w-0 w-full rounded-lg border border-input bg-background px-3 text-[12px] text-foreground outline-none placeholder:text-muted-foreground transition-colors hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"

const SECONDARY_BTN =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-secondary px-3 text-[12px] text-secondary-foreground transition-colors hover:bg-secondary/80 active:bg-accent disabled:cursor-default disabled:opacity-40"

const PRIMARY_BTN =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-[12px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 active:bg-primary/80 disabled:cursor-default disabled:opacity-40"

const DESTRUCTIVE_BTN =
  "inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-destructive/10 px-3 text-[12px] text-destructive transition-colors hover:bg-destructive/20 disabled:cursor-default disabled:opacity-40"

function normalizeHandleInput(raw: string): string {
  return raw.trim().replace(/^@+/, "")
}

function formatHandle(handle: string): string {
  return `@${handle.trim().replace(/^@+/, "")}`
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  return body?.error || fallback
}

async function fetchRelayStatus(): Promise<ChatRelayStatusPayload | null> {
  try {
    const res = await fetch("/api/chat-relay", { cache: "no-store" })
    if (!res.ok) return null
    return (await res.json()) as ChatRelayStatusPayload
  } catch {
    return null
  }
}

async function fetchRelayRooms(): Promise<
  { ok: true; payload: ChatRelayRoomsPayload } | { ok: false; error: string }
> {
  try {
    const res = await fetch("/api/chat-relay/rooms", { cache: "no-store" })
    if (!res.ok) {
      return { ok: false, error: "Couldn't load relay rooms." }
    }
    return { ok: true, payload: (await res.json()) as ChatRelayRoomsPayload }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Couldn't reach relay server.",
    }
  }
}

type ConnectionState = "connected" | "configured" | "not-connected"

function getConnectionState(
  relay: ChatRelayStatusPayload | null,
  me: RelayUser | null,
  roomsError: string | null
): ConnectionState {
  if (!relay?.configured) return "not-connected"
  if (relay.connected) return "connected"
  if (relay.enabled && me !== null && !roomsError) return "connected"
  return "configured"
}

export function ChatRelayPanel() {
  const router = useRouter()

  const [loading, setLoading] = React.useState(true)
  const [relay, setRelay] = React.useState<ChatRelayStatusPayload | null>(null)
  const [me, setMe] = React.useState<RelayUser | null>(null)
  const [rooms, setRooms] = React.useState<RelayRoom[]>([])
  const [roomsError, setRoomsError] = React.useState<string | null>(null)
  const [healthNote, setHealthNote] = React.useState<{
    healthy: boolean
    message: string
  } | null>(null)

  const [setupOpen, setSetupOpen] = React.useState(false)
  const [mode, setMode] = React.useState<SetupMode>("bootstrap")

  // Bootstrap form state
  const [bootstrapUrl, setBootstrapUrl] = React.useState("")
  const [bootstrapHandle, setBootstrapHandle] = React.useState("")
  const [bootstrapDisplayName, setBootstrapDisplayName] = React.useState("")
  const [bootstrapSecret, setBootstrapSecret] = React.useState("")

  // Join invite form state
  const [inviteInput, setInviteInput] = React.useState("")
  const [inviteServerUrl, setInviteServerUrl] = React.useState("")
  const [inviteHandle, setInviteHandle] = React.useState("")
  const [inviteDisplayName, setInviteDisplayName] = React.useState("")

  // Existing token form state
  const [configUrl, setConfigUrl] = React.useState("")
  const [configToken, setConfigToken] = React.useState("")

  // Action busy flags
  const [submitting, setSubmitting] = React.useState(false)
  const [togglingBridge, setTogglingBridge] = React.useState(false)
  const [togglingRoomId, setTogglingRoomId] = React.useState<string | null>(null)
  const [checkingHealth, setCheckingHealth] = React.useState(false)
  const [disconnecting, setDisconnecting] = React.useState(false)

  const selfDispatchRef = React.useRef(false)
  const mountedRef = React.useRef(true)

  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const notifyUpdated = React.useCallback(() => {
    if (typeof window === "undefined") return
    selfDispatchRef.current = true
    window.dispatchEvent(new CustomEvent(CHAT_RELAY_UPDATED_EVENT))
    queueMicrotask(() => {
      selfDispatchRef.current = false
    })
  }, [])

  const fetchRoomsInfo = React.useCallback(async () => {
    const result = await fetchRelayRooms()
    if (!mountedRef.current) return
    if (result.ok) {
      setMe(result.payload.me)
      setRooms(result.payload.rooms)
      setRoomsError(result.payload.error ?? null)
    } else {
      setRoomsError(result.error)
    }
  }, [])

  const applyLoadedStatus = React.useCallback(
    async (status: ChatRelayStatusPayload | null) => {
      if (!status || !mountedRef.current) return
      setRelay(status)
      if (status.serverUrl) {
        setConfigUrl((current) => current || status.serverUrl || "")
        setBootstrapUrl((current) => current || status.serverUrl || "")
      }
      if (status.configured) {
        await fetchRoomsInfo()
      } else {
        setMe(null)
        setRooms([])
        setRoomsError(null)
      }
    },
    [fetchRoomsInfo]
  )

  React.useEffect(() => {
    let cancelled = false
    async function load() {
      const status = await fetchRelayStatus()
      if (cancelled) return
      if (status) {
        setRelay(status)
        if (status.serverUrl) {
          setConfigUrl((current) => current || status.serverUrl || "")
          setBootstrapUrl((current) => current || status.serverUrl || "")
        }
        if (status.configured) {
          const result = await fetchRelayRooms()
          if (cancelled) return
          if (result.ok) {
            setMe(result.payload.me)
            setRooms(result.payload.rooms)
            setRoomsError(result.payload.error ?? null)
          } else {
            setRoomsError(result.error)
          }
        } else {
          setMe(null)
          setRooms([])
          setRoomsError(null)
        }
      }
      setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => {
    const onExternalUpdate = () => {
      if (selfDispatchRef.current) return
      void fetchRelayStatus().then((status) => applyLoadedStatus(status))
    }
    window.addEventListener(CHAT_RELAY_UPDATED_EVENT, onExternalUpdate)
    return () => window.removeEventListener(CHAT_RELAY_UPDATED_EVENT, onExternalUpdate)
  }, [applyLoadedStatus])

  const parsedInvite = React.useMemo(
    () => parseInviteInput(inviteInput, inviteServerUrl || relay?.serverUrl || null),
    [inviteInput, inviteServerUrl, relay?.serverUrl]
  )

  const connectionState = getConnectionState(relay, me, roomsError)

  const bridgedRoomIds = React.useMemo(() => {
    if (!relay) return []
    if (relay.status.running && relay.status.rooms.length > 0) {
      return relay.status.rooms
    }
    return relay.roomIds
  }, [relay])

  const bridgedRoomSet = React.useMemo(() => new Set(bridgedRoomIds), [bridgedRoomIds])

  const registeredBots = React.useMemo(() => {
    const byHandle = new Map<
      string,
      { handle: string; displayName: string; roomCount: number }
    >()
    for (const bot of relay?.status.bots ?? []) {
      const key = bot.handle.toLowerCase()
      const existing = byHandle.get(key)
      if (existing) {
        existing.roomCount += 1
      } else {
        byHandle.set(key, {
          handle: bot.handle,
          displayName: bot.displayName,
          roomCount: 1,
        })
      }
    }
    return [...byHandle.values()]
  }, [relay?.status.bots])

  const displayRooms = React.useMemo(() => {
    const items: Array<{ id: string; name: string; bridged: boolean }> = rooms.map(
      (room) => ({
        id: room.id,
        name: room.name,
        bridged: bridgedRoomSet.has(room.id),
      })
    )
    const knownIds = new Set(items.map((item) => item.id))
    for (const id of bridgedRoomIds) {
      if (!knownIds.has(id)) {
        items.push({ id, name: id, bridged: true })
      }
    }
    return items
  }, [rooms, bridgedRoomIds, bridgedRoomSet])

  const handleBootstrap = async (event: React.FormEvent) => {
    event.preventDefault()
    const serverUrl = bootstrapUrl.trim()
    const handle = normalizeHandleInput(bootstrapHandle)
    if (!serverUrl || !handle || submitting) return

    setSubmitting(true)
    setHealthNote(null)
    try {
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bootstrap",
          serverUrl,
          handle,
          displayName: bootstrapDisplayName.trim() || undefined,
          bootstrapSecret: bootstrapSecret.trim() || undefined,
        }),
      })
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Couldn't bootstrap relay account."))
      }
      const data = (await res.json()) as {
        user: RelayUser
        status: ChatRelayStatusPayload
      }
      if (!mountedRef.current) return
      setBootstrapSecret("")
      setRelay(data.status)
      setMe(data.user)
      setRoomsError(null)
      setSetupOpen(false)
      setConfigUrl(data.status.serverUrl ?? serverUrl)
      await fetchRoomsInfo()
      notifyUpdated()
      router.refresh()
      toast.add({
        type: "success",
        title: `Connected as ${formatHandle(data.user.handle)}`,
        description: "Owner account created on your relay server.",
      })
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't create owner account",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  const handleJoinInvite = async (event: React.FormEvent) => {
    event.preventDefault()
    const code = inviteInput.trim()
    if (!code || submitting) return

    setSubmitting(true)
    setHealthNote(null)
    try {
      const handle = normalizeHandleInput(inviteHandle)
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "join-invite",
          code,
          serverUrl: inviteServerUrl.trim() || undefined,
          handle: handle || undefined,
          displayName: inviteDisplayName.trim() || undefined,
          autoSync: true,
        }),
      })
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Couldn't join with invite."))
      }
      const data = (await res.json()) as {
        user: RelayUser
        room: RelayRoom
        status: ChatRelayStatusPayload
        syncError?: string
      }
      if (!mountedRef.current) return
      setInviteInput("")
      setInviteHandle("")
      setInviteDisplayName("")
      setRelay(data.status)
      setMe(data.user)
      setRoomsError(null)
      setSetupOpen(false)
      if (data.status.serverUrl) setConfigUrl(data.status.serverUrl)
      await fetchRoomsInfo()
      notifyUpdated()
      router.refresh()
      if (data.syncError) {
        toast.add({
          type: "error",
          title: `Joined #${data.room.name}, but bridge sync failed`,
          description: data.syncError,
        })
      } else {
        toast.add({
          type: "success",
          title: `Joined #${data.room.name}`,
          description: `Signed in as ${formatHandle(data.user.handle)}.`,
        })
      }
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't join invite",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  const handleConfigure = async (event: React.FormEvent) => {
    event.preventDefault()
    const serverUrl = configUrl.trim()
    const token = configToken.trim()
    if (!serverUrl || (!token && !relay?.token.set) || submitting) return

    setSubmitting(true)
    setHealthNote(null)
    try {
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "configure",
          serverUrl,
          token: token || undefined,
          enabled: true,
          verify: true,
        }),
      })
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Couldn't save relay configuration."))
      }
      const data = (await res.json()) as ChatRelayStatusPayload & {
        me: RelayUser | null
        healthy?: boolean
        healthError?: string
        syncError?: string
      }
      if (!mountedRef.current) return
      setConfigToken("")
      setRelay(data)
      if (data.me) setMe(data.me)
      if (data.healthy === false) {
        const message = data.healthError || "Relay server did not verify credentials."
        setHealthNote({ healthy: false, message })
        toast.add({
          type: "error",
          title: "Saved, but relay verification failed",
          description: message,
        })
      } else {
        setSetupOpen(false)
        setHealthNote(null)
        await fetchRoomsInfo()
        if (data.syncError) {
          toast.add({
            type: "error",
            title: "Connected, but bridge sync failed",
            description: data.syncError,
          })
        } else {
          toast.add({
            type: "success",
            title: data.me
              ? `Connected as ${formatHandle(data.me.handle)}`
              : "Relay server configured",
          })
        }
      }
      notifyUpdated()
      router.refresh()
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't connect to relay",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  const handleToggleBridge = async (nextEnabled: boolean) => {
    if (togglingBridge) return
    setTogglingBridge(true)
    setHealthNote(null)
    try {
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          enabled: nextEnabled,
        }),
      })
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Couldn't update local bot bridge."))
      }
      const nextStatus = (await res.json()) as ChatRelayStatusPayload
      if (!mountedRef.current) return
      setRelay(nextStatus)
      await fetchRoomsInfo()
      notifyUpdated()
      router.refresh()
      toast.add({
        type: "success",
        title: nextEnabled ? "Local bot bridge enabled" : "Local bot bridge paused",
      })
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't update local bot bridge",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (mountedRef.current) setTogglingBridge(false)
    }
  }

  const handleToggleRoomBridge = async (roomId: string) => {
    if (!relay || togglingRoomId) return
    const nextRoomIds = bridgedRoomSet.has(roomId)
      ? bridgedRoomIds.filter((id) => id !== roomId)
      : [...bridgedRoomIds, roomId]

    setTogglingRoomId(roomId)
    try {
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          enabled: relay.enabled,
          roomIds: nextRoomIds,
        }),
      })
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Couldn't update bridged rooms."))
      }
      const nextStatus = (await res.json()) as ChatRelayStatusPayload
      if (!mountedRef.current) return
      setRelay(nextStatus)
      await fetchRoomsInfo()
      notifyUpdated()
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't update bridged rooms",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (mountedRef.current) setTogglingRoomId(null)
    }
  }

  const handleHealthCheckAndReconnect = async () => {
    if (checkingHealth) return
    setCheckingHealth(true)
    setHealthNote(null)
    try {
      const healthRes = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "status",
          checkHealth: true,
        }),
      })
      if (!healthRes.ok) {
        throw new Error(await readErrorMessage(healthRes, "Relay health check failed."))
      }
      const healthData = (await healthRes.json()) as ChatRelayStatusPayload & {
        healthy?: boolean
        healthError?: string
      }
      if (!mountedRef.current) return
      setRelay(healthData)

      if (healthData.healthy === false) {
        const message = healthData.healthError || "Relay server is unreachable."
        setHealthNote({ healthy: false, message })
        toast.add({
          type: "error",
          title: "Relay health check failed",
          description: message,
        })
        return
      }

      const syncRes = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sync",
          enabled: true,
        }),
      })
      if (!syncRes.ok) {
        throw new Error(await readErrorMessage(syncRes, "Couldn't reconnect bridge."))
      }
      const synced = (await syncRes.json()) as ChatRelayStatusPayload
      if (!mountedRef.current) return
      setRelay(synced)
      await fetchRoomsInfo()
      notifyUpdated()
      router.refresh()
      setHealthNote({ healthy: true, message: "Relay healthy" })
      toast.add({
        type: "success",
        title: synced.connected
          ? "Relay healthy · bridge connected"
          : "Relay server healthy",
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (mountedRef.current) setHealthNote({ healthy: false, message })
      toast.add({
        type: "error",
        title: "Couldn't reconnect relay",
        description: message,
      })
    } finally {
      if (mountedRef.current) setCheckingHealth(false)
    }
  }

  const handleDisconnect = async () => {
    if (disconnecting) return
    setDisconnecting(true)
    try {
      const res = await fetch("/api/chat-relay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "disconnect",
          clearCredentials: true,
        }),
      })
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Couldn't disconnect chat relay."))
      }
      const nextStatus = (await res.json()) as ChatRelayStatusPayload
      if (!mountedRef.current) return
      setRelay(nextStatus)
      setMe(null)
      setRooms([])
      setRoomsError(null)
      setHealthNote(null)
      setConfigToken("")
      setBootstrapSecret("")
      setSetupOpen(false)
      notifyUpdated()
      router.refresh()
      toast.add({
        type: "success",
        title: "Disconnected from chat relay",
        description: "Server URL and token were removed from this Mac.",
      })
    } catch (error) {
      toast.add({
        type: "error",
        title: "Couldn't disconnect chat relay",
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      if (mountedRef.current) setDisconnecting(false)
    }
  }

  const showSetup = !loading && (!relay?.configured || setupOpen)
  const activeError =
    (healthNote && !healthNote.healthy ? healthNote.message : null) ??
    relay?.status.lastError ??
    roomsError

  return (
    <section
      id="chat-relay"
      aria-label="Shared Chat (Relay)"
      data-testid="chat-relay-panel"
      className="flex flex-col"
    >
      <h2 className="m-0 flex min-h-[32px] items-center text-[12px] font-normal text-muted-foreground">
        Shared Chat (Relay)
      </h2>
      <Card className="gap-0 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card py-0 text-[13px] text-inherit ring-0">
        {/* Status header row */}
        <div className="flex flex-col gap-3 bg-card px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium text-foreground">
                  Relay server
                </span>
                {loading ? (
                  <Spinner className="size-3.5 text-muted-foreground" />
                ) : connectionState === "connected" ? (
                  <Badge
                    variant="secondary"
                    data-testid="chat-relay-status-badge"
                    className="gap-1.5 text-[11.5px] font-normal text-emerald-500"
                  >
                    <span className="size-1.5 rounded-full bg-emerald-500" />
                    Connected
                  </Badge>
                ) : connectionState === "configured" ? (
                  <Badge
                    variant="secondary"
                    data-testid="chat-relay-status-badge"
                    className="gap-1.5 text-[11.5px] font-normal text-amber-500"
                  >
                    <span className="size-1.5 rounded-full bg-amber-500" />
                    Configured
                  </Badge>
                ) : (
                  <Badge
                    variant="secondary"
                    data-testid="chat-relay-status-badge"
                    className="gap-1.5 text-[11.5px] font-normal text-muted-foreground"
                  >
                    <span className="size-1.5 rounded-full border border-muted-foreground" />
                    Not connected
                  </Badge>
                )}
                {healthNote?.healthy && (
                  <span className="inline-flex items-center gap-1 text-[11.5px] text-emerald-500">
                    <CheckIcon className="size-3" />
                    {healthNote.message}
                  </span>
                )}
              </div>

              {loading ? (
                <span className="text-[12px] text-muted-foreground">
                  Checking relay status…
                </span>
              ) : relay?.configured ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
                  {relay.serverUrl && (
                    <span
                      title={relay.serverUrl}
                      className="max-w-[340px] truncate font-mono text-[11.5px] text-foreground/85"
                    >
                      {relay.serverUrl}
                    </span>
                  )}
                  {me && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11.5px] text-foreground">
                        {formatHandle(me.handle)}
                      </span>
                      {me.displayName && me.displayName !== me.handle && (
                        <span>({me.displayName})</span>
                      )}
                    </>
                  )}
                  {!me && relay.token.value && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11.5px]">
                        token {relay.token.value}
                      </span>
                    </>
                  )}
                </div>
              ) : (
                <span className="text-[12px] text-muted-foreground">
                  Connect to a self-hosted relay to share rooms with people and local
                  bots.
                </span>
              )}

              {activeError && (
                <p className="m-0 pt-0.5 text-[12px] text-destructive">{activeError}</p>
              )}
            </div>

            {relay?.configured && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={SECONDARY_BTN}
                  disabled={checkingHealth}
                  onClick={() => void handleHealthCheckAndReconnect()}
                >
                  {checkingHealth ? (
                    <Spinner className="size-3" />
                  ) : (
                    <RefreshCwIcon className="size-3.5 text-muted-foreground" />
                  )}
                  Reconnect
                </button>
                <button
                  type="button"
                  aria-expanded={setupOpen}
                  className={SECONDARY_BTN}
                  onClick={() => setSetupOpen((open) => !open)}
                >
                  {setupOpen ? (
                    <ChevronUpIcon className="size-3.5 text-muted-foreground" />
                  ) : (
                    <ChevronDownIcon className="size-3.5 text-muted-foreground" />
                  )}
                  {setupOpen ? "Hide setup" : "Configure"}
                </button>
                <Confirm
                  trigger={
                    <button
                      type="button"
                      disabled={disconnecting}
                      className={DESTRUCTIVE_BTN}
                    >
                      {disconnecting ? (
                        <Spinner className="size-3" />
                      ) : (
                        <UnlinkIcon className="size-3.5" />
                      )}
                      Disconnect
                    </button>
                  }
                  title="Disconnect chat relay?"
                  description="The local bot bridge will stop, and the saved relay URL, token, and bridged room list will be cleared from this Mac. Rooms on your relay server are not deleted."
                  action="Disconnect & clear"
                  onConfirm={handleDisconnect}
                />
              </div>
            )}
          </div>
        </div>

        {/* Local Bot Bridge controls & visibility when configured */}
        {relay?.configured && (
          <div className="flex flex-col gap-3 bg-card px-4 py-3">
            <div className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 flex-col">
                <span className="text-[13px] font-medium text-foreground">
                  Local Bot Bridge
                </span>
                <span className="text-[12px] text-muted-foreground">
                  {relay.enabled
                    ? relay.connected
                      ? "Your local bots are online and listening in bridged rooms."
                      : bridgedRoomIds.length === 0
                        ? "Enabled — create or join a room to bridge your local bots."
                        : "Enabled — waiting for WebSocket connection to relay."
                    : "Paused — your local bots will not respond in shared rooms."}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {togglingBridge && <Spinner className="size-3 text-muted-foreground" />}
                <Switch
                  aria-label="Enable local bot bridge"
                  checked={relay.enabled}
                  disabled={togglingBridge}
                  onCheckedChange={(next) => void handleToggleBridge(next)}
                />
              </div>
            </div>

            <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <BotIcon className="size-3.5" />
                  Registered local bots
                </span>
                {registeredBots.length === 0 ? (
                  <span className="text-[12px] text-muted-foreground/80">
                    {relay.enabled
                      ? "No local bots registered yet."
                      : "Bridge is paused."}
                  </span>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {registeredBots.map((bot) => (
                      <Badge
                        key={bot.handle}
                        variant="secondary"
                        title={`${bot.displayName} (${bot.roomCount} ${bot.roomCount === 1 ? "room" : "rooms"})`}
                        className="font-mono text-[11px] font-normal"
                      >
                        {formatHandle(bot.handle)}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                  <HashIcon className="size-3.5" />
                  Bridged rooms
                </span>
                {displayRooms.length === 0 ? (
                  <span className="text-[12px] text-muted-foreground/80">
                    No rooms bridged yet.
                  </span>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {displayRooms.map((room) => (
                      <button
                        key={room.id}
                        type="button"
                        disabled={togglingRoomId === room.id}
                        aria-pressed={room.bridged}
                        title={
                          room.bridged
                            ? `Click to stop bridging #${room.name}`
                            : `Click to bridge local bots into #${room.name}`
                        }
                        onClick={() => void handleToggleRoomBridge(room.id)}
                        className={cn(
                          "inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11.5px] transition-colors",
                          room.bridged
                            ? "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                            : "bg-muted/60 text-muted-foreground hover:bg-accent hover:text-foreground"
                        )}
                      >
                        {togglingRoomId === room.id ? (
                          <Spinner className="size-2.5" />
                        ) : (
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              room.bridged
                                ? "bg-emerald-500"
                                : "border border-muted-foreground"
                            )}
                          />
                        )}
                        <span className="max-w-[140px] truncate">{room.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Setup / Reconfigure modes */}
        {showSetup && (
          <div className="flex flex-col gap-3.5 bg-card px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                className="inline-flex gap-0.5 rounded-full bg-muted p-0.5"
                role="group"
                aria-label="Relay setup mode"
              >
                <button
                  type="button"
                  aria-pressed={mode === "bootstrap"}
                  onClick={() => setMode("bootstrap")}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground aria-[pressed=true]:bg-background aria-[pressed=true]:font-medium aria-[pressed=true]:text-foreground aria-[pressed=true]:shadow-xs"
                >
                  <UserPlusIcon className="size-3.5" />
                  Create owner
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "join-invite"}
                  onClick={() => setMode("join-invite")}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground aria-[pressed=true]:bg-background aria-[pressed=true]:font-medium aria-[pressed=true]:text-foreground aria-[pressed=true]:shadow-xs"
                >
                  <Link2Icon className="size-3.5" />
                  Join invite
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "configure"}
                  onClick={() => setMode("configure")}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] text-muted-foreground transition-colors hover:text-foreground aria-[pressed=true]:bg-background aria-[pressed=true]:font-medium aria-[pressed=true]:text-foreground aria-[pressed=true]:shadow-xs"
                >
                  <KeyRoundIcon className="size-3.5" />
                  Existing token
                </button>
              </div>
            </div>

            {mode === "bootstrap" && (
              <form onSubmit={handleBootstrap} className="flex flex-col gap-2.5">
                <p className="m-0 text-[12px] text-muted-foreground">
                  First time on a fresh relay? Create the owner account and store your
                  token locally on this Mac.
                </p>

                <label className="flex flex-col gap-1">
                  <span className="text-[11.5px] text-muted-foreground">
                    Relay server URL
                  </span>
                  <div className="relative">
                    <ServerIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="url"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={bootstrapUrl}
                      onChange={(event) => setBootstrapUrl(event.target.value)}
                      placeholder="https://ghost-chat-relay.example.workers.dev or http://127.0.0.1:8080"
                      className={cn(INPUT_CLASS, "pl-8 font-mono")}
                    />
                  </div>
                </label>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] text-muted-foreground">
                      Your @handle
                    </span>
                    <input
                      type="text"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={bootstrapHandle}
                      onChange={(event) => setBootstrapHandle(event.target.value)}
                      placeholder="alice"
                      className={cn(INPUT_CLASS, "font-mono")}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] text-muted-foreground">
                      Display name (optional)
                    </span>
                    <input
                      type="text"
                      autoComplete="off"
                      value={bootstrapDisplayName}
                      onChange={(event) => setBootstrapDisplayName(event.target.value)}
                      placeholder="Alice"
                      className={INPUT_CLASS}
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[11.5px] text-muted-foreground">
                    Bootstrap secret (optional)
                  </span>
                  <input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    value={bootstrapSecret}
                    onChange={(event) => setBootstrapSecret(event.target.value)}
                    placeholder="Only needed if your relay server sets BOOTSTRAP_SECRET"
                    className={cn(INPUT_CLASS, "font-mono")}
                  />
                </label>

                <div className="flex items-center justify-end pt-1">
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      !bootstrapUrl.trim() ||
                      !normalizeHandleInput(bootstrapHandle)
                    }
                    className={PRIMARY_BTN}
                  >
                    {submitting && <Spinner className="size-3" />}
                    Create owner & connect
                  </button>
                </div>
              </form>
            )}

            {mode === "join-invite" && (
              <form onSubmit={handleJoinInvite} className="flex flex-col gap-2.5">
                <p className="m-0 text-[12px] text-muted-foreground">
                  Paste a full invite link or an invite code to join a shared room.
                </p>

                <label className="flex flex-col gap-1">
                  <span className="text-[11.5px] text-muted-foreground">
                    Invite link or code
                  </span>
                  <div className="relative">
                    <Link2Icon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={inviteInput}
                      onChange={(event) => setInviteInput(event.target.value)}
                      placeholder="https://chat.example.com/join/ABCD1234 or ABCD1234"
                      className={cn(INPUT_CLASS, "pl-8 font-mono")}
                    />
                  </div>
                </label>

                {inviteInput.trim() && (parsedInvite.code || parsedInvite.serverUrl) && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg bg-muted/60 px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                    {parsedInvite.serverUrl && (
                      <span className="truncate">
                        server{" "}
                        <span className="text-foreground/85">
                          {parsedInvite.serverUrl}
                        </span>
                      </span>
                    )}
                    {parsedInvite.code && (
                      <span>
                        code <span className="text-foreground">{parsedInvite.code}</span>
                      </span>
                    )}
                  </div>
                )}

                {(!parsedInvite.serverUrl || inviteServerUrl.trim().length > 0) && (
                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] text-muted-foreground">
                      Relay server URL{" "}
                      {parsedInvite.serverUrl ? "(optional override)" : ""}
                    </span>
                    <input
                      type="url"
                      required={!parsedInvite.serverUrl}
                      autoComplete="off"
                      spellCheck={false}
                      value={inviteServerUrl}
                      onChange={(event) => setInviteServerUrl(event.target.value)}
                      placeholder="https://ghost-chat-relay.example.workers.dev"
                      className={cn(INPUT_CLASS, "font-mono")}
                    />
                  </label>
                )}

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] text-muted-foreground">
                      Handle {me ? "(optional)" : ""}
                    </span>
                    <input
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={inviteHandle}
                      onChange={(event) => setInviteHandle(event.target.value)}
                      placeholder={me ? formatHandle(me.handle) : "bob"}
                      className={cn(INPUT_CLASS, "font-mono")}
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11.5px] text-muted-foreground">
                      Display name (optional)
                    </span>
                    <input
                      type="text"
                      autoComplete="off"
                      value={inviteDisplayName}
                      onChange={(event) => setInviteDisplayName(event.target.value)}
                      placeholder="Bob"
                      className={INPUT_CLASS}
                    />
                  </label>
                </div>

                <div className="flex items-center justify-end pt-1">
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      !parsedInvite.code ||
                      !(parsedInvite.serverUrl || inviteServerUrl.trim())
                    }
                    className={PRIMARY_BTN}
                  >
                    {submitting && <Spinner className="size-3" />}
                    Join room
                  </button>
                </div>
              </form>
            )}

            {mode === "configure" && (
              <form onSubmit={handleConfigure} className="flex flex-col gap-2.5">
                <p className="m-0 text-[12px] text-muted-foreground">
                  Connect with an existing relay server URL and bearer token.
                </p>

                <label className="flex flex-col gap-1">
                  <span className="text-[11.5px] text-muted-foreground">
                    Relay server URL
                  </span>
                  <div className="relative">
                    <ServerIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="url"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={configUrl}
                      onChange={(event) => setConfigUrl(event.target.value)}
                      placeholder="https://ghost-chat-relay.example.workers.dev or http://127.0.0.1:8080"
                      className={cn(INPUT_CLASS, "pl-8 font-mono")}
                    />
                  </div>
                </label>

                <label className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-muted-foreground">
                      Bearer token
                    </span>
                    {relay?.token.set && relay.token.value && (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        Saved ({relay.token.value})
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <KeyRoundIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="password"
                      required={!relay?.token.set}
                      autoComplete="off"
                      spellCheck={false}
                      value={configToken}
                      onChange={(event) => setConfigToken(event.target.value)}
                      placeholder={
                        relay?.token.value
                          ? `${relay.token.value} (leave empty to keep)`
                          : "Paste your relay bearer token"
                      }
                      className={cn(INPUT_CLASS, "pl-8 font-mono")}
                    />
                  </div>
                </label>

                <div className="flex items-center justify-end pt-1">
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      !configUrl.trim() ||
                      (!configToken.trim() && !relay?.token.set)
                    }
                    className={PRIMARY_BTN}
                  >
                    {submitting && <Spinner className="size-3" />}
                    Verify & connect
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Privacy callout */}
        <div className="flex items-center gap-2.5 bg-card px-4 py-2.5 text-[12px] text-muted-foreground">
          <ShieldCheckIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span>
            Only room messages cross your relay server. Your bots, API keys, and memory
            stay on this Mac.
          </span>
        </div>
      </Card>
    </section>
  )
}
