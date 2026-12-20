# Weather in WebOS

The browser build retains Pohoda’s React interface, weather scenes, themes and localization. Its entry exports synchronous `mount(host)` and `createApp(options)`. The desktop passes its normal host object and attaches the returned element. A standalone harness can instead supply a DOM element. Both receive `{ element, dispose }`. Each instance owns a React root, shadow tree, request lifetime and animation effects. Desktop preferences use the current account identity. Browser geolocation runs only from the location button and rounds its result to 0.01° before lookup or storage.

## Personalize your forecast

On the WebOS desktop, open **Weather & Maps → Weather**. Choose a visible place to visit it without changing your list. **Manage places** lets you search for a city, add the place you are viewing, move entries up or down, hide or show them, or remove them. **Default** chooses the startup city for both Weather and Weather Maps. Hiding or removing that city clears the selection. With no default, Weather starts in Atlanta.

Choose **Save to account** to apply the draft. **Cancel** or Escape discards the edits. Saved places are shared through the signed-in account’s `Weather Places.json` file. Reopen the other app to pick up a change. A failed save offers **Reload places**, which discards that draft and reads the current list. Weather will not overwrite a list it could not load. Up to 100 places are supported. A deliberately empty list stays empty.

Before the first account save, Weather offers the previous browser list or its sample cities. Visiting a city never saves or evicts a place. Visual settings stay local to this browser. Guest edits last only until the window closes. A standalone DOM mount retains its original browser preferences and recent-place behavior.

## Build and verify

Use Node 24 with npm from the repository root.


```sh
npm ci
npm run build:webos
npm test
npm run typecheck
```

For packaging, `npm run build:webos -- --outdir /absolute/build/location/dist` writes the browser module, dependency notices and a list of source input hashes to that directory. Ship `app.mjs` next to `dist/pohoda.mjs`, `dist/pohoda.mjs.LEGAL.txt`, `dist/THIRD_PARTY_LICENSES.txt` and the project LICENSE. The application embeds isolated CSS; the desktop can use `app/icon.svg` as its launcher icon. The compiled bundle is disposable.

For signed-in WebOS, package the WebOS assembly’s `assembly/viewer/weather-locations.mjs` alongside `app.mjs`. It supplies the revision-checked file adapter and read-only `list-weather-places` command. The command takes `{}` and returns visible saved names and the default name. Hidden places and coordinates stay out of the response. Guests and standalone mounts do not import this module.

After building, run these browser checks with Python Playwright and Chromium. Supply the shared adapter from the WebOS assembly. The tests use in-memory weather and file services. The GPU check requires hardware acceleration.

```sh
python3 tests/places_browser.py --adapter /path/to/WebOS/assembly/viewer/weather-locations.mjs --renderer software
python3 tests/places_browser.py --adapter /path/to/WebOS/assembly/viewer/weather-locations.mjs --renderer gpu
```

Run `npm run serve:webos` and open `/webos-demo.html` to try the standalone entry. The demo needs a compatible weather API for live data. The default WebOS service base is `/services/weather`. Its GET routes are `weather`, `places`, `places/reverse` and `history`. The types in `lib/types.ts`, `lib/history.ts` and `lib/client/runtime.tsx` describe the normalized results. An embedded caller can override the API base or inject service functions through `createApp`.

The backend selects the National Weather Service within its coverage and MET Norway internationally. Forecasts cover the returned period. The UI distinguishes observations, forecasts, stale snapshots and unavailable alerts. NOAA/NWS regional radar animation loads only when the user opens radar. The WebOS bundle uses neither the optional upstream Next server nor its Open-Meteo integrations.

In the signed-in qcodex terminal, run `webos weather "Cedartown, GA"` to display the forecast without changing home. The `forecast` command sends the place label, dates, conditions and available temperatures to qcodex. Use the place’s local `today` and `tomorrow` dates to select a forecast row. For NWS data the daily precipitation percentage is the highest published hourly chance for that local day. Zero means 0%. A missing value means the chance is unknown. Climate averages are excluded.

Pohoda is distributed under its [upstream license](LICENSE). International forecasts use MET Norway data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); WebOS normalizes the data and displays the user’s selected units. City data is derived from [GeoNames](https://www.geonames.org/) under the same license. NOAA/NWS radar frames retain their source and time labels. [MET Norway’s data policy](https://api.met.no/doc/TermsOfService) and the [NWS terms](https://www.weather.gov/disclaimer) apply to their respective services.
