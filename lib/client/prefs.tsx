"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { legacyPlaces, startupPlace, visiblePlaces, type ManagedPlaces } from "./managed-places";
import { useAppRuntime } from "@/lib/client/runtime";
import { detectLocale, isLocale, translate, type MessageKey, type MessageVars } from "@/lib/i18n";
import { ATLANTA_PLACE, FALLBACK_PLACE, WEBOS_DEFAULT_PLACES, guessPlace, samePlace } from "@/lib/places";
import { applyTheme, detectTheme, isTheme, type ThemeId } from "@/lib/theme";
import { applyStyle, DEFAULT_STYLE, isStyle, type StyleId } from "@/lib/style";
import { applyFont, DEFAULT_FONT, isFont } from "@/lib/font";
import type {
  MotionLevel,
  Place,
  PrecipUnit,
  Prefs,
  PressureUnit,
  ProviderId,
  TemperatureUnit,
  WindUnit,
} from "@/lib/types";
import { isProviderId } from "@/lib/weather/providers";

export const ICON_PACKS = [
  "outline",
  "duotone",
  "solid",
  "clay",
  "neon",
  "glass",
  "emoji",
  "pixel",
  "bubble",
  "vivid",
  "origami",
  "blueprint",
  "terminal",
  "constellation",
  "cutout",
  "etching",
  "hologram",
  "badge",
  "glitch",
] as const;

export type IconPack = (typeof ICON_PACKS)[number];

const ICON_PACK_SET = new Set<string>(ICON_PACKS);

export function isIconPack(value: unknown): value is IconPack {
  return typeof value === "string" && ICON_PACK_SET.has(value);
}

const MOTION: MotionLevel[] = ["full", "calm", "off"];
const TEMPERATURES: TemperatureUnit[] = ["c", "f"];
const WINDS: WindUnit[] = ["kmh", "ms", "mph"];
const PRESSURES: PressureUnit[] = ["hpa", "mmhg", "inhg"];
const PRECIP: PrecipUnit[] = ["mm", "in"];

export function basePrefs(embedded = false): Prefs {
  return {
    locale: "en",
    theme: "daylight",
    style: DEFAULT_STYLE,
    font: DEFAULT_FONT,
    iconPack: "duotone",
    provider: "open-meteo",
    place: FALLBACK_PLACE,
    places: embedded ? [...WEBOS_DEFAULT_PLACES] : [],
    temperature: embedded ? "f" : "c",
    wind: "kmh",
    pressure: "hpa",
    precipitation: "mm",
    motion: "full",
    keys: {},
  };
}

/** Respect the operating system on the very first visit; an explicit choice wins later. */
function initialMotion(): MotionLevel {
  if (typeof window === "undefined" || !window.matchMedia) return "full";
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "calm" : "full";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function validPlace(value: unknown): Place | null {
  const raw = asRecord(value);
  const lat = Number(raw.lat);
  const lon = Number(raw.lon);
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `geo:${lat},${lon}`,
    name: name.slice(0, 120),
    admin1: typeof raw.admin1 === "string" ? raw.admin1.slice(0, 120) : undefined,
    country: typeof raw.country === "string" ? raw.country.slice(0, 120) : undefined,
    countryCode:
      typeof raw.countryCode === "string" ? raw.countryCode.slice(0, 8) : undefined,
    lat,
    lon,
    timezone: typeof raw.timezone === "string" ? raw.timezone.slice(0, 80) : undefined,
  };
}

function normalize(input: unknown, fallback: Prefs): Prefs {
  const raw = asRecord(input);
  const place = validPlace(raw.place) ?? fallback.place;
  const places = Array.isArray(raw.places)
    ? raw.places
        .map(validPlace)
        .filter((item): item is Place => Boolean(item))
    : fallback.places;

  const keys: Partial<Record<ProviderId, string>> = {};
  const rawKeys = asRecord(raw.keys);
  for (const [id, value] of Object.entries(rawKeys)) {
    if (isProviderId(id) && typeof value === "string" && value.trim()) {
      keys[id] = value.trim().slice(0, 200);
    }
  }

  return {
    locale: isLocale(raw.locale) ? raw.locale : fallback.locale,
    theme: isTheme(raw.theme) ? raw.theme : fallback.theme,
    style: isStyle(raw.style) ? raw.style : fallback.style,
    font: isFont(raw.font) ? raw.font : fallback.font,
    iconPack: isIconPack(raw.iconPack) ? raw.iconPack : fallback.iconPack,
    provider: isProviderId(raw.provider) ? raw.provider : fallback.provider,
    place,
    places,
    temperature: TEMPERATURES.includes(raw.temperature as TemperatureUnit)
      ? (raw.temperature as TemperatureUnit)
      : fallback.temperature,
    wind: WINDS.includes(raw.wind as WindUnit) ? (raw.wind as WindUnit) : fallback.wind,
    pressure: PRESSURES.includes(raw.pressure as PressureUnit)
      ? (raw.pressure as PressureUnit)
      : fallback.pressure,
    precipitation: PRECIP.includes(raw.precipitation as PrecipUnit)
      ? (raw.precipitation as PrecipUnit)
      : fallback.precipitation,
    motion: MOTION.includes(raw.motion as MotionLevel)
      ? (raw.motion as MotionLevel)
      : fallback.motion,
    keys,
  };
}

interface PrefsContextValue {
  prefs: Prefs;
  ready: boolean;
  awaitingPlace: boolean;
  locations: ManagedPlaces | null;
  locationsUnavailable: boolean;
  reloadLocations: () => void;
  saveLocations: (draft: ManagedPlaces) => Promise<void>;
  theme: string;
  iconPack: IconPack;
  update: (patch: Partial<Prefs>) => void;
  setPlace: (place: Place) => void;
  followDevice: (pending: AbortSignal, located: () => void, failed: (denied:boolean) => void) => void;
  stopFollowing: () => void;
  addRecentPlace: (place: Place) => void;
  reset: () => void;
  t: (key: MessageKey, vars?: MessageVars) => string;
}

const PrefsContext = createContext<PrefsContextValue | null>(null);

export function PrefsProvider({ children }: { children: ReactNode }) {
  const runtime = useAppRuntime();
  const [prefs, setPrefs] = useState<Prefs>(() => basePrefs(runtime.embedded));
  const [awaitingPlace, setAwaitingPlace] = useState(!!runtime.assistantForecast);
  const [ready, setReady] = useState(false);
  const [locations, setLocations] = useState<ManagedPlaces | null>(null);
  const [locationsUnavailable, setLocationsUnavailable] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const pendingSave = useRef(false);
  // The temporary device view never enters preferences, recents or Weather Places.
  const [device, setDevice] = useState<Place | null>(null);
  const tracking = useRef<AbortController | null>(null);
  const stopFollowing = useCallback(() => {
    tracking.current?.abort();
    tracking.current = null;
    setDevice(null);
  }, []);
  useEffect(() => () => tracking.current?.abort(), []);
  const followDevice = useCallback<PrefsContextValue["followDevice"]>((pending, located, failed) => {
    stopFollowing();
    const control = new AbortController();
    tracking.current = control;
    const signal = runtime.signal ? AbortSignal.any([control.signal,runtime.signal]) : control.signal;
    const cancel = () => control.abort();
    pending.addEventListener("abort", cancel, {once:true, signal});
    let first = true;
    let timer: number | undefined;
    let due = 0;
    let latest: {lat: number; lon: number};
    let shown: typeof latest | undefined;
    signal.addEventListener("abort", () => window.clearTimeout(timer), {once:true});
    const fix = ({latitude,longitude}: {latitude:number;longitude:number}) => {
      if (signal.aborted) return;
      const lat = Math.round(latitude * 100) / 100;
      const lon = Math.round(longitude * 100) / 100;
      // Display the first cell next tick. Refinements update a single pending
      // value without moving its deadline, even under a continuous stream.
      latest = {lat, lon};
      if (timer !== undefined || (shown?.lat === lat && shown.lon === lon)) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        if (signal.aborted || (shown?.lat === latest.lat && shown.lon === latest.lon)) return;
        shown = latest;
        due = performance.now() + 1200;
        setDevice({id:"device",name:translate(prefs.locale,"place.myLocation"),...shown});
        if (first) {
          first = false;
          pending.removeEventListener("abort", cancel);
          located();
        }
      }, Math.max(0, due - performance.now()));
    };
    const error = (reason:{code?:number}) => {
      if (signal.aborted) return;
      stopFollowing();
      if (first) failed(reason.code === 1);
    };
    if (runtime.location) runtime.location.watch(fix,error,{signal});
    else if (navigator.geolocation) navigator.geolocation.getCurrentPosition(
      position => fix(position.coords), error, {enableHighAccuracy:true,timeout:12000,maximumAge:0});
    else error({});
  }, [runtime, prefs.locale, stopFollowing]);
  const reloadLocations = useCallback(() => setLoadAttempt(n => n + 1), []);
  const desktop = runtime.locationStore !== undefined;
  const browserPrefs = useRef<Prefs | null>(null);

  useEffect(() => {
    let stored: unknown = null;
    try {
      const raw = runtime.storageKey ? localStorage.getItem(runtime.storageKey) : null;
      stored = raw ? JSON.parse(raw) : null;
    } catch {
      stored = null;
    }
    const fallback: Prefs = {
      ...basePrefs(runtime.embedded),
      locale: detectLocale(),
      theme: detectTheme(),
      place: runtime.embedded ? ATLANTA_PLACE : guessPlace(),
      motion: initialMotion(),
    };
    const next = normalize({ ...asRecord(stored), ...runtime.initialPrefs }, fallback);
    let active = true;
    setReady(false);
    setLocationsUnavailable(false);
    const initialize = async () => {
      let selected = next;
      if (desktop) {
        let list: ManagedPlaces;
        try {
          const saved = await runtime.locationStore?.load();
          if (!active || runtime.signal?.aborted) return;
          list = saved ?? legacyPlaces(next.place, next.places);
          selected = { ...next, place: startupPlace(list), places: visiblePlaces(list) };
          setLocations(list);
        } catch {
          if (!active || runtime.signal?.aborted) return;
          // Browsing still works. Never overwrite an account list we couldn't read.
          setLocationsUnavailable(true);
          setLocations(null);
        }
      }
      browserPrefs.current = selected;
      setPrefs(selected);
      setReady(true);
    };
    void initialize();
    return () => { active = false; };
  }, [runtime, desktop, loadAttempt]);

  useEffect(() => {
    if (!ready) return;
    try {
      if (runtime.storageKey) {
        if (!desktop) {
          localStorage.setItem(runtime.storageKey, JSON.stringify(prefs));
        } else {
          // Keep local appearance settings separate from account locations.
          // Never copy a visited or downloaded location back into legacy storage.
          const previous = browserPrefs.current;
          if (previous && Object.keys(prefs).some(key =>
              key !== "place" && key !== "places" && prefs[key as keyof Prefs] !== previous[key as keyof Prefs])) {
            const legacy = asRecord(JSON.parse(localStorage.getItem(runtime.storageKey) ?? "{}"));
            const { place, places, ...appearance } = prefs;
            localStorage.setItem(runtime.storageKey, JSON.stringify({ ...legacy, ...appearance }));
          }
          browserPrefs.current = prefs;
        }
      }
    } catch {
      // Storage can be full or blocked; the app still works in memory.
    }
    applyTheme(prefs.theme as ThemeId, runtime.themeRoot ?? undefined);
    applyStyle(prefs.style as StyleId, runtime.themeRoot ?? undefined);
    applyFont(prefs.font as Parameters<typeof applyFont>[0], runtime.themeRoot ?? undefined);
    if (typeof document !== "undefined") {
      (runtime.themeRoot ?? document.documentElement).lang = prefs.locale;
    }
  }, [prefs, ready, runtime, desktop]);

  const update = useCallback((patch: Partial<Prefs>) => {
    setPrefs((current) => ({ ...current, ...patch }));
  }, []);

  const addRecentPlace = useCallback((place: Place) => {
    if (desktop) return;
    setPrefs((current) => ({
      ...current,
      places: [place, ...current.places.filter((item) => !samePlace(item, place))].slice(0, 6),
    }));
  }, [desktop]);

  const setPlace = useCallback((place: Place) => {
    stopFollowing();
    setAwaitingPlace(false);
    setPrefs((current) => desktop ? { ...current, place } : ({
      ...current,
      place,
      places: [place, ...current.places.filter((item) => !samePlace(item, place))].slice(0, 6),
    }));
  }, [desktop, stopFollowing]);

  const saveLocations = useCallback(async (draft: ManagedPlaces) => {
    if (!locations || !ready || locationsUnavailable || pendingSave.current || runtime.signal?.aborted) {
      throw Error("Location list unavailable");
    }
    pendingSave.current = true;
    try {
      await runtime.locationStore?.save(draft);
      if (runtime.signal?.aborted) return;
      if (draft.homeId !== locations.homeId) stopFollowing();
      if (draft.homeId && draft.homeId !== locations.homeId) setAwaitingPlace(false);
      setLocations(draft);
      setPrefs(current => ({
        ...current,
        places: visiblePlaces(draft),
        place: draft.homeId && draft.homeId !== locations.homeId ? startupPlace(draft) : current.place,
      }));
    } finally {
      pendingSave.current = false;
    }
  }, [locations, locationsUnavailable, ready, runtime, stopFollowing]);

  const reset = useCallback(() => {
    setPrefs(current => ({
      ...basePrefs(runtime.embedded),
      locale: detectLocale(),
      theme: detectTheme(),
      place: runtime.embedded ? ATLANTA_PLACE : guessPlace(),
      motion: initialMotion(),
      ...(desktop ? { place: current.place, places: current.places } : {}),
    }));
  }, [runtime.embedded, desktop]);

  const value = useMemo<PrefsContextValue>(() => {
    return {
      prefs: device ? {...prefs, place:device} : prefs, followDevice, stopFollowing,
      awaitingPlace: awaitingPlace && !device, ready, locations, locationsUnavailable, reloadLocations, saveLocations,
      theme: prefs.theme as ThemeId,
      iconPack: prefs.iconPack as IconPack,
      update,
      setPlace,
      addRecentPlace,
      reset,
      t: (key, vars) => translate(prefs.locale, key, vars),
    };
  }, [prefs, device, awaitingPlace, followDevice, stopFollowing, ready, update, setPlace, addRecentPlace, reset, locations, locationsUnavailable, reloadLocations, saveLocations]);

  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}

export function usePrefs(): PrefsContextValue {
  const value = useContext(PrefsContext);
  if (!value) throw new Error("usePrefs must be used inside PrefsProvider");
  return value;
}

export function useT() {
  return usePrefs().t;
}
