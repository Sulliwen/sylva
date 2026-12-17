import {chromium} from "playwright-core";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {mkdir} from "node:fs/promises";
import assert from "node:assert/strict";
const url=pathToFileURL(resolve(process.argv[2]||"../runs/sylva.html")).href;
const output=resolve(process.argv[3]||"../runs/screens");
await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM || chromium.executablePath(),
  args:["--enable-webgl","--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader"]});
try {
  const page=await browser.newPage({viewport:{width:1360,height:950},locale:"fr-FR"});
  const failures=[];
  page.on("pageerror",err=>{console.error(err);failures.push(err.message);});
  page.on("console",msg=>{
    if(msg.type()==="error") {console.error(msg.text());failures.push(msg.text());}
  });
  await page.goto(url);
  await page.waitForFunction(()=>document.body.dataset.ready==="sandbox");
  await page.screenshot({path:output+"/sandbox.png",fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.lang),"fr");
  for(const [code,tag,button,ready] of [["en","en","Hammer",/Ready/],["zh","zh-CN","锤子",/就绪/]]) {
    await page.selectOption("#lang",code);
    assert.equal(await page.evaluate(()=>document.documentElement.lang),tag);
    assert.equal(await page.textContent('[data-action="hammer"] span'),button);
    assert.match(await page.textContent("#hammer-status"),ready);
    await page.screenshot({path:output+"/sandbox-"+code+".png",fullPage:true});
  }
  await page.selectOption("#lang","fr");
  assert.equal(await page.textContent('[data-action="hammer"] span'),"Marteau");
  const stage=page.locator("#viewport");
  await stage.click();
  await page.waitForFunction(()=>parseFloat(document.querySelector("#flex-peak").textContent)>5);
  await page.click("#freeze");
  const frozen=await page.textContent("#live-meta");
  await page.waitForTimeout(100);
  assert.equal(await page.textContent("#live-meta"),frozen);
  await page.click("#single");
  assert.notEqual(await page.textContent("#live-meta"),frozen);
  await page.locator("#thickness").fill("36");
  assert.match(await page.textContent("#specimen"),/36 mm/);
  assert.equal(await page.textContent("#flex-peak"),"0,0");
  assert.match(await page.textContent('output[for="thickness"]'),/4,23 kg/);
  await page.click("#renew");
  assert.equal(await page.inputValue("#thickness"),"36");
  await page.locator("#thickness").fill("18");
  assert.equal(await page.textContent("#live-broken"),"0");
  await page.click('[data-action="hammer"]');
  await page.selectOption("#pace","1");
  await page.check("#lock-target");
  assert.match(await page.textContent('output[for="hammer-base"]'),/0,50 m\/s/);
  const hammer=page.locator("#hammer-readout");
  const ready=()=>page.waitForFunction(()=>["idle","stuck"].includes(
    document.getElementById("hammer-readout").dataset.state));
  // A blow leaves the head bearing on the wood until a right click recalls it.
  const recall=async()=>{
    await page.waitForFunction(()=>["hold","stuck","idle"].includes(
      document.getElementById("hammer-readout").dataset.state));
    if(await hammer.getAttribute("data-state")==="hold") await stage.click({button:"right"});
    await ready();
  };
  await page.locator("#hammer-base").fill("3");
  for(let i=1;i<=5;i++) {
    await stage.click();
    await recall();
    assert.ok((await hammer.textContent()).includes(i+" coup"));
    if(await hammer.getAttribute("data-state")==="stuck") break;
    await page.waitForFunction(()=>document.getElementById("clock").textContent==="Au repos");
  }
  assert.ok(Number(await page.textContent("#live-broken"))>0);
  assert.match(await hammer.textContent(),/Tête passée/);
  // Whether the head jams depends on the crack; free it when it does.
  if(await hammer.getAttribute("data-state")==="stuck") {
    await page.screenshot({path:output+"/hammer-caught.png",fullPage:true});
    await page.click("#extract");
    await ready();
  }
  assert.equal(await hammer.getAttribute("data-state"),"idle");
  await page.locator("#hammer-base").fill("0.5");
  await page.click("#renew");
  await stage.hover();
  await page.mouse.down();
  await page.waitForFunction(()=>document.getElementById("hammer-power-value").textContent!=="Relâché");
  await page.mouse.up();
  await recall();
  await page.click("#renew");
  await page.selectOption("#pace","0.35");
  await page.click('[data-action="press"]');
  await page.uncheck("#fracture");
  await stage.click();
  await page.waitForFunction(()=>parseFloat(document.querySelector("#flex-peak").textContent)>25);
  await page.check("#live-grid");
  await page.check("#wear");
  await page.click("[data-action=grip]");
  const box=await stage.boundingBox();
  const x=box.x+box.width*.5,y=box.y+box.height*.45;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+55,y+20,{steps:10});
  await page.mouse.up();
  await page.click("#freeze");
  await page.screenshot({path:output+"/sandbox-wear.png",fullPage:true});
  const saved=await page.textContent("#flex-peak");
  const csv=page.waitForEvent("download");
  await page.click("#download");
  assert.equal((await csv).suggestedFilename(),"sylva-direct.csv");
  await page.click("#replay-mode");
  await page.waitForFunction(()=>document.body.dataset.mode==="replay");
  const tabs=await page.locator("nav button").count();
  assert(tabs>0);
  for(let i=0;i<tabs;i++) {
    await page.evaluate(()=>delete document.body.dataset.ready);
    await page.click("#tab"+i);
    await page.waitForFunction(()=>document.body.dataset.ready);
    await page.waitForTimeout(300);
    const name=await page.evaluate(()=>document.body.dataset.ready);
    console.log("Rendering",name);
    await page.screenshot({path:output+"/"+name+".png",fullPage:true});
    await page.click("#cut");
    await page.click("#plastic");
    await page.click("#wire");
    await page.waitForTimeout(130);
    if(["panel","wedge"].includes(name)) await page.screenshot({path:output+"/"+name+"-cut.png",fullPage:true});
    await page.click("#prev");
    await page.click("#next");
    await page.click("#home");
    await page.selectOption("#channel","error_J");
    await page.click("#extreme");
    assert.ok((await page.textContent("#drift")).includes("%"));
    await page.click("#restart");
    await page.waitForFunction(()=>document.querySelector("#time").valueAsNumber>0);
    await page.click("#signal");
    const start=await page.locator("#time").inputValue();
    await page.click("#play");
    await page.waitForTimeout(500);
    await page.click("#play");
    assert.notEqual(await page.locator("#time").inputValue(),start);
  }
  await page.setViewportSize({width:390,height:844});
  await page.click("#full");
  await page.waitForTimeout(250);
  await page.screenshot({path:output+"/mobile.png",fullPage:true});
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
  const event=page.waitForEvent("download");
  await page.click("#download");
  assert.match((await event).suggestedFilename(),/\.csv$/);
  await page.click("#live-mode");
  assert.equal(await page.textContent("#flex-peak"),saved);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
  await page.screenshot({path:output+"/mobile-sandbox.png",fullPage:true});
  // Axe mode: one default blow on the fast mesh splits the log.
  await page.setViewportSize({width:1360,height:950});
  await page.click("#axe-mode");
  await page.waitForFunction(()=>/Prêt/.test(document.querySelector("#axe-status").textContent),null,{timeout:60000});
  assert.equal(await page.textContent("#title"),"Fendre une bûche");
  await page.selectOption("#lang","en");
  assert.equal(await page.textContent("#axe-strike"),"Strike");
  await page.selectOption("#lang","zh");
  assert.equal(await page.textContent("#axe-strike"),"劈");
  await page.selectOption("#lang","fr");
  await page.click("#axe-strike");
  await page.waitForFunction(()=>!document.querySelector("#axe-replay").disabled,null,{timeout:400000});
  assert.match(await page.textContent("#axe-result-text"),/Fendue en/);
  const residual=Math.abs(parseFloat((await page.textContent("#axe-residual")).replace(",",".").replace("−","-")));
  assert.ok(residual<.5,"axe energy balance "+residual);
  await page.screenshot({path:output+"/axe.png"});
  const axeCsv=page.waitForEvent("download");
  await page.click("#download");
  assert.equal((await axeCsv).suggestedFilename(),"sylva-hache.csv");
  await page.click("#axe-replay");
  await page.waitForTimeout(1500);
  await page.screenshot({path:output+"/axe-replay.png"});
  await page.click("#live-mode");
  assert.equal(await page.textContent("#flex-peak"),saved);
  assert.deepEqual(failures,[]);
} finally { await browser.close(); }
