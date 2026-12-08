import type { Connector } from "./types";
import { legisinfoConnector } from "./connectors/legisinfo";
import { gazettePart1Connector, gazettePart2Connector } from "./connectors/gazette";
import { canadaNewsConnector } from "./connectors/canada-news";
import { assnatConnector } from "./connectors/assnat";
import { qcNewsConnector } from "./connectors/qc-news";
import { qcGazetteConnector } from "./connectors/qc-gazette";

const CONNECTORS: Connector[] = [legisinfoConnector, gazettePart1Connector, gazettePart2Connector, canadaNewsConnector, assnatConnector, qcNewsConnector, qcGazetteConnector];

export function getConnector(sourceId: string): Connector | undefined {
  return CONNECTORS.find((c) => c.sourceId === sourceId);
}

export function connectorIds(): string[] {
  return CONNECTORS.map((c) => c.sourceId);
}
