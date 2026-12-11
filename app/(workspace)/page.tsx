import { redirect } from "next/navigation"

import { EmptyWorkspace } from "@/components/workspace/empty-workspace"
import { db } from "@/db"
import { resolveHomeHref } from "@/lib/home"

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>
}) {
  const params = await searchParams
  const rawView = Array.isArray(params.view) ? params.view[0] : params.view
  const href = resolveHomeHref(db, rawView)
  if (href) redirect(href)
  return <EmptyWorkspace />
}
