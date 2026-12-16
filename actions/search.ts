"use server"

import { z } from "zod"

import { searchMessages, type MessageSearchResult } from "@/queries/search"

const querySchema = z.string().max(200)

export async function searchMessagesAction(
  query: string
): Promise<MessageSearchResult[]> {
  const parsed = querySchema.parse(query)
  return searchMessages(parsed)
}
