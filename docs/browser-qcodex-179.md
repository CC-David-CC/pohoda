# Weather with browser QCodex 0.179

**20 December 2026** · [Pohoda source 6ce6ae40](https://github.com/CC-David-CC/pohoda/tree/6ce6ae4035edea47ae25e65d935c6015a578b6bf) · [WebOS build instructions](../WEBOS.md)

## Check a forecast without changing Home

In **Weather & Maps → Weather**, open the city button. **Down** opens the list, the arrow keys move through it, **Enter** selects and **Esc** returns. The current forecast follows the selection. To change the startup city, choose **Manage places → Default → Save to account**. Use **Cancel** to discard edits.

In signed-in **qcodex**, choose **Open terminal**, wait for readiness and run `qcodex`. Try asking about a place outside your saved list.

> Will it rain in Portland tomorrow? Ask me which Portland if there are several. Give the local date, high and low in °F and the chance of rain. Leave Home unchanged.

If QCodex offers several places, reply in the same chat with a current number or the exact displayed label. A place button previews the forecast without sending a reply. After reopening a chat, ask for fresh choices or type the full place label. To check the app directly from guest Bash, try `webos weather "Portland, Maine"`. With several Weather windows, use `webos windows` and specify `--window NUMBER`.

## What the tool returns

The signed viewer `e0108600` offered **one Weather function**, `mcp__weather__forecast`, among 28 app functions. The [browser adapter](https://github.com/CC-David-CC/webos-qcodex/blob/de18716d6ec49d66dcc00c91184d7ac40e89d58c1914970efd3f06015f979597/weather-mcp.mjs) takes `city` and an optional Weather window number. It opens or reuses Weather without an editor link. A choice list means the forecast is still pending.

- Match `daily.date` to the place’s `today` or `tomorrow`. The [forecast command](../lib/client/forecast-command.ts) excludes climate averages and returns up to seven forecast days. Check the provider, issue time and stale flag. A missing precipitation probability means unknown. Zero means 0%.
- Pohoda supplies temperatures in °C. Desktop adds °F. The Weather window checks that the session, account and window still match before displaying the result. Working in the app can cancel a pending lookup. Finish the current dialog and check the city before asking again.

## Weather Maps and shared places

[Isobar](https://github.com/CC-David-CC/isobar/blob/2a2d1987acd39554c07c8472c57a5e23fefe0770/WEBOS.md) owns **Weather Maps**. Search or tap the map, then use **Saved places → Visit** or **Set as Home**. Both apps read `Weather Places.json` through the [shared adapter](https://github.com/CC-David-CC/WebOS/blob/12f69a08059add02c2d55c896c86af15d8858b2f/assembly/viewer/weather-locations.mjs). Reopen the other app to see saved changes. The read-only host command `list-weather-places` and manual map controls sit outside the 274-function QCodex review catalog.

## Build and evidence

WebOS builds the React entry with `npm run build:webos` and packages [app.mjs](../app.mjs), its bundle and the places adapter. The [viewer builder](https://github.com/CC-David-CC/WebOS/blob/12f69a08059add02c2d55c896c86af15d8858b2f/scripts/build_viewer.mjs) supports `--weather enabled` for previews. The browser uses the WebOS weather and places services. Native CLI installation alone provides no Weather window.

- **Isolated ARM64** selected the intended Portland by number or label with a scripted provider. A contradictory model selection left the question open. [Unit tests](../tests/forecast-command.test.ts) cover regional names, local dates and missing data. The [browser fixture](../tests/forecast_browser.py) exercises cancellation and a stale host.
- **Local graphics** checks used Intel UHD 620 and SwiftShader at 320, 390 and 1366 CSS pixels for the city picker. Shared places also had keyboard and emulated touch coverage.
- **Still open** on `e0108600` are a signed natural-language forecast checked against the displayed city, units, local date and unchanged Home, plus a physical phone run.
