import { describe, expect, it } from "vitest"

import {
  dayBucket,
  formatBytes,
  formatClock,
  formatRelativeDay,
  formatDate,
  formatLongDuration,
  formatPercent,
  formatTimestamp,
} from "./format"

describe("formatTimestamp", () => {
  it("shows minutes and seconds", () => {
    expect(formatTimestamp(0)).toBe("0:00")
    expect(formatTimestamp(5_000)).toBe("0:05")
    expect(formatTimestamp(65_000)).toBe("1:05")
    expect(formatTimestamp(599_000)).toBe("9:59")
  })

  it("shows hours past one hour", () => {
    expect(formatTimestamp(3_661_000)).toBe("1:01:01")
    expect(formatTimestamp(7_200_000)).toBe("2:00:00")
  })

  it("clamps negative and invalid input", () => {
    expect(formatTimestamp(-500)).toBe("0:00")
    expect(formatTimestamp(Number.NaN)).toBe("0:00")
  })
})

describe("formatLongDuration", () => {
  it("uses minutes under an hour", () => {
    expect(formatLongDuration(600_000)).toBe("10 min")
    expect(formatLongDuration(59_000)).toBe("<1 min")
  })

  it("splits hours and minutes", () => {
    expect(formatLongDuration(5_400_000)).toBe("1 h 30 min")
    expect(formatLongDuration(3_600_000)).toBe("1 h 0 min")
  })
})

describe("formatDate", () => {
  it("formats a valid timestamp", () => {
    const formatted = formatDate("2026-03-04T09:30:00Z", "en-US")
    expect(formatted).toContain("2026")
    expect(formatted).toMatch(/Mar/)
  })

  it("returns the raw value when parsing fails", () => {
    expect(formatDate("not a date", "en-US")).toBe("not a date")
  })
})

describe("formatPercent", () => {
  it("formats with digits", () => {
    expect(formatPercent(0.5)).toBe("50%")
    expect(formatPercent(0.1234, 1)).toBe("12.3%")
  })

  it("falls back to zero", () => {
    expect(formatPercent(Number.NaN)).toBe("0%")
  })
})

describe("formatBytes", () => {
  it("scales units", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(1023)).toBe("1023 B")
    expect(formatBytes(1536)).toBe("1.5 KB")
    expect(formatBytes(645 * 1024 * 1024)).toBe("645 MB")
    expect(formatBytes(1.6 * 1024 * 1024 * 1024)).toBe("1.6 GB")
  })

  it("clamps invalid input", () => {
    expect(formatBytes(Number.NaN)).toBe("0 B")
    expect(formatBytes(-5)).toBe("0 B")
  })
})

describe("formatClock", () => {
  it("prints a clock time", () => {
    const ms = new Date(2026, 2, 4, 9, 5).getTime()
    expect(formatClock(ms, "en-US")).toMatch(/9:05|09:05/)
  })

  it("handles an invalid date", () => {
    expect(formatClock(Number.NaN, "en-US")).toBe("—")
  })
})

describe("formatRelativeDay", () => {
  const now = new Date(2026, 2, 4, 12, 0)

  it("names today and yesterday", () => {
    expect(formatRelativeDay("2026-03-04T09:00:00Z", "en-US", now)).toBe(
      "Today"
    )
    expect(formatRelativeDay("2026-03-03T09:00:00Z", "en-US", now)).toBe(
      "Yesterday"
    )
  })

  it("uses a short date for older notes", () => {
    expect(formatRelativeDay("2026-02-20T09:00:00Z", "en-US", now)).toBe(
      "Feb 20"
    )
  })

  it("keeps an invalid value", () => {
    expect(formatRelativeDay("not a date", "en-US", now)).toBe("not a date")
  })
})

describe("dayBucket", () => {
  const now = new Date(2026, 2, 4, 12, 0)

  it("buckets by day", () => {
    expect(dayBucket("2026-03-04T08:00:00Z", now)).toBe("today")
    expect(dayBucket("2026-03-03T08:00:00Z", now)).toBe("yesterday")
    expect(dayBucket("2026-02-27T08:00:00Z", now)).toBe("earlier")
    expect(dayBucket("not a date", now)).toBe("earlier")
  })
})
