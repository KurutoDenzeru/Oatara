export { cn } from "cn"

export function isDownloadCancelled(failure: unknown): boolean {
  return /cancel/i.test(String(failure))
}
