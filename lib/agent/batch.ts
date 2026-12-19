// Batching helpers for messages sent in a row: prompt shaping, typing status
// labels, and the post-text steer debounce window.

export const BATCH_PROMPT_HEADER =
  "The owner sent these messages in a row. Answer them together in one reply."

// Formats one or more consecutive owner messages into a single prompt.
// One message is returned unchanged; two or more get the batch header followed
// by each message on its own line in send order.
export function batchPrompt(texts: readonly string[]): string {
  if (texts.length === 0) return ""
  if (texts.length === 1) return texts[0]
  return [BATCH_PROMPT_HEADER, ...texts].join("\n")
}

// Visible status text next to the typing dots while a batch grows.
export function batchStatusLabel(count: number): string {
  if (count >= 3) return "Putting it together"
  if (count === 2) return "Thinking it through"
  return "Typing\u2026"
}

export type WorkingStep =
  | { kind: "tool"; name: string }
  | { kind: "reasoning" }
  | { kind: "text" }
  | { kind: "new-message" }

// Plain-word labels keyed by the same tool names as TOOL_LABELS in
// lib/telegram/bridge.ts, without tool arguments. Every label has 4 words or fewer.
export const TOOL_STEP_LABELS: Readonly<Record<string, string>> = {
  shell: "Running a command",
  fs_read: "Reading a file",
  fs_write: "Writing a file",
  fs_list: "Looking through files",
  screen_capture: "Looking at the screen",
  screen_share: "Sharing the screen",
  pointer_click: "Clicking on screen",
  pointer_move: "Moving the pointer",
  pointer_drag: "Dragging on screen",
  pointer_scroll: "Scrolling the screen",
  key_type: "Typing on screen",
  key_press: "Pressing a key",
  web_search: "Searching the web",
  web_fetch: "Reading a web page",
  memory_write: "Saving to memory",
  memory_forget: "Forgetting a note",
  routine_create: "Scheduling a routine",
  routine_list: "Checking routines",
  routine_delete: "Removing a routine",
  issue_create: "Adding a task",
  issue_list: "Checking tasks",
  issue_update: "Updating a task",
  run_agy: "Starting Antigravity",
  request_takeover: "Handing you the screen",
  vault_list: "Checking your vault",
  vault_fill: "Checking your vault",
  request_payment_approval: "Asking for approval",
  request_secret: "Asking for a detail",
  delegate: "Delegating",
  message_bot: "Messaging a bot",
}

// Plain-English label for what the bot is doing right now, or null when no
// specific step is active so callers fall back to batchStatusLabel.
export function stepStatusLabel(step: WorkingStep | null | undefined): string | null {
  if (!step) return null
  switch (step.kind) {
    case "tool":
      return Object.hasOwn(TOOL_STEP_LABELS, step.name)
        ? TOOL_STEP_LABELS[step.name]
        : "Using a tool"
    case "reasoning":
      return "Thinking"
    case "text":
      return "Writing"
    case "new-message":
      return "Reading your new message"
  }
}

// How long post-text steers wait in the debounce window before going out as
// one steer; XIRYN_STEER_BATCH_MS overrides it (tests set it low).
export const STEER_BATCH_MS = 2_000

export function steerBatchMs(): number {
  const raw = process.env.XIRYN_STEER_BATCH_MS
  const ms = Number(raw)
  return raw && Number.isFinite(ms) && ms >= 0 ? ms : STEER_BATCH_MS
}
