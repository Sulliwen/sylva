// Runs the blows of a Trunk (fell.js) on the graphics card. The Trunk stays
// the reference between blows: its state is loaded on the card, the card
// computes the whole blow, faces opening and nodes splitting included
// (gpu-shader.js), and the state comes back at the end, and once on the way
// when the head has all but stopped. Nothing waits for the processor
// during a blow.
import {STATE} from "./kernel.js";
import {wgsl} from "./gpu-shader.js";

// Layouts, in blocks of four numbers. Cell (15 blocks): plastic strain and
// crushing work, strain and heat, shear and stored energy, viscous strains
// (3, the first with the stabilisation energy, the others with the hops to
// the clamped ends of even and odd steps), viscous shears (3, with the step
// the cell was removed at, the steps it has been loose with nothing
// pressing it, and 1 if it left for that), gradient F (3 columns), stress P
// (3 columns, each with the step the cell was removed at).
// Face (4): damage, lost energy, stored energy and friction, then the step
// it opens at, the step the edge reaches it at, the edge in it, broken.
// Slot (4), one per corner of each cell: u and the group of its node (the
// first octant of the vertex that holds it), v and 1/m, normal force of
// the head with the contact area and the lip, energies lost to friction
// and to the dashpot.
const CELL=60, FACE=16, SLOT=16, LAW=52, KIND=64, HEAD=144, BIG=1e6, EDGE=1024;
// Place of number k of the Trunk's cell state (kernel.js).
const slot=Int32Array.from({length:STATE},(_,k)=>k<27?4*Math.floor(k/3)+k%3:k===27?3:7);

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
  // What never changes is loaded here: the grid, the kinds of cell, the
  // faces. Any copy of the trunk can then be given to "trunk".
  constructor(gpu,trunk) {
    this.gpu=gpu; this.trunk=trunk;
    this.error=null; gpu.device.lost.then(i=>{this.error??="device lost: "+i.message;});
    gpu.device.onuncapturederror=e=>{this.error??=e.error.message;};
    const T=trunk, nc=this.nc=T.cellCount, nf=this.nf=T.faces.length, nv=this.nv=T.stars.length/8, B=GPUBufferUsage;
    const w=T.K.w, k=T.K, c=k.C, K=[c[0],c[1],c[2],0,c[3],c[4],c[5],0,c[6],c[7],c[8],0,
      ...k.G,w.rateGain,...w.tau,w.rateScale,...w.relaxation,w.minVolume];
    for(const h of w.crush) K.push(h.yieldStress,h.saturation,h.exponent,h.slope,h.onset,h.densification,0,0);
    K.push(w.barrier,0,0,0);
    const kinds=[...new Set(T.flat)], index=new Map(kinds.map((g,i)=>[g,i])), rho=T.options.wood.density;
    const fill=new Map(); for(let e=0;e<nc;e++) fill.set(T.flat[e],T.geo[e].fill);
    this.oFc=LAW+KIND*kinds.length;
    const C=new Float32Array(this.oFc+20*nf);
    C.set(K);
    const columns=m=>[m[0],m[1],m[2],0,m[3],m[4],m[5],0,m[6],m[7],m[8],0];
    // Mass and contact area a cell gives each of its corners (log.js).
    const share=(g,f)=>[rho*g.volume/8,f*.25*(g.h[0]*g.h[1]+g.h[1]*g.h[2]+g.h[2]*g.h[0])/3];
    kinds.forEach((g,i)=>C.set([...g.scale,g.volume,...columns(g.B),...g.plane.flatMap(columns),...g.cubic,0,
      ...g.h,fill.get(g),...share(g,fill.get(g)),0,0],LAW+KIND*i));
    T.faces.forEach((f,i)=>{
      const h=T.geo[f.a].h, a=f.axis;
      C.set([...f.law.failureGap,...f.law.stiffness,f.area,f.modulus,h[a],h[(a+1)%3],h[(a+2)%3],0,
        ...f.law.strength,f.threshold2,...f.law.energy,0],this.oFc+20*i);
    });
    // Cell (6 blocks): kind, clamped, its six faces (- then + along each
    // axis), the six cells beyond, its eight vertices. Face (2): cells,
    // axis, the four faces beside it in its plane (inPlane). Vertex (5):
    // the eight cells around it, then along each axis the four faces
    // between two of them. Then the faces of the blade plane under the
    // edge, for each blow. Offsets in blocks.
    const oF=this.oF=6*nc, oV=this.oV=oF+2*nf, oT=this.oT=oV+5*nv, g=T.cgrid, dims=T.dims, st=T.stars;
    const L=this.L=new Int32Array(4*oT+4*Math.ceil(nf/4));
    for(let e=0;e<nc;e++) {
      const o=24*e;
      L[o]=index.get(T.flat[e]);
      for(let a=0;a<3;a++) {
        const at=[g[3*e],g[3*e+1],g[3*e+2]]; at[a]--;
        const nb=at[a]>=0?T.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]]:-1, lo=nb>=0?T.cface[3*nb+a]:-1, hi=T.cface[3*e+a];
        L[o+2+2*a]=lo; L[o+3+2*a]=hi;
        L[o+8+2*a]=lo>=0?nb:-1; L[o+9+2*a]=hi>=0?T.faces[hi].b:-1;
      }
      for(let p=0;p<8;p++) {const v=T.original[T.cn[8*e+p]]; L[o+16+p]=v; if(T.fixed[v]) L[o+1]=1;}
    }
    T.faces.forEach((f,i)=>{
      const o=4*oF+8*i;
      L[o]=f.a; L[o+1]=f.b; L[o+2]=f.axis;
      T.inPlane(f).forEach(([,,nb],j)=>{L[o+4+j]=nb;});
    });
    for(let v=0;v<nv;v++) {
      const o=4*oV+20*v;
      L.set(st.subarray(8*v,8*v+8),o);
      // Between the octants i (bit d set) and i without that bit.
      for(let d=0;d<3;d++) for(let x=0;x<4;x++) {
        const i=((x>>d)<<(d+1))|(1<<d)|(x&((1<<d)-1)), a=st[8*v+i], b=st[8*v+(i^(1<<d))];
        L[o+8+4*d+x]=a>=0 && b>=0?T.cface[3*a+d]:-1;
      }
    }
    // Vertex: position and whether it is free, then what its node is when
    // nothing has opened around it: 1/m, contact area, side of the blade,
    // slot of its first octant. Slot: mass, contact area (log.js) and side its cell
    // gives the node.
    const D=new Float32Array(8*nv+32*nc), axis=T.sideAxis;
    for(let v=0;v<nv;v++) {D.set(T.X.subarray(3*v,3*v+3),8*v); D[8*v+3]=T.fixed[v]?0:1; D[8*v+7]=-1;}
    for(let e=0;e<nc;e++) {
      const h=T.geo[e].h, m=rho*T.geo[e].volume/8, area=T.geo[e].fill*.25*(h[0]*h[1]+h[1]*h[2]+h[2]*h[0])/3;
      for(let p=0;p<8;p++) {
        const v=L[24*e+16+p], side=T.center[3*e+axis]-T.X[3*v+axis];
        D.set([m,area,side,0],8*nv+4*(8*e+p));
        D[8*v+4]+=m; D[8*v+5]+=area; D[8*v+6]+=side;
      }
    }
    for(let v=0;v<nv;v++) {
      const o=8*v;
      D[o+4]=1/D[o+4]; D[o+6]=Math.abs(D[o+6])>1e-12?Math.sign(D[o+6]):0;
      for(let p=7;p>=0;p--) if(st[8*v+p]>=0) D[o+7]=8*st[8*v+p]+p;
    }
    this.flags=new Uint32Array(nv+nf+nc);
    this.N=new Float32Array(SLOT*8*nc+4*nv);
    this.S=new Float32Array(CELL*nc+FACE*nf);
    this.F=new Float32Array(32*nc);
    this.R=new Float32Array(T.capacity);
    const make=(size,use)=>gpu.device.createBuffer({size,usage:use|B.COPY_DST|B.COPY_SRC});
    this.par=make(256,B.UNIFORM);
    this.buf={C:make(C.byteLength,B.STORAGE),L:make(L.byteLength,B.STORAGE),D:make(D.byteLength,B.STORAGE),
      N:make(this.N.byteLength,B.STORAGE),S:make(this.S.byteLength,B.STORAGE),
      F:make(4*32*(nc+nf),B.STORAGE),T:make(HEAD+this.flags.byteLength,B.STORAGE)};
    const q=gpu.device.queue;
    q.writeBuffer(this.buf.C,0,C); q.writeBuffer(this.buf.L,0,L); q.writeBuffer(this.buf.D,0,D);
    this.bind=gpu.device.createBindGroup({layout:gpu.group,
      entries:[this.par,...["C","L","D","N","S","F","T"].map(k=>this.buf[k])].map((buffer,binding)=>({binding,resource:{buffer}}))});
    this.stage=gpu.device.createBuffer({size:HEAD+this.N.byteLength+this.S.byteLength+this.F.byteLength,usage:B.MAP_READ|B.COPY_DST});
    this.spare=[];
    this.count={cells:Math.ceil(nc/64),faces:Math.ceil(nf/64),nodes:Math.ceil(nv/64)};
    // A piece cut loose is known once its count of hops (gpu-shader.js) has
    // climbed past what the standing wood can reach.
    this.loose=2*(dims[0]+dims[1]+dims[2]);
    this.stats={steps:0,opened:0,cut:0,gone:0,upload:0,sync:0};
    // Chips the card let fly, until the caller takes them.
    this.flown=[];
  }
  destroy() {this.par.destroy(); this.stage.destroy(); for(const b of this.spare) b.destroy(); for(const k in this.buf) this.buf[k].destroy();}

  // Step kept for the whole blow: the bound of stableStep (log.js) with
  // every face open and every node split, as nothing is worked out again on
  // the way. A blow reaches it at its first cut anyway.
  step() {
    const T=this.trunk, rho=T.options.wood.density, t=T.tool;
    if(T.cellLambda===undefined) T.stableStep();
    if(!this.bound) {
      let faces=0, nodes=0;
      for(const f of T.faces) {
        const h=Math.min(T.geo[f.a].h[f.axis],T.geo[f.b].h[f.axis]);
        faces=Math.max(faces,4*Math.max(...f.law.stiffness.map(Math.abs),Math.min(300e9,f.modulus/h))/(rho*h));
      }
      for(const g of new Set(T.geo)) {
        const h=g.h; nodes=Math.max(nodes,g.fill*.25*(h[0]*h[1]+h[1]*h[2]+h[2]*h[0])/3/(rho*g.volume/8));
      }
      this.bound={faces,nodes};
    }
    return (T.options.courant??.6)*2/Math.sqrt(T.cellLambda+this.bound.faces+(t?t.stiffness*this.bound.nodes:0));
  }
  // Nodes as the card makes them: around each vertex, the cells left that
  // hold together through faces not opened. The trunk differs where a cell
  // was removed between two others (log.js splits a vertex only when one of
  // its faces opens): split there.
  tidy(list=null) {
    const T=this.trunk, st=T.stars, g=new Int8Array(8);
    const one=v=>{
      for(let i=0;i<8;i++) {const e=st[8*v+i]; g[i]=e>=0 && !T.eroded[e]?i:-1;}
      for(let i=1;i<8;i++) if(g[i]>=0) for(let d=0;d<3;d++) if(i>>d&1) {
        const j=i^(1<<d);
        if(g[j]<0 || T.faces[T.cface[3*st[8*v+i]+d]].crack>=0) continue;
        const x=Math.min(g[i],g[j]), y=Math.max(g[i],g[j]);
        if(x!==y) for(let q=0;q<8;q++) if(g[q]===y) g[q]=x;
      }
      for(let i=0;i<8;i++) if(g[i]>=0) for(let j=i+1;j<8;j++)
        if(g[j]>=0 && (g[i]===g[j])!==(T.cn[8*st[8*v+i]+i]===T.cn[8*st[8*v+j]+j])) {T.split(v); return;}
    };
    if(list) for(const v of list) one(v); else for(let v=0;v<this.nv;v++) one(v);
  }
  // Hops from each cell to the clamped ends through faces that still hold.
  hops() {
    const T=this.trunk, L=this.L, d=new Float32Array(this.nc).fill(BIG), queue=[];
    for(let e=0;e<this.nc;e++) if(L[24*e+1] && !T.eroded[e]) {d[e]=0; queue.push(e);}
    for(let i=0;i<queue.length;i++) {
      const e=queue[i];
      for(let j=0;j<6;j++) {
        const f=L[24*e+2+j]; if(f<0) continue;
        const face=T.faces[f], nb=j&1?face.b:face.a;
        if(T.eroded[nb] || d[nb]<BIG) continue;
        if(face.crack>=0 && T.crackDamage(T.cracks[face.crack])>=1-1e-10) continue;
        d[nb]=d[e]+1; queue.push(nb);
      }
    }
    return d;
  }

  // Load the state of the trunk on the card.
  load({keep=1,steps=1e9,limit=.012}={}) {
    const t0=performance.now(), T=this.trunk, q=this.gpu.device.queue, {nc,nf,nv,N,S,L}=this, t=T.tool;
    // Chips of a computation that was dropped are not this one's.
    this.flown.length=0;
    this.tidy();
    const first=new Int8Array(T.nodes).fill(-1);
    for(let v=0;v<nv;v++) for(let p=0;p<8;p++) {
      const e=T.stars[8*v+p];
      if(e>=0 && !T.eroded[e] && first[T.cn[8*e+p]]<0) first[T.cn[8*e+p]]=p;
    }
    for(let e=0;e<nc;e++) for(let p=0;p<8;p++) {
      const n=T.cn[8*e+p], o=SLOT*(8*e+p);
      for(let k=0;k<3;k++) {N[o+k]=T.x[3*n+k]-T.X[3*n+k]; N[o+4+k]=T.v[3*n+k];}
      N[o+3]=first[n]; N[o+7]=T.fixed[n]||T.dead[n]?0:1/T.mass[n];
      N[o+8]=0; N[o+9]=T.area[n]; N[o+10]=T.lip[n]; N.fill(0,o+11,o+16);
    }
    N.fill(0,SLOT*8*nc);
    const hops=this.hops();
    for(let e=0;e<nc;e++) {
      const o=CELL*e;
      for(let k=0;k<STATE;k++) S[o+slot[k]]=T.S[STATE*e+k];
      S[o+19]=S[o+23]=hops[e]; S[o+27]=S[o+51]=S[o+55]=S[o+59]=T.eroded[e]?1:0; S[o+31]=S[o+35]=0;
    }
    // Faces of the blade plane the edge has still to reach.
    const oKd=CELL*nc, cut=this.cut=t?T.cut.slice():[], edge=new Set(t?T.edge:[]);
    S.fill(0,oKd);
    for(let i=0;i<nf;i++) S[oKd+FACE*i+13]=-1;
    for(const i of cut) S[oKd+FACE*i+13]=0;
    T.cracks.forEach(z=>{
      const o=oKd+FACE*z.face; let broken=1;
      for(let p=0;p<4;p++) {S[o+p]=z.sample[p].damage; S[o+4+p]=z.sample[p].lost; if(z.sample[p].damage<1) broken=0;}
      S[o+8]=z.storedE||0; S[o+12]=1; S[o+14]=edge.has(z.face)?1:0; S[o+15]=broken;
    });
    if(cut.length>EDGE) throw new Error("GPU: too many faces under the edge");
    L.set(cut,4*this.oT);
    // What a crack or a missing cell has touched is no longer taken whole:
    // the vertices around, the faces beside a crack (its front may reach
    // them) and its two cells (they no longer hold together).
    const flags=this.flags, oV=4*this.oV; flags.fill(0);
    for(let v=0;v<nv;v++) {
      let node=-1;
      for(let p=0;p<8 && !flags[v];p++) {
        const e=L[oV+20*v+p]; if(e<0) continue;
        if(T.eroded[e] || T.lip[T.cn[8*e+p]] || (node>=0 && T.cn[8*e+p]!==node)) flags[v]=1;
        node=T.cn[8*e+p];
      }
      for(let j=8;j<20 && !flags[v];j++) if(L[oV+20*v+j]>=0 && T.faces[L[oV+20*v+j]].crack>=0) flags[v]=1;
    }
    for(const z of T.cracks) {
      const f=T.faces[z.face], o=4*this.oF+8*z.face;
      for(let j=0;j<4;j++) if(L[o+4+j]>=0) flags[nv+L[o+4+j]]=1;
      flags[nv+nf+f.a]=flags[nv+nf+f.b]=1;
    }
    const H=new ArrayBuffer(HEAD+flags.byteLength), s=new Float32Array(H,16,32);
    new Uint32Array(H,HEAD).set(flags);
    if(t) {this.origin=t.nose.slice(); s[2]=t.vx; s[3]=t.vz; s[4]=T.time-t.start; s[10]=t.peak;}
    s[14]=steps;
    const P=new ArrayBuffer(256), u=new Uint32Array(P), g=new Float32Array(P);
    u.set([nc,nv,nf,0,cut.length,this.oF,this.oV,this.oT,this.oFc/4,oKd/4,t?1:0,t?t.cutAxis:2,T.sideAxis,
      t?t.far[0]:0,t?t.far[1]:0,t?t.edgeAxis:1]);
    g[16]=this.dt=T.dt=this.step(); g[17]=keep; g[18]=this.loose;
    if(t) {g.set(t.nose,20); g.set(t.u,24); g.set(t.a,28); g.set(t.b,32); g.set(t.half,36); g[39]=t.radius;
      g.set([t.taper,t.width,t.mass,t.stiffness,t.damping,t.friction,t.edgeStress,limit],40);}
    q.writeBuffer(this.par,0,P);
    if(cut.length) q.writeBuffer(this.buf.L,16*this.oT,L,4*this.oT,cut.length);
    q.writeBuffer(this.buf.N,0,N); q.writeBuffer(this.buf.S,0,S); q.writeBuffer(this.buf.T,0,H);
    // Energy booked by the card since this load comes on top of these.
    const E=T.energy;
    this.base={friction:E.friction,dashpot:E.dashpot,edge:E.edge,time:T.time};
    this.stats.upload+=performance.now()-t0;
  }
  // Encode steps, then read the head back (full: the whole state too).
  // Several can be sent before the first has come back.
  submit(steps,full=false) {
    const {device,pipes}=this.gpu, c=device.createCommandEncoder(), k=this.count;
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
    const stage=full?this.stage:this.spare.pop()??device.createBuffer({size:HEAD,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const nb=this.N.byteLength, sb=this.S.byteLength, fb=this.F.byteLength;
    c.copyBufferToBuffer(this.buf.T,0,stage,0,HEAD);
    if(full) {
      c.copyBufferToBuffer(this.buf.N,0,stage,HEAD,nb);
      c.copyBufferToBuffer(this.buf.S,0,stage,HEAD+nb,sb);
      c.copyBufferToBuffer(this.buf.F,0,stage,HEAD+nb+sb,fb);
    }
    device.queue.submit([c.finish()]);
    return stage.mapAsync(GPUMapMode.READ).then(()=>{
      const m=stage.getMappedRange(), n=new Uint32Array(m.slice(0,16)), s=new Float32Array(m.slice(16,HEAD));
      if(full) {
        this.N.set(new Float32Array(m,HEAD,nb/4)); this.S.set(new Float32Array(m,HEAD+nb,sb/4));
        this.F.set(new Float32Array(m,HEAD+nb+sb,fb/4));
      }
      stage.unmap();
      if(!full) this.spare.push(stage);
      if(this.error) throw new Error("GPU: "+this.error);
      return {s,full,opened:n[0],cut:n[1],gone:n[2]};
    });
  }
  // The head, from a reading.
  head(h) {
    const T=this.trunk, t=T.tool, s=h.s;
    if(t) {
      for(let k=0;k<3;k++) t.nose[k]=this.origin[k]+s[0]*t.u[k]+s[1]*t.b[k];
      t.vx=s[2]; t.vz=s[3]; t.peak=s[10]; T.time=t.start+s[4];
      this.grip=s[5]; this.clampMax=s[6]; this.still=s[7]; T.stats.toolForce=s[9];
    } else T.time=this.base.time+s[11]*this.dt;
  }
  // Cells the card let fly, gathered in chips: those that still held
  // together, with the shape and the motion they left with (as Trunk.chips
  // gives them, plus the corners of each cell).
  chipsOf(cells) {
    const T=this.trunk, N=this.N, L=this.L, set=new Set(cells), seen=new Set(), out=[], rho=T.options.wood.density;
    for(const first of cells) {
      if(seen.has(first)) continue;
      const group=[first]; seen.add(first);
      for(let i=0;i<group.length;i++) for(let j=0;j<6;j++) {
        const f=L[24*group[i]+2+j], nb=L[24*group[i]+8+j];
        if(f<0 || nb<0 || !set.has(nb) || seen.has(nb)) continue;
        const face=T.faces[f];
        if(face.crack>=0 && T.crackDamage(T.cracks[face.crack])>=1-1e-10) continue;
        seen.add(nb); group.push(nb);
      }
      let vol=0;
      const c=[0,0,0], v=[0,0,0], corners=new Float32Array(24*group.length);
      group.forEach((e,i)=>{
        const w=T.geo[e].volume; vol+=w;
        for(let d=0;d<3;d++) c[d]+=w*T.center[3*e+d];
        for(let p=0;p<8;p++) {
          const o=SLOT*(8*e+p), vertex=L[24*e+16+p];
          for(let d=0;d<3;d++) {v[d]+=w/8*N[o+4+d]; corners[24*i+3*p+d]=T.X[3*vertex+d]+N[o+d];}
        }
      });
      for(let d=0;d<3;d++) {c[d]/=vol; v[d]/=vol;}
      out.push({cells:group,volume:vol,mass:rho*vol,center:c,velocity:v,corners});
    }
    return out;
  }
  // A cell the card removed: taken out of the trunk with the energy it had
  // then, which its slots and its state have kept.
  remove(e,touched) {
    const T=this.trunk, N=this.N, g=T.geo[e], h=g.h, k=T.tool?.stiffness, rho=T.options.wood.density;
    const dm=rho*g.volume/8, da=g.fill*.25*(h[0]*h[1]+h[1]*h[2]+h[2]*h[0])/3;
    let now=0, then=0, spring=0;
    for(let p=0;p<8;p++) {
      const n=T.cn[8*e+p], o=SLOT*(8*e+p), R=N[o+8], area=N[o+9];
      now+=.5*dm*(T.v[3*n]**2+T.v[3*n+1]**2+T.v[3*n+2]**2);
      then+=.5*dm*(N[o+4]**2+N[o+5]**2+N[o+6]**2);
      // Springs between the head and the cell.
      if(k && R>0 && area>0) spring+=.5*R*R*da/(k*area*area);
      touched.add(T.original[n]);
    }
    T.erode(e);
    T.energy.eroded+=then-now+spring;
    T.lost.volume+=g.volume; T.lost.mass+=rho*g.volume;
  }
  // The state read from the card, into the trunk: faces opened and cells
  // removed since the last time, nodes, cells, cracks and energies.
  sync(h) {
    const t0=performance.now(), T=this.trunk, {nc,nf,S,N,F}=this, oKd=CELL*nc, t=T.tool;
    this.head(h);
    // Faces opened, in the order they did.
    const opened=[];
    for(let i=0;i<nf;i++) if(S[oKd+FACE*i+12]>0 && T.faces[i].crack<0) opened.push(i);
    opened.sort((a,b)=>S[oKd+FACE*a+12]-S[oKd+FACE*b+12]||a-b);
    if(opened.length) T.activate(opened);
    for(let e=0;e<nc;e++) if(!T.eroded[e]) {
      const o=CELL*e;
      for(let k=0;k<STATE;k++) T.S[STATE*e+k]=S[o+slot[k]];
      for(let k=0;k<9;k++) {const j=4*Math.floor(k/3)+k%3; T.cellF[9*e+k]=S[o+36+j]; T.cellP[9*e+k]=S[o+48+j];}
      for(let p=0;p<8;p++) for(let k=0;k<3;k++) T.localForce[24*e+3*p+k]=F[32*e+4*p+k];
      T.bulk[e]=S[o+11]; T.stab[e]=S[o+15];
    }
    for(const z of T.cracks) {
      if(z.dead) continue;
      const o=oKd+FACE*z.face, area=T.faces[z.face].area*.25;
      z.storedE=S[o+8]; z.lostE=0;
      for(let p=0;p<4;p++) {z.sample[p].damage=S[o+p]; z.sample[p].lost=S[o+4+p]; z.lostE+=S[o+4+p]*area;}
    }
    // Cells the card removed: ground to nothing, or flown off as chips.
    const touched=new Set(), flew=[];
    for(let e=0;e<nc;e++) if(S[CELL*e+51]>0 && !T.eroded[e]) {if(S[CELL*e+35]>0) flew.push(e); else this.remove(e,touched);}
    if(flew.length) {
      const chips=this.chipsOf(flew);
      for(const e of flew) this.remove(e,touched);
      T.lost.chips+=chips.length; this.flown.push(...chips);
    }
    this.tidy(touched);
    if(T.stale) T.stale=false;
    this.R.fill(0,0,T.nodes);
    for(let e=0;e<nc;e++) if(!T.eroded[e]) for(let p=0;p<8;p++) {
      const o=SLOT*(8*e+p), n=T.cn[8*e+p];
      for(let k=0;k<3;k++) {T.x[3*n+k]=T.X[3*n+k]+N[o+k]; T.v[3*n+k]=N[o+4+k];}
      T.lip[n]=N[o+10]; this.R[n]=N[o+8];
      // The card holds every node of a clamped vertex.
      if(T.fixed[T.original[n]]) T.fixed[n]=1;
    }
    if(t) {
      T.cut=T.cut.filter(i=>!(S[oKd+FACE*i+13]>0));
      T.edge=this.cut.filter(i=>S[oKd+FACE*i+14]===1);
    }
    this.crushed=h.s[8];
    this.book();
    Object.assign(this.stats,{steps:h.s[11],opened:h.opened,cut:h.cut,gone:h.gone});
    this.stats.sync+=performance.now()-t0;
  }
  // Energies of the trunk as it stands, from the last state read: what its
  // cells, cracks and nodes hold, and what the card has dissipated since
  // the load. To be called again when cells have left (their share has
  // then gone to "eroded").
  book() {
    const T=this.trunk, {nc,S,N}=this, E=T.energy, oKd=CELL*nc, t=T.tool;
    let friction=0, dashpot=0;
    E.bulk=E.stabilization=E.crushing=E.relaxation=E.interface=E.cracking=E.contact=E.gravity=0;
    for(let e=0;e<nc;e++) if(!T.eroded[e]) {
      const o=CELL*e, vol=T.geo[e].volume;
      E.bulk+=S[o+11]; E.stabilization+=S[o+15]; E.crushing+=S[o+3]*vol; E.relaxation+=S[o+7]*vol;
    }
    for(const z of T.cracks) {
      friction+=S[oKd+FACE*z.face+9];
      if(!z.dead) {E.interface+=z.storedE; E.cracking+=z.lostE;}
    }
    for(let o=0;o<SLOT*8*nc;o+=SLOT) {friction+=N[o+12]; dashpot+=N[o+13];}
    for(let i=0;i<T.nodes;i++) {
      if(T.dead[i]) continue;
      E.gravity+=T.mass[i]*9.81*T.x[3*i+2];
      if(this.R[i]>0 && t) E.contact+=.5*this.R[i]**2/(t.stiffness*T.area[i]);
    }
    E.friction=this.base.friction+friction; E.dashpot=this.base.dashpot+dashpot;
    if(t) {E.gravity+=t.mass*9.81*t.nose[2]; E.edge=this.base.edge+this.crushed;}
    T.updateKinetic();
  }
  // Loose pieces that nothing presses, neither the head nor a crack face,
  // are rigid bodies in free flight: they leave the model, their energy
  // booked as eroded. The card lets their cells go during the blow
  // (gpu-shader.js); this takes what is left at the end.
  fly() {
    const T=this.trunk;
    if(!T.cracks.length) return [];
    const reference=T.referenceEnergy, pressed=new Set();
    for(const z of T.cracks) if(!z.dead && z.storedE>1e-7) {const f=T.faces[z.face]; pressed.add(f.a).add(f.b);}
    const out=T.chips(cells=>{
      for(const e of cells) {
        if(pressed.has(e)) return true;
        for(let p=0;p<8;p++) if(this.R[T.cn[8*e+p]]>0) return true;
      }
      return false;
    });
    T.referenceEnergy=reference;
    if(out.length) this.book();
    return out;
  }
  // One blow: the trunk must have received its tool (Trunk.chop).
  // status(): called with the head up to date, after each batch of steps.
  // frame(): called with the whole trunk up to date: once when the head has
  // all but stopped (its speed under 5 % of what it came with), then at the
  // end. chips(list): the chips that have left by then. ahead: batches sent
  // before the first has come back.
  async blow({frame,status,chips,alive=()=>true,batch=64,ahead=3,limit=.012,steps=1e9}={}) {
    this.grip=this.clampMax=this.still=0;
    this.load({limit,steps});
    const slow=.05*this.trunk.tool.vz, flight=[];
    const out=()=>{const list=this.flown.splice(0); if(list.length) chips?.(list);};
    let deep=false, want=false, end=null;
    while(!end) {
      while(flight.length<ahead) {flight.push(this.submit(batch,want)); want=false;}
      const h=await flight.shift();
      if(!alive()) {await Promise.allSettled(flight); return "stopped";}
      if(h.s[15]) end=h;
      if(h.full) {this.sync(h); if(!end) {frame?.(); out();}}
      else {
        this.head(h); status?.();
        if(!deep && !end && h.s[3]>slow) deep=want=true;
      }
    }
    // Steps sent beyond the end do nothing.
    await Promise.all(flight);
    if(!end.full) {end=await this.submit(0,true); this.sync(end);}
    if(!alive()) return "stopped";
    this.flown.push(...this.fly());
    frame?.();
    out();
    return ["","stuck","released","limit"][end.s[13]];
  }
  // Bring the wood to rest without the head: viscous damping close to
  // critical for the first bending mode of the segment. Chips that leave
  // meanwhile are left in "flown".
  async relax(steps=800,keep=.972,tick=null) {
    const T=this.trunk;
    this.load({keep,steps});
    this.sync(await this.submit(steps,true));
    tick?.(1);
    T.v.fill(0,0,3*T.nodes); T.updateKinetic(); T.referenceEnergy=T.total();
    return steps;
  }
}
