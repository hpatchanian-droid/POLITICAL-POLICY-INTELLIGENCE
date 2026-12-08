-- Gazette officielle du Québec: instrument text is now extracted from the official PDFs.
-- The PDFs are encrypted against modification only; their permissions allow copying
-- and text extraction, and the connector checks that permission on every file.

-- The official wording a computed date was derived from (e.g. « délai de 45 jours à
-- compter de la présente publication »), shown next to the date.
alter table public.regulatory_items add column if not exists comment_basis text;
alter table public.regulatory_items add column if not exists effective_basis text;

-- 'retrieval': we started storing something the source already said (e.g. text newly
-- extracted). Recorded in the history, but not presented as a change at the source and
-- never alerted on.
alter table public.development_changes drop constraint if exists development_changes_change_type_check;
alter table public.development_changes add constraint development_changes_change_type_check
  check (change_type in ('created','status','title','deadline','effective','content','stage','retrieval'));

update public.sources set
  description = 'Draft regulations, regulations, orders in council, ministerial orders and notices published in Partie 2: the official issue index plus the text of each instrument, extracted from its official PDF. Partie 1 is excluded by the site''s robots.txt.'
where id = 'qc-gazette-officielle';
