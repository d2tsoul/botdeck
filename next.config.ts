import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  // Self-contained server bundle for the packaged macOS app (electron-builder)
  output: "standalone",
  devIndicators: false,
  poweredByHeader: false,
  // Server action arguments can contain API keys; keep them out of the terminal
  logging: { serverFunctions: false },
  // Xiryn ships its own contributor guide; don't let `next dev` write one
  agentRules: false,
  // Native or Node-only packages that must not be bundled
  serverExternalPackages: ["better-sqlite3"],
}

export default nextConfig
