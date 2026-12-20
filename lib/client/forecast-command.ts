import type { Place, Prefs, WeatherSnapshot } from "../types";
import { todayKey, addDays } from "../time";
import type { WeatherServices } from "./runtime";

export interface ForecastCommands {
  register(descriptor: object, handler: (args: unknown, context?: {signal?: AbortSignal}) => Promise<object>): () => void;
}

const unavailable = {error: "Weather unavailable. Try again."};
const cancelled = {error: "Weather request cancelled."};
const missing = {error: "Place not found. Include the region or country."};
const fold = (value: string) => value.trim().normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export function regionLabel(place: Place) {
  return [place.name, place.admin1, place.country || place.countryCode].filter(Boolean).join(", ");
}

// Match the labels returned by the shared Weather Places account adapter.
function options(places: Place[], saved: boolean) {
  const names = places.map(p => saved && places.filter(q => fold(p.name) === fold(q.name)).length === 1
    ? p.name : regionLabel(p));
  return names.map((name, i) => ({
    place: places[i],
    label: names.indexOf(name) === names.lastIndexOf(name)
      ? name : name + " (" + names.slice(0, i + 1).filter(n => n === name).length + ")",
  }));
}

// GeoNames returns US postal codes, while saved places may use full state names.
const states = [
  "AL Alabama","AK Alaska","AZ Arizona","AR Arkansas","CA California","CO Colorado","CT Connecticut",
  "DE Delaware","DC District of Columbia","FL Florida","GA Georgia","HI Hawaii","ID Idaho","IL Illinois",
  "IN Indiana","IA Iowa","KS Kansas","KY Kentucky","LA Louisiana","ME Maine","MD Maryland",
  "MA Massachusetts","MI Michigan","MN Minnesota","MS Mississippi","MO Missouri","MT Montana",
  "NE Nebraska","NV Nevada","NH New Hampshire","NJ New Jersey","NM New Mexico","NY New York",
  "NC North Carolina","ND North Dakota","OH Ohio","OK Oklahoma","OR Oregon","PA Pennsylvania",
  "RI Rhode Island","SC South Carolina","SD South Dakota","TN Tennessee","TX Texas","UT Utah",
  "VT Vermont","VA Virginia","WA Washington","WV West Virginia","WI Wisconsin","WY Wyoming",
  "PR Puerto Rico","VI United States Virgin Islands","GU Guam","AS American Samoa","MP Northern Mariana Islands",
].map(s => [fold(s.slice(0,2)), fold(s.slice(3))]);
// Check West Virginia before Virginia when the user omits a comma.
const stateSuffixes = states.flat().sort((a,b) => b.length - a.length);
const countries = new Intl.DisplayNames(["en"], {type:"region"});
const usa = ["us","usa","united states","united states of america","u.s.","u.s.a."];

function regions(place: Place) {
  const code = place.countryCode?.toUpperCase() || "";
  const aliases = [place.admin1 || "", place.country || "", code].map(fold);
  if (/^[A-Z]{2}$/.test(code)) aliases.push(fold(countries.of(code) || ""));
  if (aliases.slice(1).some(a => usa.includes(a))) {
    aliases.push(...usa, ...(states.find(pair => pair.includes(aliases[0])) || []));
  }
  return aliases;
}

function match(query: string, places: Place[], saved: boolean) {
  const choices = options(places, saved);
  if (query.includes(",") || / \(\d+\)$/.test(query)) {
    // Accents can distinguish different towns in the same region. Resolve a
    // full label first, and never pick the first of several folded matches.
    const exact = choices.filter(item => item.label === query);
    if (exact.length) return exact.length === 1 ? exact[0].place : exact;
    const equivalent = choices.filter(item => fold(item.label) === fold(query));
    if (equivalent.length) return equivalent.length === 1 ? equivalent[0].place : equivalent;
  }
  const [city, ...parts] = query.split(",").map(fold);
  const matches = choices.filter(({place}) =>
    fold(place.name) === city && parts.every(part => part && regions(place).includes(part)));
  if (!matches.length) return null;
  return matches.length === 1 ? matches[0].place : matches;
}

export const descriptor = {
  id: "forecast",
  description: "Show Weather for a named city or visible saved place. Ask the user to choose when multiple labels are returned.",
  parameters: {type: "object", properties: {city: {type: "string", minLength: 2, maxLength: 120}},
    required: ["city"], additionalProperties: false},
};

export async function forecast(args: unknown, prefs: Prefs, services: WeatherServices, signal: AbortSignal,
    display: (place: Place, data: WeatherSnapshot) => void, offered?: Map<string, Place>,
    isCurrent?: () => boolean) {
  // A selection belongs to one Weather window and the very next command.
  // Neither the ID nor any other place data is part of the public choices.
  const input = args && typeof args === "object" && "city" in args && Object.keys(args).length === 1
    ? args.city : null;
  const city = typeof input === "string" ? input.trim() : "";
  const chosen = offered?.get(city);
  offered?.clear();
  if (typeof input !== "string" || input.length > 120 || !/\p{L}/u.test(input) ||
      /[\u0000-\u001f]/.test(input) || city.length < 2) return missing;
  const active = () => {
    if (signal.aborted) return false;
    try { return isCurrent === undefined || isCurrent() === true; }
    catch { return false; }
  };
  try {
    if (!active()) return cancelled;
    const fields = city.split(",").map(value => value.trim());
    if (fields[0].length < 2 || fields.some(value => !value)) return missing;
    const saved = prefs.places.filter(p => p.id !== "device");
    let place = chosen ?? match(city, saved, true);
    // A single saved spelling can hide another town whose full public
    // label differs only by accents. Check the index for that spelling.
    if (!chosen && place && !Array.isArray(place) && fields.length >= 3 &&
        fields[0].normalize().toLowerCase() !== place.name.split(",")[0].trim().normalize().toLowerCase()) {
      place = null;
    }
    if (!place) {
      // Filter explicit US states before the service's eight-result limit.
      // A city-only page can omit one or both of two identically named towns.
      const numbered = fields.length === 3 && /^US \([1-9]\d{0,2}\)$/i.test(fields[2]);
      const state = fields.length === 2 || numbered || (fields.length === 3 && usa.includes(fold(fields[2])))
        ? states.find(pair => pair.includes(fold(fields[1]))) : undefined;
      const query = state ? fields[0] + ", " + state[0].toUpperCase() : fields[0];
      // A full international label may be just beyond the default page.
      // Country codes such as SC cannot safely be sent as a US state.
      if (!active()) return cancelled;
      let results = !state && fields.length >= 3
        ? await services.places(query, prefs.locale, signal, 15)
        : await services.places(query, prefs.locale, signal);
      if (!active()) return cancelled;
      place = match(state && !numbered ? query + ", US" : city, results, false);
      if (!place && state && (!numbered || !results.length)) {
        // Older indexes accept just the city. "Georgia" can also name a country.
        if (!active()) return cancelled;
        results = await services.places(fields[0], prefs.locale, signal);
        if (!active()) return cancelled;
        place = match(city, results, false);
      } else if (!place && fields.length === 1) {
        // Keep a literal name such as Lake Wisconsin ahead of a state suffix.
        const suffix = stateSuffixes.find(name => fold(city).endsWith(" " + name));
        if (suffix) {
          const base = city.slice(0,-suffix.length).trim();
          if (base.length < 2) return missing;
          if (!results.length || !results.some(p => fold(p.name) === fold(base))) {
            // Older indexes may only return "Springfield Gardens" for "Springfield GA".
            const fallback = results.length ? base + ", " + suffix.toUpperCase() : base;
            if (!active()) return cancelled;
            results = await services.places(fallback, prefs.locale, signal);
            if (!active()) return cancelled;
          }
          // Never infer a foreign country from a US state abbreviation.
          place = match(base + ", " + suffix + (suffix.length === 2 ? ", US" : ""), results, false);
        }
      }
      if (!place && results.length) place = options(results, false);
    }
    if (!active()) return cancelled;
    if (!place) return missing;
    if (Array.isArray(place)) {
      const choices = place.slice(0, 15);
      for (const item of choices) {
        if (place.filter(other => other.label === item.label).length === 1)
          offered?.set(item.label, {...item.place});
      }
      return {choices: choices.map(item => item.label)};
    }
    // Use the same Weather service as a manual visit. The response stays in this window.
    const selected = {...place};
    if (!active()) return cancelled;
    const data = await services.weather({...prefs, place: selected}, signal);
    if (!active()) return cancelled;
    const {current, provider, timezone, freshness, fetchedAt} = data;
    if (!current || !Array.isArray(data.daily) || !Array.isArray(data.hourly)) return unavailable;
    // Group by the place's calendar, including the nights the offset changes.
    // An old observation is not a clock. Unknown zones cannot supply local dates.
    let today: string | null = null;
    if (timezone) {
      try {
        const zone = new Intl.DateTimeFormat("en", {timeZone: timezone}).resolvedOptions().timeZone;
        today = todayKey(zone);
      } catch { /* Preserve the forecast without guessing a local date. */ }
    }
    const probability = (value: number | null) =>
      typeof value === "number" && value >= 0 && value <= 100 ? Math.round(value) : null;
    const result = {
      today, tomorrow: today ? addDays(today, 1) : null,
      place: regionLabel(selected), provider, timezone, issuedAt: data.forecastIssuedAt || fetchedAt,
      stale: !!freshness?.stale || Date.parse(freshness?.expiresAt || "") <= Date.now(),
      current: {time:current.time, temperatureC:current.temperature, summary:current.kind},
      daily: data.daily.filter(d => d.source === "forecast").slice(0,7).map(d =>
        ({date:d.date, minC:d.min, maxC:d.max, summary:d.kind,
          precipitationProbability:probability(d.precipitationProbability)})),
    };
    if (!active()) return cancelled;
    display(selected, data);
    return result;
  } catch {
    return active() ? unavailable : cancelled;
  }
}
