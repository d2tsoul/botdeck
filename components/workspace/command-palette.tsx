"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import {
  ActivityIcon,
  BugIcon,
  HashIcon,
  HomeIcon,
  Link2Icon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon,
  UsersIcon,
} from "lucide-react"

import { Glyph, SquadGlyph } from "@/components/glyph"
import { useWorkspace } from "@/components/workspace/context"
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { ISSUES_URL } from "@/lib/feedback"

export function CommandPalette() {
  const router = useRouter()
  const {
    nav,
    relayRooms,
    relayConnected,
    dialog,
    openPalette,
    closeDialog,
    openAgentDialog,
    openSquadDialog,
    openRoomDialog,
    openPlansDialog,
  } = useWorkspace()
  const open = dialog?.kind === "palette"

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        if (open) closeDialog()
        else openPalette()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [open, openPalette, closeDialog])

  const go = (href: string) => {
    closeDialog()
    router.push(href)
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => (next ? openPalette() : closeDialog())}
      title="Jump to"
      description="Agents, squads, rooms and actions"
      className="sm:max-w-lg"
    >
      <Command>
        <CommandInput placeholder="Type an agent, squad, room or action…" />
        <CommandList className="max-h-96">
          <CommandEmpty>Nothing matches.</CommandEmpty>
          {nav.agents.length > 0 && (
            <CommandGroup heading="Agents">
              {nav.agents.map((agent) => (
                <CommandItem
                  key={agent.id}
                  value={`agent ${agent.name} ${agent.role}`}
                  onSelect={() => go(`/a/${agent.id}`)}
                >
                  <Glyph seed={agent.glyph} className="size-5" />
                  <span className="truncate">{agent.name}</span>
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {agent.role}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {nav.squads.length > 0 && (
            <CommandGroup heading="Squads">
              {nav.squads.map((squad) => (
                <CommandItem
                  key={squad.id}
                  value={`squad ${squad.name}`}
                  onSelect={() => go(`/s/${squad.id}`)}
                >
                  <SquadGlyph seeds={squad.glyphs} className="size-5" />
                  {squad.name}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {relayRooms.length > 0 && (
            <CommandGroup heading="Rooms">
              {relayRooms.map((room) => (
                <CommandItem
                  key={room.id}
                  value={`room shared ${room.name} ${room.id}`}
                  onSelect={() => go(`/r/${encodeURIComponent(room.id)}`)}
                >
                  <HashIcon className="size-4 text-muted-foreground" />
                  <span className="truncate">{room.name}</span>
                  <span className="truncate font-mono text-[11px] text-muted-foreground">
                    {room.members.length === 1
                      ? "1 person"
                      : `${room.members.length} people`}{" "}
                    · {room.bots.length === 1 ? "1 bot" : `${room.bots.length} bots`}
                  </span>
                  {relayConnected && (
                    <span
                      aria-hidden
                      className="ml-auto size-1.5 shrink-0 rounded-full bg-[var(--up)]"
                    />
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading="Actions">
            <CommandItem value="new bot agent create" onSelect={() => openAgentDialog()}>
              <PlusIcon />
              New bot
            </CommandItem>
            <CommandItem
              value="new squad create group"
              onSelect={() => openSquadDialog()}
            >
              <UsersIcon />
              New squad
            </CommandItem>
            <CommandItem
              value="create shared room chat relay new room"
              onSelect={() => openRoomDialog("create")}
            >
              <HashIcon />
              Create shared room
            </CommandItem>
            <CommandItem
              value="join shared room with invite code link chat relay"
              onSelect={() => openRoomDialog("join")}
            >
              <Link2Icon />
              Join shared room with invite
            </CommandItem>
            <CommandItem value="home overview" onSelect={() => go("/")}>
              <HomeIcon />
              Overview
            </CommandItem>
            <CommandItem value="usage tokens ledger" onSelect={() => go("/usage")}>
              <ActivityIcon />
              Usage
            </CommandItem>
            <CommandItem
              value="plans pricing upgrade pro team billing"
              onSelect={() => openPlansDialog()}
            >
              <SparklesIcon />
              Plans
            </CommandItem>
            <CommandItem
              value="settings providers keys models"
              onSelect={() => go("/settings")}
            >
              <SettingsIcon />
              Settings
            </CommandItem>
            <CommandItem
              value="report a bug issue github"
              onSelect={() => {
                closeDialog()
                window.open(ISSUES_URL, "_blank", "noopener")
              }}
            >
              <BugIcon />
              Report a bug on GitHub
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
