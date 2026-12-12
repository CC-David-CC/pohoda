import { ATLANTA_PLACE } from "@/lib/places";
import type { Place } from "@/lib/types";

export interface ManagedPlaces {
  places: Place[];
  homeId: string | null;
  hiddenIds: string[];
}

export interface LocationStore {
  load(): Promise<ManagedPlaces | null>;
  save(value: ManagedPlaces): Promise<void>;
}

export const PLACE_LIMIT = 100;

export function visiblePlaces(list: ManagedPlaces) {
  const hidden = new Set(list.hiddenIds);
  return list.places.filter(place => !hidden.has(place.id));
}

export function startupPlace(list: ManagedPlaces) {
  return list.places.find(place => place.id === list.homeId) ?? ATLANTA_PLACE;
}

/** Treat legacy recents as a draft until the user explicitly saves the list. */
export function legacyPlaces(active: Place, recent: Place[]): ManagedPlaces {
  const entries = new Map(recent.map(place => [place.id, place]));
  if (!entries.has(active.id)) entries.set(active.id, active);
  return { places: [...entries.values()], homeId: active.id, hiddenIds: [] };
}

export type PlaceEdit =
  | { action: "add"; place: Place }
  | { action: "home" | "visibility" | "remove" | "up" | "down"; id: string };

/** Only change the draft. Visits never reorder a list or displace a default. */
export function editPlaces(list: ManagedPlaces, edit: PlaceEdit): ManagedPlaces {
  if (edit.action === "add") {
    if (list.places.length >= PLACE_LIMIT || list.places.some(place => place.id === edit.place.id)) return list;
    return { ...list, places: [...list.places, edit.place] };
  }
  const { id } = edit;
  const index = list.places.findIndex(place => place.id === id);
  if (index === -1) return list;
  const homeId = list.homeId === id ? null : list.homeId;
  const shown = list.hiddenIds.filter(item => item !== id);
  switch (edit.action) {
    case "home":
      return { ...list, homeId: list.homeId === id ? null : id, hiddenIds: shown };
    case "visibility":
      return { ...list, homeId, hiddenIds: list.hiddenIds.includes(id) ? shown : [...shown, id] };
    case "remove":
      return { places: list.places.filter(place => place.id !== id), homeId, hiddenIds: shown };
    case "up":
    case "down": {
      const to = index + (edit.action === "up" ? -1 : 1);
      if (to < 0 || to >= list.places.length) return list;
      const places = list.places.slice();
      [places[index], places[to]] = [places[to], places[index]];
      return { ...list, places };
    }
  }
}
