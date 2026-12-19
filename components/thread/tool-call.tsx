"use client"

import * as React from "react"
import {
  AlarmClockIcon,
  BrainIcon,
  CameraIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleSlashIcon,
  CreditCardIcon,
  EraserIcon,
  FileTextIcon,
  FilePenIcon,
  FolderTreeIcon,
  GlobeIcon,
  KeyboardIcon,
  KeyRoundIcon,
  LockIcon,
  MonitorUpIcon,
  MousePointer2Icon,
  MousePointerClickIcon,
  MoveIcon,
  ScrollIcon,
  SearchIcon,
  SquareTerminalIcon,
  XIcon,
  type LucideIcon,
  HandIcon,
  ListTodoIcon,
  MessageSquareIcon,
  SquareCheckIcon,
} from "lucide-react"

import {
  CodeBlock,
  CodeBlockContainer,
  type CodeBlockLanguage,
} from "@/components/ai-elements/code-block"
import { Loader } from "@/components/ai-elements/loader"
import {
  Tool,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements/tool"
import { CopyErrorButton } from "@/components/error-reporter"
import { useImageViewer } from "@/components/ghost/image-viewer"
import { openIssuesTab } from "@/components/ghost/task-card"
import { useTakeover } from "@/components/thread/takeover"
import { PaymentApprovalCard, SecretRequestCard } from "@/components/vault/request-cards"
import { Button } from "@/components/ui/button"
import type { XirynMessage } from "@/lib/agent/tools"
import { cn } from "@/lib/utils"

export type ToolPart = Extract<XirynMessage["parts"][number], { type: `tool-${string}` }>

type Meta = {
  icon: LucideIcon
  label: string
  summary?: (input: Record<string, unknown>) => string
}

const str = (value: unknown) => (typeof value === "string" ? value : "")
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []

const META: Record<string, Meta> = {
  shell: { icon: SquareTerminalIcon, label: "shell", summary: (i) => str(i.command) },
  fs_read: { icon: FileTextIcon, label: "read", summary: (i) => str(i.path) },
  fs_write: { icon: FilePenIcon, label: "write", summary: (i) => str(i.path) },
  fs_list: { icon: FolderTreeIcon, label: "ls", summary: (i) => str(i.path) || "." },
  screen_capture: { icon: CameraIcon, label: "look", summary: () => "screen" },
  screen_share: { icon: MonitorUpIcon, label: "share", summary: () => "screen" },
  pointer_click: {
    icon: MousePointerClickIcon,
    label: "click",
    summary: (i) => `${i.double ? "double " : ""}${i.button ?? "left"} @ ${i.x},${i.y}`,
  },
  pointer_move: {
    icon: MousePointer2Icon,
    label: "move",
    summary: (i) => `${i.x},${i.y}`,
  },
  pointer_drag: {
    icon: MoveIcon,
    label: "drag",
    summary: (i) => `${i.fromX},${i.fromY} → ${i.toX},${i.toY}`,
  },
  pointer_scroll: {
    icon: ScrollIcon,
    label: "scroll",
    summary: (i) => `${i.direction ?? ""} ×${i.amount ?? 3} @ ${i.x},${i.y}`,
  },
  key_type: {
    icon: KeyboardIcon,
    label: "type",
    summary: (i) => JSON.stringify(str(i.text)).slice(0, 80),
  },
  key_press: {
    icon: KeyboardIcon,
    label: "key",
    summary: (i) =>
      [...((i.modifiers as string[] | undefined) ?? []), str(i.key)]
        .filter(Boolean)
        .join("+"),
  },
  web_search: { icon: SearchIcon, label: "search", summary: (i) => str(i.query) },
  web_fetch: {
    icon: GlobeIcon,
    label: "fetch",
    summary: (i) => str(i.url).replace(/^https?:\/\/(www\.)?/, ""),
  },
  memory_write: { icon: BrainIcon, label: "remember", summary: (i) => str(i.note) },
  memory_forget: { icon: EraserIcon, label: "forget", summary: (i) => str(i.id) },
  memory_search: { icon: BrainIcon, label: "recall", summary: (i) => str(i.query) },
  history_search: {
    icon: SearchIcon,
    label: "search history",
    summary: (i) => str(i.query),
  },
  history_read: {
    icon: FileTextIcon,
    label: "read history",
    summary: (i) => str(i.aroundMessageId) || str(i.threadId) || "recent turns",
  },
  routine_create: {
    icon: AlarmClockIcon,
    label: "schedule",
    summary: (i) => str(i.name),
  },
  routine_list: {
    icon: AlarmClockIcon,
    label: "routines",
    summary: () => "list scheduled",
  },
  routine_delete: {
    icon: AlarmClockIcon,
    label: "unschedule",
    summary: (i) => str(i.id),
  },
  issue_create: { icon: SquareCheckIcon, label: "task", summary: (i) => str(i.title) },
  issue_list: { icon: ListTodoIcon, label: "tasks", summary: () => "list issues" },
  issue_update: {
    icon: SquareCheckIcon,
    label: "update task",
    summary: (i) => str(i.identifier) || str(i.id),
  },
  run_agy: {
    icon: SquareTerminalIcon,
    label: "agy",
    summary: (i) => str(i.task).split(/\r?\n/)[0] || "Antigravity task",
  },
  request_takeover: { icon: HandIcon, label: "hand over", summary: (i) => str(i.reason) },
  vault_list: { icon: LockIcon, label: "vault", summary: () => "list saved items" },
  vault_fill: {
    icon: KeyRoundIcon,
    label: "fill",
    summary: (i) => `${str(i.field).replace(/_/g, " ")} from the vault`,
  },
  request_payment_approval: {
    icon: CreditCardIcon,
    label: "pay?",
    summary: (i) => `${str(i.amount)} to ${str(i.merchant)}`,
  },
  request_secret: { icon: KeyRoundIcon, label: "ask", summary: (i) => str(i.reason) },
  message_bot: { icon: MessageSquareIcon, label: "message", summary: (i) => str(i.to) },
}

export function toolName(part: ToolPart) {
  return part.type.slice("tool-".length)
}

function ToolCode({
  code,
  language = "text",
  className,
}: {
  code: string
  language?: CodeBlockLanguage
  className?: string
}) {
  return (
    <CodeBlock
      code={code}
      language={language}
      className={cn(
        "max-h-80 overflow-auto rounded-md border bg-background/70 text-[11.5px] leading-relaxed text-foreground/90 [&_code]:text-[11.5px] [&_pre]:m-0 [&_pre]:bg-transparent! [&_pre]:px-3 [&_pre]:py-2 [&_pre]:break-words [&_pre]:whitespace-pre-wrap",
        className
      )}
    />
  )
}

function Screenshot({
  image,
  mediaType,
  alt,
}: {
  image: string
  mediaType: string
  alt: string
}) {
  const src = `data:${mediaType};base64,${image}`
  const { open, viewer } = useImageViewer([{ src, alt }])
  return (
    <>
      <button
        type="button"
        aria-label={`Open ${alt}`}
        onClick={(event) => open(0, event.currentTarget)}
        className="block w-full max-w-xl cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="w-full rounded-md border bg-black" />
      </button>
      {viewer}
    </>
  )
}

function Details({ part }: { part: ToolPart }) {
  const name = toolName(part)
  const input = (part.input ?? {}) as Record<string, unknown>
  const output =
    part.state === "output-available" ? (part.output as Record<string, unknown>) : null

  if (part.state === "output-error") {
    return (
      <div className="flex flex-col gap-2">
        {Object.keys(input).length > 0 && <ToolInput input={input} />}
        <ToolOutput output={undefined} errorText={part.errorText} />
        <CopyErrorButton
          className="self-start"
          getText={() => `Tool ${name} failed\n${part.errorText ?? ""}`}
        />
      </div>
    )
  }

  switch (name) {
    case "shell":
      return (
        <div className="flex flex-col gap-2">
          <div className="flex items-start rounded-md border bg-background/70">
            <span className="py-2 pl-3 font-mono text-[11.5px] leading-relaxed text-rigel select-none">
              $
            </span>
            <ToolCode
              code={str(input.command)}
              language="bash"
              className="min-w-0 flex-1 rounded-none border-0 bg-transparent [&_pre]:pl-1.5"
            />
          </div>
          {output && (
            <div
              className={cn(
                "overflow-hidden rounded-md border bg-background/70",
                output.exitCode === 0 ? undefined : "border-destructive/30"
              )}
            >
              {str(output.output) ? (
                <ToolCode
                  code={str(output.output)}
                  className="rounded-none border-0 bg-transparent [&_pre]:pb-1"
                />
              ) : (
                <div className="px-3 pt-2 pb-1 font-mono text-[11.5px] leading-relaxed text-muted-foreground">
                  (no output)
                </div>
              )}
              <div
                className={cn(
                  "px-3 pb-2 font-mono text-[11.5px] leading-relaxed",
                  output.exitCode === 0 ? "text-ok" : "text-destructive"
                )}
              >
                exit {String(output.exitCode)}
              </div>
            </div>
          )}
        </div>
      )
    case "fs_read":
      return output ? <ToolCode code={str(output.content)} /> : null
    case "fs_write":
      return <ToolCode code={str(input.content)} />
    case "fs_list":
      return output ? (
        <CodeBlockContainer
          language="text"
          className="max-h-80 overflow-auto rounded-md border bg-background/70 px-3 py-2 font-mono text-[11.5px] leading-relaxed text-foreground/90"
        >
          {(output.entries as { name: string; dir: boolean; size: number }[]).map(
            (entry) => (
              <div key={entry.name} className="flex gap-3">
                <span className={entry.dir ? "text-rigel" : undefined}>
                  {entry.name}
                  {entry.dir ? "/" : ""}
                </span>
                {!entry.dir && (
                  <span className="text-muted-foreground">{entry.size}b</span>
                )}
              </div>
            )
          )}
        </CodeBlockContainer>
      ) : null
    case "screen_capture":
    case "screen_share":
      return output?.image ? (
        <Screenshot
          image={str(output.image)}
          mediaType={str(output.mediaType) || "image/jpeg"}
          alt="Workstation screen"
        />
      ) : (
        <p className="text-[12px] text-muted-foreground">Screenshot not kept.</p>
      )
    case "pointer_click":
    case "pointer_move":
    case "pointer_drag":
    case "pointer_scroll":
    case "key_type":
    case "key_press":
      return (
        <div className="flex flex-col gap-2">
          {name === "key_type" && <ToolCode code={str(input.text)} />}
          {output?.image ? (
            <Screenshot
              image={str(output.image)}
              mediaType={str(output.mediaType) || "image/jpeg"}
              alt="The screen just after this action"
            />
          ) : (
            <p className="text-[12px] text-muted-foreground">
              Screenshot after this step not kept.
            </p>
          )}
        </div>
      )
    case "web_search":
      return output ? (
        <ol className="flex flex-col gap-2">
          {(output.results as { title: string; url: string; snippet: string }[]).map(
            (result) => (
              <li key={result.url} className="flex flex-col gap-0.5">
                <a
                  href={result.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[13px] font-medium text-rigel hover:underline"
                >
                  {result.title}
                </a>
                <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                  {result.url}
                </span>
                {result.snippet && (
                  <span className="line-clamp-2 text-[12px] text-muted-foreground">
                    {result.snippet}
                  </span>
                )}
              </li>
            )
          )}
        </ol>
      ) : null
    case "web_fetch":
      return output ? (
        <div className="flex flex-col gap-2">
          <a
            href={str(output.url)}
            target="_blank"
            rel="noreferrer"
            className="text-[13px] font-medium text-rigel hover:underline"
          >
            {str(output.title) || str(output.url)}
          </a>
          <ToolCode code={str(output.markdown).slice(0, 4000)} language="markdown" />
        </div>
      ) : null
    case "memory_write":
      return <p className="text-[13px]">{str(input.note)}</p>
    case "routine_create":
      return (
        <div className="flex flex-col gap-1.5 text-[13px]">
          {output && (
            <span className="font-mono text-[11px] text-rigel">
              {str(output.when)}
              {output.nextRun ? ` · next ${str(output.nextRun)}` : ""}
            </span>
          )}
          <p>{str(input.task)}</p>
          {output && (
            <a
              href="/routines"
              className="w-fit font-mono text-[11px] text-muted-foreground hover:text-foreground"
            >
              manage in routines →
            </a>
          )}
        </div>
      )
    case "issue_create":
    case "issue_update": {
      const issue = output ?? input
      const meta = [str(issue.status), str(issue.priority), ...strings(issue.labels)]
        .filter(Boolean)
        .join(" · ")
      return (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <span className="flex items-baseline gap-2">
            {str(output?.identifier) && (
              <span className="font-mono text-[11px] text-muted-foreground">
                {str(output?.identifier)}
              </span>
            )}
            <span>{str(issue.title) || str(input.identifier) || str(input.id)}</span>
          </span>
          {meta && (
            <span className="font-mono text-[11px] text-muted-foreground">{meta}</span>
          )}
          {str(input.description) && (
            <p className="text-muted-foreground">{str(input.description)}</p>
          )}
          {output && name === "issue_create" && (
            <button
              type="button"
              onClick={() => openIssuesTab()}
              className="w-fit font-mono text-[11px] text-muted-foreground hover:text-foreground"
            >
              Open Issues →
            </button>
          )}
        </div>
      )
    }
    case "issue_list": {
      const list = Array.isArray(output?.issues)
        ? (output.issues as Record<string, unknown>[])
        : null
      if (!list) return null
      return list.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No issues.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-[13px]">
          {list.map((issue, index) => (
            <li key={str(issue.id) || index} className="flex items-baseline gap-2">
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {str(issue.identifier)}
              </span>
              <span className="min-w-0 truncate">{str(issue.title)}</span>
              <span className="ml-auto shrink-0 font-mono text-[11px] text-faint">
                {str(issue.status)}
              </span>
            </li>
          ))}
        </ul>
      )
    }
    case "run_agy": {
      const meta = [
        str(output?.status),
        str(output?.issueIdentifier),
        str(output?.model) || str(input.model),
        str(output?.cwd) || str(input.cwd),
      ]
        .filter(Boolean)
        .join(" · ")
      return (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <p>{str(input.task)}</p>
          {meta && (
            <span className="font-mono text-[11px] text-muted-foreground">{meta}</span>
          )}
        </div>
      )
    }
    case "message_bot": {
      const to = str(output?.name) || str(input.to)
      return (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <span className="font-mono text-[11px] text-muted-foreground">
            {output ? `${str(output.fromName)} asked ${to}` : `asking ${to}`}
          </span>
          <p>{str(input.message)}</p>
          {output ? (
            <ToolCode code={str(output.reply)} />
          ) : (
            <span className="shimmer-text font-mono text-[11px] text-muted-foreground">
              waiting for {to}…
            </span>
          )}
        </div>
      )
    }
    default:
      return (
        <div className="flex flex-col gap-2">
          <ToolInput input={input} />
          {output && <ToolOutput output={output} errorText={undefined} />}
        </div>
      )
  }
}

function duration(part: ToolPart) {
  if (part.state !== "output-available") return null
  const ms = (part.output as { durationMs?: number } | undefined)?.durationMs
  if (typeof ms !== "number") return null
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`
}

// The agent paused and handed its desktop to the person
function TakeoverRequest({ part }: { part: ToolPart }) {
  const { available, active, start } = useTakeover()
  const reason = String((part.input as { reason?: string } | undefined)?.reason ?? "")
  return (
    <div className="my-1 flex flex-col gap-2.5 rounded-lg border border-betelgeuse/30 bg-betelgeuse-soft p-3.5">
      <span className="flex items-center gap-1.5 font-mono text-[11px] text-betelgeuse">
        <HandIcon className="size-3.5" />
        needs you at the screen
      </span>
      <p className="text-[13.5px] leading-relaxed">{reason}</p>
      {available ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={start} disabled={active}>
            <HandIcon data-icon="inline-start" />
            {active ? "You have control" : "Take over"}
          </Button>
          <span className="text-[12px] text-muted-foreground">
            Do your part, then hand it back — it carries on from there.
          </span>
        </div>
      ) : (
        <p className="text-[12px] text-muted-foreground">
          Take over from this agent&apos;s own thread (Screen tab), then reply here when
          you&apos;re done.
        </p>
      )}
    </div>
  )
}

export function ToolCall({
  part,
  live = true,
  awaiting = false,
}: {
  part: ToolPart
  live?: boolean
  // The latest thing in the thread: a request in it can still be answered
  awaiting?: boolean
}) {
  const name = toolName(part)
  const meta = META[name] ?? { icon: SquareTerminalIcon, label: name }
  const Icon = meta.icon
  const pending = part.state === "input-streaming" || part.state === "input-available"
  // A call still pending after its turn ended was cut off by a stop or a failure
  const running = pending && live
  const interrupted = pending && !live
  const failed = part.state === "output-error"
  const summary = meta.summary?.((part.input ?? {}) as Record<string, unknown>) ?? ""
  const time = duration(part)

  if (toolName(part) === "request_takeover" && part.state === "output-available") {
    return <TakeoverRequest part={part} />
  }
  if (name === "request_payment_approval" && part.state === "output-available") {
    const output = part.output as { approvalId: string }
    return <PaymentApprovalCard approvalId={output.approvalId} awaiting={awaiting} />
  }
  if (name === "request_secret" && part.state === "output-available") {
    const output = part.output as {
      kind: "login" | "card" | "upi" | "identity" | "code"
      reason: string
      site: string | null
    }
    return (
      <SecretRequestCard
        kind={output.kind}
        reason={output.reason}
        site={output.site}
        awaiting={awaiting}
      />
    )
  }

  // A shared screen is meant to be seen, so it is shown open
  if (name === "screen_share" && part.state === "output-available") {
    const output = part.output as { image: string | null; mediaType: string }
    return (
      <figure className="flex flex-col gap-1.5">
        {output.image && (
          <Screenshot
            image={output.image}
            mediaType={output.mediaType}
            alt="Shared screen"
          />
        )}
        <figcaption className="font-mono text-[10.5px] text-muted-foreground">
          shared screen
        </figcaption>
      </figure>
    )
  }

  return (
    <Tool className="group/tool mb-0 border-0 bg-transparent">
      <ToolHeader
        type={part.type}
        state={part.state}
        className={cn(
          "flex w-full min-w-0 items-center justify-start gap-2 rounded-md border border-transparent px-2 py-1 text-left font-mono text-[12px] transition-colors hover:border-border hover:bg-accent/40",
          "data-panel-open:border-border data-panel-open:bg-accent/30"
        )}
      >
        <span className="grid size-4 shrink-0 place-items-center">
          {running ? (
            <Loader size={12} className="size-3 text-rigel" />
          ) : interrupted ? (
            <CircleSlashIcon className="size-3.5 text-faint" />
          ) : failed ? (
            <XIcon className="size-3.5 text-destructive" />
          ) : (
            <CheckIcon className="size-3.5 text-ok" />
          )}
        </span>
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className={cn("shrink-0", running && "shimmer-text")}>{meta.label}</span>
        <span className="min-w-0 truncate text-muted-foreground">{summary}</span>
        <span className="ml-auto flex shrink-0 items-center gap-2 pl-2 text-faint">
          {interrupted ? "interrupted" : time}
          <ChevronRightIcon className="size-3.5 transition-transform group-data-open/tool:rotate-90" />
        </span>
      </ToolHeader>
      <ToolContent className="space-y-0 p-0 pt-1.5 pb-1 pl-8">
        <Details part={part} />
      </ToolContent>
    </Tool>
  )
}
