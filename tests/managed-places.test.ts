import { describe, expect, it } from "vitest";
import { editPlaces, legacyPlaces, PLACE_LIMIT, startupPlace, visiblePlaces } from "@/lib/client/managed-places";
import { ATLANTA_PLACE, WEBOS_DEFAULT_PLACES } from "@/lib/places";

const places = WEBOS_DEFAULT_PLACES;
const list = { places, homeId: ATLANTA_PLACE.id, hiddenIds: [] };

describe("Weather places", () => {
  it("preserves legacy places including long lists and the active city", () => {
    const recent = Array.from({ length: 31 }, (_, i) => ({ ...ATLANTA_PLACE, id: String(i) }));
    const imported = legacyPlaces(ATLANTA_PLACE, recent);
    expect(imported.places).toEqual([...recent, ATLANTA_PLACE]);
    expect(startupPlace(imported)).toEqual(ATLANTA_PLACE);
  });

  it("keeps order and home independent, with no changes to the original", () => {
    const moved = editPlaces(list, { action: "up", id: ATLANTA_PLACE.id });
    expect(moved.places[1]).toBe(ATLANTA_PLACE);
    expect(list.places[2]).toBe(ATLANTA_PLACE);
    expect(moved.homeId).toBe(ATLANTA_PLACE.id);
    expect(editPlaces(list, { action: "up", id: places[0].id })).toBe(list);
    expect(editPlaces(moved, { action: "down", id: ATLANTA_PLACE.id })).toEqual(list);
  });

  it("clears a hidden or removed home and makes a selected home visible", () => {
    const hidden = editPlaces(list, { action: "visibility", id: ATLANTA_PLACE.id });
    expect(visiblePlaces(hidden)).not.toContain(ATLANTA_PLACE);
    expect(hidden.homeId).toBeNull();
    expect(editPlaces(hidden, { action: "home", id: ATLANTA_PLACE.id })).toEqual(list);
    expect(editPlaces(hidden, { action: "remove", id: ATLANTA_PLACE.id }).hiddenIds).toEqual([]);
    expect(editPlaces(list, { action: "remove", id: ATLANTA_PLACE.id }).homeId).toBeNull();
  });

  it("allows an empty list without repopulating samples", () => {
    const empty = { places: [], homeId: null, hiddenIds: [] };
    expect(visiblePlaces(empty)).toEqual([]);
    expect(startupPlace(empty)).toBe(ATLANTA_PLACE);
    expect(empty.places).toEqual([]);
  });

  it("distinguishes different cities with the same name and enforces capacity without evicting", () => {
    const other = { ...ATLANTA_PLACE, id: "texas", admin1: "TX" };
    expect(editPlaces(list, { action: "add", place: other }).places.at(-1)).toBe(other);
    expect(editPlaces(list, { action: "add", place: ATLANTA_PLACE })).toBe(list);
    const full = { ...list, places: Array.from({ length: PLACE_LIMIT }, (_, i) => ({ ...other, id: String(i) })) };
    expect(editPlaces(full, { action: "add", place: ATLANTA_PLACE })).toBe(full);
  });
});
