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
  ["Cedartown, Georgia", "Cedartown, GA", "Cedartown", "GA"],
  ["Cedartown, GA", "Cedartown, GA", "Cedartown", "GA"],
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

const usCity = (name:string,admin1:string) => ({name,id:name+admin1,admin1,countryCode:"US",lat:1,lon:2});
const firstPage = (name:string) => ["MO","MA","IL","OR","OH","VA","PA","TN"].map(state=>usCity(name,state));
function lookupWith(placePages: ReturnType<typeof usCity>[][], controller=new AbortController()) {
  const places=vi.fn(async (_query:string,_locale:string,_signal:AbortSignal)=>placePages.shift() || []);
  const weather=vi.fn(async ()=>({current:{},daily:[],hourly:[]}));
  const display=vi.fn();
  const run=(city:string)=>forecast({city},{places:[],locale:"en"} as unknown as Prefs,
    {places,weather} as unknown as WeatherServices,controller.signal,display);
  return {run,places,weather,display,signal:controller.signal};
}

it.each([
  ["Springfield, GA","Springfield"],["Franklin, Georgia","Franklin"],["Franklin, GA, US","Franklin"],
  ["Springfield, Georgia, United States","Springfield"],["Springfield GA","Springfield"],
])("matches an explicit state beyond the first page or a literal prefix for %s",async (query,name)=>{
  const city=usCity(name,"GA");
  const page=[city,usCity(name+" Springs","GA")];
  const prefix=query==="Springfield GA";
  const {run,places,weather,display,signal}=lookupWith(prefix?[[usCity("Springfield Gardens","NY")],page]:[page]);
  expect(await run(query)).toMatchObject({place:name+", GA, US"});
  expect(places.mock.calls.map(([name])=>name)).toEqual(prefix?[query,name+", GA"]:[name+", GA"]);
  expect(places.mock.calls.every(([,locale,sig])=>locale==="en" && sig===signal)).toBe(true);
  expect(weather).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({place:city}),signal);
  expect(display).toHaveBeenCalledExactlyOnceWith(city,expect.anything());
});

it("preserves international names, literal matches and ambiguity",async ()=>{
  for (const [query,name,region] of [
    ["Springfield, IL","Springfield","IL"], ["Springfield","Springfield",null],
    ["Springfield, GA, CA","Springfield",null], ["Springfield, US","Springfield",null],
    ["Rome, 07, IT","Rome","07"],
  ] as const) {
    const rows=firstPage(name);
    if(name==="Rome") rows[0]={...usCity("Rome","07"),countryCode:"IT"};
    const {run,places,weather}=lookupWith([rows]);
    const result=await run(query);
    expect(places).toHaveBeenCalledTimes(1);
    expect(weather).toHaveBeenCalledTimes(region ? 1 : 0);
    if(!region) expect(result).toHaveProperty("choices");
    else expect(result).toHaveProperty("place",name+", "+region+", "+(name==="Rome"?"IT":"US"));
  }
  for(const query of ["Tbilisi, Georgia","Tbilisi Georgia"]){
    const {run,places}=lookupWith([[],[{...usCity("Tbilisi","51"),countryCode:"GE"}]]);
    expect(await run(query)).toMatchObject({place:"Tbilisi, 51, GE"});
    expect(places).toHaveBeenCalledTimes(2);
  }
});

it("falls back once for older services and ignores cancelled results",async ()=>{
  const city=usCity("Franklin","GA");
  const legacy=lookupWith([[],[city]]);
  expect(await legacy.run("Franklin, Georgia")).toMatchObject({place:"Franklin, GA, US"});
  expect(legacy.places.mock.calls.map(([name])=>name)).toEqual(["Franklin, GA","Franklin"]);
  for (const rows of [[],[usCity("Franklin Springs","GA")],[usCity("Franklin","NY")]]) {
    const {run,places,weather,display}=lookupWith([rows,firstPage("Franklin")]);
    expect(await run("Franklin, GA")).toHaveProperty("choices");
    expect(places).toHaveBeenCalledTimes(2);
    expect(weather).not.toHaveBeenCalled();
    expect(display).not.toHaveBeenCalled();
  }
  const controller=new AbortController();
  const {run,places,weather,display}=lookupWith([],controller);
  places.mockResolvedValueOnce([]).mockImplementationOnce(async()=>{
    controller.abort();
    return [city];
  });
  expect(await run("Franklin, GA")).toEqual({error:"Weather request cancelled."});
  expect(places).toHaveBeenCalledTimes(2);
  expect(weather).not.toHaveBeenCalled();
  expect(display).not.toHaveBeenCalled();
});

it("reopens only the exact duplicate label on a filtered page",async ()=>{
  const city=usCity("Salem","AR");
  const twin={...city,id:"other"};
  const page=[city,twin];
  const {run,places,display,weather}=lookupWith([page,page,page]);
  expect(await run("Salem, AR")).toEqual({choices:["Salem, AR, US (1)","Salem, AR, US (2)"]});
  expect(await run("Salem, AR, US (2)")).toMatchObject({place:"Salem, AR, US"});
  expect(await run("Salem, AR, US (3)")).toHaveProperty("choices");
  expect(places).toHaveBeenCalledTimes(3);
  expect(weather).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledExactlyOnceWith(twin,expect.anything());
});

const accentPair = [
  {name:"José Bonifácio", admin1:"27", countryCode:"BR", id:"geonames:3459667", lat:1, lon:2},
  {name:"Jose Bonifacio", admin1:"27", countryCode:"BR", id:"geonames:11962391", lat:3, lon:4},
];
const accentLabels = accentPair.map(p => p.name + ", 27, BR");

it.each([0, 1])("selects exact label %i regardless of accent-folded ordering", async i => {
  for (const page of [accentPair, [...accentPair].reverse()]) {
    const {run,weather,display,signal} = lookupWith([page]);
    expect(await run(accentLabels[i])).toMatchObject({place:accentLabels[i]});
    expect(weather).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({place:accentPair[i]}),signal);
    expect(display).toHaveBeenCalledExactlyOnceWith(accentPair[i],expect.anything());
  }
});

it.each(["Jose Bonifacio", "José Bonifacio, 27, BR", "Jose Bonifácio, 27, BR",
  "Jose Bonifacio, 28, BR", "Jose Bonifac, 27, BR", "Jose Bonifacio, 27, BR (2)"])(
  "asks instead of taking a nearby or ambiguous result for %s", async name => {
    const {run,weather,display} = lookupWith([accentPair]);
    expect(await run(name)).toEqual({choices:accentLabels});
    expect(weather).not.toHaveBeenCalled();
    expect(display).not.toHaveBeenCalled();
  });

it("keeps a unique folded match but never prefers the first of two saved choices", async () => {
  const {run,display} = lookupWith([[accentPair[0]]]);
  expect(await run("jose bonifacio, 27, BR")).toMatchObject({place:accentLabels[0]});
  expect(display).toHaveBeenCalledExactlyOnceWith(accentPair[0],expect.anything());
  const saved = {places:accentPair,locale:"en"} as unknown as Prefs;
  const places = vi.fn(), weather = vi.fn(async () => ({current:{},daily:[],hourly:[]}));
  const command = (city:string) => forecast({city}, saved, {places,weather} as unknown as WeatherServices,
    new AbortController().signal, vi.fn());
  expect(await command("José Bonifacio, 27, BR")).toEqual({choices:accentLabels});
  expect(await command(accentLabels[1])).toMatchObject({place:accentLabels[1]});
  expect(weather).toHaveBeenCalledTimes(1);
  expect(places).not.toHaveBeenCalled();
});

it.each([["Richmond","TAS","NZ"],["Victoria","26","SC"]])(
  "finds a fully qualified ninth %s in a single lookup", async (name,admin1,countryCode) => {
    const city={...usCity(name,admin1),countryCode};
    const places=vi.fn(async (_q:string, _locale:string, _signal:AbortSignal, count=8) =>
      [...firstPage(name),city].slice(0,count));
    const weather=vi.fn(async () => ({current:{},daily:[],hourly:[]}));
    const display=vi.fn(), controller=new AbortController();
    const label = [name,admin1,countryCode].join(", ");
    const result=await forecast({city:label}, {places:[],locale:"en"} as unknown as Prefs,
      {places,weather} as unknown as WeatherServices,controller.signal,display);
    expect(result).toMatchObject({place:label});
    expect(places).toHaveBeenCalledExactlyOnceWith(name,"en",controller.signal,15);
    expect(display).toHaveBeenCalledExactlyOnceWith(city,expect.anything());
  });

it("uses the offered ID once even if the lookup order changes", async () => {
  const town=usCity("Springfield","PA");
  const twin={...town,id:"second",lat:5};
  const places=vi.fn().mockResolvedValueOnce([town,twin]).mockResolvedValueOnce([twin,town]);
  const weather=vi.fn(async () => ({current:{},daily:[],hourly:[]}));
  const display=vi.fn(), signal=new AbortController().signal;
  const offered=new Map();
  const select=(city:string)=>forecast({city},{places:[],locale:"en"} as unknown as Prefs,
    {weather,places} as unknown as WeatherServices,signal,display,offered);
  const label="Springfield, PA, US (2)";
  expect(await select("Springfield, PA")).toEqual({choices:["Springfield, PA, US (1)",label]});
  expect(weather).not.toHaveBeenCalled();
  expect(await select(label)).toMatchObject({place:"Springfield, PA, US"});
  expect(places).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledExactlyOnceWith(twin,expect.anything());
  expect(offered.size).toBe(0);
  expect(await select(label)).toMatchObject({place:"Springfield, PA, US"});
  expect(places).toHaveBeenCalledTimes(2);
  expect(display).toHaveBeenLastCalledWith(town,expect.anything());
});

it("does not reuse a choice across windows, cancellation or invalid requests", async () => {
  const places=vi.fn(async () => accentPair);
  const weather=vi.fn(async () => ({current:{},daily:[],hourly:[]}));
  const offered=new Map(), other=new Map(), display=vi.fn();
  const select=(args:unknown,choices=offered,signal=new AbortController().signal)=>
    forecast(args,{places:[],locale:"en"} as unknown as Prefs,
      {weather,places} as unknown as WeatherServices,signal,display,choices);
  const query={city:"Jose Bonifacio"};
  expect(await select(query)).toEqual({choices:accentLabels});
  expect(await select({city:accentLabels[0]},other)).toMatchObject({place:accentLabels[0]});
  expect(places).toHaveBeenCalledTimes(2);
  expect(await select({city:accentLabels[1]},offered,AbortSignal.abort())).toEqual({error:"Weather request cancelled."});
  expect(offered.size).toBe(0);
  expect(await select(query)).toEqual({choices:accentLabels});
  expect(await select({city:accentLabels[1],id:accentPair[0].id})).toHaveProperty("error");
  expect(offered.size).toBe(0);
  expect(weather).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledTimes(1);
});

it("does not let a saved accent variant hide an exact public label", async () => {
  const places=vi.fn(async () => accentPair);
  const weather=vi.fn(async () => ({current:{},daily:[],hourly:[]}));
  const display=vi.fn();
  const prefs={places:[accentPair[0]],locale:"en"} as unknown as Prefs;
  const select=(city:string)=>forecast({city},prefs,{weather,places} as unknown as WeatherServices,
    new AbortController().signal,display);
  expect(await select(accentLabels[0])).toMatchObject({place:accentLabels[0]});
  expect(places).not.toHaveBeenCalled();
  expect(await select(accentLabels[1])).toMatchObject({place:accentLabels[1]});
  expect(display).toHaveBeenLastCalledWith(accentPair[1],expect.anything());
  expect(places).toHaveBeenCalledTimes(1);
});

it.each(["lookup", "ambiguous", "fallback", "forecast"])(
  "drops a %s response when the mounted owner expires before an abort or render", async phase => {
    let current = true;
    const places = vi.fn(async () => {
      if (phase !== "forecast") current = false;
      return phase === "fallback" ? [] : candidates;
    });
    const weather = vi.fn(async () => {
      current = false;
      return {current:{},daily:[],hourly:[]};
    });
    const signal = new AbortController().signal, display = vi.fn(), offered = new Map();
    const city = phase === "ambiguous" ? "Portland" : "Portland, Maine";
    const reply = await forecast({city}, {places:[],locale:"en"} as unknown as Prefs,
      {places,weather} as unknown as WeatherServices, signal, display, offered, () => current);
    expect(signal.aborted).toBe(false);
    expect(reply).toEqual({error:"Weather request cancelled."});
    expect(places).toHaveBeenCalledTimes(1);
    expect(weather).toHaveBeenCalledTimes(phase === "forecast" ? 1 : 0);
    expect(offered.size).toBe(0);
    expect(display).not.toHaveBeenCalled();
  });

it("clears stale offers and allows a fresh selection on a current mount", async () => {
  const places = vi.fn(async () => candidates);
  const weather = vi.fn(async () => ({current:{},daily:[],hourly:[]}));
  const display = vi.fn(), offered = new Map(), signal = new AbortController().signal;
  const ask = (city:string, current:boolean) => forecast({city}, {places:[],locale:"en"} as unknown as Prefs,
    {places,weather} as unknown as WeatherServices, signal, display, offered, () => current);
  const label = "Portland, ME, US";
  expect(await ask("Portland",true)).toHaveProperty("choices");
  expect(offered.has(label)).toBe(true);
  expect(await ask(label,false)).toEqual({error:"Weather request cancelled."});
  expect(offered.size).toBe(0);
  expect(weather).not.toHaveBeenCalled();
  expect(display).not.toHaveBeenCalled();
  expect(await ask("Portland",true)).toHaveProperty("choices");
  expect(await ask(label,true)).toMatchObject({place:label});
  expect(places).toHaveBeenCalledTimes(2);
  expect(weather).toHaveBeenCalledTimes(1);
  expect(display).toHaveBeenCalledExactlyOnceWith(candidates[1],expect.anything());
});
