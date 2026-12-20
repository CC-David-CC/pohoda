"""Weather location, consent-bound command and recovery checks using local fixtures only."""
import argparse
from pathlib import Path
from places_browser import ROOT, ORIGIN, SHELL, sync_playwright, expect


def run(browser, adapter, width):
    page = browser.new_page(viewport={"width":width,"height":860}, service_workers="block")
    errors = []
    page.on("pageerror",lambda reason: errors.append(str(reason)))
    page.set_default_timeout(4500)

    def respond(route):
        url=route.request.url
        if url == ORIGIN:
            return route.fulfill(body=SHELL.replace('places:[oslo,paris]', 'places:[oslo,paris,{id:"geo:47,3",name:"Cabin",lat:47,lon:3},'
                    '{id:"one",name:"Twin",admin1:"West",lat:44,lon:3},{id:"two",name:"Twin",admin1:"East",lat:45,lon:3}]'),content_type="text/html")
        for name,path in (("app.mjs",ROOT/"app.mjs"),("dist/pohoda.mjs",ROOT/"dist/pohoda.mjs"),
                          ("weather-locations.mjs",adapter)):
            if url == ORIGIN+name:
                return route.fulfill(path=path,content_type="text/javascript")
        errors.append(url)
        route.abort()

    page.route("**/*",respond)
    page.goto(ORIGIN)
    page.locator(".hero").wait_for()
    pill = page.locator(".place-pill .place-name")
    def locate():
        page.locator(".place-pill").click()
        page.get_by_role("menuitem",name="Change place").click()
        page.locator(".locate-btn").click()
    assert page.evaluate("!window.geo&&state.geo===0")
    assert page.evaluate("forecast({city:'Portland'})") == {"choices":["Portland, Oregon, US","Portland, Maine, US"]}
    assert page.evaluate("state.visits") == ["Paris"]
    reply = page.evaluate("forecast({city:'Portland, Maine, US'})")
    assert reply["place"] == "Portland, Maine, US" and reply["current"]["temperatureC"] == 18
    assert all(k not in str(reply) for k in ("'lat'", "'lon'"))
    expect(pill).to_have_text("Portland, Maine")
    assert page.evaluate('state.title==="Portland, Maine, US" && state.visits.length===2')
    assert pill.evaluate("el=>el.scrollWidth<=el.clientWidth"),width
    assert page.evaluate("forecast({city:'Twin'})") == {"choices":["Twin, West","Twin, East"]}
    assert page.evaluate("forecast({city:'Cabin'})")["place"] == "Cabin"
    expect(pill).to_have_text("Cabin")
    page.evaluate("""()=>{
      const turn=new AbortController();
      window.pending=forecast({city:'Slow'}, {signal:turn.signal});
      turn.abort();state.release?.();delete state.release;
    }""")
    assert page.evaluate("window.pending") == {"error":"Weather request cancelled."}
    page.evaluate("state.offline=true")
    page.get_by_role("button",name="Refresh forecast").click()
    page.locator(".toast-error").wait_for()
    page.locator(".hero").wait_for()
    page.evaluate("state.offline=false")
    page.get_by_role("button",name="Refresh forecast").click()
    expect(page.locator(".toast-error")).to_have_count(0,timeout=1300)
    page.evaluate("()=>{window.pending=forecast({city:'Slow'})}")
    page.wait_for_function("window.state.release!==undefined")
    page.locator(".place-pill").click()
    page.evaluate("state.release()")
    assert page.evaluate("window.pending") == {"error":"Weather request cancelled."}
    page.keyboard.press('Escape')
    locate()
    page.evaluate("geo.error({code:1})")
    page.get_by_text("Location access was denied.", exact=False).wait_for()
    page.locator(".locate-btn").click()
    page.evaluate("""()=>{
      for(const latitude of [37.123456,37.225432,37.35789])
        geo.fix({latitude,longitude:-81.82345,accuracy:3});
    }""")
    page.wait_for_function("state.last.id==='device'")
    assert page.evaluate("state.last.lat===37.36&&state.last.lon===-81.82&&state.visits.filter(n=>n===state.last.name).length===1")
    page.evaluate("""()=>{
      state.timer=setInterval(()=>geo.fix({latitude:37.44444,longitude:-82.94567,accuracy:2}),45)
    }""")
    page.wait_for_function("state.last.lat===37.44", timeout=2300)
    page.evaluate("clearInterval(state.timer)")
    assert page.evaluate("state.visits.filter(n=>n===state.last.name).length===2")
    page.evaluate("geo.fix({latitude:38,longitude:-82,accuracy:1})")
    page.locator(".saved-strip button").filter(has_text="Oslo").click()
    expect(pill).to_have_text("Oslo")
    assert page.evaluate("geo.signal.aborted")
    locate()
    page.evaluate("geo.fix({latitude:52.230001,longitude:4.910002,accuracy:5})")
    page.wait_for_function("state.last.id==='device'")
    page.evaluate("geo.fix({latitude:54,longitude:1,accuracy:1});geo.error({code:1})")
    page.wait_for_timeout(1300)
    assert page.evaluate("state.last.name==='Oslo'&&state.visits.filter(n=>n==='My location').length===3")
    expect(pill).to_have_text("Oslo")
    assert page.evaluate("state.saved.homeId==='paris'&&state.writes===0&&localStorage.length===0&&state.geo===0")
    page.evaluate("state.visits=[];start('assistant')")
    page.wait_for_function("typeof window.forecast==='function'")
    page.evaluate("window.registered=forecast")
    assert page.evaluate("forecast({city:'Portland, Unknown'})") == {"choices":["Portland, Oregon, US","Portland, Maine, US"]}
    assert page.evaluate("state.visits.length===0&&state.geo===0&&!state.title")
    assert page.evaluate("forecast({city:'Portland, ME, United States'})")["place"] == "Portland, Maine, US"
    page.locator(".hero").wait_for()
    assert page.evaluate("registered===forecast&&state.visits.length===1&&state.visits[0]==='Portland'&&state.writes===0")
    # The mount stays alive while the host becomes stale during an awaited lookup or forecast.
    page.evaluate("""()=>{
      state.commandGuard={get state(){return {disposed:!!state.expired}}};
      state.visits=[];start();
    }""")
    page.wait_for_function("typeof window.forecast==='function' && state.visits.length===1")
    expect(pill).to_have_text("Paris")
    page.wait_for_function("state.title==='Paris, France'")
    for city in ["Seattle", "Oslo"]:
        reply = page.evaluate("""city=>{
          state.expired=false;
          const pending=forecast({city});
          state.expired=true;
          return pending;
        }""", city)
        assert reply == {"error":"Weather request cancelled."}
        expect(pill).to_have_text("Paris")
        assert page.evaluate("state.title==='Paris, France' && !state.life.signal.aborted && state.writes===0")
    assert page.evaluate("state.visits") == ["Paris", "Oslo"]
    assert page.evaluate("()=>{state.expired=false;return forecast({city:'Oslo'})}")["place"] == "Oslo, Norway"
    expect(pill).to_have_text("Oslo")
    assert not errors,errors
    page.close()
    print("PASS forecast, consent and recovery",width)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--adapter',type=Path,required=True)
    args = parser.parse_args()
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for size in [390,820,1366]:
            run(browser,args.adapter.resolve(),size)
        browser.close()
