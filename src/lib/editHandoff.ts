/** Hands an order file from the Orders viewer to the Edit tab (document editor). */
let pending: File | null = null
export const EDIT_EVENT = 'pq:open-editor'

export function sendToEditor(f: File) {
  pending = f
  window.dispatchEvent(new Event(EDIT_EVENT))
}

export function takeEditorFile(): File | null {
  const f = pending
  pending = null
  return f
}
