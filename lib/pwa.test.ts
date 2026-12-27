import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server"
import { describe, expect, it } from "vitest"

import { config as middlewareConfig } from "../middleware.js"
import manifest from "../app/manifest.js"

/*
 * The install surface is the one part of this app whose failures are silent.
 * A missing icon size, a gated manifest, a start_url pointing at a route the
 * gate refuses — none of them throw, none of them log, and none of them are
 * visible from a browser tab. The symptom is only ever "the Install option did
 * not appear", weeks later, on a phone.
 */

describe("manifest", () => {
  it("declares what a browser needs to offer an install", () => {
    const declared = manifest()

    expect(declared.name).toBe("Your Move")
    expect(declared.short_name).toBe("Your Move")
    expect(declared.id).toBe("/")
    expect(declared.start_url).toBe("/")
    expect(declared.scope).toBe("/")
    expect(declared.display).toBe("standalone")

    /* 192 and 512 are the two Chrome actually requires; anything else is
       decoration. Asserted as a set so a resize that drops one fails here. */
    const sizes = new Set(declared.icons?.map((icon) => icon.sizes))
    expect(sizes).toContain("192x192")
    expect(sizes).toContain("512x512")
  })

  /* A plain icon declared maskable gets its mark shaved off by the launcher's
     crop; a maskable one declared plain sits in a box inside a box. Both look
     like a design mistake and neither is one. */
  it("keeps the maskable icon distinct from the plain ones", () => {
    const icons = manifest().icons ?? []
    const maskable = icons.filter((icon) => icon.purpose === "maskable")

    expect(maskable).toHaveLength(1)
    expect(icons.filter((icon) => !icon.purpose).length).toBeGreaterThan(0)
  })

  it("paints its own ground rather than borrowing the host's", () => {
    expect(manifest().background_color).toBe("#070c15")
    expect(manifest().theme_color).toBe("#070c15")
  })
})

/**
 * The paths the middleware's negative lookahead lets through, read back out of
 * the matcher itself rather than restated.
 */
const exclusions = (): { pages: string[]; folders: string[] } => {
  const [matcher] = middlewareConfig.matcher
  const inside = /\(\?!\(\?:(.+?)\)\$\|\(\?:(.+?)\)\/\)/.exec(matcher)

  if (!inside?.[1] || !inside[2])
    throw new Error(`no negative lookahead in matcher: ${matcher}`)
  return {
    pages: inside[1].replaceAll("\\", "").split("|"),
    folders: inside[2].split("|"),
  }
}

/** Asked of Next itself, so the test holds what the framework will do. */
const isGated = (path: string): boolean =>
  unstable_doesMiddlewareMatch({ config: middlewareConfig, url: path })

describe("middleware matcher", () => {
  /*
   * Asserted as an exact set, in both directions on purpose.
   *
   * Missing an entry breaks the install silently. *Adding* one is the worse
   * half: the gate is default-deny by construction, and every exclusion is a
   * hole punched in it by hand. A new path appearing here should cost someone
   * a deliberate edit to this list, not slip through as a one-word diff.
   */
  it("lets through exactly the paths that carry nothing private", () => {
    const { pages, folders } = exclusions()

    expect(new Set(pages)).toEqual(
      new Set([
        "login",
        "api/version",
        "_next/image",
        "favicon.ico",
        "manifest.webmanifest",
        "sw.js",
        "offline",
      ]),
    )
    expect(new Set(folders)).toEqual(
      new Set(["api/auth", "_next/static", "icons"]),
    )
  })

  it.each([
    "/login",
    "/login?to=/inbox",
    "/api/auth/login",
    "/api/auth/callback?code=x&state=y",
    "/api/auth/logout",
    "/api/version",
    "/_next/static/chunks/main.js",
    "/_next/image?url=%2Ficons%2Ficon-192.png&w=64&q=75",
    "/favicon.ico",
    "/manifest.webmanifest",
    "/icons/icon-192.png",
    "/sw.js",
    "/offline",
  ])("leaves %s public", (path) => {
    expect(isGated(path)).toBe(false)
  })

  it.each([
    "/",
    "/api/inbox",
    "/api/row",
    "/api/labels",
    "/api/perms",
    "/api/pulse",
    "/login-history",
    "/login/devices",
    "/api/auth-log",
    "/api/versions",
    "/_next/images",
    "/_next/statics/a.js",
    "/faviconXico",
    "/swXjs",
    "/sw.js.map",
    "/iconset",
    "/offline-queue",
  ])("keeps %s behind the gate", (path) => {
    expect(isGated(path)).toBe(true)
  })

  it("covers every file the service worker precaches", () => {
    /* Kept in step with `PRECACHE` in `public/sw.js`. A precache entry the gate
       refuses does not fail loudly — `addAll` rejects, the install never
       completes, and the app simply is never offline-capable. */
    for (const path of ["/offline", "/manifest.webmanifest", "/icons/icon-192.png"])
      expect(
        isGated(path),
        `${path} is behind the gate, so the service worker cannot precache it`,
      ).toBe(false)
  })
})
