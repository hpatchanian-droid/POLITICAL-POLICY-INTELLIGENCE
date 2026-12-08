"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, BookMarked, FileText, Gauge, Landmark, Layers, Map as MapIcon, Radio, Scale, Search, Settings } from "lucide-react";
import { cn } from "@/lib/cn";

const NAV = [
  { href: "/app", label: "Dashboard", icon: Gauge, exact: true },
  { href: "/app/intelligence", label: "Intelligence feed", icon: Layers },
  { href: "/app/legislation", label: "Legislation", icon: Landmark },
  { href: "/app/regulatory", label: "Regulatory", icon: Scale },
  { href: "/app/map", label: "Map", icon: MapIcon },
  { href: "/app/search", label: "Search", icon: Search },
  { href: "/app/saved", label: "Saved & watchlist", icon: BookMarked },
  { href: "/app/alerts", label: "Alerts", icon: Bell, badge: true },
  { href: "/app/reports", label: "Reports", icon: FileText },
  { href: "/app/sources", label: "Sources & coverage", icon: Radio },
  { href: "/app/settings", label: "Settings", icon: Settings },
];

export function SideNav({ unread }: { unread: number }) {
  const path = usePathname();
  return (
    <nav className="flex flex-col gap-0.5 px-2">
      {NAV.map((n) => {
        const active = n.exact ? path === n.href : path.startsWith(n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] transition-colors",
              active ? "bg-ink-700 text-fg" : "text-fg-2 hover:bg-ink-800 hover:text-fg",
            )}
          >
            <n.icon className={cn("h-4 w-4", active ? "text-signal-blue" : "text-muted")} />
            <span className="flex-1">{n.label}</span>
            {n.badge && unread > 0 ? (
              <span className="tabular rounded bg-signal-blue/15 px-1.5 text-[11px] font-medium text-signal-blue">{unread > 99 ? "99+" : unread}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
