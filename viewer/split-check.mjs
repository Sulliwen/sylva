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

line("split checks passed");
