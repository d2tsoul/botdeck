import { Suspense } from "react"

import { AgentDialog } from "@/components/dialogs/agent-dialog"
import { PlansDialog } from "@/components/dialogs/plans-dialog"
import { SquadDialog } from "@/components/dialogs/squad-dialog"
import { PersistentRightPanel } from "@/components/workbench/persistent-right-panel"
import { CommandPalette } from "@/components/workspace/command-palette"
import { WorkspaceProvider } from "@/components/workspace/context"
import { MobileNav } from "@/components/workspace/mobile-nav"
import { NotificationsProvider } from "@/components/workspace/notifier"
import { WorkspaceRoomDialog } from "@/components/workspace/room-dialog-host"
import { Sidebar } from "@/components/workspace/sidebar"
import { getNavigation, getSystemStatus } from "@/queries/workspace"

export default function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const nav = getNavigation()
  // No request headers here: reading them forced a dynamic layout render on
  // every navigation. Host-aware UI falls back to the local host client-side.
  const status = { ...getSystemStatus(), host: null }

  return (
    <WorkspaceProvider nav={nav} status={status}>
      <NotificationsProvider>
        <div className="gh relative flex h-svh overflow-hidden bg-[var(--ground)]">
          {/* Electron hiddenInset: a quiet drag strip over the top chrome. The
              macOS traffic lights sit inside the sidebar's #141416 header. */}
          <div
            aria-hidden
            data-slot="window-drag-region"
            className="gh-drag pointer-events-none absolute inset-x-0 top-0 z-0 h-3"
          />
          <div className="hidden shrink-0 md:flex">
            <Sidebar />
          </div>
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <MobileNav />
            {children}
          </main>
          {/* Persistent shell: survives bot / thread / Chat <-> Issues switches */}
          <Suspense fallback={null}>
            <PersistentRightPanel />
          </Suspense>
        </div>
        <CommandPalette />
        <AgentDialog />
        <SquadDialog />
        <PlansDialog />
        <WorkspaceRoomDialog />
      </NotificationsProvider>
    </WorkspaceProvider>
  )
}
