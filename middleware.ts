import { NextResponse, type NextRequest } from "next/server"

import { COOKIE, unseal } from "@/lib/auth"
import { sessionSecret, usableSessionToken } from "@/lib/demo"

/*
 * Everything is behind the gate except the login page, the OAuth routes, and the
 * PWA files a browser fetches before any session exists.
 *
 * Default-deny by construction: the matcher excludes a short list of paths, so a
 * route added tomorrow is protected without anyone remembering to protect it. An
 * allow-list of protected paths fails the opposite way — silently, and only for
 * the page someone just added.
 *
 * What the gate protects is different from the board this grew out of.
 * There, one shared passphrase stood in front of one shared token, so the gate
 * WAS the credential. Here the cookie IS the user's own GitHub token, sealed, so
 * a session grants exactly what that person can already see on GitHub and
 * nothing more. There is no shared secret left to leak.
 */

export const middleware = async (request: NextRequest) => {
  /* In demo mode this falls back to a fixed demo-only secret, so a preview
     with no secrets configured still signs in. It seals sample data and
     nothing else — see `lib/demo.ts`. */
  const secret = sessionSecret()

  /* No secret configured means no way to open a session, so nobody is let in.
     The alternative — treating an unset variable as "auth disabled" — is how a
     misconfigured deployment silently serves a private board to the internet. */
  if (!secret)
    return new NextResponse("SESSION_SECRET is not configured", { status: 500 })

  if (
    usableSessionToken(
      await unseal(secret, request.cookies.get(COOKIE)?.value),
    )
  )
    return NextResponse.next()

  const login = new URL("/login", request.url)

  /* Where they were going, so the redirect after signing in lands there rather
     than dumping everyone on the board root. Path only — an absolute URL here
     would be an open redirect. */
  if (request.nextUrl.pathname !== "/")
    login.searchParams.set("to", request.nextUrl.pathname)

  return NextResponse.redirect(login)
}

export const config = {
  /*
   * Node, not the default Edge runtime. This middleware does AES-GCM work to
   * open the session cookie, which is ordinary server work rather than anything
   * that needs to run at the edge.
   */
  runtime: "nodejs",

  matcher: [
    /*
     * Everything except: the login page, the OAuth routes, Next's own assets,
     * and the PWA files a browser fetches before any session exists.
     *
     * That last group is not a convenience. A browser reads the manifest and the
     * icons to decide whether the thing is installable at all, and it does so
     * without carrying a session — so gating them does not protect anything, it
     * removes the install prompt and leaves no error to explain why. `sw.js` and
     * `offline` are the same shape of fact: the worker script is fetched on an
     * update check that may outlive the cookie, and the offline page is what it
     * serves when there is no network to log in over. None of the four holds a
     * single fact about the board — that is what makes excluding them safe, and
     * it is the property to re-check before adding a fifth.
     *
     * The first group is whole paths: `login` is that page alone, not a route
     * whose name happens to start the same way. The second is folders, so
     * `api/auth/` covers login, callback and logout alike.
     *
     * `api/version` returns one build identifier and nothing else — it holds no
     * fact about the board, which is the test above. It is outside the gate
     * because a stale client whose session has expired is exactly the one that
     * most needs to be told to reload, and gating it would make the app silent
     * in the case it exists for.
     *
     * Kept in step with `pwa.test.ts`, which asserts this list exactly, so a
     * quiet widening fails a test rather than a review.
     */
    "/((?!(?:login|api/version|_next/image|favicon\\.ico|manifest\\.webmanifest|sw\\.js|offline)$|(?:api/auth|_next/static|icons)/).*)",
  ],
}
