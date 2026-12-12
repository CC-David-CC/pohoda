import type { LocationStore, ManagedPlaces } from "../lib/client/managed-places";
export type { LocationStore, ManagedPlaces as SavedLocations };

// WebOS ships the same account adapter in both weather packages. The standalone
// build and anonymous windows have no dependency on the account file service.
export function createLocationStore(host?: unknown): LocationStore | null {
  const desktop = host as { storage?: { signedInSubject?: () => string | null } } | undefined;
  const owner = desktop?.storage?.signedInSubject?.();
  if (!owner) return null;
  let store: LocationStore | undefined;
  async function connect(): Promise<LocationStore> {
    if (!store) {
      const url = new URL("../weather-locations.mjs", import.meta.url);
      const module = await import(/* webpackIgnore: true */ url.href);
      store ??= module.openWeatherLocations(host, owner) as LocationStore;
    }
    return store;
  }
  return {
    load: async () => (await connect()).load(),
    save: async (value: ManagedPlaces) => (await connect()).save(value),
  };
}
