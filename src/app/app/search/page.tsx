import { requireOrg } from "@/lib/auth/session";
import { getFeed } from "@/lib/queries";
import { FeedList } from "@/components/app/intel";
import { FilterBar, Pagination, filterParams, readFilters, type SearchParams } from "@/components/app/filters";
import { SaveSearchForm } from "@/components/app/save-search";
import { EmptyState, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";

export const metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireOrg();
  const f = readFilters(await searchParams);
  const params = Object.fromEntries(Object.entries(filterParams(f)).filter(([, v]) => v)) as Record<string, string>;
  const active = Object.keys(params).filter((k) => k !== "sort").length > 0;
  const feed = active ? await getFeed(ctx.user.userId, ctx.org.id, { ...f, sort: f.sort ?? (f.q ? "relevance" : "recent") }, f.page) : null;
  return (
    <>
      <PageHeader title="Search" description="Full-text search across every monitored bill, regulation, notice and announcement, in English and French." />
      <FilterBar action="/app/search" f={f} fields={["q", "jurisdiction", "industry", "topic", "type", "status", "dates", "sort"]} />
      {feed ? (
        <Panel>
          <PanelHeader
            title={`${feed.total.toLocaleString("en-CA")} result${feed.total === 1 ? "" : "s"}`}
            actions={<SaveSearchForm query={params} suggestedName={f.q ? `“${f.q}”` : "My search"} />}
          />
          <FeedList items={feed.items} empty={<EmptyState title="No results">Try different words, or search in French — official records are often bilingual.</EmptyState>} />
          <Pagination base="/app/search" params={filterParams(f)} page={feed.page} total={feed.total} pageSize={feed.pageSize} />
        </Panel>
      ) : (
        <Panel><EmptyState title="Enter keywords or choose a filter to search">Examples: <em>housing</em>, <em>Bill C-5</em>, <em>tariff</em>, <em>logement</em>, <em>emissions</em>.</EmptyState></Panel>
      )}
    </>
  );
}
