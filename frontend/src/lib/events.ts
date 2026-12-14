import { Events } from "@wailsio/runtime"

/**
 * Tauri-shaped listen() over the Wails runtime event bus.
 * Handlers receive `{ payload }` like the old Tauri event object, and the
 * returned promise resolves to an unsubscribe function.
 */
export function listen<T>(
  eventName: string,
  handler: (event: { payload: T }) => void
): Promise<() => void> {
  const unsubscribe = Events.On(eventName, (event: { data: T }) => {
    handler({ payload: event.data })
  })
  return Promise.resolve(unsubscribe)
}
