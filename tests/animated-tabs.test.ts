import { describe, expect, it } from "vitest"

import { computeIndicatorStyle } from "@/components/ui/animated-tabs"

describe("computeIndicatorStyle", () => {
  it("formats normal positive pixel values into GPU-accelerated translate3d and width", () => {
    expect(computeIndicatorStyle(24, 96)).toEqual({
      transform: "translate3d(24px, 0, 0)",
      width: "96px",
    })
  })

  it("handles zero values cleanly", () => {
    expect(computeIndicatorStyle(0, 0)).toEqual({
      transform: "translate3d(0px, 0, 0)",
      width: "0px",
    })
  })

  it("clamps negative values and negative zero to 0", () => {
    expect(computeIndicatorStyle(-12, -50)).toEqual({
      transform: "translate3d(0px, 0, 0)",
      width: "0px",
    })
    expect(computeIndicatorStyle(-0, -0)).toEqual({
      transform: "translate3d(0px, 0, 0)",
      width: "0px",
    })
  })

  it("sanitizes NaN and infinite inputs to 0", () => {
    expect(computeIndicatorStyle(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({
      transform: "translate3d(0px, 0, 0)",
      width: "0px",
    })
    expect(computeIndicatorStyle(Number.NEGATIVE_INFINITY, Number.NaN)).toEqual({
      transform: "translate3d(0px, 0, 0)",
      width: "0px",
    })
    expect(computeIndicatorStyle(16, Number.NaN)).toEqual({
      transform: "translate3d(16px, 0, 0)",
      width: "0px",
    })
  })

  it("rounds fractional pixel measurements to nearest integer", () => {
    expect(computeIndicatorStyle(12.4, 84.6)).toEqual({
      transform: "translate3d(12px, 0, 0)",
      width: "85px",
    })
    expect(computeIndicatorStyle(0.4, 0.5)).toEqual({
      transform: "translate3d(0px, 0, 0)",
      width: "1px",
    })
  })
})
