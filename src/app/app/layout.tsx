import Link from "next/link";
import { Bell, LogOut, Search } from "lucide-react";
import { requireOrg } from "@/lib/auth/session";
import { getUnreadCount } from "@/lib/queries";
import { signOutAction } from "@/app/(auth)/actions";
import { SideNav } from "@/components/app/nav";
import { Logo } from "@/components/ui/primitives";
import { brand } from "@/config/brand";
import { entitlements } from "@/lib/plans";
import { switchOrganizationAction } from "./actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireOrg();
  const unread = await getUnreadCount(ctx.user.userId, ctx.org.id);
  const plan = entitlements(ctx.org.plan);
  return (
    <div className="flex min-h-screen">
      <aside className="no-print sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-ink-950 lg:flex">
        <Link href="/app" className="flex items-center gap-2 px-4 py-4">
          <Logo />
          <span className="text-sm font-semibold tracking-tight">{brand.name}</span>
        </Link>
        <div className="mx-3 mb-3 rounded-md border border-line bg-ink-900 px-3 py-2">
          <div className="truncate text-[13px] font-medium text-fg">{ctx.org.name}</div>
          <div className="text-[11px] text-muted">{plan.label} plan · {ctx.role}</div>
          <OrgSwitcher current={ctx.org.id} memberships={ctx.memberships} />
        </div>
        <SideNav unread={unread} />
        <div className="mt-auto border-t border-line px-4 py-3 text-[11px] leading-relaxed text-faint">
          Coverage: Government of Canada (federal) and Quebec. Municipal coverage is not yet available.
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-ink-900/90 px-4 backdrop-blur lg:px-6">
          <Link href="/app" className="flex items-center gap-2 lg:hidden"><Logo /></Link>
          <form action="/app/search" className="relative max-w-xl flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-faint" />
            <input
              name="q" type="search" placeholder="Search bills, regulations, announcements…"
              className="h-9 w-full rounded-md border border-line bg-ink-850 pl-8 pr-3 text-sm text-fg placeholder:text-faint focus:border-signal-blue focus:outline-none"
            />
          </form>
          <div className="ml-auto flex items-center gap-1">
            <Link href="/app/alerts" className="relative rounded-md p-2 text-muted hover:bg-ink-800 hover:text-fg" aria-label={`Alerts (${unread} unread)`}>
              <Bell className="h-4 w-4" />
              {unread > 0 ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-signal-blue" /> : null}
            </Link>
            <div className="hidden px-2 text-right sm:block">
              <div className="text-xs text-fg-2">{ctx.fullName ?? ctx.user.email}</div>
            </div>
            <form action={signOutAction}>
              <button className="rounded-md p-2 text-muted hover:bg-ink-800 hover:text-fg" aria-label="Sign out" title="Sign out">
                <LogOut className="h-4 w-4" />
              </button>
            </form>
          </div>
        </header>
        <nav className="no-print flex gap-1 overflow-x-auto border-b border-line px-3 py-2 text-xs lg:hidden">
          {[["/app", "Dashboard"], ["/app/intelligence", "Feed"], ["/app/legislation", "Legislation"], ["/app/regulatory", "Regulatory"], ["/app/map", "Map"], ["/app/search", "Search"], ["/app/saved", "Saved"], ["/app/alerts", "Alerts"], ["/app/reports", "Reports"], ["/app/sources", "Sources"], ["/app/settings", "Settings"]].map(([h, l]) => (
            <Link key={h} href={h} className="whitespace-nowrap rounded px-2 py-1 text-fg-2 hover:bg-ink-800">{l}</Link>
          ))}
        </nav>
        {ctx.memberships.length > 1 ? (
          <div className="no-print border-b border-line px-4 py-2 lg:hidden">
            <OrgSwitcher current={ctx.org.id} memberships={ctx.memberships} />
          </div>
        ) : null}
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 lg:px-6">{children}</main>
      </div>
    </div>
  );
}

/** Lists the user's other organizations; each entry is a form that switches the active one. */
function OrgSwitcher({ current, memberships }: { current: string; memberships: { id: string; name: string; role: string }[] }) {
  const others = memberships.filter((m) => m.id !== current);
  if (!others.length) return null;
  return (
    <details key={current} className="mt-1.5 text-[12px]">
      <summary className="cursor-pointer text-signal-blue hover:underline">Switch organization</summary>
      <ul className="mt-1 space-y-0.5">
        {others.map((m) => (
          <li key={m.id}>
            <form action={switchOrganizationAction.bind(null, m.id)}>
              <button className="w-full truncate rounded px-1.5 py-1 text-left text-fg-2 hover:bg-ink-800 hover:text-fg">
                {m.name} <span className="text-faint">· {m.role}</span>
              </button>
            </form>
          </li>
        ))}
      </ul>
    </details>
  );
}
