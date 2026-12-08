-- Quebec government press releases are now ingested from the official quebec.ca RSS feed.
update public.sources set
  kind = 'rss',
  name = 'Gouvernement du Québec — press releases',
  homepage_url = 'https://www.quebec.ca/nouvelles',
  description = 'Press releases and media advisories from Quebec ministries and public bodies (official quebec.ca RSS feed, full text). Statements by parliamentary party caucuses carried in the same feed are excluded.',
  refresh_minutes = 30,
  enabled = true,
  connection_status = 'not_connected'
where id = 'qc-news';
