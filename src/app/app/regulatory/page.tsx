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
        description="Proposed and final regulations, consultations and orders from the Canada Gazette (Parts I and II) and the Gazette officielle du Québec (Partie 2)."
      />
      <div className="mb-4">
        <Notice tone="blue">
          Proposed regulations are <strong>not in force</strong>. Comment deadlines are calculated from the publication date and the comment period stated in the notice; the notice wording is shown on each item.
          A Quebec draft regulation&apos;s delay is the minimum before it can be enacted, not a guarantee that it will be.
        </Notice>
      </div>
      <FilterBar action="/app/regulatory" f={{ ...f, type: f.type }} fields={["q", "jurisdiction", "industry", "topic", "priority", "type", "dates", "sort"]} />
      <Panel>
        <FeedList items={feed.items} empty={<EmptyState title="No regulatory items match these filters" />} />
        <Pagination base="/app/regulatory" params={filterParams(f)} page={feed.page} total={feed.total} pageSize={feed.pageSize} />
      </Panel>
    </>
  );
}
