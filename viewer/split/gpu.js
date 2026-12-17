// Runs the blows of a Trunk (fell.js) on the graphics card. The Trunk stays
// the reference: its state is loaded on the card, the card computes the
// steps, and the state comes back whenever the mesh has to change (a face
// opens, the edge reaches a face) and at the end.
import {corner} from "./log.js";
import {STATE} from "./kernel.js";
import {wgsl} from "./gpu-shader.js";

// Layouts, in blocks of four numbers. Cell (15 blocks): plastic strain and
// crushing work, strain and heat, shear and stored energy, viscous strains
// (3, the first with the stabilisation energy), viscous shears (3),
// gradient F (3 columns), stress P (3 columns). Crack (3): damage, lost
// energy, stored energy and friction. Node (3): u and impulse on the head
// along u, v and impulse along b, normal force and dissipated energies.
const CELL=60, NODE=12, CRACK=12, ADJ=20;
const LAW=52, GEO=56;
// Place of number k of the Trunk's cell state (kernel.js).
const slot=Int32Array.from({length:STATE},(_,k)=>k<27?4*Math.floor(k/3)+k%3:k===27?3:7);
const STATE_WORDS=512+32;      // Head struct

export async function openGpu() {
  if(!globalThis.navigator?.gpu) return null;
  const adapter=await navigator.gpu.requestAdapter({powerPreference:"high-performance"});
  if(!adapter || adapter.info?.isFallbackAdapter || adapter.isFallbackAdapter) return null;
  const device=await adapter.requestDevice();
  const module=device.createShaderModule({code:wgsl});
  const bad=(await module.getCompilationInfo()).messages.filter(m=>m.type==="error");
  if(bad.length) throw new Error("WGSL "+bad.map(m=>m.lineNum+": "+m.message).join("\n"));
  const types=["uniform","read-only-storage","read-only-storage","read-only-storage","storage","storage","storage","storage"];
  const group=device.createBindGroupLayout({entries:types.map((type,binding)=>({binding,visibility:4,buffer:{type}}))});
  const layout=device.createPipelineLayout({bindGroupLayouts:[group]});
  const pipes={};
  for(const name of ["elem","face","node","tool"])
    pipes[name]=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:name}});
  return {device,group,pipes,name:[adapter.info?.vendor,adapter.info?.architecture].filter(Boolean).join(" ")};
}

export class GpuTrunk {
  constructor(gpu,trunk) {
    this.gpu=gpu; this.trunk=trunk;
    this.error=null; gpu.device.lost.then(i=>{this.error??="device lost: "+i.message;});
    gpu.device.onuncapturederror=e=>{this.error??=e.error.message;};
    const nc=trunk.cellCount, B=GPUBufferUsage;
    this.maxNodes=Math.min(trunk.capacity,trunk.nodes+6000); this.maxCracks=trunk.cracks.length+5000;
    const w=trunk.K.w, k=trunk.K, c=k.C, K=[c[0],c[1],c[2],0,c[3],c[4],c[5],0,c[6],c[7],c[8],0,
      ...k.G,w.rateGain,...w.tau,w.rateScale,...w.relaxation,w.minVolume];
    for(const h of w.crush) K.push(h.yieldStress,h.saturation,h.exponent,h.slope,h.onset,h.densification,0,0);
    K.push(w.barrier,0,0,0);
    const kinds=[...new Set(trunk.flat)], index=new Map(kinds.map((g,i)=>[g,i]));
    this.geo=Int32Array.from(trunk.flat,g=>index.get(g));
    this.base=LAW+GEO*kinds.length;
    const nf=trunk.faces.length;
    this.C=new Float32Array(this.base+12*this.maxCracks+4*nf+8*8*this.maxCracks);
    this.C.set(K);
    const columns=m=>[m[0],m[1],m[2],0,m[3],m[4],m[5],0,m[6],m[7],m[8],0];
    kinds.forEach((g,i)=>this.C.set([...g.scale,g.volume,...columns(g.B),...g.plane.flatMap(columns),...g.cubic,0],LAW+GEO*i));
    this.L=new Int32Array(9*nc+ADJ*this.maxNodes+9*this.maxCracks+4*nf+26*8*this.maxCracks+this.maxNodes+10*nf);
    this.D=new Float32Array(8*this.maxNodes);
    this.N=new Float32Array(NODE*this.maxNodes);
    this.S=new Float32Array(CELL*nc+CRACK*this.maxCracks);
    this.F=new Float32Array(32*(nc+this.maxCracks));
    const make=(size,use)=>gpu.device.createBuffer({size,usage:use|B.COPY_DST|B.COPY_SRC});
    this.par=make(256,B.UNIFORM);
    this.buf={}; for(const k of ["C","L","D","N","S","F"]) this.buf[k]=make(this[k].byteLength,B.STORAGE);
    this.buf.T=make(4*STATE_WORDS,B.STORAGE);
    this.bind=gpu.device.createBindGroup({layout:gpu.group,
      entries:[this.par,...["C","L","D","N","S","F","T"].map(k=>this.buf[k])].map((buffer,binding)=>({binding,resource:{buffer}}))});
    this.stage=gpu.device.createBuffer({size:4*STATE_WORDS+this.N.byteLength+this.S.byteLength+32*nc*4,usage:B.MAP_READ|B.COPY_DST});
    this.stats={events:0,steps:0,upload:0,sync:0};
  }
  // Room left for another blow.
  roomy(T) {return T.cracks.length+2500<this.maxCracks && (T.nodes+3000<this.maxNodes || this.maxNodes===T.capacity);}
  destroy() {this.par.destroy(); this.stage.destroy(); for(const k in this.buf) this.buf[k].destroy();}

  // Load the trunk on the card. all: state too, otherwise connectivity only.
  load({keep=1,steps=1e9,limit=.012}={}) {
    const t0=performance.now(), T=this.trunk, q=this.gpu.device.queue, nc=T.cellCount, nv=T.nodes, {L,C,D,N,S}=this;
    if(nv>this.maxNodes || T.cracks.length>this.maxCracks) throw new Error("GPU capacity exceeded");
    for(let e=0;e<nc;e++) {for(let p=0;p<8;p++) L[9*e+p]=T.cn[8*e+p]; L[9*e+8]=T.eroded[e]?-1:this.geo[e];}
    // Loose pieces: cells not attached to the standing wood.
    const loose=new Uint8Array(nv);
    if(T.cracks.length) {T.components(); for(const e of T.debris) {L[9*e+8]|=1<<24; for(let p=0;p<8;p++) loose[T.cn[8*e+p]]=1;}}
    const oAdj=9*nc, fill=new Uint8Array(nv);
    L.fill(-1,oAdj,oAdj+ADJ*nv);
    const add=(n,slot)=>{if(fill[n]>=ADJ) throw new Error("Node adjacency exceeded"); L[oAdj+ADJ*n+fill[n]++]=slot;};
    for(let e=0;e<nc;e++) if(!T.eroded[e]) for(let p=0;p<8;p++) add(T.cn[8*e+p],8*e+p);
    const oKi=oAdj+ADJ*nv, oKf=this.base, oKd=CELL*nc, nk=T.cracks.length;
    for(let c=0;c<nk;c++) {
      const z=T.cracks[c], f=T.faces[z.face], k=f.axis, h=T.geo[f.a].h, o=oKi+9*c;
      let lig=0;
      for(const [d,sg,nb] of T.inPlane(f)) if(nb<0) lig|=1<<(2*(d===(k+1)%3?0:1)+(sg>0?1:0));
      for(let p=0;p<4;p++) {
        L[o+p]=T.cn[8*f.a+corner(k,1,p)]; L[o+4+p]=T.cn[8*f.b+corner(k,0,p)];
      }
      if(!z.dead) for(let p=0;p<8;p++) add(L[o+p],8*(nc+c)+p); else L[o]=-1;
      L[o+8]=lig;
      C.set([...f.law.failureGap,...f.law.stiffness,f.area,f.modulus,h[k],h[(k+1)%3],h[(k+2)%3],0],oKf+12*c);
      for(let p=0;p<4;p++) {S[oKd+CRACK*c+p]=z.sample[p].damage; S[oKd+CRACK*c+4+p]=z.sample[p].lost;}
      S[oKd+CRACK*c+8]=z.storedE||0; S[oKd+CRACK*c+9]=0;
    }
    // Intact faces (stress criterion).
    const oFi=oKi+9*nk, oFf=oKf+12*nk; let nf=0;
    for(let i=0;i<T.faces.length;i++) {
      const f=T.faces[i]; if(f.crack>=0 || T.eroded[f.a] || T.eroded[f.b]) continue;
      const a=oFi+4*nf, b=oFf+4*nf++;
      L[a]=f.a; L[a+1]=f.b; L[a+2]=f.axis; L[a+3]=i;
      C[b]=f.law.strength[0]; C[b+1]=f.law.strength[1]; C[b+2]=f.law.strength[2]; C[b+3]=f.threshold2;
    }
    const oRi=oFi+4*nf, oRf=oFf+4*nf, nr=this.front(oRi,oRf);
    // Nodes the head can meet, faces it still has to cut, faces it crushes.
    const t=T.tool, oLi=oRi+26*nr; let nt=0, nu=0, ne=0;
    if(t) {
      const r=[0,0,0];
      for(let i=0;i<nv;i++) if(!T.dead[i]) {T.local(T.x[3*i],T.x[3*i+1],T.x[3*i+2],r);
        if(Math.abs(r[0])<t.half[0]+.015 && Math.abs(r[1])<t.half[1]+.02) L[oLi+nt++]=i;}
      const k=t.cutAxis; let o=oLi+nt;
      for(const i of T.cut) {const f=T.faces[i]; for(let p=0;p<4;p++) L[o+p]=T.cn[8*f.a+corner(k,1,p)]; L[o+4]=i; o+=5; nu++;}
      const real=new Float32Array(1), bits=new Int32Array(real.buffer);
      // Faces the edge has gone past no longer resist it (edgeImpulse).
      T.edge=T.edge.filter(i=>{
        const f=T.faces[i];
        return !T.eroded[f.a] && !T.eroded[f.b] && Math.min(...t.far.map(p=>{
          const n=3*T.cn[8*f.a+corner(k,1,p)]; return T.local(T.x[n],T.x[n+1],T.x[n+2],r)[2];}))<=0;
      });
      if(T.edge.length>64) throw new Error("Edge faces exceed the workgroup");
      for(const i of T.edge) {const f=T.faces[i];
        t.far.forEach((p,j)=>{L[o+2*j]=T.cn[8*f.a+corner(k,1,p)]; L[o+2*j+1]=T.cn[8*f.b+corner(k,0,p)];});
        real[0]=Math.min(T.geo[f.a].fill*T.geo[f.a].h[t.edgeAxis],2*t.half[1]); L[o+4]=bits[0]; o+=5; ne++;}
    }
    // The grip on the head counts the standing wood only: a loose chip
    // riding on the blade does not hold it.
    for(let i=0;i<nv;i++) {
      const o=8*i, n=NODE*i;
      D[o+7]=loose[i]?0:1;
      D[o]=T.X[3*i]; D[o+1]=T.X[3*i+1]; D[o+2]=T.X[3*i+2];
      D[o+3]=T.fixed[i]||T.dead[i]?0:1/T.mass[i]; D[o+4]=T.area[i]; D[o+5]=T.lip[i]; D[o+6]=T.side[i];
      for(let k=0;k<3;k++) {N[n+k]=T.x[3*i+k]-T.X[3*i+k]; N[n+4+k]=T.v[3*i+k];}
      N[n+3]=N[n+7]=0; N.fill(0,n+8,n+12);
    }
    if(!this.loaded) {
      for(let e=0;e<nc;e++) for(let k=0;k<STATE;k++) S[CELL*e+slot[k]]=T.S[STATE*e+k];
      q.writeBuffer(this.buf.S,0,S,0,CELL*nc); this.loaded=true;
    }
    const H=new ArrayBuffer(4*STATE_WORDS), s=new Float32Array(H,2048,32);
    if(t) {this.origin=t.nose.slice(); s[2]=t.vx; s[3]=t.vz; s[4]=T.time-t.start; s[6]=this.clampMax||0; s[7]=this.still||0; s[10]=t.peak;}
    s[14]=steps;
    const P=new ArrayBuffer(256), u=new Uint32Array(P), g=new Float32Array(P);
    u.set([nc,nv,nk,nf,nr,nt,nu,ne,oAdj,oKi,oFi,oRi,oLi,oKf/4,oFf/4,oRf/4,oKd/4,t?1:0]);
    g[18]=this.dt=T.dt; g[19]=keep;
    if(t) {g.set(t.nose,20); g.set(t.u,24); g.set(t.a,28); g.set(t.b,32); g.set(t.half,36); g[39]=t.radius;
      g.set([t.taper,t.width,t.mass,t.stiffness,t.damping,t.friction,t.edgeStress,limit],40);}
    q.writeBuffer(this.par,0,P);
    q.writeBuffer(this.buf.C,0,C,0,oRf+8*nr); q.writeBuffer(this.buf.L,0,L,0,oLi+nt+5*(nu+ne));
    q.writeBuffer(this.buf.D,0,D,0,8*nv); q.writeBuffer(this.buf.N,0,N,0,NODE*nv);
    if(nk) q.writeBuffer(this.buf.S,4*oKd,S,oKd,CRACK*nk);
    q.writeBuffer(this.buf.T,0,H);
    this.count={cells:Math.ceil(nc/64),faces:Math.ceil((nk+nr+nf)/64),nodes:Math.ceil(nv/64)};
    this.stats.upload+=performance.now()-t0;
  }
  // Crack front: for each intact face beside an open one, what release()
  // in log.js needs, gathered once per change of the mesh.
  front(oRi,oRf) {
    const T=this.trunk, {L,C}=this; let nr=0;
    for(const c of T.cracks) {
      if(c.dead) continue;
      const g=T.faces[c.face];
      for(const [d,sg0,fi] of T.inPlane(g)) {
        if(fi<0 || T.faces[fi].crack>=0) continue;
        const f=T.faces[fi]; if(T.eroded[f.a] || T.eroded[f.b]) continue;
        const sg=-sg0, k=f.axis, e=3-k-d, bit=sg>0?1:0, i=oRi+26*nr, o=oRf+8*nr;
        const plane=T.X[3*T.cn[8*f.a+(1<<k)]+k];
        L.fill(0,i,i+26); L[i]=f.a; L[i+1]=f.b; L[i+2]=k; L[i+3]=fi;
        C.set([...f.law.energy,Math.sqrt(T.geo[f.a].h[d]/T.geo[g.a].h[d]),0,0,0,0],o);
        let any=false;
        for(const be of [0,1]) {
          const q=i+4+11*be, low=(bit<<d)|(be<<e), tip=T.cn[8*f.a+((1<<k)|low)]; L[q]=-1;
          if(tip!==T.cn[8*f.b+low]) continue;
          const pa=T.cn[8*g.a+((1<<k)|low)], pb=T.cn[8*g.b+low]; if(pa===pb) continue;
          let area=0, v=T.original[tip];
          for(let p=0;p<8;p++) {
            const cell=T.stars[8*v+p]; if(cell<0 || T.eroded[cell] || T.cn[8*cell+p]!==tip) continue;
            const below=T.center[3*cell+k]<plane;
            L[q+2+p]=(below?-1:1)*(8*cell+p+1);
            if(below && (p>>k&1)) {const f2=T.cface[3*cell+k]; if(f2>=0 && T.faces[f2].crack<0) area+=.5*T.faces[f2].area;}
          }
          if(area<=0) continue;
          L[q]=pa; L[q+1]=pb; C[o+4+be]=1/(2*area); any=true;
        }
        if(any) nr++;
      }
    }
    return nr;
  }
  // Encode steps, then read the head and the nodes (full: everything).
  async run(steps,full=false) {
    const {device,pipes}=this.gpu, c=device.createCommandEncoder(), T=this.trunk, k=this.count;
    if(steps) {
      const pass=c.beginComputePass(); pass.setBindGroup(0,this.bind);
      for(let i=0;i<steps;i++) {
        pass.setPipeline(pipes.elem); pass.dispatchWorkgroups(k.cells);
        pass.setPipeline(pipes.face); pass.dispatchWorkgroups(k.faces);
        pass.setPipeline(pipes.node); pass.dispatchWorkgroups(k.nodes);
        pass.setPipeline(pipes.tool); pass.dispatchWorkgroups(1);
      }
      pass.end();
    }
    const nb=4*NODE*T.nodes, sb=4*(CELL*T.cellCount+CRACK*T.cracks.length), fb=full?4*32*T.cellCount:0, hb=4*STATE_WORDS;
    c.copyBufferToBuffer(this.buf.T,0,this.stage,0,hb);
    c.copyBufferToBuffer(this.buf.N,0,this.stage,hb,nb);
    if(full) {c.copyBufferToBuffer(this.buf.S,0,this.stage,hb+nb,sb); c.copyBufferToBuffer(this.buf.F,0,this.stage,hb+nb+sb,fb);}
    device.queue.submit([c.finish()]);
    const total=hb+nb+(full?sb+fb:0);
    await this.stage.mapAsync(1,0,total);
    if(this.error) throw new Error("GPU: "+this.error);
    const m=this.stage.getMappedRange(0,total), words=new Uint32Array(m.slice(0,hb));
    const out={flag:words[0],ids:words.slice(2,2+Math.min(510,words[1])),s:new Float32Array(words.buffer,2048,32)};
    this.N.set(new Float32Array(m,hb,NODE*T.nodes));
    if(full && out.flag) {this.S.set(new Float32Array(m,hb+nb,sb/4)); this.F.set(new Float32Array(m,hb+nb+sb,fb/4));}
    this.stage.unmap();
    return out;
  }
  // Positions, velocities and the head, from the last reading.
  nodes(h) {
    const T=this.trunk, N=this.N, t=T.tool, s=h.s;
    for(let i=0;i<T.nodes;i++) for(let k=0;k<3;k++) {T.x[3*i+k]=T.X[3*i+k]+N[NODE*i+k]; T.v[3*i+k]=N[NODE*i+4+k];}
    if(t) {
      for(let k=0;k<3;k++) t.nose[k]=this.origin[k]+s[0]*t.u[k]+s[1]*t.b[k];
      t.vx=s[2]; t.vz=s[3]; t.peak=s[10]; T.time=t.start+s[4];
      this.grip=s[5]; this.clampMax=s[6]; this.still=s[7]; T.stats.toolForce=s[9];
    } else T.time+=s[11]*this.dt;
  }
  // Full state back into the trunk, with the energy booked so far.
  state(h) {
    const t0=performance.now(), T=this.trunk, {S,N,F}=this, nc=T.cellCount, E=T.energy;
    this.nodes(h);
    E.bulk=E.stabilization=E.crushing=E.relaxation=E.interface=E.cracking=E.contact=E.gravity=0;
    for(let e=0;e<nc;e++) if(!T.eroded[e]) {
      const o=CELL*e, vol=T.geo[e].volume;
      for(let k=0;k<STATE;k++) T.S[STATE*e+k]=S[o+slot[k]];
      for(let k=0;k<9;k++) {const j=4*Math.floor(k/3)+k%3; T.cellF[9*e+k]=S[o+36+j]; T.cellP[9*e+k]=S[o+48+j];}
      for(let p=0;p<8;p++) for(let k=0;k<3;k++) T.localForce[24*e+3*p+k]=F[32*e+4*p+k];
      T.bulk[e]=S[o+11]; T.stab[e]=S[o+15];
      E.bulk+=S[o+11]; E.stabilization+=S[o+15]; E.crushing+=S[o+3]*vol; E.relaxation+=S[o+7]*vol;
    }
    const oKd=CELL*nc;
    T.cracks.forEach((z,c)=>{
      if(z.dead) return;
      const o=oKd+CRACK*c, area=T.faces[z.face].area*.25;
      z.storedE=S[o+8]; z.lostE=0;
      for(let p=0;p<4;p++) {z.sample[p].damage=S[o+p]; z.sample[p].lost=S[o+4+p]; z.lostE+=S[o+4+p]*area;}
      E.interface+=z.storedE; E.cracking+=z.lostE; E.friction+=S[o+9];
    });
    const t=T.tool;
    for(let i=0;i<T.nodes;i++) {
      if(T.dead[i]) continue;
      const o=NODE*i; E.friction+=N[o+9]; E.dashpot+=N[o+10];
      E.gravity+=T.mass[i]*9.81*T.x[3*i+2];
      if(N[o+8]>0 && t) E.contact+=.5*N[o+8]**2/(t.stiffness*T.area[i]);
    }
    if(t) {E.gravity+=t.mass*9.81*t.nose[2]; E.edge+=h.s[8];}
    T.updateKinetic();
    this.stats.steps+=h.s[11]; this.stats.sync+=performance.now()-t0;
  }
  // Open the faces the card asked for.
  change(h) {
    const T=this.trunk, sets=[new Set(),new Set(),new Set()], [open,cut,ground]=sets;
    for(const w of h.ids) sets[w%4].add(w>>2);
    for(const e of ground) if(!T.eroded[e]) {
      this.release(e); T.erode(e); T.lost.volume+=T.geo[e].volume; T.lost.mass+=T.options.wood.density*T.geo[e].volume;
    }
    if(cut.size) T.cutting([...cut]);
    const rest=[...open].filter(i=>{const f=T.faces[i]; return f.crack<0 && !T.eroded[f.a] && !T.eroded[f.b];});
    if(rest.length) T.activate(rest);
    if(T.stale) {T.stale=false; T.dt=T.stableStep();}
    this.stats.events++; this.stats.ground=(this.stats.ground||0)+ground.size;
  }
  // Energy of the springs between the head and a cell about to leave.
  release(e) {
    const T=this.trunk, k=T.tool?.stiffness, h=T.geo[e].h, da=T.geo[e].fill*.25*(h[0]*h[1]+h[1]*h[2]+h[2]*h[0])/3;
    if(!k) return;
    for(let p=0;p<8;p++) {
      const n=T.cn[8*e+p], R=this.N[NODE*n+8];
      if(R>0 && T.area[n]>0) T.energy.eroded+=.5*R*R*da/(k*T.area[n]**2);
    }
  }
  // A loose chip in free flight (no force from the head nor from a crack
  // face for 50 µs) is a rigid body: it leaves the model, its energy
  // booked as eroded.
  fly() {
    const T=this.trunk, N=this.N;
    if(!T.cracks.length) return [];
    const reference=T.referenceEnergy;
    const pressed=new Set(), free=new Map();
    for(const z of T.cracks) if(!z.dead && z.storedE>1e-7) {const f=T.faces[z.face]; pressed.add(f.a).add(f.b);}
    const out=T.chips(cells=>{
      for(const e of cells) {
        if(pressed.has(e)) return true;
        for(let p=0;p<8;p++) if(N[NODE*T.cn[8*e+p]+8]>0) return true;
      }
      const since=this.free?.get(cells[0])??T.time;
      free.set(cells[0],since);
      return T.time-since<5e-5;
    });
    this.free=free;
    T.referenceEnergy=reference;
    return out;
  }
  // One blow: the trunk must have received its tool (Trunk.chop).
  // frame(): called with the trunk's nodes and head up to date.
  async blow({frame,chips,alive=()=>true,batch=50,limit=.012,steps=500}={}) {
    this.grip=this.clampMax=this.still=0; this.loaded=false; this.free=null;
    this.load({limit,steps});
    // On a small trunk the whole state costs less to read every time than a
    // second trip to the card at each change of the mesh.
    const small=this.trunk.cellCount<3500;
    while(alive()) {
      const h=await this.run(batch,small);
      if(!h.flag) {this.nodes(h); frame?.(false); continue;}
      const f=small?h:await this.run(0,true);
      this.state(f);
      frame?.(true);
      if(f.s[13]) return ["","stuck","released","limit"][f.s[13]];
      this.change(f);
      const flown=this.fly();
      if(flown.length) chips?.(flown);
      this.load({limit,steps});
    }
    return "stopped";
  }
  // Bring the wood to rest without the head: viscous damping close to
  // critical for the first bending mode of the segment.
  async relax(steps=800,keep=.972,tick=null) {
    this.loaded=false;
    const T=this.trunk; let left=steps;
    while(left>0) {
      this.load({keep,steps:left});
      let h; do {h=await this.run(Math.min(100,left)); tick?.(1-(left-h.s[11])/steps);} while(!h.flag);
      h=await this.run(0,true); this.state(h); left-=h.s[11]; tick?.(1-left/steps);
      if(h.ids.length) this.change(h);
    }
    T.v.fill(0,0,3*T.nodes); T.updateKinetic(); T.referenceEnergy=T.total();
    return steps;
  }
}
