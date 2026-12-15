import { redirect } from "next/navigation"

type Params = {
  params: Promise<{ agentId: string; threadId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

// Each bot keeps one ongoing chat: old thread links open it
export default async function Page({ params, searchParams }: Params) {
  const { agentId } = await params
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([key, value]) =>
      [value ?? []].flat().map((v) => [key, v])
    )
  ).toString()
  redirect(`/a/${encodeURIComponent(agentId)}${query ? `?${query}` : ""}`)
}
