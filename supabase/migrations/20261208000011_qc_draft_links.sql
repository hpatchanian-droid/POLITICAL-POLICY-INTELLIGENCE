-- Gazette officielle du Québec: link a final regulation to the draft it cites.
-- A final regulation's notice states where its draft appeared ("le projet de règlement a
-- été publié à la page 3812 de la Gazette officielle du Québec du 30 juin 2026").
alter table public.regulatory_items
  add column gazette_page integer,
  add column draft_issue_date date,
  add column draft_page integer;

comment on column public.regulatory_items.gazette_page is 'Page on which the instrument begins in its issue, from the issue''s table of contents.';
comment on column public.regulatory_items.draft_issue_date is 'Issue in which the draft was published, as stated in the final instrument''s text.';
comment on column public.regulatory_items.draft_page is 'Page of that issue, when the text states it.';

create index regulatory_items_issue_page_idx on public.regulatory_items (issue_date, gazette_page);
create index regulatory_items_draft_idx on public.regulatory_items (draft_issue_date) where draft_issue_date is not null;
create index development_relations_related_idx on public.development_relations (related_id);
