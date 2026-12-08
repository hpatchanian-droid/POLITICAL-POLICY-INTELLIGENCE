-- Reference configuration (not intelligence content): jurisdictions and the source registry.
-- Connection status starts as 'not_connected' and is only set to 'operational' by a
-- successful ingestion run. Sources without a connector are explicitly 'planned'.

insert into public.jurisdictions (code, name, name_fr, level, parent_code) values
  ('CA',    'Canada (Federal)', 'Canada (fédéral)', 'federal', null),
  ('CA-QC', 'Quebec',           'Québec',           'provincial', 'CA'),
  ('CA-ON', 'Ontario',          'Ontario',          'provincial', 'CA'),
  ('CA-QC-MTL', 'Montréal',     'Montréal',         'municipal', 'CA-QC'),
  ('CA-QC-QUE', 'Québec City',  'Ville de Québec',  'municipal', 'CA-QC')
on conflict (code) do nothing;

insert into public.sources (id, name, jurisdiction_code, publisher, kind, homepage_url, description, refresh_minutes, connection_status, enabled) values
  ('ca-legisinfo', 'LEGISinfo — Federal bills', 'CA', 'Library of Parliament / Parliament of Canada', 'api',
   'https://www.parl.ca/legisinfo/en/bills',
   'Official status, stages, sponsors, votes and legislative summaries for every bill before the House of Commons and the Senate (JSON export).',
   180, 'not_connected', true),
  ('ca-gazette-p1', 'Canada Gazette, Part I', 'CA', 'Public Services and Procurement Canada', 'html',
   'https://gazette.gc.ca/rp-pr/p1/index-eng.html',
   'Weekly official publication of proposed regulations, government notices, consultations and commission decisions (RSS + issue index).',
   720, 'not_connected', true),
  ('ca-gazette-p2', 'Canada Gazette, Part II', 'CA', 'Public Services and Procurement Canada', 'html',
   'https://gazette.gc.ca/rp-pr/p2/index-eng.html',
   'Official publication of registered (final) regulations and statutory instruments (SOR/SI), with Regulatory Impact Analysis Statements.',
   720, 'not_connected', true),
  ('ca-news', 'Government of Canada news releases', 'CA', 'Government of Canada (Canada.ca)', 'api',
   'https://www.canada.ca/en/news.html',
   'Official news releases, backgrounders and statements from federal departments and agencies (Canada.ca news API).',
   60, 'not_connected', true),
  ('qc-assnat-bills', 'Assemblée nationale du Québec — Bills', 'CA-QC', 'Assemblée nationale du Québec', 'html',
   'https://www.assnat.qc.ca/fr/travaux-parlementaires/projets-loi/index.html',
   'Bills of the current legislature of Quebec with their latest completed stage, stage history and votes (official bill pages).',
   360, 'not_connected', true),
  ('qc-gazette-officielle', 'Gazette officielle du Québec, Partie 2', 'CA-QC', 'Publications du Québec', 'pdf',
   'https://www.publicationsduquebec.gouv.qc.ca/gazette-officielle/',
   'Draft and final Quebec regulations. Planned: issues are published as PDFs; a connector with PDF text extraction is not yet built.',
   1440, 'planned', false),
  ('qc-news', 'Gouvernement du Québec — news releases', 'CA-QC', 'Gouvernement du Québec', 'html',
   'https://www.quebec.ca/nouvelles',
   'Planned: no stable official feed was located; connector not yet built.',
   120, 'planned', false),
  ('qc-municipal-mtl', 'Ville de Montréal — council decisions & zoning', 'CA-QC-MTL', 'Ville de Montréal', 'html',
   'https://montreal.ca/',
   'Planned municipal integration (council agendas, zoning by-laws, public notices). Not connected — no municipal coverage is claimed.',
   1440, 'planned', false)
on conflict (id) do nothing;
