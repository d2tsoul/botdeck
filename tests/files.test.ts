import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { GET } from "@/app/api/files/route"
import {
  FileAccessError,
  MAX_FILE_BYTES,
  detectLanguage,
  listWorkspaceFiles,
  readWorkspaceFile,
} from "@/lib/files"

function writeFile(baseDir: string, relPath: string, content: string | Buffer) {
  const fullPath = path.join(baseDir, relPath)
  fs.mkdirSync(path.dirname(fullPath), { recursive: true })
  fs.writeFileSync(fullPath, content)
  return fullPath
}

describe("lib/files", () => {
  let rootDir: string
  let outsideDir: string

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "botdeck-files-root-"))
    outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "botdeck-files-outside-"))
  })

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true })
    fs.rmSync(outsideDir, { recursive: true, force: true })
  })

  describe("listWorkspaceFiles", () => {
    it("returns a sorted tree with directories first and files alphabetical", () => {
      writeFile(rootDir, "z-file.ts", "export const z = 1\n")
      writeFile(rootDir, "a-file.md", "# Title\n")
      writeFile(rootDir, "zeta/child.ts", "export {}\n")
      writeFile(rootDir, "alpha/nested/deep.json", "{}\n")
      writeFile(rootDir, "alpha/first.ts", "const a = 1\n")

      const tree = listWorkspaceFiles(rootDir)

      expect(tree.map((e) => `${e.kind}:${e.name}`)).toEqual([
        "dir:alpha",
        "dir:zeta",
        "file:a-file.md",
        "file:z-file.ts",
      ])

      const alpha = tree[0]
      expect(alpha.path).toBe("alpha")
      expect(alpha.children?.map((e) => `${e.kind}:${e.name}`)).toEqual([
        "dir:nested",
        "file:first.ts",
      ])
      expect(alpha.children?.[0].children).toEqual([
        {
          name: "deep.json",
          path: "alpha/nested/deep.json",
          kind: "file",
          size: 3,
        },
      ])

      const aFile = tree[2]
      expect(aFile).toEqual({
        name: "a-file.md",
        path: "a-file.md",
        kind: "file",
        size: 8,
      })
    })

    it("excludes internal, build, data, and secret paths", () => {
      writeFile(rootDir, "src/app.ts", "export const ok = true\n")
      writeFile(rootDir, ".git/config", "[core]\n")
      writeFile(rootDir, "node_modules/pkg/index.js", "module.exports = {}\n")
      writeFile(rootDir, ".next/cache/build.json", "{}\n")
      writeFile(rootDir, ".ghost/state.json", "{}\n")
      writeFile(rootDir, ".worktrees/branch/file.ts", "export {}\n")
      writeFile(rootDir, "data/xiryn.db", "sqlite")
      writeFile(rootDir, ".env", "SECRET=1\n")
      writeFile(rootDir, ".env.local", "SECRET=2\n")
      writeFile(rootDir, "certs/server.pem", "PEM")
      writeFile(rootDir, "certs/private.key", "KEY")
      writeFile(rootDir, "certs/readme.txt", "ok\n")

      const tree = listWorkspaceFiles(rootDir)
      const topNames = tree.map((entry) => entry.name)

      expect(topNames).toEqual(["certs", "src"])
      expect(tree[0].children?.map((c) => c.name)).toEqual(["readme.txt"])
    })

    it("respects maxDepth", () => {
      writeFile(rootDir, "a/b/c/file.ts", "export {}\n")

      const depth0 = listWorkspaceFiles(rootDir, 0)
      expect(depth0).toEqual([{ name: "a", path: "a", kind: "dir", children: [] }])

      const depth1 = listWorkspaceFiles(rootDir, 1)
      expect(depth1[0].children).toEqual([
        { name: "b", path: "a/b", kind: "dir", children: [] },
      ])
    })

    it("skips symlinks escaping rootDir or pointing to secret files", () => {
      const outsideFile = writeFile(outsideDir, "secret.txt", "outside")
      const envFile = writeFile(rootDir, ".env", "API_KEY=secret")
      writeFile(rootDir, "safe.txt", "hello")

      fs.symlinkSync(outsideFile, path.join(rootDir, "escape-link.txt"))
      fs.symlinkSync(envFile, path.join(rootDir, "env-link.txt"))

      const tree = listWorkspaceFiles(rootDir)
      expect(tree.map((e) => e.name)).toEqual(["safe.txt"])
    })
  })

  describe("readWorkspaceFile", () => {
    it("reads text files with metadata and line count", () => {
      writeFile(rootDir, "src/index.ts", "const a = 1\nconst b = 2\n")

      const result = readWorkspaceFile("src/index.ts", rootDir)

      expect(result).toEqual({
        path: "src/index.ts",
        language: "typescript",
        size: 24,
        lineCount: 2,
        truncated: false,
        binary: false,
        content: "const a = 1\nconst b = 2\n",
      })
    })

    it("detects languages from extensions and filenames", () => {
      expect(detectLanguage("components/panel.tsx")).toBe("tsx")
      expect(detectLanguage("package.json")).toBe("json")
      expect(detectLanguage("README.md")).toBe("markdown")
      expect(detectLanguage("app/globals.css")).toBe("css")
      expect(detectLanguage("scripts/run.py")).toBe("python")
      expect(detectLanguage("Dockerfile")).toBe("dockerfile")
      expect(detectLanguage("Makefile")).toBe("makefile")
      expect(detectLanguage("notes.unknownext")).toBe("text")
    })

    it("rejects empty paths, absolute paths, and parent directory traversal", () => {
      expect(() => readWorkspaceFile("", rootDir)).toThrow(FileAccessError)
      try {
        readWorkspaceFile("   ", rootDir)
      } catch (err) {
        expect(err).toBeInstanceOf(FileAccessError)
        expect((err as FileAccessError).status).toBe(400)
      }

      for (const forbidden of [
        "/etc/passwd",
        "C:\\Windows\\win.ini",
        "../outside.txt",
        "src/../../outside.txt",
      ]) {
        try {
          readWorkspaceFile(forbidden, rootDir)
          expect.unreachable(`Expected ${forbidden} to throw`)
        } catch (err) {
          expect(err).toBeInstanceOf(FileAccessError)
          expect((err as FileAccessError).status).toBe(403)
        }
      }
    })

    it("rejects blocked secret and internal paths", () => {
      writeFile(rootDir, ".env", "SECRET=1")
      writeFile(rootDir, ".env.production", "SECRET=2")
      writeFile(rootDir, "tls/cert.pem", "PEM")
      writeFile(rootDir, "tls/server.key", "KEY")
      writeFile(rootDir, ".ghost/state.json", "{}")
      writeFile(rootDir, ".git/config", "[core]")

      for (const blocked of [
        ".env",
        ".env.production",
        "tls/cert.pem",
        "tls/server.key",
        ".ghost/state.json",
        ".git/config",
      ]) {
        try {
          readWorkspaceFile(blocked, rootDir)
          expect.unreachable(`Expected ${blocked} to be forbidden`)
        } catch (err) {
          expect(err).toBeInstanceOf(FileAccessError)
          expect((err as FileAccessError).status).toBe(403)
        }
      }
    })

    it("rejects symlinks escaping rootDir or targeting blocked secret files", () => {
      const outsideFile = writeFile(outsideDir, "outside.txt", "top secret")
      const envFile = writeFile(rootDir, ".env", "TOKEN=123")
      fs.symlinkSync(outsideFile, path.join(rootDir, "escape.txt"))
      fs.symlinkSync(envFile, path.join(rootDir, "sneaky.txt"))

      for (const link of ["escape.txt", "sneaky.txt"]) {
        try {
          readWorkspaceFile(link, rootDir)
          expect.unreachable(`Expected symlink ${link} to be forbidden`)
        } catch (err) {
          expect(err).toBeInstanceOf(FileAccessError)
          expect((err as FileAccessError).status).toBe(403)
        }
      }
    })

    it("throws 404 for missing files and 400 for directories", () => {
      writeFile(rootDir, "dir/file.txt", "hi")

      try {
        readWorkspaceFile("missing.txt", rootDir)
        expect.unreachable("Expected missing file to throw")
      } catch (err) {
        expect(err).toBeInstanceOf(FileAccessError)
        expect((err as FileAccessError).status).toBe(404)
      }

      try {
        readWorkspaceFile("dir", rootDir)
        expect.unreachable("Expected directory to throw")
      } catch (err) {
        expect(err).toBeInstanceOf(FileAccessError)
        expect((err as FileAccessError).status).toBe(400)
      }
    })

    it("detects binary files and returns empty content", () => {
      const binaryBuf = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
      ])
      writeFile(rootDir, "image.png", binaryBuf)

      const result = readWorkspaceFile("image.png", rootDir)

      expect(result).toEqual({
        path: "image.png",
        language: "text",
        size: binaryBuf.length,
        lineCount: 0,
        truncated: false,
        binary: true,
        content: "",
      })
    })

    it("caps text reads at 256 KiB and marks truncated", () => {
      const largeContent = "a".repeat(MAX_FILE_BYTES + 1024)
      writeFile(rootDir, "large.txt", largeContent)

      const result = readWorkspaceFile("large.txt", rootDir)

      expect(result.binary).toBe(false)
      expect(result.truncated).toBe(true)
      expect(result.size).toBe(MAX_FILE_BYTES + 1024)
      expect(Buffer.byteLength(result.content, "utf8")).toBe(MAX_FILE_BYTES)
      expect(result.lineCount).toBe(1)
    })
  })
})

describe("GET /api/files", () => {
  it("returns workspace tree when path query param is omitted", async () => {
    const response = await GET(new Request("http://127.0.0.1:6796/api/files"))
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      root: string
      entries: Array<{ name: string; kind: string }>
    }
    expect(body.root.length).toBeGreaterThan(0)
    expect(Array.isArray(body.entries)).toBe(true)
    expect(body.entries.some((e) => e.name === "package.json")).toBe(true)
    expect(body.entries.some((e) => e.name === "node_modules")).toBe(false)
    expect(body.entries.some((e) => e.name === ".git")).toBe(false)
  })

  it("returns file payload when given a valid relative path", async () => {
    const response = await GET(
      new Request("http://127.0.0.1:6796/api/files?path=package.json")
    )
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      path: string
      language: string
      binary: boolean
      truncated: boolean
      content: string
    }
    expect(body.path).toBe("package.json")
    expect(body.language).toBe("json")
    expect(body.binary).toBe(false)
    expect(body.truncated).toBe(false)
    expect(body.content).toContain('"name"')
  })

  it("returns 400 for empty path or directory", async () => {
    const emptyRes = await GET(new Request("http://127.0.0.1:6796/api/files?path="))
    expect(emptyRes.status).toBe(400)
    expect(await emptyRes.json()).toHaveProperty("error")

    const dirRes = await GET(new Request("http://127.0.0.1:6796/api/files?path=lib"))
    expect(dirRes.status).toBe(400)
    expect(await dirRes.json()).toHaveProperty("error")
  })

  it("returns 403 for traversal, absolute, and blocked paths", async () => {
    for (const badPath of ["../package.json", "/etc/passwd", ".env", ".git/HEAD"]) {
      const res = await GET(
        new Request(`http://127.0.0.1:6796/api/files?path=${encodeURIComponent(badPath)}`)
      )
      expect(res.status).toBe(403)
      expect(await res.json()).toHaveProperty("error")
    }
  })

  it("returns 404 for missing files", async () => {
    const res = await GET(
      new Request("http://127.0.0.1:6796/api/files?path=does-not-exist-gho-155.txt")
    )
    expect(res.status).toBe(404)
    expect(await res.json()).toHaveProperty("error")
  })
})
