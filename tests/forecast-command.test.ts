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

it.each([
  ["2026-12-20T03:20:00Z","2026-12-19","2026-12-20"],
  ["2026-03-08T05:05:00Z","2026-03-08","2026-03-09"],
  ["2026-11-01T04:10:00Z","2026-11-01","2026-11-02"],
])("uses the forecast city's local calendar at %s and distinguishes zero and missing rain chances",async (now,today,tomorrow) => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(now));
    const place={name:"Cedartown",admin1:"GA",countryCode:"US",id:"city",lat:34,lon:-85};
    const weather=vi.fn(async()=>({
      current:{time:"2026-01-01T18:00:00-05:00",temperature:11,kind:"clear"},hourly:[],
      timezone:"America/New_York",provider:"nws",freshness:{stale:true},
      daily:[0,70,null,100,-2,101,undefined].map((value,i)=>({
        date:i===0?today:tomorrow,source:"forecast",min:-1,max:14,kind:"cloudy",precipitationProbability:value,
      })),
    }));
    const response=await forecast({city:"Cedartown, Georgia"}, {places:[place]} as unknown as Prefs,
      {weather} as unknown as WeatherServices, new AbortController().signal, vi.fn());
    expect(response).toMatchObject({place:"Cedartown, GA, US",today,tomorrow,stale:true,
      daily:[0,70,null,100,null,null,null].map(precipitationProbability=>({minC:-1,maxC:14,precipitationProbability}))});
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  ["Cedartown GA", "Cedartown GA", "Cedartown", "GA"],
  ["Cedartown Georgia", "Cedartown Georgia", "Cedartown", "GA"],
  ["Cedartown, Georgia", "Cedartown", "Cedartown", "GA"],
  ["Cedartown, GA", "Cedartown", "Cedartown", "GA"],
  ["Portland Maine", "Portland Maine", "Portland", "ME"],
  ["Charleston West Virginia", "Charleston West Virginia", "Charleston", "WV"],
])("accepts already qualified results for %s without a redundant lookup",async (city,request,name,admin1)=>{
  const selected={name,admin1,countryCode:"US",id:"local",lat:34,lon:-85};
  const places=vi.fn(async()=>[selected]);
  const weather=vi.fn(async()=>({current:{},daily:[],hourly:[]}));
  const response=await forecast({city},{places:[],locale:"en"} as unknown as Prefs,
    {weather,places} as unknown as WeatherServices,new AbortController().signal,vi.fn());
  expect(places).toHaveBeenCalledExactlyOnceWith(request,"en",expect.any(AbortSignal));
  expect(weather).toHaveBeenCalledTimes(1);
  expect(response).toMatchObject({place:name+", "+admin1+", US"});
});

it("prioritizes literal names and refuses ambiguous or foreign suffix matches",async()=>{
  const row={name:"Portland",admin1:"ME",countryCode:"US",id:"maine",lat:1,lon:2};
  const literal={...row,name:"Portland Maine",admin1:"TX",id:"literal"};
  const places=vi.fn().mockResolvedValueOnce([row,literal])
    .mockResolvedValueOnce([row,{...row,id:"second"}])
    .mockResolvedValueOnce([{...row,admin1:"Ontario",countryCode:"CA"}]);
  const weather=vi.fn(async()=>({current:{},daily:[],hourly:[]}));
  const lookup=(city:string)=>forecast({city},{places:[],locale:"en"} as unknown as Prefs,
    {weather,places} as unknown as WeatherServices,new AbortController().signal,vi.fn());
  expect(await lookup("Portland Maine")).toMatchObject({place:"Portland Maine, TX, US"});
  expect(await lookup("Portland ME")).toEqual({choices:["Portland, ME, US (1)","Portland, ME, US (2)"]});
  expect(await lookup("Portland CA")).toEqual({choices:["Portland, Ontario, CA"]});
  expect(weather).toHaveBeenCalledTimes(1);
  expect(places).toHaveBeenCalledTimes(3);
});
