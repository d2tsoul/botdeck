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
  const { hue, stars, edges } = glyphSpec(seed)
  return (
    <svg
      x={x}
      y={y}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="32" height="32" fill={`oklch(0.25 0.06 ${hue})`} />
      <rect width="32" height="18" fill={`oklch(0.32 0.07 ${hue} / 0.55)`} />
      <g
        stroke={`oklch(0.88 0.08 ${hue} / 0.5)`}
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
              fill={`oklch(0.9 0.1 ${hue} / 0.22)`}
            />
            <circle cx={star.x} cy={star.y} r={star.r} fill={`oklch(0.98 0.03 ${hue})`} />
          </g>
        ) : (
          <circle
            key={i}
            cx={star.x}
            cy={star.y}
            r={star.r}
            fill={`oklch(0.93 0.05 ${hue})`}
          />
        )
      )}
    </svg>
  )
}

const PET_SEED = /^pet:([a-z0-9-]+)$/

const glyphFrame =
  "size-7 shrink-0 overflow-hidden rounded-[22%] ring-1 ring-black/10 ring-inset dark:ring-white/10"

// An agent's face: a small generated constellation, or a pet's portrait for
// "pet:<id>" seeds
export function Glyph({
  seed,
  className,
  title,
}: {
  seed: string
  className?: string
  title?: string
}) {
  const pet = PET_SEED.exec(seed)?.[1]
  if (pet) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- tiny static portrait
      <img
        data-slot="glyph"
        src={`/pets/${pet}/avatar.png`}
        alt=""
        title={title}
        aria-hidden={title ? undefined : true}
        draggable={false}
        className={cn(glyphFrame, "bg-muted object-cover", className)}
      />
    )
  }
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

// What a Ghost avatar shows: the uploaded picture, a pet's portrait for
// "pet:<id>" glyphs, else a quiet grey tile with the bot's first letter
export function botAvatarSource({
  name,
  glyph,
  avatarUrl,
}: {
  name: string
  glyph?: string | null
  avatarUrl?: string | null
}): BotAvatarSource {
  if (avatarUrl?.trim()) return { kind: "image", src: avatarUrl.trim() }
  const pet = glyph ? PET_SEED.exec(glyph)?.[1] : undefined
  if (pet) return { kind: "image", src: `/pets/${pet}/avatar.png` }
  const letter = Array.from(name.trim())[0]?.toUpperCase() ?? "?"
  return { kind: "letter", letter }
}

// Ghost avatar tile (radius-sm, #222226, ink-2 letter); 32px by default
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
      // eslint-disable-next-line @next/next/no-img-element -- local avatar or pet portrait
      <img
        data-slot="bot-avatar"
        src={source.src}
        alt=""
        aria-hidden
        draggable={false}
        className={cn("gh-avatar", className)}
      />
    )
  }
  return (
    <span data-slot="bot-avatar" aria-hidden className={cn("gh-avatar", className)}>
      {source.letter}
    </span>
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
