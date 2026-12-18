"use client"

import * as React from "react"
import { useRouter } from "next/navigation"

import type { XirynEvent } from "@/lib/events"

// Lets you know when an agent finishes, fails or needs you with a desktop
// notification when Xiryn isn't the window you're looking at. Nothing pops up
// or plays inside the app. Turned on or off per browser.

const PREFERENCE = "xiryn.notifications"

type Notifications = {
  enabled: boolean
  permission: NotificationPermission | "unsupported"
  toggle: () => void
  // Hear every event as it arrives (an open thread follows its turns)
  listen: (listener: (event: XirynEvent) => void) => () => void
}

const NotificationsContext = React.createContext<Notifications>({
  enabled: false,
  permission: "unsupported",
  toggle: () => {},
  listen: () => () => {},
})

export const useNotifications = () => React.useContext(NotificationsContext)

function readPreference() {
  try {
    return localStorage.getItem(PREFERENCE) !== "off"
  } catch {
    return true
  }
}

function writePreference(on: boolean) {
  try {
    localStorage.setItem(PREFERENCE, on ? "on" : "off")
  } catch {}
}

function took(ms: number) {
  const seconds = ms / 1000
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}s`
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`
}

type Kind = "done" | "attention" | "error"

function describe(
  event: Exclude<
    XirynEvent,
    {
      type:
        | "turn-started"
        | "issues-changed"
        | "worker-updated"
        | "memory-saved"
        | "session-activity"
    }
  >
) {
  if (event.type !== "turn-finished") {
    const status =
      event.type === "payment"
        ? "wants to pay"
        : event.type === "secret"
          ? "needs a detail"
          : "needs you"
    return {
      kind: "attention" as Kind,
      title: `${event.name} ${status}`,
      body: event.reason,
    }
  }
  return event.ok
    ? {
        kind: "done" as Kind,
        title: `${event.name} finished · ${took(event.durationMs)}`,
        body: event.preview || "The reply is ready.",
      }
    : {
        kind: "error" as Kind,
        title: `${event.name} stopped`,
        body: event.error ?? "Something went wrong.",
      }
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const [enabled, setEnabled] = React.useState(true)
  const [permission, setPermission] =
    React.useState<Notifications["permission"]>("unsupported")

  // What's on screen right now, read when an event arrives
  const here = React.useRef({ enabled })
  const listeners = React.useRef(new Set<(event: XirynEvent) => void>())
  const listen = React.useCallback((listener: (event: XirynEvent) => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])
  React.useEffect(() => {
    here.current = { enabled }
  }, [enabled])

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEnabled(readPreference())
    if ("Notification" in window) setPermission(Notification.permission)
  }, [])

  React.useEffect(() => {
    const source = new EventSource("/api/events")
    source.onmessage = (message) => {
      let event: XirynEvent
      try {
        event = JSON.parse(message.data) as XirynEvent
      } catch {
        return
      }
      for (const listener of listeners.current) listener(event)
      // Worker transcript updates and live agy session ticks are only for open
      // panels/views: no refresh, notification or sound
      if (event.type === "worker-updated") return
      if (event.type === "session-activity") return
      router.refresh()
      // A turn starting is news only for the page showing it; issue and memory
      // changes only refresh their open panels
      if (
        event.type === "turn-started" ||
        event.type === "issues-changed" ||
        event.type === "memory-saved" ||
        !here.current.enabled
      )
        return

      // Only Xiryn in the background gets a desktop notification
      const looking = document.visibilityState === "visible" && document.hasFocus()
      if (looking) return

      const { kind, title, body } = describe(event)
      if ("Notification" in window && Notification.permission === "granted") {
        const notification = new Notification(title, {
          body: body.slice(0, 300),
          tag: event.threadId,
          icon: "/icon.svg",
          silent: true,
          requireInteraction: kind === "attention",
        })
        notification.onclick = () => {
          window.focus()
          router.push(event.href)
          notification.close()
        }
      }
    }
    return () => source.close()
  }, [router])

  const toggle = React.useCallback(() => {
    const askable = "Notification" in window && Notification.permission === "default"
    // On, but the browser hasn't been asked yet: ask rather than mute
    const next = enabled && askable ? true : !enabled
    setEnabled(next)
    writePreference(next)
    if (next && askable) void Notification.requestPermission().then(setPermission)
  }, [enabled])

  const value = React.useMemo(
    () => ({ enabled, permission, toggle, listen }),
    [enabled, permission, toggle, listen]
  )
  return <NotificationsContext value={value}>{children}</NotificationsContext>
}
