import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { FolderIconPicker, parseFolderIcon } from "@/components/folder-icon"
import { TooltipProvider } from "@/components/ui/tooltip"

describe("parseFolderIcon", () => {
  it("defaults empty and non-emoji values to the tag", () => {
    expect(parseFolderIcon("")).toEqual({ kind: "default" })
    expect(parseFolderIcon(undefined)).toEqual({ kind: "default" })
    expect(parseFolderIcon("lucide:briefcase")).toEqual({ kind: "default" })
    expect(parseFolderIcon("emoji:")).toEqual({ kind: "default" })
  })

  it("resolves emoji references", () => {
    expect(parseFolderIcon("emoji:🎯")).toEqual({
      kind: "emoji",
      value: "🎯",
    })
    expect(parseFolderIcon("emoji:👍🏽")).toEqual({
      kind: "emoji",
      value: "👍🏽",
    })
  })
})

describe("FolderIconPicker", () => {
  it("resets the icon from the search row", async () => {
    const onChange = vi.fn()
    render(
      <TooltipProvider>
        <FolderIconPicker value="emoji:🚀" onChange={onChange} />
      </TooltipProvider>
    )
    await userEvent.click(screen.getByRole("button", { name: "Change Icon" }))
    const reset = await screen.findByRole("button", { name: "Reset" })
    await userEvent.click(reset)
    expect(onChange).toHaveBeenCalledWith("")
  })
})
