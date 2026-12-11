import { headers } from "next/headers"

import { AgentDialog } from "@/components/dialogs/agent-dialog"
import { PlansDialog } from "@/components/dialogs/plans-dialog"
import { SquadDialog } from "@/components/dialogs/squad-dialog"
import { CommandPalette } from "@/components/workspace/command-palette"
import { WorkspaceProvider } from "@/components/workspace/context"
import { MobileNav } from "@/components/workspace/mobile-nav"
import { NotificationsProvider } from "@/components/workspace/notifier"
import { Sidebar } from "@/components/workspace/sidebar"
import { getNavigation, getSystemStatus } from "@/queries/workspace"

export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const nav = getNavigation()
  const status = { ...getSystemStatus(), host: (await headers()).get("host") }

  return (
    <WorkspaceProvider nav={nav} status={status}>
      <NotificationsProvider>
        <div className="gh relative flex h-svh bg-[var(--ground)]">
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
          <main className="flex min-w-0 flex-1 flex-col">
            <MobileNav />
            {children}
          </main>
        </div>
        <CommandPalette />
        <AgentDialog />
        <SquadDialog />
        <PlansDialog />
      </NotificationsProvider>
    </WorkspaceProvider>
  )
}
