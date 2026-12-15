import type { Metadata, Viewport } from "next"
import localFont from "next/font/local"

import "./globals.css"
import { ErrorReporter } from "@/components/error-reporter"
import { ThemeProvider } from "@/components/theme-provider"
import { Toaster } from "@/components/ui/toast"
import { TooltipProvider } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

// Ghost sets type in Helvetica Neue (system font, see --font-sans in globals.css);
// the monospace face ships with the app, nothing is fetched from a font CDN
const mono = localFont({
  src: "../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--font-jetbrains",
  display: "swap",
})

export const metadata: Metadata = {
  title: { default: "Ghost", template: "%s · Ghost" },
  description:
    "Self-hosted AI agents on your own keys: a sandboxed Linux workstation, long-term memory and any model per agent, reachable from Telegram.",
  applicationName: "Ghost",
}

export const viewport: Viewport = {
  // Dark only: the Ghost ground colour
  themeColor: "#0E0E10",
  colorScheme: "dark",
}

// Everything is read from the local database at request time
export const dynamic = "force-dynamic"

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("dark", mono.variable)}
      style={{ backgroundColor: "#0E0E10" }}
    >
      {/* Browser extensions add attributes to <body> before React loads */}
      <body suppressHydrationWarning>
        <ErrorReporter />
        <ThemeProvider>
          <TooltipProvider delay={300}>{children}</TooltipProvider>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  )
}
