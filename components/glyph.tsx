import type * as React from "react"

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { glyphSpec } from "@/lib/glyph"
import { cn } from "@/lib/utils"

function Sky({
  seed,
  x = 0,
  y = 0,
  size = 32,
}: {
  seed: string
  x?: number
  y?: number
  size?: number
}) {
  // Monochrome: Ghost avatars are neutral greys, never coloured
  const { stars, edges } = glyphSpec(seed)
  return (
    <svg
      x={x}
      y={y}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="32" height="32" fill="var(--muted)" />
      <rect width="32" height="18" fill="var(--accent)" fillOpacity="0.55" />
      <g
        stroke="var(--muted-foreground)"
        strokeOpacity="0.5"
        strokeWidth="0.85"
        strokeLinecap="round"
      >
        {edges.map(([a, b], i) => (
          <line key={i} x1={stars[a].x} y1={stars[a].y} x2={stars[b].x} y2={stars[b].y} />
        ))}
      </g>
      {stars.map((star, i) =>
        star.r >= 2 ? (
          <g key={i}>
            <circle
              cx={star.x}
              cy={star.y}
              r={4.2}
              fill="var(--foreground)"
              fillOpacity="0.22"
            />
            <circle cx={star.x} cy={star.y} r={star.r} fill="var(--foreground)" />
          </g>
        ) : (
          <circle
            key={i}
            cx={star.x}
            cy={star.y}
            r={star.r}
            fill="var(--muted-foreground)"
          />
        )
      )}
    </svg>
  )
}

const glyphFrame =
  "size-7 shrink-0 overflow-hidden rounded-[22%] ring-1 ring-black/10 ring-inset dark:ring-white/10"

// An agent's face: a small generated constellation
export function Glyph({
  seed,
  className,
  title,
}: {
  seed: string
  className?: string
  title?: string
}) {
  return (
    <svg
      data-slot="glyph"
      viewBox="0 0 32 32"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      className={cn(glyphFrame, className)}
    >
      {title && <title>{title}</title>}
      <Sky seed={seed} />
    </svg>
  )
}

export type BotAvatarSource =
  { kind: "image"; src: string } | { kind: "letter"; letter: string }

// What a Ghost avatar shows: the uploaded picture, else a quiet grey tile
// with the bot's first letter
export function botAvatarSource({
  name,
  avatarUrl,
}: {
  name: string
  glyph?: string | null
  avatarUrl?: string | null
}): BotAvatarSource {
  if (avatarUrl?.trim()) return { kind: "image", src: avatarUrl.trim() }
  const letter = Array.from(name.trim())[0]?.toUpperCase() ?? "?"
  return { kind: "letter", letter }
}

const AVATAR_TILE_CLASS =
  "flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted font-medium text-muted-foreground object-cover"

export function BotAvatar({
  name,
  glyph,
  avatarUrl,
  className,
}: {
  name: string
  glyph?: string | null
  avatarUrl?: string | null
  className?: string
}) {
  const source = botAvatarSource({ name, glyph, avatarUrl })
  if (source.kind === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- local uploaded avatar
      <img
        data-slot="bot-avatar"
        src={source.src}
        alt=""
        aria-hidden
        draggable={false}
        className={cn(AVATAR_TILE_CLASS, className)}
      />
    )
  }
  return (
    <span data-slot="bot-avatar" aria-hidden className={cn(AVATAR_TILE_CLASS, className)}>
      {source.letter}
    </span>
  )
}

// Shadcn Avatar version of the bot avatar tile for UI chrome outside chat.
// Shows the uploaded picture and falls back to the bot's letter (or custom icon)
// if there is no picture or the URL fails to load.
export function BotProfileAvatar({
  name,
  glyph,
  avatarUrl,
  fallback,
  className,
}: {
  name: string
  glyph?: string | null
  avatarUrl?: string | null
  fallback?: React.ReactNode
  className?: string
}) {
  const source = botAvatarSource({ name, glyph, avatarUrl })
  const letterSource =
    source.kind === "letter" ? source : botAvatarSource({ name, glyph })
  const fallbackContent =
    fallback ?? (letterSource.kind === "letter" ? letterSource.letter : "?")

  return (
    <Avatar
      data-slot="bot-profile-avatar"
      aria-hidden
      className={cn(AVATAR_TILE_CLASS, "after:hidden", className)}
    >
      {source.kind === "image" && (
        <AvatarImage
          src={source.src}
          alt=""
          draggable={false}
          className="rounded-[inherit] object-cover"
        />
      )}
      <AvatarFallback className="rounded-[inherit] bg-transparent font-[inherit] text-[inherit]">
        {fallbackContent}
      </AvatarFallback>
    </Avatar>
  )
}

// A squad: its members' skies tiled into one square
export function SquadGlyph({
  seeds,
  className,
}: {
  seeds: string[]
  className?: string
}) {
  const visible = seeds.slice(0, 4)
  const tiles =
    visible.length <= 1
      ? [{ x: 0, y: 0, w: 32, h: 32 }]
      : visible.length === 2
        ? [
            { x: 0, y: 0, w: 15.5, h: 32 },
            { x: 16.5, y: 0, w: 15.5, h: 32 },
          ]
        : visible.length === 3
          ? [
              { x: 0, y: 0, w: 15.5, h: 32 },
              { x: 16.5, y: 0, w: 15.5, h: 15.5 },
              { x: 16.5, y: 16.5, w: 15.5, h: 15.5 },
            ]
          : [
              { x: 0, y: 0, w: 15.5, h: 15.5 },
              { x: 16.5, y: 0, w: 15.5, h: 15.5 },
              { x: 0, y: 16.5, w: 15.5, h: 15.5 },
              { x: 16.5, y: 16.5, w: 15.5, h: 15.5 },
            ]

  return (
    <svg
      data-slot="squad-glyph"
      viewBox="0 0 32 32"
      aria-hidden
      className={cn("size-7 shrink-0 overflow-hidden rounded-[22%] bg-border", className)}
    >
      {visible.map((seed, i) => (
        <svg
          key={i}
          x={tiles[i].x}
          y={tiles[i].y}
          width={tiles[i].w}
          height={tiles[i].h}
          viewBox="0 0 32 32"
          preserveAspectRatio="xMidYMid slice"
        >
          <Sky seed={seed} />
        </svg>
      ))}
    </svg>
  )
}
