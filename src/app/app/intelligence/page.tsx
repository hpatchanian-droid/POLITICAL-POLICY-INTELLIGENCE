import { requireOrg } from "@/lib/auth/session";
import { getFeed } from "@/lib/queries";
import { FeedList } from "@/components/app/intel";
import { FilterBar, Pagination, filterParams, readFilters, type SearchParams } from "@/components/app/filters";
import { EmptyState, PageHeader, Panel } from "@/components/ui/primitives";

export const metadata = { title: "Intelligence feed" };

export default async function IntelligencePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireOrg();
  const f = readFilters(await searchParams);
  const feed = await getFeed(ctx.user.userId, ctx.org.id, f, f.page);
  return (
    <>
      <PageHeader
        title="Intelligence feed"
        description="All monitored federal and Quebec developments, ranked by relevance to your profile. Priority reflects your profile, not the item's general importance."
      />
      <FilterBar action="/app/intelligence" f={f} fields={["q", "jurisdiction", "industry", "topic", "priority", "type", "dates", "sort"]} />
      <Panel>
        <FeedList items={feed.items} empty={<EmptyState title="No developments match these filters">Try removing a filter or widening the date range.</EmptyState>} />
        <Pagination base="/app/intelligence" params={filterParams(f)} page={feed.page} total={feed.total} pageSize={feed.pageSize} />
      </Panel>
    </>
  );
}
