import { addressWithoutVenue } from "@/lib/event-key-info";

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

/** The search answer: the suggestions, and whether the provider could not be reached (not the same as no match). */
export type PlaceSearchResult = { places: PlaceSuggestion[]; unavailable: boolean };

/** The one location text the event stores: "Venue, street, town, postcode" (pages split it at the first comma). */
export function joinVenue(venue: string, address: string) {
  const name = venue.trim();
  return [name, (name ? addressWithoutVenue(name, address) : address.trim()) ?? ""]
    .filter(Boolean)
    .join(", ");
}
