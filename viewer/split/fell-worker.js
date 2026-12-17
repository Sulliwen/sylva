// Felling blows on a standing trunk, computed off the page's thread.
// Messages in:
//   {type:"build", radius, level, tree}
//   {type:"chop", axe, z, side}     one blow (the trunk keeps its state)
//   {type:"pull", force}            try to pull the planted axe out
//   {type:"stop"}
// Messages out: "mesh", "frame", "done" (end of the blow), "after"
// (axe out: chips that fell, section check), "held" (pull too weak),
// "chips" (pieces thrown off during the blow), "engine" (gpu or cpu),
// "lost" (the graphics card failed: the tree has to be rebuilt).
// Blows run on the graphics card through WebGPU (gpu.js); without it they
// run here in double precision, about thirty times slower.
import {corner} from "./log.js";
import {Trunk} from "./fell.js";
import {openGpu,GpuTrunk} from "./gpu.js";

let gpu, card=null, flown=[];
let trunk=null, token=0, surfaceKey="", fell=null;
const FRAME=2.5e-5;          // simulated seconds between frames
const LIMIT=.012;            // longest blow

self.onmessage=e=>{
  const m=e.data;
  const fail=mine=>err=>{
    if(mine!==token) return;
    if(!card) throw err;
    // Device lost or out of memory: the next tree uses the processor.
    console.warn(err); card=null; gpu=null; token++;
    self.postMessage({type:"lost"});
  };
  if(m.type==="build") build(m);
  else if(m.type==="chop") chop(m).catch(fail(token));
  else if(m.type==="pull") pull(m)?.catch(fail(token));
  else if(m.type==="stop") token++;
};

async function build(m) {
  const mine=++token;
  if(gpu===undefined) {
    try {gpu=await openGpu();} catch(err) {console.warn(err); gpu=null;}
    if(mine!==token) return;
  }
  trunk=new Trunk({radius:m.radius,level:m.level,tree:m.tree});
  trunk.evaluate(0); trunk.updateKinetic(); trunk.referenceEnergy=trunk.total();
  // A blow still in flight owns the previous card: it frees it on leaving.
  if(card && !card.busy) card.destroy();
  card=gpu?new GpuTrunk(gpu,trunk):null;
  self.postMessage({type:"engine",gpu:!!card});
  surfaceKey=""; fell=null;
  postMesh();
  self.postMessage({type:"ready",cells:trunk.cellCount,nodes:trunk.nodes,planes:trunk.planes(),
    zone:trunk.zone,height:trunk.options.length,section:trunk.section(m.fall??-1)});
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
  self.postMessage({type:"mesh",X,lateral,...s,radius:trunk.options.radius,length:trunk.options.length},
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
  self.postMessage({type:"frame",x,...readings()},[x.buffer]);
}

async function chop(m) {
  const mine=++token;
  if(trunk.tool) trunk.removeTool();
  trunk.chop(m.axe,m.z,m.side);
  flown=[];
  if(card) return chopOnCard(mine);
  const start=trunk.time, t=trunk.tool;
  let next=start, peak=0, last=performance.now(), still=null, clamp=0, deepest=0, state="limit";
  postFrame();
  while(mine===token) {
    trunk.step();
    peak=Math.max(peak,trunk.stats.toolForce);
    if(trunk.time>=next) {
      next+=FRAME;
      postFrame();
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
  self.postMessage({type:"done",state,peak,deepest,need,...readings()});
  if(state==="released") {trunk.removeTool(); await after(mine,0);}
}

async function chopOnCard(mine) {
  const c=card, t=trunk.tool, own=trunk;
  let deepest=0, peak=0, full=readings();
  postFrame();
  c.busy=true;
  // The energies come back with the full state, at each change of the mesh;
  // the position and the head at every reading.
  const now=()=>({...full,time:own.time-t.start,nose:t.nose.slice(),side:t.side,vz:t.vz,
    force:own.stats.toolForce,clamp:c.grip,depth:own.depth()});
  const state=await c.blow({alive:()=>mine===token,
    frame:whole=>{
      if(mine!==token) return;
      if(whole) full=readings();
      deepest=Math.max(deepest,own.depth()); peak=Math.max(peak,own.stats.toolForce);
      postMesh();
      const x=Float32Array.from(own.x.subarray(0,3*own.nodes));
      self.postMessage({type:"frame",x,...now()},[x.buffer]);
    },
    chips:list=>{
      if(mine!==token) return;
      const shapes=list.map(chipShape); flown.push(...shapes);
      self.postMessage({type:"chips",chips:shapes});
    }}).finally(()=>{c.busy=false; if(mine!==token) c.destroy();});
  if(mine!==token) return;
  let need=0;
  // Contact list for the pull, as the processor computes it.
  if(state!=="released") {trunk.evaluate(0); trunk.updateKinetic(); need=trunk.pullForce();}
  const end=state==="limit"?(need>0?"stuck":"released"):state;
  self.postMessage({type:"done",state:end,peak:Math.max(peak,t.peak),deepest,need,...now()});
  if(end==="released") {trunk.removeTool(); await after(mine,0);}
}

function pull(m) {
  if(!trunk.tool) return;
  const need=trunk.pullForce();
  if(m.force<need) {self.postMessage({type:"held",need}); return;}
  trunk.extract();
  return after(token,need);
}

// Axe out: loose pieces fall, the wood comes to rest, the section is
// checked against the tree's weight and lean.
async function after(mine,force) {
  const chips=trunk.chips().map(c=>chipShape(c));
  if(card) {
    const c=card; c.busy=true;
    await c.relax().finally(()=>{c.busy=false; if(mine!==token) c.destroy();});
  } else trunk.relax(800,1e-3);
  if(mine!==token) return;
  postMesh();
  const x=Float32Array.from(trunk.x.subarray(0,3*trunk.nodes));
  const section=trunk.section(fallSide());
  self.postMessage({type:"after",force,chips,fallen:[...flown,...chips].map(c=>c.mass),x,section,lost:trunk.lost,blows:trunk.blows,notch:trunk.notch(),...readings()},[x.buffer]);
}
// The tree falls toward the deeper notch.
function fallSide() {
  let left=0, right=0;
  for(const f of trunk.faces) if(f.axis===2 && (f.crack>=0 || trunk.eroded[f.a] || trunk.eroded[f.b])) {
    const x=trunk.center[3*f.a];
    if(x<0) left+=f.area; else right+=f.area;
  }
  return right>left?1:-1;
}

// A chip for display: its outer faces with their corner positions, mass,
// centre, velocity and inertia for the rigid fall.
function chipShape(c) {
  const set=new Set(c.cells), x=trunk.x, pos=[], g=trunk.cgrid, dims=trunk.dims;
  for(const e of c.cells) for(let k=0;k<3;k++) for(const s of [0,1]) {
    const at=[g[3*e],g[3*e+1],g[3*e+2]]; at[k]+=s?1:-1;
    const nb=at[k]>=0 && at[k]<dims[k]?trunk.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]]:-1;
    if(nb>=0 && set.has(nb)) continue;
    const loop=s?[0,1,3,2]:[0,2,3,1];
    for(const p of loop) {const n=trunk.cn[8*e+corner(k,s,p)]; pos.push(x[3*n],x[3*n+1],x[3*n+2]);}
  }
  const I=[0,0,0,0,0,0,0,0,0], m=c.mass/c.cells.length;
  for(const e of c.cells) {
    const r=[trunk.center[3*e]-c.center[0],trunk.center[3*e+1]-c.center[1],trunk.center[3*e+2]-c.center[2]];
    const h=trunk.geo[e].h, rr=r[0]*r[0]+r[1]*r[1]+r[2]*r[2];
    for(let i=0;i<3;i++) for(let j=0;j<3;j++) I[3*i+j]+=m*((i===j?rr:0)-r[i]*r[j]);
    for(let i=0;i<3;i++) I[4*i]+=m*(h[(i+1)%3]**2+h[(i+2)%3]**2)/12;
  }
  return {positions:Float32Array.from(pos),mass:c.mass,volume:c.volume,center:c.center,velocity:c.velocity,inertia:I};
}
