import { requireOrg } from "@/lib/auth/session";
import { getFeed } from "@/lib/queries";
import { FeedList } from "@/components/app/intel";
import { FilterBar, Pagination, filterParams, readFilters, type SearchParams } from "@/components/app/filters";
import { EmptyState, Notice, PageHeader, Panel } from "@/components/ui/primitives";

export const metadata = { title: "Regulatory monitoring" };

export default async function RegulatoryPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireOrg();
  const f = readFilters(await searchParams);
  const type = f.type && f.type !== "bill" && f.type !== "announcement" ? f.type : "regulatory";
  const feed = await getFeed(ctx.user.userId, ctx.org.id, { ...f, type }, f.page);
  return (
    <>
      <PageHeader
        title="Regulatory monitoring"
        description="Proposed regulations and consultations (Canada Gazette, Part I) and registered regulations and orders (Part II)."
      />
      <div className="mb-4">
        <Notice tone="blue">
          Proposed regulations are <strong>not in force</strong>; their comment deadlines are calculated from the publication date and comment period stated in the notice.
          Quebec&apos;s Gazette officielle is not yet monitored.
        </Notice>
      </div>
      <FilterBar action="/app/regulatory" f={{ ...f, type: f.type }} fields={["q", "industry", "topic", "priority", "type", "dates", "sort"]} />
      <Panel>
        <FeedList items={feed.items} empty={<EmptyState title="No regulatory items match these filters" />} />
        <Pagination base="/app/regulatory" params={filterParams(f)} page={feed.page} total={feed.total} pageSize={feed.pageSize} />
      </Panel>
    </>
  );
}
