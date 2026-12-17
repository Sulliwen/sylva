// Axe blow on a log, computed off the page's thread. Messages in:
//   {type:"build", radius, length, level, aim}
//   {type:"strike", axe, aim}       one blow (keeps the log's state)
//   {type:"stop"}
// Messages out: "mesh" (reference geometry and surface), "frame"
// (positions and readings), "done" (outcome and fragments for the rigid
// phase).
import {Log,corner} from "./log.js";

let log=null, token=0, surfaceKey="";
const FRAME=2.5e-5;          // simulated seconds between frames
const AFTER=1.5e-3;          // keep computing after the split
const LIMIT=.012;            // longest blow

self.onmessage=e=>{
  const m=e.data;
  if(m.type==="build") build(m);
  else if(m.type==="strike") strike(m);
  else if(m.type==="stop") token++;
};

function build(m) {
  token++;
  log=new Log({radius:m.radius,length:m.length,level:m.level,aim:m.aim});
  surfaceKey="";
  // Settle the log on the block (gravity only, no tool) before the blow.
  log.evaluate(0); log.updateKinetic(); log.referenceEnergy=log.total();
  postMesh();
  self.postMessage({type:"ready",cells:log.cellCount,nodes:log.nodes,dt:log.stableStep(),plane:log.grid.x});
}

// Surface quads: outer faces and the faces of activated cracks, each with
// its own node numbers so the two lips move apart.
function surface() {
  const q=[], kind=[], cell=[], g=log.cgrid, dims=log.dims;
  for(let e=0;e<log.cellCount;e++) for(let k=0;k<3;k++) for(const s of [0,1]) {
    const at=[g[3*e],g[3*e+1],g[3*e+2]];
    at[k]+=s?1:-1;
    let nb=-1;
    if(at[k]>=0 && at[k]<dims[k]) nb=log.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]];
    let type;
    if(nb<0) type=k===2?(s?1:2):0;              // 0 bark, 1 top end, 2 bottom end
    else {
      const fi=s?log.cface[3*e+k]:log.cface[3*nb+k];
      if(fi<0 || log.faces[fi].crack<0) continue;
      type=3;                                     // crack face
    }
    const loop=s?[0,1,3,2]:[0,2,3,1];
    for(const p of loop) q.push(log.cn[8*e+corner(k,s,p)]);
    kind.push(type); cell.push(e);
  }
  return {quads:Int32Array.from(q),kind:Uint8Array.from(kind),cell:Int32Array.from(cell)};
}
function postMesh() {
  const key=log.nodes+":"+log.cracks.length;
  if(key===surfaceKey) return false;
  surfaceKey=key;
  const s=surface();
  const X=Float32Array.from(log.X.subarray(0,3*log.nodes));
  const lateral=Uint8Array.from(log.lateral.subarray(0,log.nodes));
  self.postMessage({type:"mesh",X,lateral,...s,radius:log.options.radius,length:log.options.length},
    [X.buffer,lateral.buffer,s.quads.buffer,s.kind.buffer,s.cell.buffer]);
  return true;
}

function readings() {
  const E=log.energy, t=log.tool, st=log.stats;
  let open=0;
  for(const c of log.cracks) open+=log.faces[c.face].area*log.crackDamage(c);
  return {
    time:log.time, nose:t?[t.nose[0],t.nose[2]]:null, vz:t?t.vz:0, force:st.toolForce, side:st.toolSide,
    depth:t?log.options.length-t.nose[2]:0, open, pieces:log.pieces??1, major:log.major??1,
    energy:{kinetic:E.kinetic,body:E.body,elastic:E.bulk+E.stabilization+E.interface+E.contact,
      crushing:E.crushing+E.edge,cracking:E.cracking,friction:E.friction,viscous:E.relaxation+E.dashpot,block:E.block,
      gravity:E.gravity},
    error:log.total()-log.referenceEnergy
  };
}
function postFrame() {
  postMesh();
  const x=Float32Array.from(log.x.subarray(0,3*log.nodes));
  self.postMessage({type:"frame",x,...readings()},[x.buffer]);
}

async function strike(m) {
  const mine=++token;
  if(log.tool) log.removeTool();
  // A new blow starts from rest: the user has pulled the axe out.
  if(log.time>0) {log.v.fill(0); log.evaluate(0); log.updateKinetic(); log.referenceEnergy=log.total();}
  log.strike(m.axe,m.aim);
  const start=log.time;
  let next=start, split=null, peak=0, last=performance.now(), still=null;
  postFrame();
  while(mine===token) {
    log.step();
    peak=Math.max(peak,log.stats.toolForce);
    if(log.time>=next) {
      next+=FRAME;
      log.components();
      if(split===null && log.major>1) split=log.time;
      postFrame();
      // Yield to read a stop message.
      if(performance.now()-last>30) {
        await new Promise(r=>setTimeout(r,0)); last=performance.now();
        if(mine!==token) return;
      }
    }
    const t=log.tool, elapsed=log.time-start;
    // After the split: once the head no longer pushes, the pieces move
    // freely and the rigid phase takes over.
    if(split!==null && (log.time-split>AFTER || (log.time-split>4e-4 && log.stats.toolForce<.03*peak))) break;
    if(split===null && elapsed>1e-3) {
      // Axe gone back up and clear of the wood, or held in it at rest.
      if(t.vz>0 && t.nose[2]>log.options.length+.002) break;
      if(Math.abs(t.vz)<.03 && log.energy.kinetic<.02) {if(log.time-(still??=log.time)>5e-4) break;}
      else still=null;
    }
    if(elapsed>LIMIT) break;
  }
  if(mine!==token) return;
  log.components();
  postFrame();
  self.postMessage({type:"done",split:split!==null,splitTime:split===null?null:split-start,peak,
    fragments:split===null?[]:fragments(),...readings()});
}

// Rigid bodies for the fall: mass, centre, inertia, velocity and spin of
// each piece, from the nodes of its cells.
function fragments() {
  const out=[], x=log.x, v=log.v, m=log.mass;
  for(const cells of log.fragments()) {
    const nodes=new Set();
    for(const e of cells) for(let p=0;p<8;p++) nodes.add(log.cn[8*e+p]);
    let M=0; const c=[0,0,0], p=[0,0,0];
    for(const n of nodes) {M+=m[n]; for(let k=0;k<3;k++) {c[k]+=m[n]*x[3*n+k]; p[k]+=m[n]*v[3*n+k];}}
    for(let k=0;k<3;k++) {c[k]/=M; p[k]/=M;}
    const I=[0,0,0,0,0,0,0,0,0], L=[0,0,0];
    for(const n of nodes) {
      const r=[x[3*n]-c[0],x[3*n+1]-c[1],x[3*n+2]-c[2]], u=[v[3*n]-p[0],v[3*n+1]-p[1],v[3*n+2]-p[2]];
      const rr=r[0]*r[0]+r[1]*r[1]+r[2]*r[2];
      for(let i=0;i<3;i++) for(let j=0;j<3;j++) I[3*i+j]+=m[n]*((i===j?rr:0)-r[i]*r[j]);
      L[0]+=m[n]*(r[1]*u[2]-r[2]*u[1]); L[1]+=m[n]*(r[2]*u[0]-r[0]*u[2]); L[2]+=m[n]*(r[0]*u[1]-r[1]*u[0]);
    }
    out.push({nodes:Int32Array.from(nodes),cells:Int32Array.from(cells),mass:M,center:c,velocity:p,inertia:I,momentum:L});
  }
  return out;
}
