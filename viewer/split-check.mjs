// Checks of the log-splitting model (viewer/split).
//   node split-check.mjs            quick: kernel parity, energy balance, split
//   node split-check.mjs --full     adds mesh convergence and the
//                                   Warguła et al. (2022) wedge tests (slow)
import assert from "node:assert/strict";
import {Law,spruce,freshState} from "./split/law.js";
import {Geometry,integrate} from "./split/hex8.js";
import {element,prepare,flatten,STATE} from "./split/kernel.js";
import {Log,axeDefaults} from "./split/log.js";
import {Trunk,fellingAxe} from "./split/fell.js";
import {Stem} from "./split/stem.js";

const full=process.argv.includes("--full");
const line=(...a)=>console.log(...a);

// 1. The fast kernel against the readable port of material.cpp/hex.cpp
// (which matched the C++ engine to 4e-13 when written).
{
  const law=new Law(spruce()), K=prepare(law);
  const c=Math.cos(.7), s=Math.sin(.7);
  const g=new Geometry(law,[.004,.011,.02],[[c,s,0],[0,0,1],[s,-c,0]]), gf=flatten(g);
  const x=new Float64Array(24), f1=new Float64Array(24), f2=new Float64Array(24);
  for(let p=0;p<8;p++) {
    x[3*p]=(p&1)*.004+.0002*Math.sin(3.1*p+1);
    x[3*p+1]=((p>>1)&1)*.011-.0003*Math.cos(1.7*p);
    x[3*p+2]=(p>>2)*.02+.0004*Math.sin(.9*p+.3)-.0012*(p>>2);
  }
  const st=freshState(), S=new Float64Array(STATE), F=new Float64Array(9), P=new Float64Array(9), res=new Float64Array(2);
  let worst=0;
  for(let step=0;step<6;step++) {
    for(let p=0;p<8;p++) x[3*p+2]-=.0009*(p>>2)*(step<3?1:-1);
    const r=integrate(law,g,st,x,f1,2e-6);
    element(K,gf,S,0,x,f2,2e-6,F,P,0,res);
    for(let k=0;k<24;k++) worst=Math.max(worst,Math.abs(f1[k]-f2[k])/1e3);
    worst=Math.max(worst,Math.abs(r.bulk-res[0])/Math.abs(r.bulk));
  }
  assert(st.crushedWork>0, "the parity case must crush");
  assert(worst<1e-12, "kernel differs from the readable port: "+worst);
  line("kernel parity: worst relative difference",worst.toExponential(1));
}

// One blow; returns its outcome.
function blow(opts,axe,limit=6e-3) {
  const log=new Log(opts);
  log.strike(axe,opts.aim??0);
  let split=null, peak=0;
  while(log.time<limit) {
    log.step();
    peak=Math.max(peak,log.stats.toolForce);
    if(Math.round(log.time/log.dt)%40===0) {
      log.components();
      if(split===null && log.major>1) split=log.time;
      if(split!==null && log.time-split>1e-3) break;
    }
  }
  log.components();
  return {log,split,peak,error:log.total()-log.referenceEnergy};
}
const describe=(name,r)=>{
  const E=r.log.energy;
  line(`${name}: ${r.split?"split at "+(r.split*1e3).toFixed(2)+" ms":"not split"}, depth ${((r.log.options.length-r.log.tool.nose[2])*1e3).toFixed(1)} mm, peak ${(r.peak/1e3).toFixed(1)} kN, `+
    `crack ${E.cracking.toFixed(1)} J, crush ${(E.crushing+E.edge).toFixed(1)} J, friction ${E.friction.toFixed(1)} J, balance error ${r.error.toFixed(3)} J`);
};

// 2. Energy balance and outcome of the default blow (2 kg, 9.6 m/s, 40°)
// on an 18 cm x 25 cm spruce round. Fracture energy of the split plane:
// G_f x area = 240 J/m2 x 0.18 m x 0.25 m = 10.8 J.
{
  const r=blow({level:0},axeDefaults());
  describe("default blow, level 0",r);
  assert(r.split!==null, "the default blow must split the log");
  assert(Math.abs(r.error)<.005*92.16, "energy balance off by "+r.error+" J");
  const crack=r.log.energy.cracking;
  assert(crack>.8*10.8 && crack<1.6*10.8, "fracture energy "+crack+" J far from G_f x area");
  // A weak blow (4 m/s, 16 J) must not split it.
  const weak=blow({level:0},{...axeDefaults(),speed:4},4e-3);
  describe("weak blow 4 m/s",weak);
  assert(weak.split===null, "a 16 J blow should not split the log");
}

if(full) {
  // 3. Mesh convergence of the default blow.
  for(const level of [1,2]) describe("default blow, level "+level,blow({level},axeDefaults()));

  // 4. Warguła et al. 2022, Eur. J. Wood Prod. 80:1129, doi
  // 10.1007/s00107-022-01878-4: 20 mm cubes, blade 20 mm long and 10 mm
  // thick on end grain, motion along the fibres, split plane radial (C)
  // or tangential (D). Measured peaks (read from their figures): 30° C
  // about 720 N, D about 620 N; 60° C and D about 900 N. Scots pine at
  // 8.7 % moisture; the model is spruce at 12 %, so a lower force is
  // expected. Run at 1 m/s instead of 0.02 mm/s (wave transit 4 µs).
  const measured={"30C":720,"30D":620,"60C":900,"60D":900};
  for(const key of Object.keys(measured)) {
    const angle=Number(key.slice(0,2)), kase=key[2];
    const grain=kase==="C"?[[0,1,0],[0,0,1],[1,0,0]]:[[1,0,0],[0,0,1],[0,-1,0]];
    const h=.002;
    const log=new Log({box:[.01,.01],length:.02,grain,level:{fine:h/2,ceiling:h,across:h,top:h/2,below:h},
      block:{radius:1,height:.1,stiffness:2e10,impedance:90e3,friction:.5}});
    log.strike({mass:1e5,speed:1,angle,width:.01,edge:.02,length:.05,radius:.0001,friction:.25},0);
    const start=log.tool.nose[2];
    let peak=0, smooth=0, at=0;
    while(start-log.tool.nose[2]<.004) {
      log.step();
      smooth+=(log.stats.toolForce-smooth)*Math.min(1,log.dt/2e-5);
      if(smooth>peak) {peak=smooth; at=start-log.tool.nose[2]-.0004;}
    }
    log.components();
    line(`Warguła ${angle}° case ${kase}: model ${peak.toFixed(0)} N at ${(at*1e3).toFixed(1)} mm, measured about ${measured[key]} N, pieces ${log.pieces}`);
  }
}
// Felling, real time level: kerfs at three heights and two offsets on one
// trunk. The lips of a kerf must not be pushed through the head of a blow
// struck beside it (energy then appears in the contact).
{
  const T=new Trunk({level:2,radius:.06});
  const full=T.section(-1).area/(Math.PI*.06**2);
  assert(Math.abs(full-1)<.02, "the section of the trunk must match its diameter");
  const depth=[];
  for(const [z,y] of [[.25,0],[.2675,0],[.25,.03],[.2675,0]]) {
    assert(T.chop(fellingAxe(),z,-1,y), "the head must meet the wood");
    for(let i=0;i<T.nodes;i++) if(T.lip[i])
      assert(Math.abs(T.X[3*i+2]-T.tool.plane)<1e-9, "lips belong to the plane being struck");
    // Coming in by the flank, a node of either lip starts at no depth.
    const {nose,half}=T.tool, n=[0,0,0];
    for(const lip of [-1,0,1]) for(const u of [-1,1]) {
      const d=T.distance(nose[0]-.09,nose[1],nose[2]+u*(half[0]-1e-5),u,n,lip);
      assert(Math.abs(d)<1e-4, "the flank of the head must be met without a jump");
    }
    const start=T.time; let deep=0;
    while(T.time-start<4e-3) {T.step(); deep=Math.max(deep,T.depth());}
    const error=T.total()-T.referenceEnergy; depth.push(deep*1e3);
    assert(Math.abs(error)<2, `felling blow: balance error ${error.toFixed(2)} J`);
    T.extract(); T.chips(); T.relax(200,1e-3);
  }
  line("felling, real time level: depths "+depth.map(d=>d.toFixed(1)).join(", ")+" mm, energy balanced");
}
// Fall of the tree: one layer of cells removed, but for the cells "keep"
// leaves. Without lean, only the weight brings the tree down.
{
  const left=(lean,keep)=>{
    const T=new Trunk({level:2,radius:.06,tree:{lean}}), g=T.cgrid, k=T.grid.z.indexOf(T.snap(.25));
    for(let e=0;e<T.cellCount;e++) if(g[3*e+2]===k && !keep(T.center[3*e],T.center[3*e+1])) T.erode(e);
    return T.section(-1);
  };
  for(const lean of [0,4]) assert(left(lean,()=>false).falls, `a trunk cut right through must fall (lean ${lean}°)`);
  // Fall side -x: a single row of cells at the back cannot hold the weight
  // applied at the axis.
  assert(left(0,x=>x>.045).falls, "a strip behind the axis must let a straight tree go");
  const core=left(0,(x,y)=>Math.hypot(x,y)<.03);
  assert(core.capacity>0 && !core.falls, "a straight tree must stand on a core at its axis");
  line("felling, fall of the tree: cut through or off balance, with or without lean");
}
// The tree above the cut (stem.js): the beam against known solutions, the
// hinge a notch leaves against the finite elements, and the tree on it.
{
  const E=9.5e9, rho=750;
  // Uniform pole without weight: first frequency of a cantilever.
  const pole=new Stem({radius:.09,height:14,young:E,form:1,centre:.5,density:rho,gravity:0,elements:24});
  const exact=1.8751**2/(2*Math.PI)*Math.sqrt(E*.09**2/4/(rho*14**4));
  assert(Math.abs(pole.first/exact-1)<1e-3, `cantilever frequency ${pole.first} against ${exact}`);
  // Uniform column under its own weight: it buckles at q L³ = 7.837 EI
  // (Greenhill 1881).
  const r=.02, Hc=(7.837*E*r*r/4/(rho*9.81))**(1/3);
  const stands=k=>!new Stem({radius:r,height:Hc*k,young:E,form:1,centre:.5,density:rho,elements:30,base:Hc*k/28,cut:Hc*k/56}).slender;
  assert(stands(.98) && !stands(1.02), "a column must buckle under its own weight at Greenhill's height");
  line(`tree as a beam: cantilever at ${pole.first.toFixed(4)} Hz (exact ${exact.toFixed(4)}), buckling under its own weight at Greenhill's height`);

  // One layer of cells removed, but for the cells "keep" leaves.
  const R=.09, notched=(lean,keep)=>{
    const T=new Trunk({level:2,radius:R,tree:{height:14,lean}}), g=T.cgrid, k=T.grid.z.indexOf(T.snap(.25));
    if(keep) for(let e=0;e<T.cellCount;e++) if(g[3*e+2]===k && !keep(T.center[3*e],T.center[3*e+1])) T.erode(e);
    T.dt=T.stableStep();
    return T;
  };
  const whole=notched(3,null), half=notched(3,x=>x>.03);
  const h0=whole.hinge(), h1=half.hinge();
  assert(h0.stiffness.every(v=>v===Infinity) && Math.abs(h0.limit[0][0]/whole.section(-1).capacity-1)<1e-9, "an uncut trunk must be a rigid hinge with the capacity of its section");
  assert(h1.rest[0]>0 && Math.abs(h1.rest[1])<1e-9 && h1.stiffness[0]<h1.stiffness[1], "wood left on the +x side: softer along x, the weight turns it toward -x");
  // The same notch in the finite elements: the top clamp turned about the
  // wood left, the moment read once at rest.
  const turned=(T,cx,zh)=>{
    const H=T.options.length, a=1e-3, top=i=>T.fixed[i] && T.X[3*i+2]>H/2;
    for(let i=0;i<T.nodes;i++) if(top(i)) {T.x[3*i]=T.X[3*i]+a*(T.X[3*i+2]-zh); T.x[3*i+2]=T.X[3*i+2]-a*(T.X[3*i]-cx);}
    T.evaluate(0); T.updateKinetic(); T.referenceEnergy=T.total();
    let M=0;
    for(let pass=0, prev=NaN;pass<20;pass++) {
      T.relax(1500,1e-9); T.evaluate(0);
      M=0;
      for(let i=0;i<T.nodes;i++) if(top(i)) M+=(T.x[3*i]-cx)*T.f[3*i+2]-(T.x[3*i+2]-zh)*T.f[3*i];
      if(Math.abs(M-prev)<1e-3*Math.abs(M)) break;
      prev=M;
    }
    return M/a;
  };
  const [cx,,zh]=h1.pivot, k0=turned(whole,cx,zh), k1=turned(half,cx,zh), fe=1/(1/k1-1/k0);
  assert(Math.abs(h1.stiffness[0]/fe-1)<.15, `hinge stiffness ${h1.stiffness[0]} against ${fe} in the finite elements`);
  line(`hinge of a notch leaving 32 % of the section: ${(h1.stiffness[0]/1e3).toFixed(0)} kN.m/rad, ${(fe/1e3).toFixed(0)} in the finite elements`);

  // The tree on its hinge: true once it has gone over.
  const tree=(lean,h)=>{const s=new Stem({radius:R,height:14,lean}); s.setHinge(h); return s;};
  const tilt=s=>s.at(.5)[2];
  const goes=(s,seconds=40)=>{
    for(let t=0;t<seconds;t+=1/60) {if(!s.step(1/60)) break; if(Math.abs(tilt(s))>.05) return true;}
    return false;
  };
  // A soft hinge under the lean: the tilt of a rigid tree is M / (k - what
  // the weight adds per radian); the bending of the stem adds a little.
  const soft=tree(3,{stiffness:[40e3,Infinity],rest:[0,0],limit:[[Infinity,Infinity],[Infinity,Infinity]]});
  assert(!goes(soft,120), "a tree on an elastic hinge stiffer than its weight must stand");
  const rigid=-soft.leanMoment/(40e3-soft.tipping);
  assert(tilt(soft)/rigid>1 && tilt(soft)/rigid<1.1, `tilt ${tilt(soft)} on a soft hinge against ${rigid} for a rigid tree`);
  assert(goes(tree(3,{stiffness:[.9*soft.tipping,Infinity],rest:[0,0],limit:[[Infinity,Infinity],[Infinity,Infinity]]})), "a hinge softer than what the weight adds must let the tree go");
  // An uncut tree answers a blow by a millimetre at its top, and stays.
  const struck=tree(3,h0);
  goes(struck);
  const rest=struck.at(14)[0];
  struck.push(.25,[20,0]);
  let swing=0;
  for(let t=0;t<5;t+=1/60) {struck.step(1/60); swing=Math.max(swing,Math.abs(struck.at(14)[0]-rest));}
  assert(swing>1e-4 && swing<3e-3 && Math.abs(tilt(struck))<1e-4, `uncut tree: top moved by ${swing} m under a blow`);
  // Notched from the side it leans to: it leans further, then goes.
  const leaning=tree(3,h1);
  assert(!goes(leaning) && tilt(leaning)<-1e-3 && tilt(leaning)>-.01, `a third of the section left: tilt ${tilt(leaning)}`);
  assert(goes(tree(3,notched(3,x=>x>.06).hinge())), "a tenth of the section left must let a leaning tree go");
  // Straight tree: it stands on a core at its axis, not on a strip behind it,
  // nor on nothing.
  assert(!goes(tree(0,notched(0,(x,y)=>Math.hypot(x,y)<.03).hinge())), "a straight tree must stand on a core at its axis");
  const back=tree(0,notched(0,x=>x>.075).hinge());
  assert(goes(back) && tilt(back)<0, "a straight tree on a strip behind its axis must go toward the notch");
  assert(goes(tree(0,notched(0,()=>false).hinge())), "a tree cut right through must go");
  line(`tree on its hinge: top moves ${(swing*1e3).toFixed(2)} mm under a blow when uncut, leans ${(-tilt(leaning)*180/Math.PI).toFixed(2)}° on a third of its section, goes on a tenth`);
}

line("split checks passed");
