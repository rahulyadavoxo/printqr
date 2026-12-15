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

/** Orders viewer "Edit" menu: open the file in a Tools tool (Resizer or Micro Maker). */
export type ToolTarget = 'resizer' | 'micro'
export const TOOL_EVENT = 'pq:open-tool'
let toolPending: { file: File; tool: ToolTarget } | null = null

export function sendToTool(f: File, tool: ToolTarget) {
  toolPending = { file: f, tool }
  window.dispatchEvent(new Event(TOOL_EVENT))
}

/** Which tool waits for a file, without taking it. */
export function pendingTool(): ToolTarget | null {
  return toolPending?.tool ?? null
}

export function takeToolFile(tool: ToolTarget): File | null {
  if (!toolPending || toolPending.tool !== tool) return null
  const f = toolPending.file
  toolPending = null
  return f
}
