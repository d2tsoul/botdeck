import { notFound } from "next/navigation"

export const dynamic = "force-dynamic"

// A screen that always breaks, so `npm run walkthrough` can screenshot the
// error screen and its Copy button; outside a walkthrough run it does not exist
export default function WalkthroughErrorPage() {
  if (process.env.XIRYN_WALKTHROUGH !== "1") notFound()
  throw new Error("Walkthrough test error: this screen broke on purpose.")
}
