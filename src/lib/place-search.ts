/** A venue or address suggestion of the event form's search (place-search.server.ts). */
export type PlaceSuggestion = {
  id: string;
  /** The venue's name; "" for a plain street address. */
  venue: string;
  /** Street, town and postcode (the postcode last). */
  address: string;
  /** Normalised UK postcode ("ME1 1SX"), or null when the place has no full postcode. */
  postcode: string | null;
  latitude: number;
  longitude: number;
};

/** The one location text the event stores: "Venue, street, town, postcode" (pages split it at the first comma). */
export function joinVenue(venue: string, address: string) {
  return [venue.trim(), address.trim()].filter(Boolean).join(", ");
}
