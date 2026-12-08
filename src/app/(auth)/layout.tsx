import Link from "next/link";
import { Logo } from "@/components/ui/primitives";
import { brand } from "@/config/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_520px]">
      <div className="hidden flex-col justify-between border-r border-line bg-ink-950 p-10 lg:flex">
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold"><Logo /> {brand.name}</Link>
        <div className="max-w-md">
          <p className="text-2xl font-semibold leading-snug text-fg">Government decisions, monitored at the source and explained in business terms.</p>
          <ul className="mt-6 space-y-2 text-sm text-muted">
            <li>— Federal bills from LEGISinfo, with stages and recorded votes</li>
            <li>— Canada Gazette proposed and final regulations, with comment deadlines</li>
            <li>— Quebec National Assembly bills and Government of Canada announcements</li>
          </ul>
        </div>
        <p className="text-xs text-faint">Facts, analysis and potential implications are always labelled separately.</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">{children}</div>
      </div>
    </div>
  );
}
