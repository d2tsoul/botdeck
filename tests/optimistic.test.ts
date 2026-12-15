import { describe, expect, it, vi } from "vitest"

import { runOptimistic } from "@/lib/optimistic"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

describe("runOptimistic", () => {
  it("runs apply before request resolves", async () => {
    const order: string[] = []
    const pending = deferred<string>()
    const run = runOptimistic({
      apply: () => order.push("apply"),
      request: () => {
        order.push("request")
        return pending.promise
      },
      revert: () => order.push("revert"),
      onError: () => order.push("error"),
    })
    // apply happened synchronously, before the request settled
    expect(order).toEqual(["apply", "request"])
    pending.resolve("done")
    await expect(run).resolves.toBe("done")
    expect(order).toEqual(["apply", "request"])
  })

  it("runs revert then onError when request rejects", async () => {
    const order: string[] = []
    const onError = vi.fn((error: Error) => order.push(`error:${error.message}`))
    const result = await runOptimistic({
      apply: () => order.push("apply"),
      request: () => Promise.reject(new Error("offline")),
      revert: () => order.push("revert"),
      onError,
    })
    expect(result).toBeUndefined()
    expect(order).toEqual(["apply", "revert", "error:offline"])
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it("runs revert then onError on a non-ok Response", async () => {
    const order: string[] = []
    const result = await runOptimistic({
      apply: () => order.push("apply"),
      request: async () =>
        new Response(JSON.stringify({ error: "Title is required" }), { status: 400 }),
      revert: () => order.push("revert"),
      onError: (error) => order.push(`error:${error.message}`),
    })
    expect(result).toBeUndefined()
    expect(order).toEqual(["apply", "revert", "error:Title is required"])
  })

  it("falls back to the status code when the error body is not JSON", async () => {
    const onError = vi.fn()
    await runOptimistic({
      apply: () => {},
      request: async () => new Response("boom", { status: 500 }),
      revert: () => {},
      onError,
    })
    expect(onError.mock.calls[0][0].message).toBe("Request failed (500)")
  })

  it("runs neither revert nor onError on success", async () => {
    const revert = vi.fn()
    const onError = vi.fn()
    const ok = new Response("{}", { status: 200 })
    const result = await runOptimistic({
      apply: () => {},
      request: async () => ok,
      revert,
      onError,
    })
    expect(result).toBe(ok)
    expect(revert).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })
})
