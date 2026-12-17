import * as T from "three";
import {sandbox} from "./live.js";
import {axeMode} from "./axe.js";
import {fellMode} from "./fell-ui.js";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import {decode,interpolate,frameAt} from "./decode.js";
import {createPanel,indenter,support} from "./geometry.js";
import {t,num,translate,setLanguage,onLanguage,current} from "./i18n.js";

const el=id=>document.getElementById(id);
const set=(id,text)=>{ el(id).textContent=text; };
const mark=(id,on)=>el(id).setAttribute("aria-pressed",on);
const clamp=(v)=>Math.max(0,Math.min(1,v));
// [text key, view, field, initial progress]. The names are in i18n.js.
const scenarios={
  slam:["slam","full","stress",.14],
  pad:["pad","full","wood",.56],
  dent:["dent","close","plastic",.53],
  punch:["punch","close","damage",.77],
  wedge:["wedge","cut","wood",.78],
  panel:["panelScene","full","wood",.96]
};
const fields={wood:"fieldWood",stress:"fieldStress",plastic:"fieldPlastic",damage:"fieldDamage"};
const energies=[
  ["enMotion","#1a7f74",["kinetic_J","body_J"]],
  ["enElastic","#5181b9",["bulk_J","stabilization_J","contact_J","cohesive_J"]],
  ["enCrush","#d69032",["crush_J"]],
  ["enFracture","#c75840",["fracture_J"]],
  ["enOther","#9578a6",["visco_J","friction_J","dashpot_J"]]
];

const runs=JSON.parse(el("data").textContent);
el("data").remove();
const canvas=el("viewport"), wrap=el("screen"), signal=el("signal");
const scene=new T.Scene(),camera=new T.PerspectiveCamera(31,1,.001,80);
const controls=new OrbitControls(camera,canvas);
controls.minDistance=.035;
controls.maxDistance=13;
controls.enableDamping=true;
controls.dampingFactor=.15;
controls.zoomToCursor=true;
// The middle button turns the view: the left button belongs to the tools
// and the right one recalls the hammer. The wheel still zooms.
controls.mouseButtons.MIDDLE=T.MOUSE.ROTATE;
// Stop the browser's middle-click autoscroll over the view.
canvas.addEventListener("mousedown",e=>{if(e.button===1) e.preventDefault();});
canvas.addEventListener("auxclick",e=>{if(e.button===1) e.preventDefault();});
const ray=new T.Raycaster();
const ambient=new T.HemisphereLight(0xfffaf3,0x80999d,1.35);
const sun=new T.DirectionalLight(0xfff0de,2.4);
sun.position.set(-4,6,3);
const rim=new T.DirectionalLight(0xade0ff,1.7);
rim.position.set(4,3,-4);
scene.add(ambient,sun,rim);
let live,axe,fell,lastScene=0,renderer,run,model,tool,rig,view,field,request=0,progress=0,playing=false,drag=false,dirty=true;
const percent=el("time");
function resize() {
  const {clientWidth:w,clientHeight:h}=wrap;
  renderer.setSize(w,h,false);
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
  dirty=true;
  live?.resize();
  if(run) plot();
}
function resetCamera() {
  const center=model.center.clone();
  const [dx,dy]=run.extent;
  let dir, size;
  if(view==="full") {
    dir=new T.Vector3(.65,.24,1.52);
    size=Math.max(dy,dx/camera.aspect)*1.25;
  } else if(view==="close") {
    dir=new T.Vector3(.69,.33,1);
    size=run.scene==="dent"?.17:run.scene==="panel"?.21:.35;
    if(run.scene==="panel" || run.scene==="punch") center.z=-.025;
  } else {
    dir=new T.Vector3(.13,1,.39);
    size=run.scene==="dent"?.18:run.scene==="panel"?.185:.24;
    center.z=run.scene==="wedge"?.027:.012;
  }
  camera.up.set(0,1,0);
  camera.position.copy(center).addScaledVector(dir.normalize(),size/(2*Math.tan(camera.fov*Math.PI/360)));
  controls.target.copy(center);
  controls.update();
  dirty=true;
}
function setView(which) {
  view=which;
  for(const name of ["full","close","cut"]) mark(name,view===name);
  rig.visible=view==="full";
  resetCamera(); refresh();
}
function setField(name) {
  field=name;
  for(const key of Object.keys(fields)) mark(key,field===key);
  set("description",t(fields[field]));
  el("legend").hidden=field==="wood";
  set("limit",field==="stress"?model.maxStress+" MPa":field==="damage"?"100 %":num(model.maxPlastic*100,0)+" %");
  refresh();
}
function setPlaying(value) {
  playing=value;
  set("play",playing?"Ⅱ":"▶");
  if(value) el("tip").style.display="none";
}
function scrub(frac) {
  progress=clamp(frac);
  percent.value=Math.round(progress*10000);
  refresh();
}
function refresh() {
  if(!run) return;
  const time=progress*run.duration;
  const row=interpolate(run.hist,time);
  const f=frameAt(run.times,time),k=Math.min(run.frames-2,Math.floor(f));
  model.update(f,field,view==="cut");
  tool.position.set(run.indenter.x,run.indenter.y,run.noses[k]+(f-k)*(run.noses[k+1]-run.noses[k]));
  set("clock",num(time*1e3,2)+" ms");
  set("force",num(row.load,2)+" kN");
  set("probe",num(row.probe_z_m*1e3,2)+" mm");
  set("compaction",num(row.max_plastic*100,2)+" %");
  set("broken",num(row.separated,0));
  for(let i=0;i<energies.length;i++) {
    const value=energies[i][2].reduce((sum,key)=>sum+row[key],0);
    set("joules"+i,num(value,2)+" J");
    el("bar"+i).style.width=100*value/Math.max(1.e-10,row.total_J)+"%";
  }
  set("residual",num(100*row.error_J/Math.max(1e-10,run.initialEnergy),3)+" %");
  plot();
  dirty=true;
}
function plot() {
  const r=signal.getBoundingClientRect();
  const dpr=Math.min(window.devicePixelRatio,2);
  const height=r.height,width=r.width;
  const ctx=signal.getContext("2d");
  signal.width=Math.round(width*dpr);signal.height=Math.round(height*dpr);
  ctx.scale(dpr,dpr);
  const key=el("channel").value;
  const gain=key==="probe_z_m"?1000:key==="max_plastic"?100:1;
  const y=run.hist.map(a=>a[key]*gain);
  let min=0,max=0;
  for(const sample of y) {min=Math.min(min,sample);max=Math.max(max,sample);}
  const start=54,end=width-24,bottom=height-25,top=14;
  const px=t=>start+(end-start)*t,py=v=>bottom-(bottom-top)*(v-min)/(max-min||1);
  ctx.font="11px system-ui";ctx.fillStyle="#546a67";ctx.lineWidth=1;
  ctx.textAlign="right";
  for(const v of (min===max?[0]:[min,(min+max)/2,max])) {
    ctx.strokeStyle="#dde5e2";ctx.beginPath();ctx.moveTo(start,py(v));ctx.lineTo(end,py(v));ctx.stroke();
    ctx.fillText(num(v,Math.abs(max-min)<.01 && max!==min?4:2),start-8,py(v)+4);
  }
  ctx.textAlign="center";
  const n=width>500?8:4;
  for(let i=0;i<=n;i++) ctx.fillText(num(run.duration*1e3*i/n,1)+(i===n?" ms":""),px(i/n),height-6);
  ctx.strokeStyle="#087e6e";ctx.lineWidth=1.6;ctx.beginPath();
  y.forEach((v,i)=>ctx.lineTo(px(run.hist[i].t_s/run.duration),py(v)));
  ctx.stroke();
  const v=interpolate(run.hist,progress*run.duration)[key]*gain;
  ctx.strokeStyle="#be662d";ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(px(progress),top);ctx.lineTo(px(progress),bottom);ctx.stroke();
  ctx.fillStyle="#be662d";ctx.beginPath();ctx.arc(px(progress),py(v),4,0,Math.PI*2);ctx.fill();
}
function dispose(root) {
  if(!root) return;
  scene.remove(root);
  root.traverse(obj=>{obj.geometry?.dispose();obj.material?.dispose();});
}
function error(e) {
  console.error(e);
  el("msg").hidden=false;
  set("msg",t("loadError")+e.message);
}
function openLab() {
  request++;
  setPlaying(false);
  drag=false;
  el("msg").hidden=true;
  el("tip").style.display="none";
  dispose(model?.surface);dispose(tool);dispose(rig);
  model=run=tool=rig=null;
  document.body.dataset.mode="live";
  mark("live-mode",true);mark("replay-mode",false);mark("axe-mode",false);mark("fell-mode",false);
  axe.hide();fell.hide();
  resize();
  live.show();
  document.body.dataset.ready="sandbox";
}
function openAxe() {
  request++;
  setPlaying(false);
  drag=false;
  el("msg").hidden=true;
  el("tip").style.display="none";
  dispose(model?.surface);dispose(tool);dispose(rig);
  model=run=tool=rig=null;
  live.hide();fell.hide();
  el("legend").hidden=true;
  document.body.dataset.mode="axe";
  mark("live-mode",false);mark("replay-mode",false);mark("axe-mode",true);mark("fell-mode",false);
  set("title",t("axeTitle"));set("specimen",t("axeSpecimen"));
  resize();
  axe.show();
  document.body.dataset.ready="axe";
}
function openFell() {
  request++;
  setPlaying(false);
  drag=false;
  el("msg").hidden=true;
  el("tip").style.display="none";
  dispose(model?.surface);dispose(tool);dispose(rig);
  model=run=tool=rig=null;
  live.hide();axe.hide();
  el("legend").hidden=true;
  document.body.dataset.mode="fell";
  mark("live-mode",false);mark("replay-mode",false);mark("axe-mode",false);mark("fell-mode",true);
  set("title",t("fellTitle"));set("specimen",t("fellSpecimen"));
  resize();
  fell.show();
  document.body.dataset.ready="fell";
}
async function select(i) {
  const token=++request;
  setPlaying(false);
  el("msg").hidden=false;
  el("tip").style.display="none";
  for(let j=0;j<runs.length;j++) mark("tab"+j,j===i);
  const next=await decode(runs[i]);
  if(token!==request) return;
  lastScene=i;
  live.hide();
  axe.hide();fell.hide();
  document.body.dataset.mode="replay";
  mark("live-mode",false);mark("replay-mode",true);mark("axe-mode",false);mark("fell-mode",false);
  resize();
  dispose(model?.surface);dispose(tool);dispose(rig);
  run=next; model=createPanel(run); tool=indenter(run); rig=support(run);
  scene.add(model.surface,tool,rig);
  const [,selection,mode,initial]=scenarios[run.scene];
  progress=initial;
  describe();
  el("channel").value=run.scene==="slam"?"probe_vz_m_s":"load";
  el("body").hidden=!run.indenter.shape;
  tool.visible=run.scene!=="panel";
  mark("body",tool.visible);mark("wire",false);
  setView(selection);setField(mode);scrub(initial);
  el("msg").hidden=true;
  document.body.dataset.ready=run.scene;
}
// The run's texts, rewritten when the language changes.
function describe() {
  set("title",t(scenarios[run.scene][0])[1]);
  set("specimen",t(run.scene==="panel"?"infill":"door")+" · "+t("spruce")+" · "+num(run.thickness*1000,0)+" mm");
  set("end",num(run.duration*1e3,1)+" ms");
  set("forceLabel",t(run.scene==="slam"?"frameReaction":"axialReaction"));
  set("meta",t("meta",{cells:num(run.cells,0),mass:num(run.mass,2),steps:num(run.steps,0),dt:num(run.dt*1e6,3)}));
  const peak=run.hist.reduce((a,b)=>a.load>=b.load?a:b);
  set("peak",t("peakAt",{force:num((run.peakForce_N??peak.load*1000)/1000,2),time:num((run.peakTime_s??peak.t_s)*1000,3)}));
  set("detached",num(run.detachedMass*1000,2)+" g");
  set("drift",num(run.maxError*100,3)+" %");
}
function labels() {
  for(const [i,s] of runs.entries())
    el("tab"+i).innerHTML="<b>"+String(i+1).padStart(2,"0")+"</b>"+t(scenarios[s.scene][0])[0];
  for(const [i,[key]] of energies.entries()) set("energy-name"+i,t(key));
  for(const option of el("pace").options) option.textContent="× "+num(Number(option.value),option.value.includes(".")?option.value.split(".")[1].length:0);
}
function relabel() {
  labels();
  live.relabel();
  axe.relabel();fell.relabel();
  if(document.body.dataset.mode==="axe") {set("title",t("axeTitle"));set("specimen",t("axeSpecimen"));}
  if(document.body.dataset.mode==="fell") {set("title",t("fellTitle"));set("specimen",t("fellSpecimen"));}
  if(run && document.body.dataset.mode==="replay") {describe();setField(field);}
}
function pointer(e) {
  if(playing || !model || e.buttons) return;
  const rect=canvas.getBoundingClientRect();
  const x=e.clientX-rect.left,y=e.clientY-rect.top;
  ray.setFromCamera({x:2*x/rect.width-1,y:1-2*y/rect.height},camera);
  const hit=ray.intersectObject(model.surface,false)[0];
  const tip=el("tip");
  tip.style.display=hit?"block":"none";
  if(!hit) return;
  const d=model.inspect(hit.faceIndex);
  tip.style.left=Math.max(3,Math.min(rect.width-192,x+14))+"px";
  tip.style.top=Math.max(2,Math.min(rect.height-107,y+14))+"px";
  tip.innerHTML=t("tip",{cell:d.cell,stress:num(d.stress,2),plastic:num(d.plastic,2),damage:num(d.damage,1)});
}
function step(n) {
  setPlaying(false);
  const current=frameAt(run.times,progress*run.duration);
  const target=n>0?Math.floor(current+1e-8)+1:Math.ceil(current-1e-8)-1;
  scrub(run.times[Math.min(run.frames-1,Math.max(0,target))]/run.duration);
}
function start() {
  renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=.97;
  controls.addEventListener("change",()=>{dirty=true;});
  new ResizeObserver(resize).observe(wrap);
  live=sandbox(scene,camera,controls,canvas,()=>{dirty=true;});
  axe=axeMode(scene,camera,controls,canvas,()=>{dirty=true;});
  fell=fellMode(scene,camera,controls,canvas,()=>{dirty=true;});
  el("live-mode").onclick=openLab;
  el("axe-mode").onclick=openAxe;
  el("fell-mode").onclick=openFell;
  el("replay-mode").onclick=()=>select(lastScene).catch(error);
  for(const [i,s] of runs.entries()) {
    const btn=document.createElement("button");
    btn.id="tab"+i;
    btn.onclick=()=>select(i).catch(error);
    el("scenes").appendChild(btn);
  }
  for(const [i,[,color]] of energies.entries()) {
    const entry=document.createElement("div");
    entry.className="row";
    entry.innerHTML='<span><i class="dot" style="background:'+color+'"></i><span id="energy-name'+i+'"></span></span><strong id="joules'+i+'"></strong>';
    el("entries").appendChild(entry);
    const bar=document.createElement("i");
    bar.id="bar"+i;bar.style.background=color;
    el("energy").appendChild(bar);
  }
  for(const name of ["full","close","cut"]) el(name).onclick=()=>run&&setView(name);
  for(const name of Object.keys(fields)) el(name).onclick=()=>run&&setField(name);
  el("home").onclick=()=>run&&resetCamera();
  el("body").onclick=()=>{if(tool){tool.visible=!tool.visible;mark("body",tool.visible);dirty=true;}};
  el("wire").onclick=()=>{if(model){model.wire.visible=!model.wire.visible;mark("wire",model.wire.visible);refresh();}};
  el("play").onclick=()=>{if(!run)return;if(progress>=1)scrub(0);setPlaying(!playing);};
  el("restart").onclick=()=>{if(run){scrub(0);setPlaying(true);}};
  el("extreme").onclick=()=>{
    if(!run)return;
    setPlaying(false);
    const key=el("channel").value;
    const row=run.hist.reduce((a,b)=>Math.abs(a[key])>=Math.abs(b[key])?a:b);
    scrub(row.t_s/run.duration);
  };
  el("prev").onclick=()=>run&&step(-1);
  el("next").onclick=()=>run&&step(1);
  percent.oninput=()=>{setPlaying(false);scrub(Number(percent.value)/10000);};
  el("channel").onchange=()=>run&&plot();
  el("download").onclick=()=>{
    if(!live.active && !axe.active && !fell.active && !run)return;
    const text=fell.active?fell.csv():axe.active?axe.csv():live.active?live.csv():run.csv;
    const url=URL.createObjectURL(new Blob([text],{type:"text/csv"}));
    const a=document.createElement("a");
    a.href=url;a.download="sylva-"+(fell.active?"abattage":axe.active?"hache":live.active?"direct":run.scene)+".csv";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),500);
  };
  window.addEventListener("keydown",e=>{
    if(["INPUT","SELECT","BUTTON"].includes(e.target.tagName)) return;
    if(live.active) {
      if(e.code==="Space"){e.preventDefault();el("freeze").click();}
      if(e.code==="ArrowRight"){e.preventDefault();el("single").click();}
      return;
    }
    if(!run) return;
    if(e.code==="Space"){e.preventDefault();el("play").click();}
    if(e.code==="ArrowRight") step(1);
    if(e.code==="ArrowLeft") step(-1);
  });
  const point=e=>{
    const rect=signal.getBoundingClientRect();
    scrub((e.clientX-rect.left-54)/(rect.width-78));
  };
  signal.onpointerdown=e=>{if(!run)return;drag=true;signal.setPointerCapture(e.pointerId);setPlaying(false);point(e);};
  signal.onpointermove=e=>{if(drag)point(e);};
  signal.onpointerup=signal.onpointercancel=()=>{drag=false;};
  canvas.onpointermove=pointer;
  canvas.onpointerdown=canvas.onpointerleave=()=>el("tip").style.display="none";
  translate();
  labels();
  const language=el("lang");
  language.value=current();
  language.onchange=()=>setLanguage(language.value);
  onLanguage(relabel);
  resize();
  let last=performance.now();
  function frame(now) {
    live.tick(Math.max(0,(now-last)/1000));
    axe.tick(Math.max(0,(now-last)/1000));
    fell.tick(Math.max(0,(now-last)/1000));
    if(run && playing) {
      scrub(progress+Math.min(.1,(now-last)/1000)/Number(el("speed").value));
      if(progress>=1) setPlaying(false);
    }
    last=now;
    controls.update();
    if(dirty) {renderer.render(scene,camera);dirty=false;}
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  openLab();
}
try {start();} catch(e) {error(e);}
