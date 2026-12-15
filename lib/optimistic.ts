/**
 * Show a change first and let the server confirm it in the background.
 *
 * `apply` runs synchronously, in the same frame as the click. `request` runs
 * after; if it throws or returns a non-ok `Response`, `revert` undoes the
 * change and `onError` reports it. Resolves to the request's result, or
 * `undefined` when it failed.
 */
export interface OptimisticAction<T> {
  apply: () => void
  request: () => Promise<T>
  revert: () => void
  onError: (error: Error) => void
}

export async function runOptimistic<T>({
  apply,
  request,
  revert,
  onError,
}: OptimisticAction<T>): Promise<T | undefined> {
  apply()
  try {
    const result = await request()
    if (result instanceof Response && !result.ok) {
      throw new Error(await failureMessage(result))
    }
    return result
  } catch (error) {
    revert()
    onError(error instanceof Error ? error : new Error(String(error)))
    return undefined
  }
}

async function failureMessage(res: Response): Promise<string> {
  const fallback = `Request failed (${res.status})`
  try {
    const data = (await res.json()) as { error?: unknown }
    return typeof data?.error === "string" && data.error ? data.error : fallback
  } catch {
    return fallback
  }
}
