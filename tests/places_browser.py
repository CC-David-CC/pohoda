"""Exercise a built WebOS Weather module and its shared adapter without a server."""
import argparse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "http://127.0.0.1:8131/"
SHELL = """<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%}</style>
<body><script type=module>
import {createApp} from './app.mjs';
const oslo={id:"oslo",name:"Oslo",lat:59.91,lon:10.75,country:"Norway"};
const paris={id:"paris",name:"Paris",lat:48.86,lon:2.35,country:"France"};
const seattle={id:"seattle",name:"Seattle",lat:47.61,lon:-122.33,admin1:"WA",country:"United States"};
window.state={saved:{schema:"webos-weather-places/1",places:[oslo,paris],homeId:"paris",hiddenIds:[]},
 writes:0,visits:[],revision:1,geo:0};
navigator.geolocation.getCurrentPosition=()=>state.geo++;
function file() {
 const data=new TextEncoder().encode(JSON.stringify(state.saved));
 return {data,bytes:data.length,sha256:state.revision.toString(16).padStart(64,'0'),acceptedRevision:state.revision};
}
const files={
 async version(path){
  if(path!=="Weather Places.json"||state.failRead) throw Error("Offline");
  if(!state.saved) throw Object.assign(Error("Missing"),{status:404});
  return file();
 },
 async read(){return file()},
 async write(path,payload,previous,options){
  if(path!=="Weather Places.json" || previous!==(state.saved?file().sha256:null) ||
    (state.saved&&options.previousRevision!==state.revision)) throw Object.assign(Error("Stale"),{status:409});
  state.writes++;state.saved=JSON.parse(payload);state.revision++;
  return file();
 }
};
const mount=createApp({initialPrefs:{motion:"off",locale:"en"},services:{
 async weather({place}){
  state.visits.push(place.name);
  state.last=place;
  if (state.offline) throw Error("Failed to fetch");
  const now=new Date().toISOString();
  const current={time:now,temperature:18,kind:"clear",isDay:true,feelsLike:18,humidity:50,precipitationProbability:10,windSpeed:10,
   windGust:15,windDirection:135,pressure:1012,cloudCover:0,precipitation:0,visibility:24000,uvIndex:3,dewPoint:8};
  return {place,provider:"nws",fetchedAt:now,timezone:"UTC",utcOffsetSeconds:0,current,
   hourly:[current],daily:[{date:now.slice(0,10),kind:"clear",max:21,min:9,source:"forecast",
   sunrise:null,sunset:null,precipitation:0}],climateDays:0,forecastDays:1,notes:[]};
 },
 async places(query){
   if(query==="Slow")await new Promise(resolve=>state.release=resolve);
   if(query==="Portland")return ["Oregon","Maine"].map((admin1,i)=>({name:"Portland",admin1,
       id:"port"+i,countryCode:"US",lat:45-i,lon:-120+i}));
   return query.toLowerCase().startsWith("sea")?[seattle]:[]},
 async history(){return []},
}});
window.start=(kind="owner")=>{
 state.life?.abort();
 state.instance?.dispose();
 const life=state.life=new AbortController(),owner=kind==="owner"?"fixture-owner":null;
 const host={w:{recordContext:{assistantForecast:kind==="assistant"}},signal:life.signal,setTitle:value=>state.title=value,location:{
   watch(fix,error,{signal}){window.geo={fix,error,signal};}
 },commands:{register(spec,callback){
   if(spec.id==="forecast"){window.forecast=callback;return ()=>{delete window.forecast};}
   if(spec.id!=="list-weather-places")throw Error("Unexpected command");
   window.listPlaces=callback;return ()=>{delete window.listPlaces};
 }},storage:{
  signedInSubject:()=>owner,async accountFileContext(){return {owner,files,valid:()=>!life.signal.aborted}}
 }};
 if(state.commandGuard)host.documentOperations=state.commandGuard;
 state.instance=mount(kind==="standalone"?document.body:host);
 if(kind!=="standalone"){
   const element=state.instance.element;
   element.style.setProperty("--title-height","48px");
   element.style.top="48px";
   document.body.append(element);
 }
};
start();
</script>"""


def run(browser, adapter, width, capture, renderer):
    ctx = browser.new_context(viewport={"width": width, "height": 844 if width < 500 else 810},
                              service_workers="block", has_touch=width < 500, is_mobile=width < 500)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)[:120]))

    def route(req):
        url = req.request.url
        if url == ORIGIN:
            return req.fulfill(body=SHELL, content_type="text/html")
        for name, path in (("dist/pohoda.mjs", ROOT / "dist/pohoda.mjs"),
                           ("app.mjs", ROOT / "app.mjs"), ("weather-locations.mjs", adapter)):
            if url == ORIGIN + name:
                return req.fulfill(path=path, content_type="text/javascript")
        req.abort()

    def button(label):
        return page.get_by_role("button", name=label, exact=True)

    def shot(tag):
        if capture:
            page.screenshot(path=capture / f"{width}-{tag}.png", animations="disabled")
        assert not errors, errors

    def manage():
        if width < 500:
            button("Manage places").tap()
        else:
            button("Manage places").press("Enter")
        page.get_by_role("dialog").wait_for()

    def finish():
        button("Save to account").click()
        expect(page.get_by_role("dialog")).to_have_count(0)

    def current(city):
        expect(page.locator(".place-pill .place-name")).to_have_text({"Seattle":"Seattle, WA","Atlanta":"Atlanta, GA","Sacramento":"Sacramento, CA"}.get(city, city))
        page.locator(".hero").wait_for()

    page.route("**/*", route)
    try:
        page.goto(ORIGIN)
        current("Paris")
        actual = page.evaluate("""() => {
          const gl=document.createElement('canvas').getContext('webgl2');
          return gl?.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
        }""")
        assert actual and (("SwiftShader" in actual) == (renderer == "software")), actual
        print(width, actual)
        assert page.evaluate("state.visits") == ["Paris"]
        assert page.evaluate("localStorage.length===0&&state.writes===0")
        shot("start")
        button("Oslo, Norway").click()
        current("Oslo")
        manage()
        expect(button("Default Paris, France")).to_have_attribute("aria-pressed", "true")
        button("Remove Oslo, Norway").click()
        button("Cancel").click()
        expect(button("Manage places")).to_be_focused()
        assert page.evaluate("state.writes===0")
        manage()
        field = page.get_by_role("searchbox")
        field.fill("notfound")
        expect(page.get_by_text("No places found.", exact=False)).to_be_visible()
        field.fill("Seattle")
        page.locator(".place-list button").filter(has_text="Seattle").click()
        button("Default Seattle, WA, United States").click()
        button("Move up Seattle, WA, United States").click()
        button("Hide Oslo, Norway").click()
        shot("draft")
        assert not page.locator(".modal-body").evaluate("e=>e.scrollWidth>e.clientWidth")
        finish()
        current("Seattle")
        assert page.evaluate("state.saved.places.map(p=>p.id)") == ["oslo", "seattle", "paris"]
        assert page.evaluate("state.writes===1&&localStorage.length===0")
        assert page.evaluate("listPlaces({})") == {"places":["Seattle","Paris"], "home":"Seattle"}
        button("Paris, France").click()
        current("Paris")
        page.evaluate("start()")
        current("Seattle")
        expect(button("Oslo, Norway")).to_have_count(0)
        manage()
        button("Show Oslo, Norway").click()
        page.evaluate("state.revision++")
        button("Save to account").click()
        page.get_by_role("dialog").get_by_role("alert").wait_for()
        assert page.evaluate("state.writes===1&&state.saved.hiddenIds.includes('oslo')")
        shot("conflict")
        button("Reload places").click()
        expect(page.get_by_role("dialog")).to_have_count(0)
        current("Seattle")
        assert page.evaluate("state.writes===1")
        page.evaluate("state.failRead=true;start()")
        button("Try again").first.wait_for()
        expect(button("Manage places")).to_have_count(0)
        page.evaluate("state.failRead=false")
        button("Try again").first.click()
        current("Seattle")
        manage()
        for label in ["Seattle, WA, United States","Paris, France","Oslo, Norway"]:
            button("Remove " + label).click()
        finish()
        page.evaluate("start()")
        current("Atlanta")
        expect(page.locator(".saved-strip button")).to_have_count(0)
        assert page.evaluate("state.writes===2&&state.saved.places.length===0")
        page.evaluate("""() => {
          state.saved=null;
          localStorage.setItem("pohoda.webos.prefs.v1.fixture-owner",JSON.stringify({
            place:{name:"York",id:"york",lat:53.96,lon:-1.08},
            places:Array.from({length:22},(_,index)=>({name:"Place "+index,id:"p"+index,lat:5,lon:index}))
          }));
          start();
        }""")
        current("York")
        manage()
        expect(page.locator(".managed-list li")).to_have_count(23)
        assert page.locator(".modal-body").evaluate(
            "e=>getComputedStyle(e).overflowY==='auto'&&e.scrollHeight>e.clientHeight&&e.scrollWidth<=e.clientWidth")
        button("Default Place 20").click()
        expect(button("Save to account")).to_be_in_viewport(ratio=1)
        assert page.locator(".pohoda-root").evaluate("node => node.getBoundingClientRect().bottom <= innerHeight")
        page.keyboard.press("Escape")
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert page.evaluate("state.writes===2")
        pill = page.locator(".place-pill")
        pill.press("ArrowDown")
        menu = page.get_by_role("menu")
        expect(menu).to_be_visible()
        page.keyboard.press("End")
        expect(menu.get_by_role("menuitem").last).to_be_focused()
        expect(menu.get_by_role("menuitem").last).to_be_in_viewport(ratio=1)
        page.keyboard.press("Home")
        expect(menu.get_by_role("menuitem").first).to_be_focused()
        page.keyboard.press("Escape")
        expect(pill).to_be_focused()
        expect(menu).to_have_count(0)
        page.evaluate("""() => {
          state.saved={schema:"webos-weather-places/1",
            places:[...Array.from({length:22},(_,i)=>({name:"Place "+i,id:"p"+i,lat:5,lon:i})),
              {name:"Sacramento",id:"sac",lat:38.58,lon:-121.49,admin1:"CA",country:"United States"}],
            homeId:"sac",hiddenIds:[]};
          start();
        }""")
        current("Sacramento")
        expect(page.locator(".saved-strip [aria-pressed=true]")).to_be_in_viewport(ratio=1)
        expect(pill).to_have_attribute("title", "Sacramento, CA, United States")
        assert pill.locator(".place-name").evaluate("x=>x.scrollWidth<=x.clientWidth")
        assert page.locator(".topbar").evaluate("x=>x.scrollWidth<=x.clientWidth")
        shot("current-city")
        page.evaluate("localStorage.clear();start('guest')")
        current("Atlanta")
        manage()
        expect(page.get_by_role("dialog")).to_contain_text("Guest changes")
        button("Remove Atlanta, GA, United States").click()
        button("Save").click()
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert page.evaluate("localStorage.length===0&&state.writes===2&&typeof listPlaces==='undefined'")
        page.evaluate("start('guest')")
        current("Atlanta")
        expect(page.locator(".saved-strip button")).to_have_count(4)
        page.evaluate("start('standalone')")
        current("Atlanta")
        expect(button("Manage places")).to_have_count(0)
        assert page.evaluate("state.geo===0&&state.writes===2")
        button("Change place").click()
        page.get_by_role("menuitem", name="Change place").click()
        page.get_by_role("searchbox").fill("Seattle")
        page.locator(".place-list button").filter(has_text="Seattle").click()
        current("Seattle")
        page.evaluate("start('standalone')")
        current("Seattle")
        assert not errors, errors
        print("PASS", width)
    except Exception:
        if capture:
            page.screenshot(path=capture / f"{width}-problem.png")
        print("Page errors", errors)
        raise
    finally:
        ctx.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--adapter", type=Path, required=True)
    parser.add_argument("--capture", type=Path)
    parser.add_argument("--renderer", choices=("gpu","software"), default="software")
    args = parser.parse_args()
    if args.capture:
        args.capture.mkdir(exist_ok=True)
    with sync_playwright() as pw:
        flags = (["--enable-gpu","--ignore-gpu-blocklist","--use-gl=angle","--use-angle=gl"]
                 if args.renderer == "gpu" else ["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"])
        browser = pw.chromium.launch(channel="chromium", args=flags)
        try:
            for size in (390,320,1366):
                run(browser, args.adapter.resolve(), size, args.capture, args.renderer)
        finally:
            browser.close()
