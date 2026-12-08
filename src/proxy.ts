/**
 * Runs before route rendering: redirects unauthenticated visitors away from /app
 * and /onboarding, and refreshes Supabase session cookies when that provider is used.
 * Full session verification still happens server-side in requireUser().
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED = /^\/(app|onboarding)(\/|$)/;

export async function proxy(req: NextRequest) {
  const useSupabase = process.env.AUTH_PROVIDER === "supabase" ||
    (!process.env.AUTH_PROVIDER && !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  let res = NextResponse.next({ request: req });
  let authed = false;

  if (useSupabase) {
    const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          for (const c of list) req.cookies.set(c.name, c.value);
          res = NextResponse.next({ request: req });
          for (const c of list) res.cookies.set(c.name, c.value, c.options);
        },
      },
    });
    const { data } = await supabase.auth.getUser();
    authed = !!data.user;
  } else {
    authed = !!req.cookies.get("nl_session")?.value;
  }

  if (!authed && PROTECTED.test(req.nextUrl.pathname)) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/cron|api/stripe).*)"],
};
