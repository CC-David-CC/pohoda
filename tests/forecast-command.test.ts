import { expect, it, vi } from "vitest";
import { forecast } from "../lib/client/forecast-command";
import type { WeatherServices } from "../lib/client/runtime";
import type { Prefs } from "../lib/types";

const candidates = ["OR","ME","TX"].map(admin1 =>
  ({name:"Portland", id:admin1, admin1, countryCode:"US", lat:1, lon:2}));

async function query(city: string) {
  const places = vi.fn(async (name: string) => name === "Portland" ? candidates :
    name === "Charleston" ? [{name,id:"wv",admin1:"WV",countryCode:"US",lat:1,lon:2}] : []);
  const weather = vi.fn(async () => ({current:{temperature:9},daily:[],hourly:[]}));
  const display = vi.fn();
  const response = await forecast({city}, {places:[],locale:"en"} as unknown as Prefs,
    {places,weather} as unknown as WeatherServices, new AbortController().signal, display);
  return {response, places, weather, display};
}

it.each([
  ["Portland, Maine", "ME"], ["Portland Maine", "ME"], ["Portland, ME, United States", "ME"],
  ["Portland, Maine, USA", "ME"], ["Portland, Oregon", "OR"], ["Portland, Texas", "TX"],
])("matches %s to its postal region", async (city, region) => {
  const {response, weather, display} = await query(city);
  expect(response).toMatchObject({place:"Portland, " + region + ", US"});
  expect(weather).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledWith(expect.objectContaining({admin1:region}),expect.anything());
});

it.each(["Portland", "Portland, US", "Portland, XX"])("clarifies %s before forecasting", async city => {
  const {response, weather, display} = await query(city);
  expect(response).toEqual({choices:["Portland, OR, US","Portland, ME, US","Portland, TX, US"]});
  expect(weather).not.toHaveBeenCalled();
  expect(display).not.toHaveBeenCalled();
});

it.each(["Portland, ME\n", "Portland,,US", ",Maine", "12.345, -43.210"])("rejects malformed %j locally", async city => {
  const {response, places, weather} = await query(city);
  expect(response).toHaveProperty("error");
  expect(places).not.toHaveBeenCalled();
  expect(weather).not.toHaveBeenCalled();
});

it("checks West Virginia before the shorter Virginia suffix", async () => {
  const {response,places} = await query("Charleston West Virginia");
  expect(places.mock.calls.map(([name]) => name)).toEqual(["Charleston West Virginia","Charleston"]);
  expect(response).toMatchObject({place:"Charleston, WV, US"});
});
