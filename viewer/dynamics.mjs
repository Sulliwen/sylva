import assert from "node:assert/strict";
import * as T from "three";
import {Timber,DT,N,NX,FLOOR,WIDTH,HEIGHT,maxTilt} from "./physics.js";
import {apparatus} from "./live-geometry.js";
import {hammerMass,lift,reach,sideSpeed,aimRange} from "./hammer.js";

function advance(sim,n) {
  for(let i=0;i<n;i++) sim.step();
  assert.ok(sim.x.every(Number.isFinite) && sim.v.every(Number.isFinite));
  assert.equal(sim.broken,sim.damage.filter(d=>d===1).length);
  assert.equal(sim.loose,sim.attached.filter(x=>!x).length);
}

const model=new Timber();
const original=model.x.slice();
const view=apparatus(model);
const ray=new T.Raycaster(new T.Vector3(0,0,1),new T.Vector3(0,0,-1));
assert.ok(view.pick(ray)>=0);
assert.ok(model.act("impact",0,0));
assert.equal(model.act("impact",.15,0),false);
const start=performance.now();
for(let frame=0;frame<60;frame++) {
  for(let k=0;k<4;k++) model.step();
  view.update("impact",false);
}
console.log("240 pas et 60 mises à jour de la géométrie hors rendu :",Math.round(performance.now()-start),"ms");
assert.ok(Math.abs(model.time-240*DT)<1e-10);
advance(model,240);
assert.ok(model.peak>.03 && model.broken>0 && model.loose>0);
assert.ok(model.sleeping);
for(let i=0;i<N;i++) if(i%NX===0 || i%NX===NX-1)
  assert.deepEqual(model.x.slice(6*i,6*i+6),original.slice(6*i,6*i+6));
view.update("grip",true);
assert.equal(view.pick(ray),-1,"a missing chip leaves an actual opening");
const chip=model.attached.indexOf(0),j=6*chip;
assert.ok(model.act("grip",model.x[j],model.x[j+1],chip));
model.grip.target[1]=FLOOR+.15;
advance(model,45);
assert.ok(model.x[j+1]>FLOOR+.1);
model.release();
advance(model,100);
assert.ok(model.x[j+1]<FLOOR+.04);
const before=model.damage.slice();
model.act("impact",.16,.06);
advance(model,160);
assert.ok(model.damage.every((d,i)=>d>=before[i]));
view.wire.visible=true;
view.update("grip",true);
view.root.traverse(obj=>{
  if(!obj.geometry) return;
  const g=obj.geometry;
  assert.ok(g.attributes.position.array.every(Number.isFinite));
  if(g.index) assert.ok(g.index.array.every(i=>i<g.attributes.position.count));
});
model.reset();
view.update("impact",false);
assert.deepEqual(model.x,original);
assert.equal(model.broken+model.loose+model.peak+model.time,0);
assert.ok(model.active.every(Boolean) && model.wear.every(d=>!d));
assert.ok(view.pick(ray)>=0);

const stiff=new Timber({strength:1.75});
stiff.act("impact",0,0);
advance(stiff,450);
assert.equal(stiff.broken,0);
assert.ok(stiff.peak>.02 && stiff.deflection<.003);
const pressed=new Timber({fracture:false});
pressed.act("press",-.08,.03);
advance(pressed,65);
assert.ok(pressed.deflection>.035);
pressed.settings.depth=.082;
pressed.aim(.08,0);
advance(pressed,80);
assert.ok(pressed.deflection>.065 && pressed.ball.x>0);
pressed.release();
advance(pressed,120);
assert.equal(pressed.ball.state,"idle");
assert.equal(pressed.broken,0);
pressed.reset();
assert.ok(pressed.act("grip",0,0));
pressed.grip.target[2]+=.04;
advance(pressed,60);
assert.ok(pressed.deflection>.02);
assert.equal(pressed.broken,0);
pressed.release();
assert.equal(pressed.grip,null);
const vertical=new Timber({grain:1});
vertical.act("impact",0,0);
advance(vertical,200);
assert.notEqual(vertical.broken,before.filter(d=>d===1).length);
console.log("Impact, pression, saisie, supports, rupture, débris, orientation et réinitialisation vérifiés.");

// Same gentle loading on fresh panels. Test geometry, mass, rest lengths,
// contact origin and the trend of the response independently of fracture.
const sample=new Timber({fracture:false,speed:1,mass:.25});
const sampleView=apparatus(sample);
let prior=Infinity;
for(const mm of [5,18,36,100]) {
  const h=mm/1000;
  sample.reset(h);
  sampleView.update("impact",false);
  assert.equal(sample.peak+sample.time+sample.loose+sample.broken,0);
  assert.ok(Math.abs(sample.partMass*2*N-450*.66*.396*h)<1e-10);
  assert.ok(Math.abs(sample.ball.z-sample.settings.radius-h/2-.042)<1e-10);
  for(let k=0;k<sample.rest.length;k++) {
    const a=sample.ends[2*k],b=sample.ends[2*k+1],x=sample.x;
    assert.ok(Math.abs(Math.hypot(x[a]-x[b],x[a+1]-x[b+1],x[a+2]-x[b+2])-sample.rest[k])<1e-10);
  }
  const pos=sampleView.wire.geometry.attributes.position;
  assert.ok(Math.abs(pos.getZ(0)-pos.getZ(4)-h)<1e-7);
  sample.act("impact",0,0);
  advance(sample,180);
  assert.ok(sample.peak>0 && sample.peak<prior);
  prior=sample.peak;
  sample.reset();
  assert.equal(sample.thickness,h);
}
for(const h of [.004,.101,NaN]) assert.throws(()=>sample.reset(h),RangeError);
console.log("Épaisseurs de 5, 18, 36 et 100 mm vérifiées.");

// A tap completes a single stroke, even if released in mid-air. Compare
// the same guide and return force with two different physical openings.
assert.ok(hammerMass>.98 && hammerMass<1.01);
const timber=new Timber(), h=timber.hammer;
const rig=apparatus(timber), tool=rig.root.getObjectByName("hammer");
rig.update("hammer",false);
assert.ok(tool.visible);
assert.equal(tool.position.z,timber.thickness/2+lift);
for(let hit=1;hit<=6 && !h.passed;hit++) {
  const previous=timber.damage.slice();
  assert.ok(timber.act("hammer",0,0));
  if(hit===1) {
    assert.ok(timber.act("hammer",.11,0),"a left click relaunches during a swing");
    assert.equal(h.count,hit+1);
  }
  advance(timber,200);
  if(h.state==="hold") timber.release();
  advance(timber,150);
  assert.equal(h.count,hit+(hit===1?1:0));
  assert.ok(timber.damage.every((d,i)=>d>=previous[i]));
}
assert.ok(h.count>1 && h.passed && timber.broken>0);
assert.ok(["idle","stuck"].includes(h.state));
if(h.state==="stuck") assert.ok(h.reaction>0 && h.dragImpulse>.01);
rig.update("orbit",false,false);
if(h.state!=="idle") assert.ok(tool.visible && tool.position.z===timber.thickness/2-h.depth);
if(h.state!=="idle") assert.equal(timber.act("impact",0,0),false);
const cracks=timber.broken;
if(h.state==="stuck") {
  timber.extract();
  assert.equal(h.state,"return");
  assert.notEqual(h.depth,-lift);
  advance(timber,240);
}
assert.equal(h.state,"idle");
assert.equal(h.depth,-lift);
assert.ok(timber.broken>=cracks);
rig.update("hammer",false);
timber.reset();
assert.equal(timber.hammer.count,0);
assert.equal(timber.hammer.caught,false);

// The large ball leaves enough clearance for the entire shoulder.
const open=new Timber({radius:.08,mass:1.55,speed:5});
open.act("impact",0,0);
advance(open,900);
assert.ok(open.loose>0);
assert.ok(open.act("hammer",0,0));
advance(open,1440);
const free=open.hammer;
assert.ok(free.state==="hold" && free.passed);
assert.equal(free.depth,reach);
open.release();
for(let i=0;i<200;i++) {
  open.step();
  assert.equal(free.reaction,0,"no withdrawal resistance across a wide opening");
}
assert.equal(free.state,"idle");
assert.equal(free.caught,false);
assert.equal(free.dragImpulse,0);
assert.equal(free.depth,-lift);

// Contact during withdrawal records the resisting impulse.
const rubbing=new Timber({hammerSpeed:3});
rubbing.act("hammer",0,0);
assert.ok(rubbing.act("hammer",.08,.03),"a new left click can interrupt the downstroke");
assert.equal(rubbing.hammer.count,2);
advance(rubbing,100);
assert.equal(rubbing.hammer.state,"hold");
rubbing.release();
advance(rubbing,500);
assert.ok(rubbing.hammer.passed && rubbing.hammer.dragImpulse>.01);
if(rubbing.hammer.state==="stuck") {
  assert.ok(rubbing.hammer.caught);
  rubbing.extract();
  advance(rubbing,300);
}
assert.equal(rubbing.hammer.state,"idle");

// The head follows the pointer during the blow, the hold and the return,
// at a bounded lateral speed instead of jumping.
const guided=new Timber({hammerSpeed:1.5}), g=guided.hammer;
assert.ok(guided.act("hammer",0,0));
guided.aimHammer(.1,-.05);
assert.equal(g.x,0,"no jump while the head is moving");
guided.step();
assert.ok(g.state==="strike" && g.x>0 && g.y<0);
assert.ok(Math.abs(Math.hypot(g.x,g.y)-sideSpeed*DT)<1e-12);
assert.equal(g.lastX,0,"the locked target stays on the struck point");
advance(guided,120);
assert.equal(g.state,"hold");
assert.equal(g.x,.1); assert.equal(g.y,-.05);
guided.aimHammer(-.05,0);
guided.release();
advance(guided,8);
assert.equal(g.state,"return");
assert.ok(g.x<.1 && g.x>-.05,"the head is guided during the withdrawal");
advance(guided,400);
assert.equal(g.state,"idle");
assert.equal(g.x,-.05); assert.equal(g.y,0);
guided.aimHammer(.2,.1);
assert.equal(g.x,.2,"an idle head jumps to the pointer");
// The head may aim beyond the panel, up to the edges of the tray.
guided.aimHammer(9,-9);
assert.equal(g.x,aimRange.x); assert.equal(g.y,aimRange.low);
assert.ok(aimRange.x>WIDTH/2 && aimRange.high>HEIGHT/2 && aimRange.low<-HEIGHT/2 && aimRange.low>FLOOR);
const outside=new Timber({hammerSpeed:3});
outside.aimHammer(.37,.25);
assert.ok(outside.act("hammer",.37,.25),"a blow off the panel is allowed");
advance(outside,200);
assert.equal(outside.hammer.state,"hold");
assert.equal(outside.hammer.depth,reach);
assert.equal(outside.broken,0);
assert.ok(outside.deflection<1e-9 && outside.hammer.dragImpulse===0,"a miss leaves the panel untouched");
outside.release();
advance(outside,300);
assert.equal(outside.hammer.state,"idle");
// A stuck head may sleep. Moving it wakes the solver.
const parked=new Timber();
parked.hammer.state="stuck";
parked.sleeping=true;
parked.aimHammer(0,0);
assert.ok(parked.sleeping,"no wake without travel");
parked.aimHammer(.05,0);
assert.equal(parked.sleeping,false);

// The launch distance moves the start point along the launch line. A far,
// slow, tilted shot still reaches the wood before the flight times out.
{
  const near=new Timber();
  near.act("impact",0,0);
  assert.ok(Math.abs(near.ball.z-near.settings.radius-near.thickness/2-.042)<1e-12);
  const far=new Timber({gap:.4,speed:.5});
  far.direct(0,.5);
  far.act("impact",0,0);
  const fb=far.ball;
  assert.ok(Math.abs(fb.z-far.settings.radius-far.thickness/2-.4)<1e-12);
  assert.ok(Math.abs(fb.y+.4*Math.tan(Math.PI/6))<1e-12);
  let touched=false;
  for(let i=0;i<1200 && fb.state==="flight";i++) {
    far.step();
    touched||=far.deflection>.001;
  }
  assert.ok(touched,"a slow shot from 400 mm reaches the panel");
  assert.equal(fb.state,"idle");
}

// Relaunching during a downstroke never exceeds the charged speed.
{
  const again=new Timber({hammerSpeed:2});
  again.act("hammer",0,0);
  advance(again,5);
  assert.ok(again.act("hammer",0,0));
  assert.equal(again.hammer.speed,2);
  again.settings.hammerSpeed=2.5;
  assert.ok(again.act("hammer",0,0));
  assert.equal(again.hammer.speed,2.5);
}

// A tilted launch starts off the normal, reaches the target and keeps
// its direction after a panel reset. The tilt is limited.
{
  const angled=new Timber({speed:3});
  const dir=angled.direct(-.5,0);
  assert.ok(Math.abs(Math.hypot(...dir)-1)<1e-12 && dir[0]===-.5);
  assert.ok(angled.act("impact",.05,.02));
  const b=angled.ball;
  assert.ok(b.x>.05 && Math.abs(b.y-.02)<1e-12,"the ball comes from the right");
  assert.ok(Math.abs(b.vx+1.5)<1e-12 && b.vz<0);
  let first=null;
  for(let i=0;i<360 && b.state==="flight";i++) {
    angled.step();
    if(first===null && angled.deflection>.002) first=[b.x,b.y];
  }
  assert.ok(first && Math.abs(first[0]-.05)<.03 && Math.abs(first[1]-.02)<.03,"impact near the target");
  assert.ok(angled.x.every(Number.isFinite));
  const tilt=angled.direct(3,4);
  assert.ok(Math.abs(Math.hypot(tilt[0],tilt[1])-Math.sin(maxTilt))<1e-12);
  angled.reset();
  assert.deepEqual(angled.ball.dir,tilt);
  angled.direct(0,0);
  assert.deepEqual(angled.ball.dir,[0,0,-1]);
  // A grazing shot near the edge may miss: the flight still ends.
  const miss=new Timber({speed:5});
  miss.direct(-.86,0);
  miss.act("impact",-.3,0);
  advance(miss,400);
  assert.equal(miss.ball.state,"idle");
}

// At the same speed, a heavier head carries more momentum into the wood.
function blow(mass) {
  const t=new Timber({fracture:false,hammerSpeed:1.2,hammerMass:mass});
  t.act("hammer",0,0);
  advance(t,240);
  assert.equal(t.hammer.mass,mass);
  return t.peak;
}
assert.equal(new Timber().settings.hammerMass,hammerMass);
const light=blow(.3), heavy=blow(2.5);
assert.ok(heavy>1.3*light,"a heavier head bends the panel further: "+light+" < "+heavy);

const elastic=new Timber({fracture:false,hammerSpeed:1.5});
elastic.act("hammer",0,0);
advance(elastic,120);
assert.equal(elastic.hammer.state,"hold");
assert.ok(elastic.deflection>elastic.thickness);
assert.equal(elastic.hammer.passed,false,"bending alone must not count as a perforation");
elastic.release();
advance(elastic,400);
assert.equal(elastic.hammer.state,"idle");
assert.equal(elastic.broken,0);
console.log("Marteau · coups répétés, traversée, coincement, dégagement, retour libre, guidage latéral et flexion sans rupture vérifiés.");
