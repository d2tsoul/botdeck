"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  AlertCircleIcon,
  ArrowRightIcon,
  CheckIcon,
  CopyIcon,
  Link2Icon,
  PlusIcon,
  RefreshCwIcon,
  ServerIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react"

import { RoomIconPicker } from "@/components/rooms/room-icon"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "@/components/ui/toast"
import { DEFAULT_ROOM_CHAT_ICON, setRoomChatIcon } from "@/lib/chat-icons"
import type { RelayInvite, RelayRoom, RelayUser } from "@/lib/chat-relay/client"
import {
  parseInviteInput,
  type ChatRelayStatusPayload,
} from "@/lib/chat-relay/invite-url"
import { cn } from "@/lib/utils"

export type RoomDialogMode = "create" | "join"

export type RoomDialogProps = {
  open: boolean
  initialMode?: RoomDialogMode
  onOpenChange: (open: boolean) => void
  onJoinedOrCreated?: (roomId: string) => void
}

const PILL =
  "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-40"
const PILL_SECONDARY = cn(
  PILL,
  "bg-secondary text-secondary-foreground hover:bg-secondary/80"
)
const PILL_PRIMARY = cn(
  PILL,
  "bg-primary font-medium text-primary-foreground hover:bg-primary/90"
)
const FIELD_INPUT =
  "h-10 w-full rounded-lg border border-input bg-background px-3 text-[14px] text-foreground outline-none placeholder:text-muted-foreground transition-colors hover:bg-accent/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50"
const FIELD_LABEL = "text-[12px] text-muted-foreground"
const TEXT_BTN =
  "inline-flex h-9 cursor-pointer items-center gap-1.5 px-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"

type BootstrapResponse = {
  user: RelayUser
  status: ChatRelayStatusPayload
  error?: string
}

type CreateRoomResponse = {
  room: RelayRoom
  status: ChatRelayStatusPayload
  syncError?: string
  error?: string
}

type CreateInviteResponse = {
  invite: RelayInvite
  joinUrl: string
  error?: string
}

type JoinInviteResponse = {
  user: RelayUser
  room: RelayRoom
  roomIds: string[]
  status: ChatRelayStatusPayload
  syncError?: string
  error?: string
}

type CreatedRoomState = {
  room: RelayRoom
  invite: RelayInvite | null
  joinUrl: string | null
  inviteError: string | null
  syncWarning: string | null
}

function normalizeComparableUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? ""
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`
  } catch {
    return null
  }
}

async function fetchChatRelayStatus(
  signal?: AbortSignal
): Promise<ChatRelayStatusPayload> {
  const response = await fetch("/api/chat-relay", {
    method: "GET",
    cache: "no-store",
    signal,
  })
  const data = (await response.json().catch(() => ({}))) as ChatRelayStatusPayload & {
    error?: string
  }
  if (!response.ok) {
    throw new Error(data.error || "Could not check chat relay status.")
  }
  return data
}

async function postChatRelay<T extends { error?: string }>(
  payload: Record<string, unknown>
): Promise<T> {
  const response = await fetch("/api/chat-relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  const data = (await response.json().catch(() => ({}))) as T
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status}).`)
  }
  return data
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Fall through to legacy selection copy
    }
  }
  if (typeof document === "undefined") return false
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.opacity = "0"
  document.body.appendChild(textarea)
  textarea.select()
  let copied = false
  try {
    copied = document.execCommand("copy")
  } catch {
    copied = false
  } finally {
    document.body.removeChild(textarea)
  }
  return copied
}

function dispatchRelayUpdated() {
  window.dispatchEvent(new CustomEvent("ghost:chat-relay-updated"))
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-[12.5px] leading-snug text-destructive"
    >
      <AlertCircleIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words">{message}</span>
    </div>
  )
}

function RoomDialogBody({
  initialMode,
  onClose,
  onJoinedOrCreated,
}: {
  initialMode: RoomDialogMode
  onClose: () => void
  onJoinedOrCreated?: (roomId: string) => void
}) {
  const router = useRouter()
  const [mode, setMode] = React.useState<RoomDialogMode>(initialMode)

  // Relay status fetched from /api/chat-relay on open
  const [statusState, setStatusState] = React.useState<"loading" | "ready" | "error">(
    "loading"
  )
  const [relayStatus, setRelayStatus] = React.useState<ChatRelayStatusPayload | null>(
    null
  )
  const [statusError, setStatusError] = React.useState<string | null>(null)

  // Inline quick-setup (bootstrap) state when relay isn't configured yet
  const [bootstrapUrl, setBootstrapUrl] = React.useState("")
  const [bootstrapHandle, setBootstrapHandle] = React.useState("")
  const [bootstrapDisplayName, setBootstrapDisplayName] = React.useState("")
  const [bootstrapSecret, setBootstrapSecret] = React.useState("")
  const [bootstrapping, setBootstrapping] = React.useState(false)
  const [bootstrapError, setBootstrapError] = React.useState<string | null>(null)

  // Create room state
  const [roomName, setRoomName] = React.useState("")
  const [roomIcon, setRoomIcon] = React.useState(DEFAULT_ROOM_CHAT_ICON)
  const [creating, setCreating] = React.useState(false)
  const [createError, setCreateError] = React.useState<string | null>(null)
  const [createdResult, setCreatedResult] = React.useState<CreatedRoomState | null>(null)
  const [retryingInvite, setRetryingInvite] = React.useState(false)
  const [copiedLink, setCopiedLink] = React.useState(false)
  const copyTimerRef = React.useRef<number | null>(null)

  // Join room state
  const [inviteInput, setInviteInput] = React.useState("")
  const [manualServerUrl, setManualServerUrl] = React.useState("")
  const [joinHandle, setJoinHandle] = React.useState("")
  const [joinDisplayName, setJoinDisplayName] = React.useState("")
  const [joining, setJoining] = React.useState(false)
  const [joinError, setJoinError] = React.useState<string | null>(null)

  React.useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const handleRetryStatus = async () => {
    setStatusState("loading")
    setStatusError(null)
    try {
      const data = await fetchChatRelayStatus()
      setRelayStatus(data)
      setBootstrapUrl((current) => current || data.serverUrl || "")
      setStatusState("ready")
    } catch (error) {
      setStatusError(
        error instanceof Error ? error.message : "Could not check chat relay status."
      )
      setStatusState("error")
    }
  }

  React.useEffect(() => {
    const controller = new AbortController()
    fetchChatRelayStatus(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setRelayStatus(data)
        setBootstrapUrl((current) => current || data.serverUrl || "")
        setStatusState("ready")
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setStatusError(
          error instanceof Error ? error.message : "Could not check chat relay status."
        )
        setStatusState("error")
      })
    return () => controller.abort()
  }, [])

  // Live invite parsing for Join tab
  const configuredServerUrl = relayStatus?.serverUrl ?? null
  const parsedDirect = React.useMemo(() => parseInviteInput(inviteInput), [inviteInput])
  const effectiveFallbackUrl =
    parsedDirect.serverUrl ||
    (manualServerUrl.trim() ? manualServerUrl.trim() : null) ||
    configuredServerUrl
  const parsedInvite = React.useMemo(
    () => parseInviteInput(inviteInput, effectiveFallbackUrl),
    [inviteInput, effectiveFallbackUrl]
  )

  const normalizedConfiguredUrl = normalizeComparableUrl(configuredServerUrl)
  const normalizedTargetUrl = normalizeComparableUrl(parsedInvite.serverUrl)
  const showServerUrlField =
    !parsedDirect.serverUrl && !configuredServerUrl && Boolean(parsedDirect.code)
  const isSignedInToTargetServer = Boolean(
    relayStatus?.configured &&
    normalizedConfiguredUrl &&
    normalizedTargetUrl &&
    normalizedConfiguredUrl === normalizedTargetUrl
  )
  const showJoinIdentityFields = statusState !== "loading" && !isSignedInToTargetServer

  const switchMode = (next: RoomDialogMode) => {
    setMode(next)
    setCreateError(null)
    setBootstrapError(null)
    setJoinError(null)
  }

  // Inline quick-setup submit
  const normalizedBootstrapUrl = normalizeComparableUrl(bootstrapUrl)
  const canBootstrap =
    Boolean(normalizedBootstrapUrl) && bootstrapHandle.trim().length > 0 && !bootstrapping

  const handleBootstrap = async (event: React.FormEvent) => {
    event.preventDefault()
    if (bootstrapping) return
    const trimmedUrl = bootstrapUrl.trim()
    const trimmedHandle = bootstrapHandle.trim()
    if (!normalizeComparableUrl(trimmedUrl)) {
      setBootstrapError("Server URL must start with http:// or https://")
      return
    }
    if (!trimmedHandle) {
      setBootstrapError("Handle is required.")
      return
    }

    setBootstrapping(true)
    setBootstrapError(null)
    try {
      const payload: Record<string, unknown> = {
        action: "bootstrap",
        serverUrl: trimmedUrl,
        handle: trimmedHandle,
      }
      if (bootstrapDisplayName.trim()) {
        payload.displayName = bootstrapDisplayName.trim()
      }
      if (bootstrapSecret.trim()) {
        payload.bootstrapSecret = bootstrapSecret.trim()
      }

      const data = await postChatRelay<BootstrapResponse>(payload)
      setRelayStatus(data.status)
      setBootstrapSecret("")
      dispatchRelayUpdated()
      toast.add({
        type: "success",
        title: "Relay server connected",
        description: `Signed in as @${data.user.handle}`,
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not connect to relay server."
      setBootstrapError(message)
      toast.add({
        type: "error",
        title: "Relay setup failed",
        description: message,
      })
    } finally {
      setBootstrapping(false)
    }
  }

  // Create room submit
  const canCreateRoom = roomName.trim().length > 0 && !creating

  const handleCreateRoom = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!canCreateRoom) return

    const trimmedName = roomName.trim()
    setCreating(true)
    setCreateError(null)

    try {
      const created = await postChatRelay<CreateRoomResponse>({
        action: "create-room",
        name: trimmedName,
        addToBridged: true,
      })

      setRelayStatus(created.status)

      const [inviteOutcome, syncOutcome] = await Promise.allSettled([
        postChatRelay<CreateInviteResponse>({
          action: "create-invite",
          roomId: created.room.id,
        }),
        postChatRelay<ChatRelayStatusPayload & { error?: string }>({
          action: "sync",
          enabled: true,
        }),
      ])

      const invite =
        inviteOutcome.status === "fulfilled" ? inviteOutcome.value.invite : null
      const joinUrl =
        inviteOutcome.status === "fulfilled" ? inviteOutcome.value.joinUrl : null
      const inviteError =
        inviteOutcome.status === "rejected"
          ? inviteOutcome.reason instanceof Error
            ? inviteOutcome.reason.message
            : "Could not create invite link."
          : null

      let syncWarning = created.syncError ?? null
      if (syncOutcome.status === "fulfilled") {
        setRelayStatus(syncOutcome.value)
        syncWarning = null
      } else {
        syncWarning =
          syncOutcome.reason instanceof Error
            ? syncOutcome.reason.message
            : "Local bot bridge sync did not complete."
      }

      setRoomChatIcon(created.room.id, roomIcon)
      setCreatedResult({
        room: created.room,
        invite,
        joinUrl,
        inviteError,
        syncWarning,
      })
      setRoomName("")
      dispatchRelayUpdated()
      onJoinedOrCreated?.(created.room.id)
      toast.add({
        type: "success",
        title: `${created.room.name} created`,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not create room."
      setCreateError(message)
      toast.add({
        type: "error",
        title: "Couldn't create the room",
        description: message,
      })
    } finally {
      setCreating(false)
    }
  }

  const handleRetryInvite = async () => {
    if (!createdResult || retryingInvite) return
    setRetryingInvite(true)
    try {
      const data = await postChatRelay<CreateInviteResponse>({
        action: "create-invite",
        roomId: createdResult.room.id,
      })
      setCreatedResult((current) =>
        current
          ? {
              ...current,
              invite: data.invite,
              joinUrl: data.joinUrl,
              inviteError: null,
            }
          : current
      )
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not create invite link."
      setCreatedResult((current) =>
        current ? { ...current, inviteError: message } : current
      )
      toast.add({
        type: "error",
        title: "Couldn't create invite link",
        description: message,
      })
    } finally {
      setRetryingInvite(false)
    }
  }

  const handleCopyInviteLink = async () => {
    const link = createdResult?.joinUrl
    if (!link) return
    const ok = await copyToClipboard(link)
    if (ok) {
      setCopiedLink(true)
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedLink(false)
        copyTimerRef.current = null
      }, 2000)
      toast.add({ type: "success", title: "Invite link copied" })
    } else {
      toast.add({
        type: "error",
        title: "Couldn't copy invite link",
        description: "Select the link field and copy it manually.",
      })
    }
  }

  const handleOpenCreatedRoom = () => {
    if (!createdResult) return
    const roomId = createdResult.room.id
    onClose()
    router.push(`/r/${encodeURIComponent(roomId)}`)
  }

  // Join room submit
  const canJoinRoom =
    statusState !== "loading" &&
    Boolean(parsedInvite.code) &&
    Boolean(normalizedTargetUrl) &&
    (isSignedInToTargetServer || joinHandle.trim().length > 0) &&
    !joining

  const handleJoinRoom = async (event: React.FormEvent) => {
    event.preventDefault()
    if (joining) return

    if (!parsedInvite.code) {
      setJoinError("Enter a valid invite link or invite code.")
      return
    }
    if (!normalizedTargetUrl) {
      setJoinError("Enter a relay server URL starting with http:// or https://")
      return
    }
    if (!isSignedInToTargetServer && !joinHandle.trim()) {
      setJoinError("Choose a handle to join this server.")
      return
    }

    setJoining(true)
    setJoinError(null)
    try {
      const payload: Record<string, unknown> = {
        action: "join-invite",
        code: inviteInput.trim(),
        serverUrl: normalizedTargetUrl,
        autoSync: true,
      }
      if (!isSignedInToTargetServer) {
        payload.handle = joinHandle.trim()
        if (joinDisplayName.trim()) {
          payload.displayName = joinDisplayName.trim()
        }
      }

      const joined = await postChatRelay<JoinInviteResponse>(payload)

      try {
        await postChatRelay<ChatRelayStatusPayload & { error?: string }>({
          action: "sync",
          enabled: true,
        })
      } catch (syncError) {
        toast.add({
          type: "warning",
          title: "Joined room, bridge sync pending",
          description: syncError instanceof Error ? syncError.message : undefined,
        })
      }

      dispatchRelayUpdated()
      onJoinedOrCreated?.(joined.room.id)
      toast.add({
        type: "success",
        title: `Joined ${joined.room.name}`,
      })
      onClose()
      router.push(`/r/${encodeURIComponent(joined.room.id)}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not join room."
      setJoinError(message)
      toast.add({
        type: "error",
        title: "Couldn't join the room",
        description: message,
      })
    } finally {
      setJoining(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <DialogTitle className="text-[20px] leading-[26px] font-medium tracking-[-0.01em]">
            Shared room
          </DialogTitle>
          <DialogDescription className="text-[13px] text-muted-foreground">
            Create a room with an invite link or join someone else&apos;s room.
          </DialogDescription>
        </div>
        <DialogClose
          aria-label="Close"
          className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-secondary text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <XIcon aria-hidden className="size-4" />
        </DialogClose>
      </div>

      {/* Mode tabs */}
      <div
        role="tablist"
        aria-label="Room mode"
        className="flex w-full gap-0.5 rounded-full bg-muted p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "create"}
          aria-current={mode === "create" ? "true" : undefined}
          onClick={() => switchMode("create")}
          className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full text-[13px] text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
        >
          <PlusIcon aria-hidden className="size-3.5" />
          Create room
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "join"}
          aria-current={mode === "join" ? "true" : undefined}
          onClick={() => switchMode("join")}
          className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full text-[13px] text-muted-foreground transition-colors hover:text-foreground aria-[current]:bg-background aria-[current]:font-medium aria-[current]:text-foreground aria-[current]:shadow-xs"
        >
          <Link2Icon aria-hidden className="size-3.5" />
          Join room
        </button>
      </div>

      {/* ─────────────────────── CREATE ROOM TAB ─────────────────────── */}
      {mode === "create" && (
        <div role="tabpanel" aria-label="Create room" className="flex flex-col gap-4">
          {statusState === "loading" ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-8 text-muted-foreground">
              <Spinner className="size-4" />
              <span className="text-[13px]">Checking relay server...</span>
            </div>
          ) : statusState === "error" ? (
            <div className="flex flex-col gap-4">
              <ErrorBanner
                message={statusError ?? "Could not reach local chat relay settings."}
              />
              <div className="flex items-center justify-between gap-2">
                <Link href="/settings" onClick={onClose} className={TEXT_BTN}>
                  <Settings2Icon aria-hidden className="size-3.5" />
                  Open Settings
                </Link>
                <div className="flex gap-2">
                  <DialogClose type="button" className={PILL_SECONDARY}>
                    Cancel
                  </DialogClose>
                  <button
                    type="button"
                    onClick={() => void handleRetryStatus()}
                    className={PILL_PRIMARY}
                  >
                    <RefreshCwIcon aria-hidden className="size-3.5" />
                    Retry
                  </button>
                </div>
              </div>
            </div>
          ) : !relayStatus?.configured ? (
            /* Inline quick-setup bootstrap form */
            <form onSubmit={handleBootstrap} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1 rounded-lg bg-muted/60 px-3.5 py-3">
                <div className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                  <ServerIcon aria-hidden className="size-3.5 text-muted-foreground" />
                  Quick relay setup
                </div>
                <p className="text-[12.5px] leading-snug text-muted-foreground">
                  Connect and bootstrap your chat relay server in one step, then create
                  your room right away.
                </p>
              </div>

              {bootstrapError && <ErrorBanner message={bootstrapError} />}

              <label className="flex flex-col gap-1.5" htmlFor="room-bootstrap-url">
                <span className={FIELD_LABEL}>Server URL</span>
                <input
                  id="room-bootstrap-url"
                  type="url"
                  value={bootstrapUrl}
                  onChange={(event) => {
                    setBootstrapUrl(event.target.value)
                    if (bootstrapError) setBootstrapError(null)
                  }}
                  placeholder="https://chat.example.com"
                  autoComplete="url"
                  autoFocus
                  className={FIELD_INPUT}
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5" htmlFor="room-bootstrap-handle">
                  <span className={FIELD_LABEL}>Handle</span>
                  <input
                    id="room-bootstrap-handle"
                    value={bootstrapHandle}
                    maxLength={40}
                    onChange={(event) => {
                      setBootstrapHandle(event.target.value)
                      if (bootstrapError) setBootstrapError(null)
                    }}
                    placeholder="alex"
                    autoComplete="username"
                    className={FIELD_INPUT}
                  />
                </label>

                <label
                  className="flex flex-col gap-1.5"
                  htmlFor="room-bootstrap-display-name"
                >
                  <span className={FIELD_LABEL}>Display name</span>
                  <input
                    id="room-bootstrap-display-name"
                    value={bootstrapDisplayName}
                    maxLength={64}
                    onChange={(event) => setBootstrapDisplayName(event.target.value)}
                    placeholder="Alex"
                    autoComplete="name"
                    className={FIELD_INPUT}
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1.5" htmlFor="room-bootstrap-secret">
                <span className={FIELD_LABEL}>Bootstrap secret (optional)</span>
                <input
                  id="room-bootstrap-secret"
                  type="password"
                  value={bootstrapSecret}
                  onChange={(event) => setBootstrapSecret(event.target.value)}
                  placeholder="Leave blank if not required"
                  autoComplete="off"
                  className={FIELD_INPUT}
                />
              </label>

              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <Link href="/settings" onClick={onClose} className={TEXT_BTN}>
                  <Settings2Icon aria-hidden className="size-3.5" />
                  Advanced setup in Settings
                </Link>
                <div className="flex gap-2">
                  <DialogClose type="button" className={PILL_SECONDARY}>
                    Cancel
                  </DialogClose>
                  <button
                    type="submit"
                    disabled={!canBootstrap}
                    aria-disabled={!canBootstrap}
                    className={PILL_PRIMARY}
                  >
                    {bootstrapping && <Spinner className="size-3.5" />}
                    Connect server
                  </button>
                </div>
              </div>
            </form>
          ) : createdResult ? (
            /* Success state with shareable invite link */
            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-3 rounded-lg bg-muted/60 p-3.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-emerald-500/15 text-emerald-500">
                  <CheckIcon aria-hidden className="size-4" />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-[14px] font-medium text-foreground">
                    {createdResult.room.name} is ready
                  </span>
                  <span className="text-[12.5px] text-muted-foreground">
                    Share this invite link so others can join and chat with your local
                    bots.
                  </span>
                </div>
              </div>

              {createdResult.joinUrl ? (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className={FIELD_LABEL}>Shareable invite link</span>
                    {createdResult.invite?.code && (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        Code: {createdResult.invite.code}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      aria-label="Shareable invite link"
                      readOnly
                      value={createdResult.joinUrl}
                      onFocus={(event) => event.currentTarget.select()}
                      className={cn(
                        FIELD_INPUT,
                        "min-w-0 flex-1 font-mono text-[12.5px]"
                      )}
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyInviteLink()}
                      className={cn(PILL_SECONDARY, "h-10 shrink-0 rounded-lg px-3.5")}
                    >
                      {copiedLink ? (
                        <>
                          <CheckIcon aria-hidden className="size-3.5 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <CopyIcon aria-hidden className="size-3.5" />
                          Copy invite link
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  <ErrorBanner
                    message={
                      createdResult.inviteError ??
                      "Room created, but an invite link wasn't generated."
                    }
                  />
                  <div>
                    <button
                      type="button"
                      disabled={retryingInvite}
                      onClick={() => void handleRetryInvite()}
                      className={PILL_SECONDARY}
                    >
                      {retryingInvite ? (
                        <Spinner className="size-3.5" />
                      ) : (
                        <RefreshCwIcon aria-hidden className="size-3.5" />
                      )}
                      Generate invite link
                    </button>
                  </div>
                </div>
              )}

              {createdResult.syncWarning && (
                <p className="text-[12px] text-muted-foreground">
                  Bridge sync note: {createdResult.syncWarning}
                </p>
              )}

              <div className="mt-1 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreatedResult(null)
                    setCreateError(null)
                    setCopiedLink(false)
                  }}
                  className={TEXT_BTN}
                >
                  Create another
                </button>
                <div className="flex gap-2">
                  <DialogClose type="button" className={PILL_SECONDARY}>
                    Close
                  </DialogClose>
                  <button
                    type="button"
                    onClick={handleOpenCreatedRoom}
                    className={PILL_PRIMARY}
                  >
                    Open room
                    <ArrowRightIcon aria-hidden className="size-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* Configured create room form */
            <form onSubmit={handleCreateRoom} className="flex flex-col gap-4">
              {relayStatus.serverUrl && (
                <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[12px]">
                  <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        relayStatus.connected ? "bg-emerald-500" : "bg-muted-foreground"
                      )}
                    />
                    <span className="truncate font-mono text-[11.5px] text-foreground">
                      {relayStatus.serverUrl}
                    </span>
                  </span>
                  <Link
                    href="/settings"
                    onClick={onClose}
                    className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Settings
                  </Link>
                </div>
              )}

              {createError && <ErrorBanner message={createError} />}

              <label className="flex flex-col gap-1.5" htmlFor="room-create-name">
                <span className={FIELD_LABEL}>Room name</span>
                <input
                  id="room-create-name"
                  value={roomName}
                  maxLength={120}
                  onChange={(event) => {
                    setRoomName(event.target.value)
                    if (createError) setCreateError(null)
                  }}
                  placeholder="Launch room"
                  autoComplete="off"
                  autoFocus
                  className={FIELD_INPUT}
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <span className={FIELD_LABEL}>Chat icon</span>
                <RoomIconPicker value={roomIcon} onChange={setRoomIcon} />
              </div>

              <p className="text-[12px] text-muted-foreground">
                Your local bots will bridge into this room and an invite link will be
                created automatically.
              </p>

              <div className="mt-1 flex items-center justify-end gap-2">
                <DialogClose type="button" className={PILL_SECONDARY}>
                  Cancel
                </DialogClose>
                <button
                  type="submit"
                  disabled={!canCreateRoom}
                  aria-disabled={!canCreateRoom}
                  className={PILL_PRIMARY}
                >
                  {creating && <Spinner className="size-3.5" />}
                  Create room
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ─────────────────────── JOIN ROOM TAB ───────────────────────── */}
      {mode === "join" && (
        <form
          role="tabpanel"
          aria-label="Join room"
          onSubmit={handleJoinRoom}
          className="flex flex-col gap-4"
        >
          {joinError && <ErrorBanner message={joinError} />}

          <div className="flex flex-col gap-1.5">
            <label className={FIELD_LABEL} htmlFor="room-join-invite">
              Invite link or code
            </label>
            <input
              id="room-join-invite"
              value={inviteInput}
              onChange={(event) => {
                setInviteInput(event.target.value)
                if (joinError) setJoinError(null)
              }}
              placeholder="https://chat.example.com/join/ABCD1234 or ABCD1234"
              autoComplete="off"
              autoFocus
              className={FIELD_INPUT}
            />

            {inviteInput.trim().length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11.5px] text-muted-foreground">
                {parsedInvite.code && normalizedTargetUrl ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 font-mono text-foreground">
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      {normalizedTargetUrl}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      Code: {parsedInvite.code}
                    </span>
                  </>
                ) : parsedDirect.code && !normalizedTargetUrl ? (
                  <span>
                    Code{" "}
                    <span className="font-mono text-foreground">{parsedDirect.code}</span>{" "}
                    detected — enter the relay server URL below.
                  </span>
                ) : parsedDirect.serverUrl && !parsedDirect.code ? (
                  <span>
                    Paste a full <span className="font-mono">/join/CODE</span> link or an
                    invite code.
                  </span>
                ) : (
                  <span>
                    Paste a shareable <span className="font-mono">/join/CODE</span> link
                    or bare invite code.
                  </span>
                )}
              </div>
            )}
          </div>

          {showServerUrlField && (
            <label className="flex flex-col gap-1.5" htmlFor="room-join-server-url">
              <span className={FIELD_LABEL}>Server URL</span>
              <input
                id="room-join-server-url"
                type="url"
                value={manualServerUrl}
                onChange={(event) => {
                  setManualServerUrl(event.target.value)
                  if (joinError) setJoinError(null)
                }}
                placeholder="https://chat.example.com"
                autoComplete="url"
                className={FIELD_INPUT}
              />
            </label>
          )}

          {statusState === "loading" ? (
            <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
              <Spinner className="size-3.5" />
              Checking existing relay session...
            </div>
          ) : showJoinIdentityFields ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5" htmlFor="room-join-handle">
                <span className={FIELD_LABEL}>Your handle</span>
                <input
                  id="room-join-handle"
                  value={joinHandle}
                  maxLength={40}
                  onChange={(event) => {
                    setJoinHandle(event.target.value)
                    if (joinError) setJoinError(null)
                  }}
                  placeholder="alex"
                  autoComplete="username"
                  className={FIELD_INPUT}
                />
              </label>

              <label className="flex flex-col gap-1.5" htmlFor="room-join-display-name">
                <span className={FIELD_LABEL}>Display name</span>
                <input
                  id="room-join-display-name"
                  value={joinDisplayName}
                  maxLength={64}
                  onChange={(event) => setJoinDisplayName(event.target.value)}
                  placeholder="Alex"
                  autoComplete="name"
                  className={FIELD_INPUT}
                />
              </label>
            </div>
          ) : (
            normalizedTargetUrl && (
              <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-[12px] text-muted-foreground">
                <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
                <span className="truncate">
                  Joining with your saved session on{" "}
                  <span className="font-mono text-foreground">{normalizedTargetUrl}</span>
                </span>
              </div>
            )
          )}

          <div className="mt-1 flex items-center justify-end gap-2">
            <DialogClose type="button" className={PILL_SECONDARY}>
              Cancel
            </DialogClose>
            <button
              type="submit"
              disabled={!canJoinRoom}
              aria-disabled={!canJoinRoom}
              className={PILL_PRIMARY}
            >
              {joining && <Spinner className="size-3.5" />}
              Join room
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

export function RoomDialog({
  open,
  initialMode = "create",
  onOpenChange,
  onJoinedOrCreated,
}: RoomDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[min(92svh,800px)] gap-0 overflow-y-auto rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-lg ring-0 sm:max-w-[520px]"
      >
        {open && (
          <RoomDialogBody
            key={initialMode}
            initialMode={initialMode}
            onClose={() => onOpenChange(false)}
            onJoinedOrCreated={onJoinedOrCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
