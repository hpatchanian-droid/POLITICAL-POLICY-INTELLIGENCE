-- The Gazette officielle du Québec (Partie 2) is now ingested from its official HTML
-- issue index. Instrument PDFs are protected files and their text is not extracted.
update public.sources set
  kind = 'html',
  homepage_url = 'https://www.publicationsduquebec.gouv.qc.ca/gazette-officielle/partie-2-lois-et-reglements/',
  description = 'Draft regulations, regulations, orders in council, ministerial orders and notices published in Partie 2, from the official issue index (section, title, issue, page, official PDF). The text of the instrument PDFs is not extracted.',
  refresh_minutes = 360,
  enabled = true,
  connection_status = 'not_connected'
where id = 'qc-gazette-officielle';
