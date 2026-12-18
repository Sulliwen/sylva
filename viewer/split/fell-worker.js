// Felling blows on a standing trunk, computed off the page's thread.
// Messages in:
//   {type:"build", radius, level, tree}
//   {type:"prepare", axe, z, side, y}  compute this blow ahead, on a copy
//   {type:"chop", axe, z, side, y}     one blow (the trunk keeps its state)
//   {type:"pull", force}            try to pull the planted axe out
//   {type:"stop"}
// Messages out: "mesh", "frame", "done" (end of the blow), "after"
// (axe out: chips that fell, section check), "held" (pull too weak),
// "chips" (pieces thrown off), "progress" (share of the blow computed), "engine" (gpu or cpu),
// "lost" (the graphics card failed: the tree has to be rebuilt).
// Blows run on the graphics card through WebGPU (gpu.js); without it they
// run here in double precision, about thirty times slower.
import {corner} from "./log.js";
import {Trunk} from "./fell.js";
import {openGpu,GpuTrunk} from "./gpu.js";

let gpu, card=null, flown=[];
// The blow being computed. Prepared ahead (live false), its messages wait
// in "log" until the same blow is asked for; any other request drops it and
// goes back to "base", the trunk before the blow.
let job=null, work=Promise.resolve();
function post(m,transfer=[]) {
  if(job && !job.live) job.log.push([m,transfer]); else self.postMessage(m,transfer);
}
// Share of the work done, sent at once even for a blow prepared ahead. The
// length of a blow is not known beforehand: it is read from the head, which
// slows down (first half), then from the grip of the wood, which lets go.
let shown=0;
function progress(v) {
  shown=Math.max(shown,v);
  self.postMessage({type:"progress",value:shown,live:!job || job.live});
}
const advance=(t,speed,grip,most)=>t.vz<0?.5*Math.max(0,1+t.vz/speed):.5+.35*(most>0?Math.max(0,1-grip/most):0);
// Tasks run one after the other: a cancelled one leaves the card first.
function queue(task) {
  const mine=token;
  work=work.then(async()=>{
    if(mine!==token) return;
    try {await task(mine);}
    catch(err) {
      if(mine!==token) return;
      if(!card) throw err;
      // Device lost or out of memory: the next tree uses the processor.
      console.warn(err); card=null; gpu=null; job=null; token++;
      self.postMessage({type:"lost"});
    }
  });
  work.catch(err=>{work=Promise.resolve(); setTimeout(()=>{throw err;});});
}
function drop() {token++; if(job && !job.live) trunk=job.base; job=null;}
// Copy of a trunk. What a blow never changes is shared.
const SHARED=new Set(["options","law","K","grid","geo","flat","center","X0"]);
function copy(root) {
  const seen=new Map();
  const go=o=>{
    if(o===null || typeof o!=="object") return o;
    let c=seen.get(o); if(c) return c;
    if(ArrayBuffer.isView(o)) {c=o.slice(); seen.set(o,c); return c;}
    if(Array.isArray(o)) {c=new Array(o.length); seen.set(o,c); for(let i=0;i<o.length;i++) c[i]=go(o[i]); return c;}
    if(o instanceof Map) {c=new Map(); seen.set(o,c); for(const [k,v] of o) c.set(go(k),go(v)); return c;}
    if(o instanceof Set) {c=new Set(); seen.set(o,c); for(const v of o) c.add(go(v)); return c;}
    c=Object.create(Object.getPrototypeOf(o)); seen.set(o,c);
    for(const k of Object.keys(o)) c[k]=SHARED.has(k)?o[k]:go(o[k]);
    return c;
  };
  return go(root);
}
let trunk=null, token=0, surfaceKey="";
const FRAME=2.5e-5;          // simulated seconds between frames
const LIMIT=.012;            // longest blow

self.onmessage=e=>{
  const m=e.data;
  const key=JSON.stringify([m.axe,m.z,m.side,m.y]);
  if(m.type==="build") {drop(); queue(mine=>build(m,mine));}
  else if(m.type==="prepare") {
    // On the processor a blow takes minutes, except in real time mode: none
    // is started unasked.
    if((card || trunk?.quick) && trunk && !trunk.tool && !job?.live && job?.key!==key || job && !job.live && job.key!==key) start(m,key,false);
  }
  else if(m.type==="chop") {
    if(job && !job.live && job.key===key) {
      job.live=true; job.base=null;
      for(const [msg,transfer] of job.log) self.postMessage(msg,transfer);
      job.log=[];
      if(job.over) job=null;
    } else start(m,key,true);
  }
  else if(m.type==="pull") queue(mine=>pull(m,mine));
  else if(m.type==="stop") drop();
};

function start(m,key,live) {
  drop();
  const own=job={key,live,log:[],base:trunk,over:false};
  queue(async mine=>{
    if(!own.live) trunk=copy(own.base);
    surfaceKey=""; shown=0; progress(0);
    await chop(m,mine);
    // Energy out of balance (seen about once in 300 blows): computed again,
    // as long as nothing of it has been shown.
    if(mine===token && !own.live && unsound) {own.log=[]; trunk=copy(own.base); surfaceKey=""; await chop(m,mine);}
    if(mine!==token) return;
    own.over=true; progress(1);
    if(own.live) job=null;
  });
}

async function build(m,mine) {
  if(gpu===undefined) {
    try {gpu=await openGpu();} catch(err) {console.warn(err); gpu=null;}
    if(mine!==token) return;
  }
  // Single precision and leapfrog allow a step closer to the stability limit
  // with the same depths (docs/validation.md).
  trunk=new Trunk({radius:m.radius,level:m.level,tree:m.tree,options:gpu?{courant:.8}:{}});
  trunk.evaluate(0); trunk.updateKinetic(); trunk.referenceEnergy=trunk.total();
  card?.destroy();
  card=gpu?new GpuTrunk(gpu,trunk):null;
  self.postMessage({type:"engine",gpu:!!card,card:gpu?.name||""});
  surfaceKey="";
  postMesh();
  // What the tree above is made of, for its sway (stem.js).
  const T=trunk.tree;
  self.postMessage({type:"ready",cells:trunk.cellCount,nodes:trunk.nodes,planes:trunk.planes(),offsets:trunk.offsets(),
    zone:trunk.zone,height:trunk.options.length,section:trunk.section(),hinge:trunk.hinge(),
    stem:{young:trunk.options.wood.young[1],form:T.form,density:T.density,centre:T.centre}});
}

// Surface quads: outer faces, faces bared by eroded cells, and the faces of
// activated cracks, each with its own node numbers so the lips move apart.
function surface() {
  const q=[], kind=[], g=trunk.cgrid, dims=trunk.dims, eroded=trunk.eroded;
  for(let e=0;e<trunk.cellCount;e++) {
    if(eroded[e]) continue;
    for(let k=0;k<3;k++) for(const s of [0,1]) {
      const at=[g[3*e],g[3*e+1],g[3*e+2]];
      at[k]+=s?1:-1;
      let nb=-1;
      if(at[k]>=0 && at[k]<dims[k]) nb=trunk.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]];
      let type;
      if(nb<0) type=k===2?(s?1:2):0;            // 0 bark, 1 top, 2 bottom
      else if(eroded[nb]) type=3;                // bared by a chip
      else {
        const fi=s?trunk.cface[3*e+k]:trunk.cface[3*nb+k];
        if(fi<0 || trunk.faces[fi].crack<0) continue;
        type=3;                                   // cut or crack face
      }
      const loop=s?[0,1,3,2]:[0,2,3,1];
      for(const p of loop) q.push(trunk.cn[8*e+corner(k,s,p)]);
      kind.push(type);
    }
  }
  return {quads:Int32Array.from(q),kind:Uint8Array.from(kind)};
}
function postMesh() {
  let gone=0; for(let e=0;e<trunk.cellCount;e++) gone+=trunk.eroded[e];
  const key=trunk.nodes+":"+trunk.cracks.length+":"+gone;
  if(key===surfaceKey) return false;
  surfaceKey=key;
  const s=surface();
  const X=Float32Array.from(trunk.X.subarray(0,3*trunk.nodes));
  const lateral=Uint8Array.from(trunk.lateral.subarray(0,trunk.nodes));
  post({type:"mesh",X,lateral,...s,radius:trunk.options.radius,length:trunk.options.length},
    [X.buffer,lateral.buffer,s.quads.buffer,s.kind.buffer]);
  return true;
}

function readings() {
  const E=trunk.energy, t=trunk.tool, st=trunk.stats;
  return {
    time:t?trunk.time-t.start:0, nose:t?t.nose.slice():null, side:t?t.side:0, vz:t?t.vz:0,
    force:st.toolForce, clamp:trunk.clamp(), depth:trunk.depth(),
    energy:{kinetic:E.kinetic,body:E.body,elastic:E.bulk+E.stabilization+E.interface+E.contact,
      crushing:E.crushing+E.edge,cracking:E.cracking,friction:E.friction,viscous:E.relaxation+E.dashpot,
      settle:E.settle+E.eroded,gravity:E.gravity},
    error:trunk.total()-trunk.referenceEnergy
  };
}
function postFrame() {
  postMesh();
  const x=Float32Array.from(trunk.x.subarray(0,3*trunk.nodes));
  post({type:"frame",x,...readings()},[x.buffer]);
}

async function chop(m,mine) {
  began=performance.now(); reached=0;
  if(trunk.tool) trunk.removeTool();
  flown=[];
  // Through a notch as wide as the head: no wood on its way.
  if(!trunk.chop(m.axe,m.z,m.side,m.y)) {
    postFrame();
    post({type:"done",state:"missed",peak:0,deepest:0,need:0,...readings()});
    return after(mine,0);
  }
  if(card) return chopOnCard(mine);
  const start=trunk.time, t=trunk.tool;
  let next=start, peak=0, last=performance.now(), still=null, clamp=0, deepest=0, state="limit", steps=0;
  postFrame();
  while(mine===token) {
    trunk.step(); steps++;
    peak=Math.max(peak,trunk.stats.toolForce);
    if(trunk.time>=next) {
      next+=FRAME;
      sunk(t,m.axe.speed);
      postFrame(); progress(advance(t,m.axe.speed,trunk.clamp(),clamp));
      if(performance.now()-last>30) {
        await new Promise(r=>setTimeout(r,0)); last=performance.now();
        if(mine!==token) return;
      }
    }
    const elapsed=trunk.time-start, c=trunk.clamp();
    clamp=Math.max(clamp,c); deepest=Math.max(deepest,trunk.depth());
    if(elapsed>5e-4) {
      // Held at rest in the cut, or pushed back out and no longer gripped.
      if(Math.abs(t.vz)<.05) {if(trunk.time-(still??=trunk.time)>3e-4) {state="stuck"; break;}}
      else still=null;
      if(t.vz>0 && c<.02*clamp) {state="released"; break;}
    }
    if(elapsed>LIMIT) break;
  }
  if(mine!==token) return;
  postFrame();
  const need=trunk.pullForce();
  if(state==="limit") state=need>0?"stuck":"released";
  await finish(mine,{type:"done",state,peak,deepest,need,steps,...readings()});
}

async function chopOnCard(mine) {
  const c=card, t=trunk.tool, own=trunk;
  c.trunk=trunk;
  let deepest=0, peak=0, full=readings();
  const t0=-t.vz;
  postFrame();
  // The head comes back after each batch of steps; the whole trunk, with
  // its energies, when the head has all but stopped and at the end.
  const now=()=>({...full,time:own.time-t.start,nose:t.nose.slice(),side:t.side,vz:t.vz,
    force:own.stats.toolForce,clamp:c.grip,depth:own.depth()});
  const head=()=>{
    deepest=Math.max(deepest,own.depth()); peak=Math.max(peak,own.stats.toolForce);
    progress(advance(t,t0,c.grip,c.clampMax)); sunk(t,t0);
  };
  const state=await c.blow({alive:()=>mine===token,
    status:()=>{if(mine===token) head();},
    frame:()=>{
      if(mine!==token) return;
      full=readings(); head();
      postMesh();
      const x=Float32Array.from(own.x.subarray(0,3*own.nodes));
      post({type:"frame",x,...now()},[x.buffer]);
    },
    chips:list=>{
      if(mine!==token) return;
      const shapes=list.map(chipShape); flown.push(...shapes);
      post({type:"chips",chips:shapes});
    }});
  if(mine!==token) return;
  let need=0;
  // Contact list for the pull, as the processor computes it.
  if(state!=="released") {trunk.evaluate(0); trunk.updateKinetic(); need=trunk.pullForce();}
  const end=state==="limit"?(need>0?"stuck":"released"):state;
  await finish(mine,{type:"done",state:end,peak:Math.max(peak,t.peak),deepest,need,steps:c.stats.steps,...now()});
}

// End of the blow. Pieces left loose fall at once, before the wood settles.
let unsound=false, began=0, reached=0;
// The head has all but stopped: its way in is computed (fell-ui.js shows the
// impact from there on).
function sunk(t,speed) {if(!reached && t.vz>-.05*speed) reached=performance.now()-began;}
async function finish(mine,done) {
  // Time the blow took to compute, whenever it was computed: to the
  // deepest point, and to its end (done.steps: its number of time steps).
  done.cost=[reached||performance.now()-began,performance.now()-began];
  unsound=Math.abs(done.error)>8;
  if(done.state==="released") {trunk.removeTool(); shed();}
  // What the blow leaves to hold the tree, known before the wood settles.
  done.hinge=trunk.hinge();
  post(done);
  if(done.state==="released") await after(mine,0);
}
function shed() {
  const list=trunk.chips().map(c=>chipShape(c));
  if(!list.length) return;
  flown.push(...list);
  postMesh();
  post({type:"chips",chips:list});
}

function pull(m,mine) {
  if(!trunk?.tool) return;
  const need=trunk.pullForce();
  if(m.force<need) {post({type:"held",need}); return;}
  trunk.extract();
  flown=[]; shown=0; shed();
  return after(mine,need);
}

// Axe out: loose pieces fall, the wood comes to rest, and what is left of
// the section is measured: the hinge the tree stands on (the tree leans
// toward -x).
async function after(mine,force) {
  if(card) await card.relax(800,.972,q=>{if(mine===token) progress(.85+.15*q);});
  else trunk.relax(800,1e-3);
  if(mine!==token) return;
  // Chips that left while the wood settled.
  if(card?.flown.length) {
    const list=card.flown.splice(0).map(chipShape);
    flown.push(...list); post({type:"chips",chips:list});
  }
  postMesh();
  const x=Float32Array.from(trunk.x.subarray(0,3*trunk.nodes));
  post({type:"after",force,fallen:flown.map(c=>c.mass),x,section:trunk.section(),hinge:trunk.hinge(),
    lost:trunk.lost,blows:trunk.blows,notch:trunk.notch(),...readings()},[x.buffer]);
}

// A chip for display: its outer faces with their corner positions, mass,
// centre, velocity and inertia for the rigid fall.
function chipShape(c) {
  const set=new Set(c.cells), x=trunk.x, pos=[], g=trunk.cgrid, dims=trunk.dims;
  c.cells.forEach((e,i)=>{for(let k=0;k<3;k++) for(const s of [0,1]) {
    const at=[g[3*e],g[3*e+1],g[3*e+2]]; at[k]+=s?1:-1;
    const nb=at[k]>=0 && at[k]<dims[k]?trunk.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]]:-1;
    if(nb>=0 && set.has(nb)) continue;
    const loop=s?[0,1,3,2]:[0,2,3,1];
    for(const p of loop) {
      // Where the card left it (gpu.js), or where its nodes are.
      const q=corner(k,s,p), o=24*i+3*q, n=trunk.cn[8*e+q];
      if(c.corners) pos.push(c.corners[o],c.corners[o+1],c.corners[o+2]); else pos.push(x[3*n],x[3*n+1],x[3*n+2]);
    }
  }});
  const I=[0,0,0,0,0,0,0,0,0], m=c.mass/c.cells.length;
  for(const e of c.cells) {
    const r=[trunk.center[3*e]-c.center[0],trunk.center[3*e+1]-c.center[1],trunk.center[3*e+2]-c.center[2]];
    const h=trunk.geo[e].h, rr=r[0]*r[0]+r[1]*r[1]+r[2]*r[2];
    for(let i=0;i<3;i++) for(let j=0;j<3;j++) I[3*i+j]+=m*((i===j?rr:0)-r[i]*r[j]);
    for(let i=0;i<3;i++) I[4*i]+=m*(h[(i+1)%3]**2+h[(i+2)%3]**2)/12;
  }
  return {positions:Float32Array.from(pos),mass:c.mass,volume:c.volume,center:c.center,velocity:c.velocity,inertia:I};
}
