/**
 * Industry and topic taxonomy. Versioned in code (reviewable, testable) and
 * referenced by slug in the database. Keywords are bilingual because Quebec
 * sources are published in French first.
 *
 * Coverage note: construction and real estate are curated most deeply; other
 * industries are supported by the same machinery with a lighter vocabulary.
 */

export type IndustrySlug =
  | "construction"
  | "real_estate"
  | "automotive_transportation"
  | "financial_services"
  | "import_export"
  | "energy_resources";

export interface Industry {
  slug: IndustrySlug;
  name: string;
  short: string;
  coverage: "deep" | "standard";
  description: string;
}

export const INDUSTRIES: Industry[] = [
  { slug: "construction", name: "Construction & Infrastructure", short: "Construction", coverage: "deep",
    description: "General contractors, trades, civil and infrastructure builders, engineering firms." },
  { slug: "real_estate", name: "Real Estate & Property Development", short: "Real estate", coverage: "deep",
    description: "Developers, landlords, homebuilders, brokers and property managers." },
  { slug: "automotive_transportation", name: "Automotive & Transportation", short: "Transportation", coverage: "standard",
    description: "Vehicle manufacturers and dealers, fleets, trucking, rail, marine and aviation." },
  { slug: "financial_services", name: "Financial Services", short: "Finance", coverage: "standard",
    description: "Banks, lenders, insurers, investment firms, payments and fintech." },
  { slug: "import_export", name: "Importing & Exporting", short: "Trade", coverage: "standard",
    description: "Importers, exporters, distributors and customs brokers." },
  { slug: "energy_resources", name: "Energy & Natural Resources", short: "Energy", coverage: "standard",
    description: "Electricity, oil and gas, mining, critical minerals and forestry." },
];

export interface Topic {
  slug: string;
  name: string;
  industries: IndustrySlug[];
  en: string[];
  fr: string[];
}

export const TOPICS: Topic[] = [
  { slug: "housing", name: "Housing", industries: ["construction", "real_estate", "financial_services"],
    en: ["housing", "homebuilding", "home builders", "homebuyers", "residential", "rental housing", "affordable housing", "dwelling", "apartment", "home ownership", "build canada homes", "housing supply"],
    fr: ["logement", "logements", "habitation", "résidentiel", "résidentielle", "locatif", "loyer", "logement abordable", "propriété résidentielle", "société d'habitation"] },
  { slug: "zoning_land_use", name: "Zoning & land use", industries: ["construction", "real_estate"],
    en: ["zoning", "land use", "land-use", "urban planning", "development charges", "building permit", "subdivision", "official plan", "densification"],
    fr: ["zonage", "aménagement du territoire", "urbanisme", "permis de construire", "permis de construction", "lotissement", "densification", "aménagement et l'urbanisme"] },
  { slug: "infrastructure", name: "Infrastructure", industries: ["construction", "energy_resources", "automotive_transportation"],
    en: ["infrastructure", "bridge", "highway", "public transit", "transit", "public works", "water system", "wastewater", "port authority", "major project", "national interest project", "building canada act"],
    fr: ["infrastructure", "infrastructures", "pont", "autoroute", "transport collectif", "travaux publics", "aqueduc", "eaux usées", "grands projets", "projets d'intérêt national"] },
  { slug: "building_codes", name: "Building codes & standards", industries: ["construction", "real_estate"],
    en: ["building code", "building codes", "construction standard", "fire code", "plumbing code", "energy code", "building safety", "building cables", "building materials"],
    fr: ["code de construction", "code de sécurité", "régie du bâtiment", "normes de construction", "bâtiment", "bâtiments"] },
  { slug: "construction_labour", name: "Construction labour & trades", industries: ["construction"],
    en: ["construction industry", "construction workers", "skilled trades", "apprenticeship", "occupational health and safety", "labour mobility", "construction sector"],
    fr: ["industrie de la construction", "commission de la construction", "main-d'œuvre", "main-d'oeuvre", "métiers", "santé et sécurité du travail", "chantier", "chantiers"] },
  { slug: "public_procurement", name: "Public procurement & contracts", industries: ["construction", "import_export"],
    en: ["procurement", "government contract", "government contracts", "tender", "call for tenders", "buy canadian", "contracting", "request for proposals", "call for bids"],
    fr: ["marchés publics", "appel d'offres", "contrats publics", "contrats des organismes publics", "approvisionnement"] },
  { slug: "taxation", name: "Taxation", industries: ["construction", "real_estate", "financial_services", "import_export", "energy_resources", "automotive_transportation"],
    en: ["income tax", "tax credit", "excise", "gst", "hst", "goods and services tax", "capital gains", "taxation", "tax measures", "underused housing tax", "carbon tax"],
    fr: ["impôt", "impôts", "taxe", "taxes", "fiscale", "fiscalité", "crédit d'impôt", "taxe de vente"] },
  { slug: "trade_tariffs", name: "Trade, tariffs & customs", industries: ["import_export", "automotive_transportation", "construction", "energy_resources"],
    en: ["tariff", "tariffs", "surtax", "customs", "anti-dumping", "countervailing", "special import measures", "trade agreement", "free trade", "import", "imports", "export", "exports", "dumping", "cusma", "trade tribunal", "steel", "aluminum"],
    fr: ["tarif", "tarifs", "surtaxe", "douane", "douanes", "droits antidumping", "importation", "importations", "exportation", "exportations", "accord de libre-échange", "libre-échange", "acier", "aluminium"] },
  { slug: "environment_climate", name: "Environment & climate", industries: ["energy_resources", "construction", "automotive_transportation"],
    en: ["environmental", "impact assessment", "emissions", "greenhouse gas", "carbon", "climate", "pollution", "species at risk", "fisheries act", "contaminated"],
    fr: ["environnement", "environnementale", "émissions", "gaz à effet de serre", "carbone", "climat", "climatique", "pollution", "évaluation environnementale"] },
  { slug: "energy", name: "Energy & electricity", industries: ["energy_resources", "construction"],
    en: ["energy", "electricity", "oil", "natural gas", "pipeline", "nuclear", "hydroelectric", "renewable", "lng", "offshore energy", "power grid", "electricity and gas inspection"],
    fr: ["énergie", "électricité", "pétrole", "gaz naturel", "pipeline", "nucléaire", "hydroélectricité", "hydro-québec", "énergies renouvelables"] },
  { slug: "natural_resources_mining", name: "Mining & natural resources", industries: ["energy_resources"],
    en: ["mining", "mineral", "critical minerals", "forestry", "natural resources", "softwood lumber", "lumber"],
    fr: ["mines", "minier", "minière", "minéraux critiques", "forêt", "forestier", "forestière", "ressources naturelles", "bois d'œuvre"] },
  { slug: "transportation_vehicles", name: "Transportation & vehicles", industries: ["automotive_transportation", "import_export"],
    en: ["motor vehicle", "vehicle", "vehicles", "zero-emission vehicle", "electric vehicle", "railway", "railways", "rail", "trucking", "truck", "trucks", "heavy vehicles", "dangerous goods", "aviation", "airport", "marine", "shipping", "canada marine act", "booster seats", "transportation"],
    fr: ["véhicule", "véhicules", "véhicules zéro émission", "ferroviaire", "chemin de fer", "chemins de fer", "camionnage", "camion", "camions", "véhicules lourds", "transport routier", "matières dangereuses", "marchandises dangereuses", "aviation", "transport", "transports", "sécurité routière"] },
  { slug: "financial_regulation", name: "Financial regulation", industries: ["financial_services", "real_estate"],
    en: ["bank", "banks", "banking", "financial institution", "financial institutions", "insurance", "insurer", "securities", "superintendent of financial institutions", "money laundering", "payment card", "mortgage", "mortgages", "credit union", "open banking", "consumer-driven banking"],
    fr: ["banque", "banques", "institution financière", "institutions financières", "assurance", "assurances", "valeurs mobilières", "autorité des marchés financiers", "blanchiment", "hypothèque", "hypothécaire", "coopérative de crédit"] },
  { slug: "labour_employment", name: "Labour & employment", industries: ["construction", "automotive_transportation", "financial_services", "real_estate", "import_export", "energy_resources"],
    en: ["employment standards", "labour code", "canada labour code", "minimum wage", "employment insurance", "collective agreement", "labour relations", "workers", "pay equity"],
    fr: ["normes du travail", "code du travail", "salaire minimum", "assurance-emploi", "convention collective", "relations du travail", "lois du travail", "travailleurs"] },
  { slug: "immigration_workforce", name: "Immigration & workforce", industries: ["construction", "automotive_transportation"],
    en: ["immigration", "work permit", "temporary foreign worker", "permanent residents", "study permit"],
    fr: ["immigration", "permis de travail", "travailleurs étrangers temporaires"] },
  { slug: "consumer_competition", name: "Consumer protection & competition", industries: ["financial_services", "real_estate", "automotive_transportation"],
    en: ["consumer protection", "competition act", "competition", "price gouging", "consumers"],
    fr: ["protection du consommateur", "consommateurs", "concurrence"] },
  { slug: "privacy_cyber", name: "Privacy & cybersecurity", industries: ["financial_services"],
    en: ["privacy", "personal information", "cyber security", "cybersecurity", "data protection", "artificial intelligence"],
    fr: ["renseignements personnels", "cybersécurité", "vie privée", "intelligence artificielle"] },
  { slug: "internal_trade", name: "Internal trade & labour mobility", industries: ["construction", "import_export", "automotive_transportation"],
    en: ["internal trade", "interprovincial", "labour mobility", "one canadian economy", "free trade and labour mobility"],
    fr: ["commerce intérieur", "interprovincial", "mobilité de la main-d'œuvre"] },
  { slug: "government_funding", name: "Government funding & programs", industries: ["construction", "real_estate", "energy_resources", "automotive_transportation"],
    en: ["funding", "investment of", "invests", "grant", "grants", "contribution agreement", "program", "loan", "supply act", "appropriation", "appropriations", "infrastructure fund"],
    fr: ["financement", "investissement", "subvention", "aide financière", "programme"] },
];

/** Department / institution → industry hints (applied in addition to topic matching). */
export const INSTITUTION_HINTS: { pattern: RegExp; industries: IndustrySlug[]; topics: string[] }[] = [
  { pattern: /housing|infrastructure and communities|logement|habitation|cmhc|mortgage and housing/i, industries: ["construction", "real_estate"], topics: ["housing"] },
  { pattern: /\btransport\b|transports|transportation/i, industries: ["automotive_transportation"], topics: ["transportation_vehicles"] },
  { pattern: /border services|cbsa|international trade tribunal|global affairs|commerce international/i, industries: ["import_export"], topics: ["trade_tariffs"] },
  { pattern: /natural resources|ressources naturelles|energy regulator|offshore energy|nuclear safety|énergie/i, industries: ["energy_resources"], topics: ["energy"] },
  { pattern: /finance canada|department of finance|financial institutions|financial consumer|ministère des finances/i, industries: ["financial_services"], topics: [] },
  { pattern: /public services and procurement|procurement/i, industries: ["construction"], topics: ["public_procurement"] },
  { pattern: /environment and climate|environnement/i, industries: ["energy_resources"], topics: ["environment_climate"] },
];

export const INDUSTRY_BY_SLUG = Object.fromEntries(INDUSTRIES.map((i) => [i.slug, i])) as Record<IndustrySlug, Industry>;
export const TOPIC_BY_SLUG = Object.fromEntries(TOPICS.map((t) => [t.slug, t])) as Record<string, Topic>;

export const JURISDICTION_OPTIONS = [
  { code: "CA", name: "Federal (Canada)" },
  { code: "CA-QC", name: "Quebec" },
] as const;

export const DEVELOPMENT_TYPES = {
  bill: "Bill",
  regulation_proposed: "Proposed regulation",
  regulation_final: "Final regulation",
  consultation: "Consultation",
  announcement: "Government announcement",
  notice: "Official notice",
  order: "Order / decision",
  other: "Other",
} as const;
export type DevelopmentType = keyof typeof DEVELOPMENT_TYPES;

export const COMPANY_TYPES = [
  "General contractor", "Specialty trade contractor", "Engineering / design firm", "Property developer",
  "Homebuilder", "Landlord / property manager", "Real estate brokerage", "Manufacturer", "Importer / distributor",
  "Exporter", "Transportation / logistics", "Financial institution", "Energy / utility", "Mining / resources",
  "Industry association", "Consultancy / advisory", "Other",
];
