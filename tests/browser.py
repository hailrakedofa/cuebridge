"""Browser QA against the shipped standalone HTML. Needs Playwright and ffmpeg."""
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
from time import monotonic, sleep
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
app = Path(os.getenv("CUEBRIDGE_HTML", root / "dist/Cuebridge.html")).resolve()
axe_path = os.getenv("AXE_PATH")
screens = os.getenv("CUEBRIDGE_SCREEN_DIR")
count, requested, errors = 0, [], []

def check(condition, detail):
    global count
    assert condition, detail
    count += 1

def scan(page, label):
    if not axe_path:
        return
    page.evaluate(Path(axe_path).read_text()) if not page.evaluate("Boolean(window.axe)") else None
    results = page.evaluate("async()=> (await axe.run({runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa']})).violations")
    check(not results, (label, [(x["id"],[n["target"] for n in x["nodes"]]) for x in results]))

def open_app(browser, width=1440, height=1120, touch=False):
    context = browser.new_context(viewport={"width": width, "height": height}, offline=True, has_touch=touch, accept_downloads=True)
    context.route("**/*", lambda route: (requested.append(route.request.url), route.abort()) if route.request.url.startswith(("http:","https:")) else route.continue_())
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(app.as_uri())
    return context, page

def fixture(name, body):
    return {"name":name,"mimeType":"application/x-subrip","buffer":body if isinstance(body,bytes) else body.encode()}

def upload(page, name, body, use_picker=False):
    if use_picker:
        with page.expect_file_chooser() as picker:
            page.get_by_text("Open SRT",exact=True).click()
        picker.value.set_files(fixture(name,body))
    else:
        page.locator("#srt-file").set_input_files(fixture(name,body))

def seek(page,pos):
    page.locator("#scrub").evaluate("(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))}",pos)

def wait_eval(page, expression, argument=None):
    until = monotonic()+7
    while monotonic() < until:
        if page.evaluate(expression,argument):
            return
        sleep(.03)
    raise AssertionError("Browser condition timed out: " + expression)

def wait_text(page, selector, text):
    wait_eval(page,"([selector,text])=>document.querySelector(selector).textContent.includes(text)",[selector,text])

with tempfile.TemporaryDirectory() as d, sync_playwright() as p:
    movie = Path(d)/"local-scene.webm"
    subprocess.run(["ffmpeg","-v","error","-f","lavfi","-i","testsrc2=size=240x120:rate=24","-f","lavfi","-i","sine=frequency=440:sample_rate=48000","-t","4","-c:v","libvpx-vp9","-crf","40","-b:v","0","-c:a","libopus",str(movie)],check=True)
    b = p.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"),args=["--no-sandbox","--disable-dev-shm-usage","--mute-audio"])
    ctx, page = open_app(b)
    loc = page.locator
    check(page.title()=="Cuebridge — Subtitle timing workbench","offline cold start")
    check(loc("#project-name").inner_text()=="north-pier.srt" and loc("#project-detail").inner_text()=="Sample · 10 cues","sample metadata")
    check(loc("#a-source").input_value()=="00:00:04.000" and loc("#a-target").input_value()=="00:00:04.400","anchor A exact")
    check(loc("#b-source").input_value()=="00:00:34.000" and loc("#b-target").input_value()=="00:00:35.600","anchor B exact")
    check(loc("#model-label").inner_text()=="Drift + offset","two-anchor mode")
    check("1.200 s" in loc("#model-explain").inner_text(),"late offset-only drift")
    check([loc("#"+x).inner_text() for x in ["offset","scale","maxshift"]]==["+240 ms","1.04×","2.080 s"],"timing stats")
    check(loc("#play-time").inner_text()=="00:00:35.600","accurate sample cursor")
    check(loc("#overlay").inner_text()=="The ferry’s here.","corrected caption appears")
    check([loc("#before-rail .cue-bar").count(),loc("#after-rail .cue-bar").count()]==[10,10],"actual visual lanes")
    check(loc(".cue-row.chosen").get_attribute("data-cue")=="8","late example selected")
    check(loc("#pagination-info").inner_text()=="1–8 of 10","initial pagination")
    scan(page,"desktop sample")
    if screens:
        page.screenshot(path=Path(screens)/"cuebridge-demo.png",animations="disabled")
    page.get_by_role("button",name="Original",exact=True).click()
    check(not loc("#overlay").is_visible(),"original has gap at same playhead")
    check(loc("#play-time").inner_text()=="00:00:35.600","toggle does not move cursor")
    seek(page,34300)
    check(loc("#overlay").inner_text()=="The ferry’s here.","original caption at source time")
    page.get_by_role("button",name="Corrected",exact=True).click()
    check(not loc("#overlay").is_visible(),"corrected still absent at too-early time")
    seek(page,35600)
    check(loc("#overlay").inner_text()=="The ferry’s here.","demo exact seek")
    loc("#nudge-back").click()
    check(loc("#play-time").inner_text()=="00:00:35.500","fine seek backward")
    loc("#scrub").press("ArrowRight")
    check(loc("#play-time").inner_text()=="00:00:35.600","keyboard fine seek forward")
    loc("#nudge-next").click()
    check(loc("#play-time").inner_text()=="00:00:35.700","fine seek forward")
    loc("#nudge-back").click()
    loc("#play").click()
    wait_eval(page,"Number(document.querySelector('#scrub').value)>35700")
    check(loc("#play").get_attribute("aria-label")=="Pause preview","sample playing")
    loc("#play").click()
    check(loc("#play").get_attribute("aria-label")=="Play preview","sample paused")
    with page.expect_download() as dload:
        loc("#download").click()
    target=dload.value
    check(target.suggested_filename=="north-pier.fixed.srt","sample file name")
    payload=target.path().read_bytes()
    check(payload.count(b" --> ")==10 and b"00:00:35,600 --> 00:00:36,900" in payload,"exact second anchor and end")
    check(b"00:00:46,000 --> 00:00:48,080" in payload,"late extrapolation exported")
    check(b"\r\n1\r\n" not in payload and payload.startswith(b"1\r\n"),"CRLF numbered SubRip")
    loc("#later").click()
    check(loc("#pagination-info").inner_text()=="9–10 of 10" and loc("#later").is_disabled(),"last page, no phantom records")
    loc("#earlier").click()
    check(loc("#earlier").is_disabled(),"first page bound")
    loc("#search").fill(" FERRY ")
    check(loc(".cue-row").count()==1,"case-insensitive search")
    page.locator('[data-cue="8"] .cue-review').click()
    check(loc("#play-time").inner_text()=="00:00:35.600","cue seek corrected")
    loc("#search").fill("does-not-exist")
    check(loc("#pagination-info").inner_text()=="0 matches" and loc(".cue-empty").is_visible(),"search empty state")
    loc("#search").fill("")
    loc("#help").click()
    check(loc("#anchor-help").is_visible() and loc("#help").get_attribute("aria-expanded")=="true","inline help")
    loc("#help").click()
    check(not loc("#anchor-help").is_visible(),"help closes")
    loc("#b-target").fill("3")
    check(loc("#anchor-error").is_visible() and "after A" in loc("#anchor-error").inner_text(),"bad map error")
    check(loc("#download").is_disabled() and loc("#after-rail .cue-bar").count()==0,"no stale export or rails")
    scan(page,"invalid anchor")
    loc("#b-target").fill("00:00:35.600")
    check(loc("#download").is_enabled() and not loc("#anchor-error").is_visible(),"fix recovers")
    loc("#reset").click()
    check(loc("#model-label").inner_text()=="Original timing" and loc("#download").is_disabled(),"clear anchors")
    loc("#b-source").fill("34")
    loc("#b-target").fill("35.6")
    check("Set anchor A" in loc("#anchor-error").inner_text(),"B alone not allowed")
    loc("#reset").click()

    srt = ('1\r\n00:00:01,000 --> 00:00:01,600\r\n<i>First line of the harbor.</i>\r\n'
           '\r\n2\r\n00:00:02,100 --> 00:00:02,800 X1:15 X2:75\r\nSecond line — café.\r\n'
           '\r\n3\r\n00:00:03,100 --> 00:00:03,550\r\nThird line.\r\n')
    upload(page,"local-captions.srt",srt,use_picker=True)
    wait_text(page,"#notice","Subtitle loaded")
    check(loc("#project-name").inner_text()=="local-captions.srt" and loc(".cue-row").count()==3,"actual chooser imports SRT")
    check(loc("#a-source").input_value()=="" and loc("#download").is_disabled(),"new file never inherits anchor corrections")
    check(loc("#empty-scene").is_visible() and loc("#play").is_disabled(),"manual clock-only mode")
    scan(page,"local SRT mode")
    upload(page,"bad.srt","not an SRT")
    wait_text(page,"#notice","current project is unchanged")
    check(loc("#project-name").inner_text()=="local-captions.srt","failed import atomic")
    with page.expect_file_chooser() as pick:
        page.get_by_text("Add local video",exact=True).click()
    pick.value.set_files(movie)
    wait_text(page,"#notice","Local video ready")
    check(loc("#video").is_visible() and loc("#play").is_enabled(),"local real WebM metadata")
    check(loc("#video").evaluate("v=>v.videoWidth===240 && v.videoHeight===120 && v.duration>=3.99"),"real video dimensions and duration")
    wait_eval(page,"document.querySelector('#video').readyState>=2")
    loc("#play").click()
    wait_eval(page,"document.querySelector('#video').currentTime>0.2")
    check(loc("#play").get_attribute("aria-label")=="Pause preview","native local video advances")
    check(loc("#video").evaluate("v=>{const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;const g=c.getContext('2d');g.drawImage(v,0,0);return new Set(g.getImageData(0,0,c.width,c.height).data).size>20}"),"decoded video pixels, not a placeholder")
    loc("#play").click()
    check(loc("#video").evaluate("v=>v.paused"),"native playback pauses")
    seek(page,1500)
    wait_eval(page,"Math.abs(document.querySelector('#video').currentTime-1.5)<.01")
    check(loc("#play-time").inner_text()=="00:00:01.500","actual video seek remains precise")
    page.get_by_role("button",name="Use for A (cue 1)").click()
    check(loc("#a-source").input_value()=="00:00:01.000" and loc("#a-target").evaluate("e=>e===document.activeElement"),"cue-to-anchor sets correct value and focus")
    seek(page,1400)
    loc("#a-grab").click()
    check(loc("#a-target").input_value()=="00:00:01.400","capture actual playhead")
    check(loc("#model-label").inner_text()=="Offset only" and loc("#offset").inner_text()=="+400 ms","one-anchor correction visible")
    seek(page,1420)
    check(loc("#overlay").inner_text()=="First line of the harbor.","clean readable styling and corrected overlay")
    page.get_by_role("button",name="Use for B (cue 3)").click()
    seek(page,3710)
    loc("#b-grab").click()
    check(loc("#b-source").input_value()=="00:00:03.100" and loc("#b-target").input_value()=="00:00:03.710","second real video anchor")
    check(loc("#scale").inner_text()=="1.1×" and loc("#offset").inner_text()=="+300 ms","affine update with real source")
    with page.expect_download() as dload:
        loc("#download").click()
    real = dload.value.path().read_bytes()
    check(dload.value.suggested_filename=="local-captions.fixed.srt","real export name")
    check(b"00:00:01,400 --> 00:00:02,060\r\n<i>First line of the harbor.</i>" in real,"cue text markup preserved")
    check("00:00:02,610 --> 00:00:03,380 X1:15 X2:75\r\nSecond line — café." in real.decode(),"per-cue settings and UTF-8 preserved")
    check(b"00:00:03,710 --> 00:00:04,205" in real,"file doesn't lose captions beyond optional video length")
    upload(page,"fresh.fixed.srt",real)
    wait_text(page,"#project-name","fresh.fixed.srt")
    check(loc("#video").is_visible(),"reloading SRT retains the user's separately attached video")
    check("00:00:01.400" in loc(".cue-row").first.inner_text(),"download reopens with exact times")
    scan(page,"downloaded SRT reopened")

    distinct = ("1\n00:00:00,200 --> 00:00:00,400\nEarly\n\n"
                "2\n00:00:01,400 --> 00:00:02,000\nCrossing\n\n"
                "3\n00:00:02,000 --> 00:00:03,000\n<script>throw Error('injected')</script>")
    upload(page,"trim.srt",distinct)
    wait_text(page,"#project-name","trim.srt")
    loc("#a-source").fill("1.5"); loc("#a-target").fill("0")
    check("1 entirely before zero" in loc("#timeline-info").inner_text(),"negative full cue omitted")
    check("1 start trimmed at zero" in loc("#timeline-info").inner_text(),"crossing cue clipped")
    check(loc(".cue-row").first.locator("[data-result]").inner_text()=="Omitted","omission visible in list")
    check("<script>" in loc(".cue-row").nth(2).inner_text() and loc(".cue-row script").count()==0,"caption text cannot execute")
    seek(page,610)
    check("<script>" in loc("#overlay").inner_text() and loc("#overlay script").count()==0,"literal preview")
    with page.expect_download() as dload: loc("#download").click()
    trimmed=dload.value.path().read_bytes()
    check(trimmed.count(b" --> ")==2 and b"00:00:00,000 --> 00:00:00,500\r\nCrossing" in trimmed,"only valid clipped output")
    loc("#video-file").set_input_files({"name":"bad.webm","mimeType":"video/webm","buffer":b"not video"})
    wait_text(page,"#notice","couldn’t play")
    check(loc("#video").is_hidden() and loc("#download").is_enabled(),"unsupported video does not destroy subtitle work")
    loc("#demo-reset").click()
    check(loc("#project-name").inner_text()=="north-pier.srt" and loc("#scene").is_visible(),"restore sample")
    check(loc("#video").is_hidden() and loc("#play-time").inner_text()=="00:00:35.600","reset preview state")
    check(not errors and not requested,{"errors":errors,"external requests":requested})
    ctx.close()

    for width in [320,344,360,375,390,414,450,500,501,540,640,720,759,760,761,820,900,920,921,1024,1280,1440,1920]:
        ctx, page = open_app(b,width,900,touch=width<=500)
        dims=page.evaluate("({outer:innerWidth,root:document.documentElement.scrollWidth})")
        check(dims["root"]<=dims["outer"], (width,dims))
        check(page.locator("#download").is_enabled(),(width,"desktop and mobile usable"))
        check(page.locator("#overlay").inner_text()=="The ferry’s here.",(width,"initial preview visible"))
        if width in [320,760,1280]: scan(page,"viewport "+str(width))
        if width==390 and screens:
            page.screenshot(path=Path(screens)/"cuebridge-mobile.png",animations="disabled",full_page=True)
        if width==390:
            page.get_by_role("button",name="Original",exact=True).tap()
            check(not page.locator("#overlay").is_visible(),"touch comparison")
            page.get_by_role("button",name="Corrected",exact=True).tap()
            check(page.locator("#overlay").is_visible(),"touch restore")
        ctx.close()
    check(not errors and not requested,{"errors":errors,"external requests":requested})
    b.close()
print(f"{count} Chromium assertions passed; no page errors or HTTP(S) requests.")
print(f"Tested standalone SHA-256: {hashlib.sha256(app.read_bytes()).hexdigest()}")

