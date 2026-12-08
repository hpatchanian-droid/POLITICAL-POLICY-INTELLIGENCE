/** Persists the places named in a development (see places.ts). Server-side only. */
import type { Tx } from "../db";
import { extractPlaces, type PlaceInput } from "./places";

export async function writePlaces(tx: Tx, developmentId: string, input: PlaceInput): Promise<number> {
  const mentions = extractPlaces(input);
  await tx`delete from public.development_places where development_id = ${developmentId}`;
  for (const m of mentions) {
    await tx`
      insert into public.development_places
        (development_id, place_id, place_name, place_kind, province_code, lat, lon, mention, evidence)
      values (${developmentId}, ${m.place.id}, ${m.place.name}, ${m.place.kind}, ${m.place.province},
        ${m.place.lat}, ${m.place.lon}, ${m.mention}, ${m.evidence.slice(0, 400)})`;
  }
  return mentions.length;
}
