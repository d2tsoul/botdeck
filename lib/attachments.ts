// Pictures the owner pastes or drops into the composer. Pure helpers shared by
// the composer, POST /api/attachments and the turn route, so the rules live in
// one place and are testable without a DOM.

export const PICTURE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
} as const

export type PictureType = keyof typeof PICTURE_TYPES
export type PictureExtension = (typeof PICTURE_TYPES)[PictureType]

export const MAX_PICTURES = 5
export const MAX_PICTURE_BYTES = 10 * 1024 * 1024

export const PICTURE_NOTES = {
  type: "Only PNG, JPG, WebP and GIF pictures can be added.",
  size: "Pictures can be up to 10 MB.",
  count: `A message can hold up to ${MAX_PICTURES} pictures.`,
} as const

// A picture URL the server saved: /api/media/uploads/<nanoid>.<ext>
export const UPLOADED_PICTURE_URL =
  /^\/api\/media\/uploads\/[A-Za-z0-9_-]+\.(png|jpg|webp|gif)$/

type FileLike = { type: string; size: number }

export const isPictureType = (type: string): type is PictureType =>
  Object.hasOwn(PICTURE_TYPES, type)

// Which incoming files fit next to the pictures already on the message, and a
// short note about the first rule a refused file broke
export function acceptComposerImages<T extends FileLike>(
  existing: readonly unknown[],
  incoming: readonly T[]
): { accepted: T[]; note: string | null } {
  const accepted: T[] = []
  let note: string | null = null
  for (const file of incoming) {
    const problem = !isPictureType(file.type)
      ? PICTURE_NOTES.type
      : file.size > MAX_PICTURE_BYTES
        ? PICTURE_NOTES.size
        : existing.length + accepted.length >= MAX_PICTURES
          ? PICTURE_NOTES.count
          : null
    if (problem) note ??= problem
    else accepted.push(file)
  }
  return { accepted, note }
}

// The image files on a clipboard or drop; empty for plain text, so a text
// paste is left to the browser
export function clipboardImageFiles<T extends FileLike>(
  data: {
    files?: ArrayLike<T> | null
  } | null
): T[] {
  return Array.from(data?.files ?? []).filter((file) => file.type.startsWith("image/"))
}

// The type from the bytes (magic numbers), never from the name
export function sniffPictureType(
  bytes: Uint8Array
): { mediaType: PictureType; ext: PictureExtension } | null {
  const starts = (sig: number[], at = 0) =>
    bytes.length >= at + sig.length && sig.every((byte, i) => bytes[at + i] === byte)
  const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0))
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mediaType: "image/png", ext: "png" }
  if (starts([0xff, 0xd8, 0xff])) return { mediaType: "image/jpeg", ext: "jpg" }
  if (starts(ascii("RIFF")) && starts(ascii("WEBP"), 8))
    return { mediaType: "image/webp", ext: "webp" }
  if (starts(ascii("GIF8"))) return { mediaType: "image/gif", ext: "gif" }
  return null
}

// A user `file` part the turn route accepts
export function isUploadedPicturePart(part: Record<string, unknown>) {
  return (
    typeof part.url === "string" &&
    UPLOADED_PICTURE_URL.test(part.url) &&
    typeof part.mediaType === "string" &&
    part.mediaType.startsWith("image/")
  )
}

// The file name under data/uploads/ for an uploaded picture URL, else null
export function uploadedPictureName(url: string): string | null {
  return UPLOADED_PICTURE_URL.test(url) ? url.slice("/api/media/uploads/".length) : null
}
