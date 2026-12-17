// Explicit dynamics of a log split by an axe on a chopping block.
// A port of the Sylva C++ model (src/model.cpp, contact.cpp, debris.cpp)
// with three additions: cylindrical orthotropy (R, T follow the growth
// rings around the pith), a guided wedge with two translational degrees of
// freedom and a capped head thickness, and gravity with a frictional block.
// Units SI. Internal axes: z along the log (up), the blade edge along y,
// so the blade plane is x = constant.
import {Law,spruce,faceLaw,Bond,vec,mat} from "./law.js";
import {Geometry} from "./hex8.js";
import {element,prepare,flatten,STATE} from "./kernel.js";

export const GRAVITY=9.81;
const GAUSS=.57735026918962576451;
const sign=x=>x>=0?1:-1;
const clip=(x,a,b)=>Math.max(a,Math.min(b,x));
export const corner=(axis,side,p)=>(side<<axis)|((p&1)<<((axis+1)%3))|((p>>1)<<((axis+2)%3));

// Mesh densities. Spacing at the blade plane and at the struck end,
// growth ratio and largest cell. Checked for convergence in split-check.mjs.
export const levels=[
  {fine:.005,ceiling:.022,across:.018,top:.012,below:.04},
  {fine:.0035,ceiling:.016,across:.013,top:.009,below:.03},
  {fine:.0025,ceiling:.012,across:.009,top:.0065,below:.022}
];

// Node coordinates graded geometrically away from a plane at "at".
function graded(lo,hi,at,fine,ceiling,growth=1.25) {
  const left=[at], right=[at];
  let d=fine;
  while(left[left.length-1]>lo+1e-9) {left.push(left[left.length-1]-d); d=Math.min(ceiling,d*growth);}
  d=fine;
  while(right[right.length-1]<hi-1e-9) {right.push(right[right.length-1]+d); d=Math.min(ceiling,d*growth);}
  // End exactly on the bounds; merge a sliver into its neighbour.
  const clamp=(list,bound,dir)=>{
    list[list.length-1]=bound;
    if(list.length>2 && dir*(bound-list[list.length-2])<.4*Math.abs(list[list.length-2]-list[list.length-3])) list.splice(list.length-2,1);
  };
  clamp(left,lo,-1); clamp(right,hi,1);
  return left.reverse().concat(right.slice(1));
}

export function axeDefaults() {
  // A splitting axe: 40° edge (felling axes, 25 to 30°, tend to stick in a
  // round), edge radius 0.3 mm (sharpened, neither razor nor dull).
  return {mass:2.0,speed:9.6,angle:40,width:.05,edge:.1,length:.17,radius:.0003,friction:.25};
}

// Share of the rectangle [x0,x1] x [y0,y1] inside the disc of radius R.
function discShare(R,x0,x1,y0,y1) {
  const n=64; let s=0;
  for(let i=0;i<n;i++) {
    const x=x0+(x1-x0)*(i+.5)/n, c=Math.sqrt(Math.max(0,R*R-x*x));
    s+=Math.max(0,Math.min(y1,c)-Math.max(y0,-c));
  }
  return s/(n*(y1-y0));
}

export class Log {
  // opts: radius, length, level, aim (blade plane offset from the pith, m),
  // wood (property set), block {radius,height,stiffness,friction}.
  constructor(opts={}) {
    // box: [half x, half y] for a prismatic specimen instead of a round.
    // grain: fixed matrix (columns R, L, T in mesh axes) instead of
    // cylindrical orthotropy around the pith.
    // grid: explicit {x,y,z} node coordinates (overrides level and aim).
    // fixed(X,Y,Z): clamped nodes. block: null for no chopping block.
    const o=this.options={radius:.09,length:.25,level:1,aim:0,wood:spruce(),box:null,grain:null,grid:null,fixed:null,
      block:{radius:.2,height:.45,stiffness:1e10,impedance:90e3,friction:.5},...opts};
    this.law=new Law(o.wood);
    const L=typeof o.level==="object"?o.level:levels[o.level];
    const R=o.box?o.box[0]:o.radius, Ry=o.box?o.box[1]:o.radius;
    const gx=graded(-R,R,o.aim,L.fine,L.ceiling);
    const ny=Math.max(4,2*Math.round(Ry/L.across));
    const gy=Array.from({length:ny+1},(_,j)=>-Ry+2*Ry*j/ny);
    // Fine at the struck end (z = length), growing downwards.
    const gz=[o.length];
    let d=L.top;
    while(gz[gz.length-1]>1e-9) {gz.push(Math.max(0,gz[gz.length-1]-d)); d=Math.min(L.below,d*1.2);}
    if(gz[gz.length-2]-gz[gz.length-1]<.4*L.top) gz.splice(gz.length-2,1);
    gz.reverse();
    if(o.grid) {gx.splice(0,gx.length,...o.grid.x); gy.splice(0,gy.length,...o.grid.y); gz.splice(0,gz.length,...o.grid.z);}
    this.grid={x:gx,y:gy,z:gz};
    const nx=gx.length-1, nyc=gy.length-1, nz=gz.length-1;
    // o.fill: cells cut by the bark kept with the share of wood they hold.
    const fills=new Map();
    const fill=(i,j)=>{
      if(!o.fill) return 1;
      const key=j*nx+i; let s=fills.get(key);
      if(s===undefined) fills.set(key,s=discShare(R,gx[i],gx[i+1],gy[j],gy[j+1]));
      return s;
    };
    const inside=(i,j)=>{if(o.fill) return fill(i,j)>.1; const xc=(gx[i]+gx[i+1])/2, yc=(gy[j]+gy[j+1])/2; return o.box?true:xc*xc+yc*yc<=R*R;};
    const cellAt=this.cellAt=new Int32Array(nx*nyc*nz).fill(-1);
    this.dims=[nx,nyc,nz];
    const vertexAt=new Int32Array((nx+1)*(nyc+1)*(nz+1)).fill(-1);
    const vid=(i,j,k)=>(k*(nyc+1)+j)*(nx+1)+i;
    // Count cells and vertices.
    let nc=0, nv=0;
    for(let k=0;k<nz;k++) for(let j=0;j<nyc;j++) for(let i=0;i<nx;i++) if(inside(i,j)) {
      cellAt[(k*nyc+j)*nx+i]=nc++;
      for(let p=0;p<8;p++) {
        const v=vid(i+(p&1),j+((p>>1)&1),k+(p>>2));
        if(vertexAt[v]<0) vertexAt[v]=nv++;
      }
    }
    this.cellCount=nc;
    const cap=8*nc;
    this.capacity=cap;
    this.X=new Float64Array(3*cap); this.x=new Float64Array(3*cap);
    this.v=new Float64Array(3*cap); this.f=new Float64Array(3*cap);
    this.mass=new Float64Array(cap); this.area=new Float64Array(cap);
    this.support=new Float64Array(cap); this.side=new Int8Array(cap);
    this.original=new Int32Array(cap);
    this.lateral=new Uint8Array(cap);   // on the bark surface (display only)
    this.lip=new Int8Array(cap);        // side of the cut, for nodes split by the edge
    this.nodes=nv;
    this.stars=new Int32Array(8*nv).fill(-1);
    this.cn=new Int32Array(8*nc);
    this.cface=new Int32Array(3*nc).fill(-1);
    this.cgrid=new Int32Array(3*nc);
    this.geo=new Array(nc); this.flat=new Array(nc); this.S=new Float64Array(STATE*nc);
    this.K=prepare(this.law);
    this.center=new Float64Array(3*nc);
    this.faces=[]; this.outside=[];
    const rho=o.wood.density;
    for(let k=0;k<=nz;k++) for(let j=0;j<=nyc;j++) for(let i=0;i<=nx;i++) {
      const v=vertexAt[vid(i,j,k)];
      if(v<0) continue;
      this.X.set([gx[i],gy[j],gz[k]],3*v);
      this.original[v]=v;
    }
    this.x.set(this.X);
    const geoCache=new Map();
    for(let k=0;k<nz;k++) for(let j=0;j<nyc;j++) for(let i=0;i<nx;i++) {
      const e=cellAt[(k*nyc+j)*nx+i];
      if(e<0) continue;
      this.cgrid.set([i,j,k],3*e);
      for(let p=0;p<8;p++) {
        const v=vertexAt[vid(i+(p&1),j+((p>>1)&1),k+(p>>2))];
        this.cn[8*e+p]=v;
        this.stars[8*v+p]=e;
      }
      const h=[gx[i+1]-gx[i],gy[j+1]-gy[j],gz[k+1]-gz[k]];
      const c=[(gx[i]+gx[i+1])/2,(gy[j]+gy[j+1])/2,(gz[k]+gz[k+1])/2];
      this.center.set(c,3*e);
      // Cylindrical orthotropy: R radial from the pith, T tangential, L axial.
      const r=Math.hypot(c[0],c[1]), cr=r>1e-9?c[0]/r:1, sr=r>1e-9?c[1]/r:0;
      const B=o.grain||[[cr,sr,0],[0,0,1],[sr,-cr,0]];
      const key=h.map(a=>a.toFixed(7)).join()+"|"+cr.toFixed(9)+","+sr.toFixed(9)+"|"+fill(i,j);
      let g=geoCache.get(key);
      if(!g) {g=new Geometry(this.law,h,B); g.fill=fill(i,j); g.volume*=g.fill; g.flat=flatten(g); geoCache.set(key,g);}
      this.geo[e]=g;
      this.flat[e]=g.flat;
      const vol=g.volume;
      const area=g.fill*.25*(h[0]*h[1]+h[1]*h[2]+h[2]*h[0])/3;
      for(let p=0;p<8;p++) {
        const v=this.cn[8*e+p];
        this.mass[v]+=rho*vol/8;
        this.area[v]+=area;
      }
      const pos=[i,j,k], end=[nx,nyc,nz], stride=[1,nx,nx*nyc];
      for(let ax=0;ax<3;ax++) {
        const nextPos=pos.slice(); nextPos[ax]++;
        const prevPos=pos.slice(); prevPos[ax]--;
        const id=(q)=>(q[0]<0||q[1]<0||q[2]<0||q[0]>=nx||q[1]>=nyc||q[2]>=nz)?-1:cellAt[(q[2]*nyc+q[1])*nx+q[0]];
        if(id(prevPos)<0) this.outside.push({cell:e,axis:ax,side:0});
        const nb=id(nextPos);
        if(nb<0) this.outside.push({cell:e,axis:ax,side:1});
        else {
          this.cface[3*e+ax]=this.faces.length;
          const law=faceLaw(o.wood,B,ax);
          this.faces.push({a:e,b:nb,axis:ax,area:vol/h[ax],law,crack:-1,
            threshold2:4*Math.min(...law.strength)**2,
            modulus:1/((B[0][ax]**2)/o.wood.young[0]+(B[1][ax]**2)/o.wood.young[1]+(B[2][ax]**2)/o.wood.young[2])});
        }
      }
      void stride; void end;
    }
    // Bottom faces rest on the block; lateral faces carry the bark.
    for(const s of this.outside) {
      const e=s.cell, g=this.geo[e];
      for(let p=0;p<4;p++) {
        const v=this.cn[8*e+corner(s.axis,s.side,p)];
        if(o.block && s.axis===2 && s.side===0) this.support[v]+=.25*g.h[0]*g.h[1];
        if(s.axis<2) this.lateral[v]=1;
      }
    }
    this.cracks=[];
    this.contacts=[];
    this.stopIds=new Int32Array(cap); this.stopForce=new Float64Array(cap); this.stopCount=0;
    this.time=0;
    this.energy={kinetic:0,body:0,bulk:0,stabilization:0,crushing:0,relaxation:0,interface:0,
      cracking:0,contact:0,friction:0,dashpot:0,gravity:0,block:0,edge:0,eroded:0,settle:0};
    this.stats={toolForce:0,toolSide:0,stopForce:0,minJ:1,maxPressure:0,maxPlastic:0,lostArea:0,separated:0,collisions:0};
    this.lastSeparated=0;
    this.part=null; this.previousPart=null; this.debris=[];
    this.initialOverlap=new Map();
    this.cellF=new Float64Array(9*nc); this.cellP=new Float64Array(9*nc);
    this.res=new Float64Array(2); this.bulk=new Float64Array(nc); this.stab=new Float64Array(nc);
    this.localForce=new Float64Array(24*nc);
    this.corners=new Float64Array(24);
    this.cellForce=new Float64Array(24);
    this.tool=null; this.cut=[]; this.edge=[]; this.scratch=[0,0,0]; this.sideAxis=0;
    this.eroded=new Uint8Array(nc); this.dead=new Uint8Array(cap); this.fixed=new Uint8Array(cap);
    if(o.fixed) for(let i=0;i<this.nodes;i++) this.fixed[i]=o.fixed(this.X[3*i],this.X[3*i+1],this.X[3*i+2])?1:0;
    this.fracture=true;
    this.cracked=0;          // number of activated faces
    this.lastCrackTime=-1;
    this.dt=this.stableStep();
    this.evaluate(0);
    this.updateKinetic();
    this.referenceEnergy=this.total();
  }

  // ---- Axe ------------------------------------------------------------
  // The head is a wedge of included angle "angle" along y, rounded at the
  // edge, whose cheeks stop widening at "width" (convex cheeks of a real
  // splitting axe are reduced to this cap). Two guided translations, x and z.
  // The blade plane snaps to the nearest mesh plane.
  plane(x) {
    let best=this.grid.x[0];
    for(const g of this.grid.x) if(Math.abs(g-x)<Math.abs(best-x)) best=g;
    return best;
  }
  strike(axe,x=this.options.aim) {
    const a=axe;
    x=this.plane(x);
    let top=-Infinity;
    for(let i=0;i<this.nodes;i++) if(Math.abs(this.x[3*i]-x)<a.width && Math.abs(this.x[3*i+1])<a.edge/2) top=Math.max(top,this.x[3*i+2]);
    this.tool={nose:[x,0,top+.0004],half:[a.width/2,a.edge/2,a.length],radius:a.radius,
      taper:Math.tan(a.angle*Math.PI/360),width:a.width,mass:a.mass,vx:0,vz:-a.speed,fx:0,fz:0,
      stiffness:80e9,damping:.2,friction:a.friction,start:this.time,embedded:false,peak:0,stopped:-1,
      u:[1,0,0],a:[0,1,0],b:[0,0,1],cutAxis:0,edgeAxis:1,far:[0,1],edgeStress:this.options.wood.crush[1].yieldStress};
    // Faces of the blade plane under the edge. A sharp edge (radius about
    // 0.1 mm) cannot be resolved by the mesh: it would crush a whole column
    // of end grain. As in node-separation models of cutting, a cohesive
    // surface is inserted on this plane when the edge reaches the face. It
    // still costs the full fracture energy to open.
    this.cut=[]; this.edge=[];
    for(let i=0;i<this.faces.length;i++) {
      const f=this.faces[i];
      if(f.axis!==0 || f.crack>=0) continue;
      const g=this.cgrid, plane=this.grid.x[g[3*f.a]+1];
      if(Math.abs(plane-x)>1e-9) continue;
      const y0=this.grid.y[g[3*f.a+1]], y1=this.grid.y[g[3*f.a+1]+1];
      if(y1<-a.edge/2 || y0>a.edge/2) continue;
      this.cut.push(i);
    }
    this.dt=this.stableStep();
    this.evaluate(0);
    this.updateKinetic();
    this.referenceEnergy=this.total();
  }
  // Insert the cohesive surface of blade-plane faces the edge has reached.
  // The edge reaches a face when its apex is level with the face's top.
  // "ready": faces already found to be reached (gpu.js).
  cutting(found=null) {
    const t=this.tool;
    if(!t || !this.cut.length) return;
    const ready=found?[...found]:[], k=t.cutAxis, x=this.x, q=this.scratch;
    // Reached when the apex is level with the face's leading edge.
    if(found) {const hit=new Set(found); this.cut=this.cut.filter(i=>!hit.has(i));}
    else this.cut=this.cut.filter(i=>{
      const f=this.faces[i];
      let top=-Infinity;
      for(let p=0;p<4;p++) {const id=this.cn[8*f.a+corner(k,1,p)]; top=Math.max(top,this.local(x[3*id],x[3*id+1],x[3*id+2],q)[2]);}
      if(top>=0) {ready.push(i); return false;}
      return true;
    });
    if(!ready.length) return;
    // Faces not yet opened by the crack: the edge has to crush its way in.
    for(const i of ready) if(this.faces[i].crack<0) this.edge.push(i);
    this.activate(ready);
    // Mark the lips: nodes of the cut faces that belong to one side only.
    const owner=new Map();
    for(const i of ready) {
      const f=this.faces[i];
      for(let p=0;p<4;p++) {
        for(const [e,sd] of [[f.a,-1],[f.b,1]]) {
          const id=this.cn[8*e+corner(k,sd>0?0:1,p)];
          owner.set(id,(owner.get(id)||0)|(sd>0?2:1));
        }
      }
    }
    for(const [id,bits] of owner) {
      let mask=0;
      for(let p=0;p<8;p++) {
        const e=this.stars[8*this.original[id]+p];
        if(e>=0) for(let c=0;c<8;c++) if(this.cn[8*e+c]===id)
          mask|=this.local(this.center[3*e],this.center[3*e+1],this.center[3*e+2],q)[0]<0?1:2;
      }
      if(mask===1) this.lip[id]=-1; else if(mask===2) this.lip[id]=1;
    }
  }
  removeTool() {
    this.tool=null;
    this.updateKinetic();
    this.referenceEnergy=this.total();
  }

  // Signed distance from the head; outward normal in n. Node side hint
  // separates two coincident lip nodes once a crack has opened.
  // Tool frame: u normal to the blade, a along the edge, b backwards
  // (opposite to the strike). n is returned in world axes.
  distance(px,py,pz,hint,n,lip=0) {
    const t=this.tool, d=this.localDistance(px,py,pz,hint,n,lip);
    const l0=n[0], l1=n[1], l2=n[2];
    for(let c=0;c<3;c++) n[c]=l0*t.u[c]+l1*t.a[c]+l2*t.b[c];
    return d;
  }
  local(px,py,pz,out) {
    const t=this.tool, rx=px-t.nose[0], ry=py-t.nose[1], rz=pz-t.nose[2];
    out[0]=rx*t.u[0]+ry*t.u[1]+rz*t.u[2];
    out[1]=rx*t.a[0]+ry*t.a[1]+rz*t.a[2];
    out[2]=rx*t.b[0]+ry*t.b[1]+rz*t.b[2];
    return out;
  }
  localDistance(px,py,pz,hint,n,lip=0) {
    const t=this.tool, q=this.local(px,py,pz,this.scratch);
    let x=q[0], y=q[1], z=q[2];
    const s=Math.abs(x)>1e-9?sign(x):(hint||1);
    const inv=1/Math.sqrt(1+t.taper*t.taper);
    let d, nx, nz, cap;
    if(lip) {
      // A lip of the cut, on side "lip": the edge is already between the
      // lips, which only meet the cheek of their own side. At the moment of
      // the cut this distance equals the rounded one (both zero).
      // A lip found on the other side of the blade plane (left over from an
      // earlier cut and closed up) is taken at the plane: the distance stays
      // continuous when the edge reaches it.
      // Within 0.1 mm of the plane the lip keeps its own cheek, so the
      // wedge still pushes it aside at the moment of the cut. The normal is
      // the gradient of the distance, so the contact force stays
      // conservative on both sides of that bound.
      const far=-1e-4;
      d=(Math.max(far,lip*x)-t.taper*z)*inv+t.radius; nx=lip*x>far?lip*inv:0; nz=-t.taper*inv;
      cap=lip*x-(t.width/2-t.radius);
      if(cap>d) {d=cap; nx=lip; nz=0;}
      // A loose lip gone round to the other side meets the flank there.
      cap=-lip*x-(t.width/2-t.radius);
      if(cap>d) {d=cap; nx=-lip; nz=0;}
    } else {
      z-=t.radius;
      d=(Math.abs(x)-t.taper*z)*inv;
      nx=s*inv; nz=-t.taper*inv;
      if(z+t.taper*Math.abs(x)<0) {
        const l=Math.hypot(x,z);
        d=l; nx=l>1e-12?x/l:0; nz=l>1e-12?z/l:-1;
      }
      // Cheek cap: the head is no thicker than "width".
      cap=Math.abs(x)-(t.width/2-t.radius);
      if(cap>d) {d=cap; nx=s; nz=0;}
    }
    const e=Math.abs(y)-t.half[1];
    if(d>0 && e>0) {
      const l=Math.hypot(d,e);
      n[0]=(nx*d)/l; n[1]=sign(y)*e/l; n[2]=(nz*d)/l;
      return l-t.radius;
    }
    if(d>=e) {n[0]=nx;n[1]=0;n[2]=nz;}
    else {n[0]=0;n[1]=sign(y);n[2]=0;}
    return Math.max(d,e)-t.radius;
  }

  // ---- Stability ------------------------------------------------------
  // Largest eigenvalue of M^-1 K for the cells, by power iteration on the
  // instantaneous (unrelaxed) tangent, from finite differences of the
  // element forces. The history is saved and restored.
  spectrum(iterations=40) {
    const n=this.nodes, x=this.x, m=this.mass, cn=this.cn, X=this.corners, F=this.cellForce;
    const saved=this.S.slice(), Fs=this.cellF.slice(), Ps=this.cellP.slice();
    const x0=x.slice(0,3*n), f0=new Float64Array(3*n), f1=new Float64Array(3*n);
    let u=new Float64Array(3*n);
    for(let i=0;i<3*n;i++) u[i]=Math.sin(12.9898*i)*43758.5453%1;
    const forces=(out)=>{
      out.fill(0);
      for(let e=0;e<this.cellCount;e++) {
        if(this.eroded[e]) continue;
        for(let p=0;p<8;p++) {const q=cn[8*e+p]; X[3*p]=x[3*q]; X[3*p+1]=x[3*q+1]; X[3*p+2]=x[3*q+2];}
        this.S.set(saved.subarray(STATE*e,STATE*e+STATE),STATE*e);
        element(this.K,this.flat[e],this.S,STATE*e,X,F,0,this.cellF,this.cellP,9*e,this.res);
        for(let p=0;p<8;p++) {const q=cn[8*e+p]; for(let c=0;c<3;c++) out[3*q+c]+=F[3*p+c];}
      }
    };
    forces(f0);
    let lambda=0;
    for(let it=0;it<iterations;it++) {
      let norm=0;
      for(let i=0;i<3*n;i++) norm+=u[i]*u[i]*m[(i/3)|0];
      norm=Math.sqrt(norm);
      const eps=1e-7/norm*Math.sqrt(m.reduce((a,b)=>a+b,0)/n);
      for(let i=0;i<3*n;i++) x[i]=x0[i]+eps*u[i];
      forces(f1);
      const w=new Float64Array(3*n);
      let num=0, den=0;
      for(let i=0;i<3*n;i++) {
        const k=-(f1[i]-f0[i])/eps, mi=m[(i/3)|0];
        w[i]=k/mi; num+=u[i]*k; den+=u[i]*u[i]*mi;
      }
      lambda=num/den;
      let size=0; for(let i=0;i<3*n;i++) size=Math.max(size,Math.abs(w[i]));
      for(let i=0;i<3*n;i++) w[i]/=size;
      u=w;
    }
    x.set(x0);
    this.S.set(saved); this.cellF.set(Fs); this.cellP.set(Ps);
    return lambda*1.05;     // power iteration approaches from below
  }
  // Stable step: 0.6 x 2/omega_max, omega_max^2 bounded by the sum of the
  // cell spectrum (power iteration, once per mesh) and of the stiffest
  // activated interface, tool and block springs on a single node.
  // Recomputed when cracks open. The former per-cell bound (CFL 0.48 on a
  // sum over directions) was 2.6 times more conservative.
  stableStep() {
    const rho=this.options.wood.density, m=this.mass;
    if(this.cellLambda===undefined) this.cellLambda=this.spectrum(80);
    let faces=0;
    for(const c of this.cracks) {
      const f=this.faces[c.face], h=Math.min(this.geo[f.a].h[f.axis],this.geo[f.b].h[f.axis]);
      const k=Math.max(vec.maxAbs(f.law.stiffness),Math.min(300e9,f.modulus/h));
      faces=Math.max(faces,4*k/(rho*h));
    }
    let nodes=0;
    const t=this.tool, b=this.options.block;
    for(let i=0;i<this.nodes;i++) {
      let k=0;
      if(t) k+=t.stiffness*this.area[i];
      if(b && this.support[i]>0) k+=b.stiffness*this.support[i];
      nodes=Math.max(nodes,k/m[i]);
    }
    this.lambdas={cells:this.cellLambda,faces,nodes};
    // 0.6: results within 3 % of a step twice smaller (split-check).
    return (this.options.courant??.6)*2/Math.sqrt(this.cellLambda+faces+nodes);
  }


  // ---- Cracks: activation and node splitting (model.cpp) ---------------
  split(vertex) {
    const incident=Int32Array.from(this.stars.subarray(8*vertex,8*vertex+8),e=>e>=0 && this.eroded[e]?-1:e);
    const group=[0,1,2,3,4,5,6,7];
    for(let i=0;i<8;i++) if(incident[i]>=0)
      for(let d=0;d<3;d++) if(i&(1<<d)) {
        const j=i^(1<<d);
        if(incident[j]<0 || this.faces[this.cface[3*incident[i]+d]].crack>=0) continue;
        const a=group[i], b=group[j];
        for(let q=0;q<8;q++) if(group[q]===b) group[q]=a;
      }
    const weight=new Float64Array(8);
    for(let p=0;p<8;p++) if(incident[p]>=0) {
      const n=this.cn[8*incident[p]+p];
      weight[p]=this.support[n]/this.mass[n];
    }
    const assigned=new Int32Array(8).fill(-1), used=[];
    const rho=this.options.wood.density;
    const sideSum=new Float64Array(8);
    for(let i=0;i<8;i++) if(incident[i]>=0) {
      const e=incident[i];
      let id=assigned[group[i]];
      if(id===-1) {
        const old=this.cn[8*e+i];
        id=old;
        if(used.includes(old)) {
          id=this.nodes++;
          if(id>=this.capacity) throw new Error("Node capacity exceeded");
          for(const arr of [this.X,this.x,this.v,this.f]) arr.copyWithin(3*id,3*old,3*old+3);
          this.lateral[id]=this.lateral[old]; this.lip[id]=this.lip[old];
          this.original[id]=vertex;
        } else used.push(old);
        this.mass[id]=this.area[id]=0;
        assigned[group[i]]=id;
      }
      this.cn[8*e+i]=id;
      const g=this.geo[e], h=g.h;
      this.mass[id]+=rho*g.volume/8;
      this.area[id]+=g.fill*.25*(h[0]*h[1]+h[1]*h[2]+h[2]*h[0])/3;
      this.support[id]=weight[i]*this.mass[id];
      sideSum[group[i]]+=this.center[3*e+this.sideAxis]-this.X[3*id+this.sideAxis];
    }
    for(let q=0;q<8;q++) {
      const id=assigned[q];
      if(id>=0) this.side[id]=Math.abs(sideSum[q])>1e-12?sign(sideSum[q]):0;
    }
  }
  activate(ids) {
    const touched=new Set();
    for(const id of ids) {
      const f=this.faces[id];
      if(f.crack!==-1) continue;
      f.crack=this.cracks.length;
      this.cracks.push({face:id,sample:[new Bond(),new Bond(),new Bond(),new Bond()]});
      for(let i=0;i<4;i++) touched.add(this.original[this.cn[8*f.a+corner(f.axis,1,i)]]);
    }
    if(!touched.size) return;
    this.cracked=this.cracks.length;
    this.lastCrackTime=this.time;
    this.stale=true;      // new springs: recompute the stable step
    for(const v of [...touched].sort((a,b)=>a-b)) this.split(v);
  }
  crackDamage(c) {return .25*(c.sample[0].damage+c.sample[1].damage+c.sample[2].damage+c.sample[3].damage);}

  // Union-find of cells over faces that still carry traction.
  labels() {
    const n=this.cellCount, parent=new Int32Array(n);
    for(let i=0;i<n;i++) parent[i]=i;
    const find=a=>{while(a!==parent[a]){parent[a]=parent[parent[a]];a=parent[a];}return a;};
    for(const f of this.faces)
      if(!this.eroded[f.a] && !this.eroded[f.b] && (f.crack<0 || this.crackDamage(this.cracks[f.crack])<1-1e-10)) parent[find(f.a)]=find(f.b);
    const part=new Int32Array(n);
    for(let i=0;i<n;i++) part[i]=find(i);
    return part;
  }
  components() {
    this.lastSeparated=this.stats.separated;
    const part=this.labels();
    const volumes=new Map();
    for(let i=0;i<this.cellCount;i++) if(!this.eroded[i]) volumes.set(part[i],(volumes.get(part[i])||0)+this.geo[i].volume);
    let biggest=-1, best=-1;
    for(const [k,v] of volumes) if(v>best) {best=v; biggest=k;}
    this.part=part;
    this.debris=[];
    for(let i=0;i<this.cellCount;i++) if(part[i]!==biggest && !this.eroded[i]) this.debris.push(i);
    this.pieces=volumes.size;
    // Split: at least two pieces holding 15 % of the volume each; smaller
    // ones are chips.
    let total=0; for(const v of volumes.values()) total+=v;
    this.major=0; for(const v of volumes.values()) if(v>=.15*total) this.major++;
  }
  fragments() {
    const part=this.part||this.labels(), groups=new Map();
    for(let i=0;i<this.cellCount;i++) {
      if(this.eroded[i]) continue;
      if(!groups.has(part[i])) groups.set(part[i],[]);
      groups.get(part[i]).push(i);
    }
    return [...groups.values()];
  }

  // ---- Forces ----------------------------------------------------------
  triggered(f,a,b) {
    const k=f.axis, PP=this.cellP, FF=this.cellF;
    const P=[0,1,2].map(c=>(PP[9*a+3*k+c]+PP[9*b+3*k+c])/2);
    const s=f.law.strength, threshold=Math.min(s[0],s[1],s[2]);
    if(vec.dot(P,P)<threshold*threshold) return false;
    const i=(k+1)%3, j=(k+2)%3;
    const Fi=[0,1,2].map(c=>FF[9*a+3*i+c]+FF[9*b+3*i+c]), Fj=[0,1,2].map(c=>FF[9*a+3*j+c]+FF[9*b+3*j+c]);
    const t=vec.unit(Fi), n=vec.unit(vec.cross(t,Fj));
    return f.law.index([vec.dot(P,n),vec.dot(P,t),vec.dot(P,vec.cross(n,t))])>=1;
  }

  // ---- Erosion (cells crossed by a cutting edge) ------------------------
  // The cell leaves the model with its mass, stored and dissipated energy
  // and its cracks; they are booked in "eroded" so the balance holds.
  erode(e) {
    if(this.eroded[e]) return;
    const E=this.energy, S=this.S, o=STATE*e, g=this.geo[e], h=g.h, vol=g.volume, v=this.v;
    E.eroded+=this.bulk[e]+this.stab[e]+(S[o+27]+S[o+28])*vol;
    this.eroded[e]=1;
    this.localForce.fill(0,24*e,24*e+24);
    const dm=this.options.wood.density*vol/8, da=g.fill*.25*(h[0]*h[1]+h[1]*h[2]+h[2]*h[0])/3;
    for(let p=0;p<8;p++) {
      const n=this.cn[8*e+p];
      E.eroded+=.5*dm*(v[3*n]**2+v[3*n+1]**2+v[3*n+2]**2);
      this.mass[n]-=dm; this.area[n]=Math.max(0,this.area[n]-da);
      if(this.mass[n]<1e-12) {this.dead[n]=1; this.mass[n]=1; this.area[n]=0; v.fill(0,3*n,3*n+3);}
    }
    // Cracks on its faces stop acting.
    const g3=this.cgrid, dims=this.dims;
    for(let k=0;k<3;k++) for(const sd of [0,1]) {
      let fi=-1;
      if(sd) fi=this.cface[3*e+k];
      else {
        const at=[g3[3*e],g3[3*e+1],g3[3*e+2]]; at[k]--;
        if(at[k]>=0) {const nb=this.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]]; if(nb>=0) fi=this.cface[3*nb+k];}
      }
      if(fi<0) continue;
      const c=this.faces[fi].crack;
      if(c>=0 && !this.cracks[c].dead) {
        const z=this.cracks[c];
        E.eroded+=(z.storedE||0)+(z.lostE||0);
        z.dead=true;
      }
    }
  }

  // ---- Crack front: virtual crack closure (Rybicki & Kanninen 1977;
  // Krueger 2004, Appl. Mech. Rev. 57:109) ------------------------------
  // The stress criterion above needs cells much smaller than the cohesive
  // zone (1 to 3 cm in spruce split along the grain). VCCT gives the
  // energy release rate of a face ahead of a traction-free crack from the
  // force holding its front nodes together and the opening one cell behind,
  // with little mesh dependence. Mixed mode follows Wu (1967) for wood:
  // sqrt(G_I/G_Ic) + G_II/G_IIc + G_III/G_IIIc >= 1. The face then opens as
  // a cohesive crack, which dissipates the fracture energy as before.
  front() {
    const out=new Map(), faces=this.faces;
    // The front is the edge of the split region: behind it, the activated
    // faces (cohesive, possibly still carrying traction); ahead, the
    // intact faces whose nodes are still shared.
    for(const c of this.cracks) {
      const g=faces[c.face];
      for(const [d,sg,f] of this.inPlane(g)) {
        if(f<0) {this.ligament(c,g,d,sg); continue;}
        if(faces[f].crack>=0) continue;
        // g lies at -sg along d from f.
        const G=this.release(faces[f],g,d,-sg,f);
        if(G>(out.get(f)??-1)) out.set(f,G);
      }
    }
    return out;
  }
  // A crack whose front reached a free surface (no face beyond the edge on
  // side sg along d): once the samples away from that edge have failed, the
  // ligament left at the edge has no area and the face is separated. The
  // bonds there are at zero gap (the halves pivot on it), so no stored
  // energy is removed.
  ligament(c,g,d,sg) {
    const k=g.axis, bitIndex=d===(k+1)%3?0:1, edge=sg>0?1:0;
    const s=c.sample;
    for(let p=0;p<4;p++) if(((p>>bitIndex)&1)!==edge && s[p].damage<1) return;
    for(let p=0;p<4;p++) if(s[p].damage<1) s[p].damage=1;
  }
  // In-plane neighbours of face g: [direction, sign, face index or -1].
  inPlane(g) {
    const k=g.axis, list=[], gi=this.cgrid, dims=this.dims;
    for(const d of [(k+1)%3,(k+2)%3]) for(const sg of [-1,1]) {
      const at=[gi[3*g.a],gi[3*g.a+1],gi[3*g.a+2]];
      at[d]+=sg;
      if(at[d]<0 || at[d]>=dims[d]) {list.push([d,sg,-1]); continue;}
      const e=this.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]];
      list.push([d,sg,e<0?-1:this.cface[3*e+k]]);
    }
    return list;
  }
  // Wu index of face f whose cracked neighbour g lies at sign sg along d.
  release(f,g,d,sg,fi) {
    const k=f.axis, e=3-k-d, x=this.x, F=this.localForce, cn=this.cn;
    const bit=sg>0?1:0;
    const frame=this.faceFrame(f);
    const aheadLen=this.geo[f.a].h[d], behindLen=this.geo[g.a].h[d];
    const shift=Math.sqrt(aheadLen/behindLen);
    const plane=this.X[3*cn[8*f.a+(1<<k)]+k];
    let GI=0, GII=0, GIII=0, count=0;
    for(const be of [0,1]) {
      const ca=(1<<k)|(bit<<d)|(be<<e), cb=(bit<<d)|(be<<e);
      const tip=cn[8*f.a+ca];
      if(tip!==cn[8*f.b+cb]) continue;            // already split
      // Behind: the corner of g away from f.
      const back=bit;
      const pa=cn[8*g.a+((1<<k)|(back<<d)|(be<<e))], pb=cn[8*g.b+((back<<d)|(be<<e))];
      if(pa===pb) continue;
      // Closing force: half the difference of the forces from each side.
      const Z=[0,0,0];
      let area=0;
      const v=this.original[tip];
      for(let p=0;p<8;p++) {
        const c=this.stars[8*v+p];
        if(c<0) continue;
        let q=-1;
        for(let r=0;r<8;r++) if(cn[8*c+r]===tip) {q=r; break;}
        if(q<0) continue;
        const sgn=this.center[3*c+k]<plane?-.5:.5;
        Z[0]+=sgn*F[24*c+3*q]; Z[1]+=sgn*F[24*c+3*q+1]; Z[2]+=sgn*F[24*c+3*q+2];
        // Uncracked coplanar faces at this node, on the A side cells.
        if(sgn<0 && (q>>k&1)) {
          const fi2=this.cface[3*c+k];
          if(fi2>=0 && this.faces[fi2].crack<0) area+=.5*this.faces[fi2].area;
        }
      }
      if(area<=0) continue;
      const open=[x[3*pb]-x[3*pa],x[3*pb+1]-x[3*pa+1],x[3*pb+2]-x[3*pa+2]];
      const w=1/(2*area);
      const z0=vec.dot(Z,frame[0]), o0=vec.dot(open,frame[0])*shift;
      if(z0>0 && o0>0) GI+=z0*o0*w;
      GII+=Math.max(0,vec.dot(Z,frame[1])*vec.dot(open,frame[1])*shift)*w;
      GIII+=Math.max(0,vec.dot(Z,frame[2])*vec.dot(open,frame[2])*shift)*w;
      count++;
    }
    if(!count) return 0;
    GI/=count; GII/=count; GIII/=count;
    const c=f.law.energy;
    return Math.sqrt(GI/c[0])+GII/c[1]+GIII/c[2];
  }
  // Deformed face frame: normal, then the two tangents of the face law.
  faceFrame(f) {
    const k=f.axis, i=(k+1)%3, j=(k+2)%3, FF=this.cellF, a=f.a, b=f.b;
    const Fi=[0,1,2].map(c=>FF[9*a+3*i+c]+FF[9*b+3*i+c]), Fj=[0,1,2].map(c=>FF[9*a+3*j+c]+FF[9*b+3*j+c]);
    const t=vec.unit(Fi), n=vec.unit(vec.cross(t,Fj));
    return [n,t,vec.cross(n,t)];
  }

  evaluate(dt) {
    const st=this.stats={toolForce:0,toolSide:0,stopForce:0,minJ:1,maxPressure:0,maxPlastic:this.stats.maxPlastic,
      lostArea:0,separated:0,collisions:0};
    const E=this.energy;
    const keep={friction:E.friction,dashpot:E.dashpot,block:E.block,edge:E.edge,eroded:E.eroded,settle:E.settle};
    for(const k in E) E[k]=0;
    Object.assign(E,keep);
    const x=this.x, cn=this.cn, X=this.corners, out=this.localForce;
    const eroded=this.eroded;
    for(let e=0;e<this.cellCount;e++) {
      if(eroded[e]) continue;
      for(let p=0;p<8;p++) {const n=cn[8*e+p]; X[3*p]=x[3*n]; X[3*p+1]=x[3*n+1]; X[3*p+2]=x[3*n+2];}
      element(this.K,this.flat[e],this.S,STATE*e,X,this.cellForce,dt,
              this.cellF,this.cellP,9*e,this.res);
      out.set(this.cellForce,24*e);
      this.bulk[e]=this.res[0]; this.stab[e]=this.res[1];
    }
    if(this.fracture) {
      const candidate=[], PP=this.cellP, faces=this.faces;
      for(let i=0;i<faces.length;i++) {
        const f=faces[i];
        if(f.crack>=0 || eroded[f.a] || eroded[f.b]) continue;
        const qa=9*f.a+3*f.axis, qb=9*f.b+3*f.axis;
        const p0=PP[qa]+PP[qb], p1=PP[qa+1]+PP[qb+1], p2=PP[qa+2]+PP[qb+2];
        if(p0*p0+p1*p1+p2*p2<f.threshold2) continue;
        if(this.triggered(f,f.a,f.b)) candidate.push(i);
      }
      // Crack front: energetic criterion on the faces ahead of open cracks.
      st.front=0;
      const front=this.front();
      for(const [i,g] of front) {
        if(eroded[faces[i].a] || eroded[faces[i].b]) continue;
        st.front=Math.max(st.front,g);
        if(g>=1 && !candidate.includes(i)) candidate.push(i);
      }
      if(candidate.length) this.activate(candidate);
    }
    for(let e=0;e<this.cellCount;e++) {
      if(eroded[e]) continue;
      const F=this.cellF, q=9*e, S=this.S, o=STATE*e;
      const J=F[q]*(F[q+4]*F[q+8]-F[q+5]*F[q+7])+F[q+1]*(F[q+5]*F[q+6]-F[q+3]*F[q+8])+F[q+2]*(F[q+3]*F[q+7]-F[q+4]*F[q+6]);
      if(!(J>0 && Number.isFinite(this.bulk[e])))
        throw new Error(`Invalid cell ${e} at ${this.time.toFixed(6)} s, J=${J}`);
      st.minJ=Math.min(st.minJ,J);
      st.maxPlastic=Math.max(st.maxPlastic,Math.abs(S[o]),Math.abs(S[o+1]),Math.abs(S[o+2]));
      const vol=this.geo[e].volume;
      E.crushing+=S[o+27]*vol;
      E.relaxation+=S[o+28]*vol;
      E.bulk+=this.bulk[e];
      E.stabilization+=this.stab[e];
    }
    const assemble=()=>{
      const f=this.f;
      f.fill(0,0,3*this.nodes);
      for(let e=0;e<this.cellCount;e++)
        for(let p=0;p<8;p++) {
          const n=cn[8*e+p], q=24*e+3*p;
          f[3*n]+=out[q]; f[3*n+1]+=out[q+1]; f[3*n+2]+=out[q+2];
        }
      this.contacts.length=0;
      for(const c of this.cracks) if(!c.dead) this.cohesive(c);
    };
    assemble();
    if(st.separated!==this.lastSeparated) {
      if(!this.part) this.part=new Int32Array(this.cellCount);
      this.previousPart=this.part;
      this.components();
      const changed=this.debris.length && this.previousPart.some((v,i)=>v!==this.part[i]);
      if(changed) {
        st.separated=0; st.lostArea=0;
        E.interface=E.cracking=E.contact=0;
        assemble();
      }
    }
    if(this.debris.length) this.collideFragments();
    this.previousPart=null;
    this.external();
  }

  cohesive(z) {
    const face=this.faces[z.face], a=face.a, b=face.b, x=this.x, f=this.f, E=this.energy, st=this.stats;
    z.storedE=0; z.lostE=0;
    // Once the pieces have separated the face still carries contact (its
    // windows vanish when the lips have slid a cell apart), so the contact
    // energy stored at that moment is kept, not dropped.
    const k=face.axis, i=(k+1)%3, j=(k+2)%3;
    const left=[], right=[], dx=[];
    const u=[0,0,0], v=[0,0,0];
    for(let p=0;p<4;p++) {
      const l=this.cn[8*a+corner(k,1,p)], r=this.cn[8*b+corner(k,0,p)];
      left.push(l); right.push(r);
      dx.push([x[3*r]-x[3*l],x[3*r+1]-x[3*l+1],x[3*r+2]-x[3*l+2]]);
      for(let c=0;c<3;c++) {
        const mid=(x[3*r+c]+x[3*l+c])*.25;
        u[c]+=mid*((p&1)?1:-1);
        v[c]+=mid*((p&2)?1:-1);
      }
    }
    const uv=vec.cross(u,v);
    const n=vec.unit(uv), t=vec.unit(u), s=vec.cross(n,t);
    const area=face.area*.25;
    const areaRatio=vec.norm(uv)/face.area;
    const blend=clip((areaRatio-.55)/.30,0,1);
    const projection=blend*blend*(3-2*blend);
    const derivative=6*blend*(1-blend)/.30;
    let areaGradient=0;
    const dn=[0,0,0], dtan=[0,0,0];
    const ga=this.geo[a].h;
    const out={stored:0};
    const window=(w)=>{const q=clip(Math.abs(w)-.5,0,1); return [1-q*q*(3-2*q),-6*q*(1-q)*sign(w)];};
    for(let q=0;q<4;q++) {
      const N=[0,0,0,0], diff=[0,0,0];
      for(let p=0;p<4;p++) {
        N[p]=.25*(1+(((p^q)&1)?-GAUSS:GAUSS))*(1+(((p^q)&2)?-GAUSS:GAUSS));
        for(let c=0;c<3;c++) diff[c]+=dx[p][c]*N[p];
      }
      const gap=[vec.dot(n,diff),vec.dot(t,diff),vec.dot(s,diff)];
      const bond=z.sample[q];
      const tr=bond.traction(face.law,gap,out);
      E.interface+=area*out.stored;
      E.cracking+=area*bond.lost;
      z.storedE+=area*out.stored; z.lostE+=area*bond.lost;
      st.lostArea+=area*bond.damage;
      if(gap[0]<0 && projection>0) {
        const [wa,da]=window(gap[1]/ga[i]), [wb,db]=window(gap[2]/ga[j]);
        const stiffness=Math.min(300e9,face.modulus/ga[k]);
        let pressure=-gap[0]*stiffness;
        let w=-.5*gap[0]*pressure;
        areaGradient+=area*w*wa*wb*derivative/face.area;
        pressure*=projection; w*=projection;
        tr[0]-=pressure*wa*wb;
        tr[1]+=w*da*wb/ga[i];
        tr[2]+=w*db*wa/ga[j];
        E.contact+=area*w*wa*wb;
        z.storedE+=area*w*wa*wb;
        if(bond.damage>0 && wa*wb>0) {
          const ids=[], weight=[];
          for(let p=0;p<4;p++) if(left[p]!==right[p]) {
            ids.push(left[p]); weight.push(-N[p]);
            ids.push(right[p]); weight.push(N[p]);
          }
          this.contacts.push({normal:n,ids,weight,normalForce:area*pressure*wa*wb,damping:0,friction:.32*bond.damage,body:false});
        }
      }
      const F=[(n[0]*tr[0]+t[0]*tr[1]+s[0]*tr[2])*area,(n[1]*tr[0]+t[1]*tr[1]+s[1]*tr[2])*area,(n[2]*tr[0]+t[2]*tr[1]+s[2]*tr[2])*area];
      for(let p=0;p<4;p++) for(let c=0;c<3;c++) {
        f[3*left[p]+c]+=F[c]*N[p];
        f[3*right[p]+c]-=F[c]*N[p];
      }
      const ct=vec.cross(t,diff), cd=vec.cross(diff,n);
      for(let c=0;c<3;c++) {
        dn[c]+=(diff[c]*tr[0]+ct[c]*tr[2])*area;
        dtan[c]+=(diff[c]*tr[1]+cd[c]*tr[2])*area;
      }
    }
    if(this.crackDamage(z)>=1-1e-10) st.separated++;
    const nuv=Math.max(1e-14,vec.norm(uv));
    const dnn=vec.dot(dn,n);
    let gn=[(dn[0]-n[0]*dnn)/nuv+n[0]*areaGradient,(dn[1]-n[1]*dnn)/nuv+n[1]*areaGradient,(dn[2]-n[2]*dnn)/nuv+n[2]*areaGradient];
    const dtt=vec.dot(dtan,t), nu=Math.max(1e-14,vec.norm(u));
    const cvg=vec.cross(v,gn);
    const gu=[cvg[0]+(dtan[0]-t[0]*dtt)/nu,cvg[1]+(dtan[1]-t[1]*dtt)/nu,cvg[2]+(dtan[2]-t[2]*dtt)/nu];
    const gv=vec.cross(gn,u);
    for(let p=0;p<4;p++) {
      const su=(p&1)?-.25:.25, sv=(p&2)?-.25:.25;
      for(let c=0;c<3;c++) {
        const val=gu[c]*su+gv[c]*sv;
        f[3*left[p]+c]+=val;
        f[3*right[p]+c]+=val;
      }
    }
  }

  // Block (unilateral, frictional), gravity and axe contact.
  external() {
    const x=this.x, f=this.f, m=this.mass, E=this.energy, st=this.stats, b=this.options.block, t=this.tool;
    for(let id=0;id<this.nodes;id++) {
      if(this.dead[id]) continue;
      f[3*id+2]-=m[id]*GRAVITY;
      E.gravity+=m[id]*GRAVITY*x[3*id+2];
    }
    // Unilateral block: same law as the C++ stop, plus Coulomb friction.
    let count=0;
    for(let id=0;id<this.nodes;id++) {
      const s=this.support[id];
      if(s>0 && x[3*id+2]<0 && x[3*id]*x[3*id]+x[3*id+1]*x[3*id+1]<b.radius*b.radius) {
        const depth=-x[3*id+2], k=b.stiffness*s;
        const reaction=k*depth;
        st.stopForce+=reaction;
        f[3*id+2]+=reaction;
        E.contact+=.5*k*depth*depth;
        this.stopIds[count]=id; this.stopForce[count++]=reaction;
      }
    }
    this.stopCount=count;
    if(!t) return;
    t.fx=-t.mass*GRAVITY*t.u[2]; t.fz=-t.mass*GRAVITY*t.b[2];
    E.gravity+=t.mass*GRAVITY*t.nose[2];
    const n=[0,0,0], q=[0,0,0];
    const reach=t.half[0]+t.radius;
    for(let id=0;id<this.nodes;id++) {
      if(this.dead && this.dead[id]) continue;
      this.local(x[3*id],x[3*id+1],x[3*id+2],q);
      if(q[2]<=0 || Math.abs(q[1])>t.half[1]+t.radius || Math.abs(q[0])>reach || q[2]>t.half[2]) continue;
      const depth=-this.localDistance(x[3*id],x[3*id+1],x[3*id+2],this.side[id],n,this.lip[id]);
      if(depth<=0) continue;
      const k=t.stiffness*this.area[id];
      const im=1/m[id]+(n[0]*n[0]+n[2]*n[2])/t.mass;
      const c=2*t.damping*Math.sqrt(k/im);
      const reaction=k*depth;
      t.fx-=reaction*n[0]; t.fz-=reaction*n[2];
      st.toolForce-=reaction*n[2];
      st.toolSide+=Math.abs(reaction*n[0]);
      const l0=n[0], l1=n[1], l2=n[2];
      for(let c2=0;c2<3;c2++) n[c2]=l0*t.u[c2]+l1*t.a[c2]+l2*t.b[c2];
      f[3*id]+=n[0]*reaction; f[3*id+1]+=n[1]*reaction; f[3*id+2]+=n[2]*reaction;
      st.maxPressure=Math.max(st.maxPressure,reaction/this.area[id]);
      E.contact+=.5*k*depth*depth;
      this.contacts.push({normal:n.slice(),ids:[id],weight:[1],normalForce:reaction,damping:c,friction:t.friction,body:true});
    }
    // The block bites the edge: below its top face the head is stopped
    // plastically. That work is recorded, not tracked in detail.
    if(this.options.block && t.b[2]>.99 && t.nose[2]<-.002 && t.vz<0) {
      E.block+=.5*t.mass*t.vz*t.vz;
      t.vz=0; t.embedded=true;
    }
  }

  // Kick-drift-kick dissipative impulses (contact.cpp). Body velocity has
  // x and z components for the axe.
  // Edge resistance (Atkins 2009, "The Science and Engineering of
  // Cutting"; edge term of wedge-splitting models): where the crack has
  // not run ahead, the rounded edge crushes end grain over its projected
  // width 2 r cos(angle/2), at the longitudinal crushing stress. It acts
  // as a dissipative impulse between the head and the wood under the edge.
  edgeImpulse(dt) {
    const t=this.tool;
    if(!t || !this.edge.length) return;
    const vel=this.v, m=this.mass, x=this.x, E=this.energy;
    const width=2*t.radius/Math.sqrt(1+t.taper*t.taper);
    const stress=t.edgeStress, k=t.cutAxis, U=t.u, B=t.b, q=this.scratch;
    let engaged=0;
    this.edge=this.edge.filter(i=>{
      const f=this.faces[i], ids=[];
      let bottom=Infinity, open=0;
      for(const p of t.far) {
        // Far corners of the face along the strike, on each side.
        const a=this.cn[8*f.a+corner(k,1,p)], b=this.cn[8*f.b+corner(k,0,p)];
        bottom=Math.min(bottom,this.local(x[3*a],x[3*a+1],x[3*a+2],q)[2]);
        open=Math.max(open,(x[3*b]-x[3*a])*U[0]+(x[3*b+1]-x[3*a+1])*U[1]+(x[3*b+2]-x[3*a+2])*U[2]);
        ids.push(a); if(b!==a) ids.push(b);
      }
      if(bottom>0) return false;                    // edge past this face
      if(open>width) return true;                   // crack open ahead: no contact
      let M=0, w=0;
      for(const id of ids) {M+=m[id]; w+=m[id]*(vel[3*id]*B[0]+vel[3*id+1]*B[1]+vel[3*id+2]*B[2]);}
      const u=t.vz-w/M;
      if(u>=0) return true;
      const length=Math.min(this.geo[f.a].fill*this.geo[f.a].h[t.edgeAxis],t.half[1]*2);
      const meff=1/(1/t.mass+1/M);
      const J=Math.min(stress*width*length*dt,-u*meff);
      t.vz+=J/t.mass;
      for(const id of ids) for(let c=0;c<3;c++) vel[3*id+c]-=J/M*B[c];
      E.edge+=J*(-u)-.5*J*J/meff;
      engaged+=stress*width*length;
      return true;
    });
    this.stats.edgeForce=engaged;
  }
  dissipate(dt) {
    this.edgeImpulse(dt);
    const m=this.mass, vel=this.v, t=this.tool, st=this.stats, E=this.energy;
    const blk=this.options.block;
    for(let c=0;c<this.stopCount;c++) {
      const id=this.stopIds[c], N=this.stopForce[c], inv=1/m[id], o=3*id;
      let jn=0;
      const damping=blk.impedance*this.support[id];
      if(-vel[o+2]>0) {
        jn=-vel[o+2]*(-Math.expm1(-damping*dt*inv))/inv;
        const v0=vel[o+2], dv=jn*inv;
        E.dashpot+=-(jn*(v0+.5*dv));
        vel[o+2]+=dv;
      }
      const sx=vel[o], sy=vel[o+1], speed=Math.hypot(sx,sy);
      if(speed<1e-14) continue;
      const J=Math.min(blk.friction*(dt*N+jn),speed*m[id]);
      const dx=-sx/speed, dy=-sy/speed, dv=J*inv;
      E.friction+=-(J*(dx*sx+dy*sy)+.5*J*dv);
      vel[o]+=dx*dv; vel[o+1]+=dy*dv;
    }
    for(const c of this.contacts) {
      let inv=0;
      const v=[0,0,0];
      for(let p=0;p<c.ids.length;p++) {
        const id=c.ids[p], w=c.weight[p];
        inv+=w*w/m[id];
        v[0]+=vel[3*id]*w; v[1]+=vel[3*id+1]*w; v[2]+=vel[3*id+2]*w;
      }
      const body=c.body?1/t.mass:0;
      if(c.body) for(let k=0;k<3;k++) v[k]-=t.vx*t.u[k]+t.vz*t.b[k];
      const apply=(dir,impulse)=>{
        if(impulse===0) return 0;
        const J=[dir[0]*impulse,dir[1]*impulse,dir[2]*impulse];
        for(let p=0;p<c.ids.length;p++) {
          const id=c.ids[p], w=c.weight[p]/m[id];
          vel[3*id]+=J[0]*w; vel[3*id+1]+=J[1]*w; vel[3*id+2]+=J[2]*w;
        }
        let delta=[J[0]*inv,J[1]*inv,J[2]*inv];
        if(c.body) {
          const ju=J[0]*t.u[0]+J[1]*t.u[1]+J[2]*t.u[2], jb=J[0]*t.b[0]+J[1]*t.b[1]+J[2]*t.b[2];
          t.vx-=ju*body; t.vz-=jb*body;
          st.toolForce-=jb/dt;
          for(let k=0;k<3;k++) delta[k]+=(ju*t.u[k]+jb*t.b[k])*body;
        }
        const loss=-(J[0]*(v[0]+delta[0]*.5)+J[1]*(v[1]+delta[1]*.5)+J[2]*(v[2]+delta[2]*.5));
        v[0]+=delta[0]; v[1]+=delta[1]; v[2]+=delta[2];
        return loss;
      };
      let jn=0;
      if(c.damping>0) {
        const nn=c.normal;
        const im=inv+(nn[0]*nn[0]+nn[2]*nn[2])*body;
        if(im>0) {
          jn=Math.max(0,-vec.dot(nn,v))*(-Math.expm1(-c.damping*dt*im))/im;
          E.dashpot+=apply(nn,jn);
        }
      }
      if(c.friction<=0) continue;
      const vn=vec.dot(c.normal,v);
      const slip=[v[0]-c.normal[0]*vn,v[1]-c.normal[1]*vn,v[2]-c.normal[2]*vn];
      const speed=vec.norm(slip);
      if(speed<1e-14) continue;
      const dir=[-slip[0]/speed,-slip[1]/speed,-slip[2]/speed];
      const effective=inv+(dir[0]*dir[0]+dir[2]*dir[2])*body;
      if(effective>0) E.friction+=apply(dir,Math.min(c.friction*(dt*c.normalForce+jn),speed/effective));
    }
  }

  // ---- Fragment contact (debris.cpp) ------------------------------------
  collideFragments() {
    const n=this.cellCount, x=this.x, cn=this.cn;
    if(!this.leaves) {
      let l=1; while(l<n) l*=2;
      this.leaves=l;
      this.boxes=new Float64Array(12*l);
    }
    const L=this.leaves, B=this.boxes;
    B.fill(Infinity);
    for(let i=1;i<2*L;i++) {B[6*i+3]=B[6*i+4]=B[6*i+5]=-Infinity;}
    for(let e=0;e<n;e++) {
      const o=6*(L+e);
      for(let p=0;p<8;p++) {
        const q=3*cn[8*e+p];
        for(let c=0;c<3;c++) {B[o+c]=Math.min(B[o+c],x[q+c]); B[o+3+c]=Math.max(B[o+3+c],x[q+c]);}
      }
    }
    for(let i=L-1;i>=1;i--) for(let c=0;c<3;c++) {
      B[6*i+c]=Math.min(B[12*i+c],B[12*i+6+c]);
      B[6*i+3+c]=Math.max(B[12*i+3+c],B[12*i+9+c]);
    }
    this.debrisSet=new Set(this.debris);
    // Only cells on a crack can meet another piece during the blow.
    for(const e of this.debris) if(this.onCrack(e)) this.visit(e,1);
    for(const [key,o] of this.initialOverlap) {
      if(!o.seen) this.initialOverlap.delete(key); else o.seen=false;
    }
  }
  // Face neighbours in the grid: their contact is the crack face's.
  adjacent(a,b) {
    const g=this.cgrid;
    let d=0;
    for(let c=0;c<3;c++) {const s=Math.abs(g[3*a+c]-g[3*b+c]); if(s>1) return false; d+=s;}
    return d===1;
  }
  onCrack(e) {
    const g=this.cgrid, dims=this.dims;
    for(let k=0;k<3;k++) {
      const f=this.cface[3*e+k];
      if(f>=0 && this.faces[f].crack>=0) return true;
      const at=[g[3*e],g[3*e+1],g[3*e+2]]; at[k]--;
      if(at[k]<0) continue;
      const nb=this.cellAt[(at[2]*dims[1]+at[1])*dims[0]+at[0]];
      if(nb>=0) {const h=this.cface[3*nb+k]; if(h>=0 && this.faces[h].crack>=0) return true;}
    }
    return false;
  }
  visit(e,tree) {
    const B=this.boxes, L=this.leaves, a=6*(L+e), b=6*tree;
    for(let c=0;c<3;c++) if(B[a+3+c]<=B[b+c] || B[a+c]>=B[b+3+c]) return;
    if(tree<L) {this.visit(e,2*tree); this.visit(e,2*tree+1); return;}
    const other=tree-L;
    if(other>=this.cellCount || this.part[e]===this.part[other] || this.adjacent(e,other)) return;
    if(other<e && this.debrisSet.has(other)) return;
    const inside=(p,o)=>p[0]>B[o] && p[1]>B[o+1] && p[2]>B[o+2] && p[0]<B[o+3] && p[1]<B[o+4] && p[2]<B[o+5];
    const sample=(source,target,o)=>{
      for(let p=0;p<8;p++) {
        const q=3*this.cn[8*source+p], pt=[this.x[q],this.x[q+1],this.x[q+2]];
        if(inside(pt,o)) this.pointContact(pt,source,p,target);
      }
      for(let s=0;s<6;s++) {
        const pt=[0,0,0];
        for(let p=0;p<4;p++) {const q=3*this.cn[8*source+corner(s>>1,s&1,p)]; for(let c=0;c<3;c++) pt[c]+=this.x[q+c]*.25;}
        if(inside(pt,o)) this.pointContact(pt,source,s+8,target);
      }
    };
    sample(e,other,b);
    sample(other,e,a);
  }
  pointContact(pt,source,smp,target) {
    const ids=this.cn.subarray(8*target,8*target+8), x=this.x, g=this.geo[target];
    let q=[.5,.5,.5], inv=null, converged=false;
    const weights=new Float64Array(8);
    for(let it=0;it<9;it++) {
      const J=mat.zero(), value=[0,0,0];
      for(let p=0;p<8;p++) {
        const o=3*ids[p];
        const a=(p&1)?q[0]:1-q[0], b=(p&2)?q[1]:1-q[1], c=(p&4)?q[2]:1-q[2];
        weights[p]=a*b*c;
        for(let k=0;k<3;k++) {
          value[k]+=x[o+k]*weights[p];
          J[0][k]+=x[o+k]*((p&1?1:-1)*b*c);
          J[1][k]+=x[o+k]*((p&2?1:-1)*a*c);
          J[2][k]+=x[o+k]*((p&4?1:-1)*a*b);
        }
      }
      if(!(mat.det(J)>.01*g.volume)) return;
      inv=mat.inverse(J);
      const r=vec.sub(pt,value);
      if(vec.dot(r,r)<1e-22) {converged=true;break;}
      q=vec.add(q,mat.apply(inv,r));
      if(Math.max(Math.abs(q[0]-.5),Math.abs(q[1]-.5),Math.abs(q[2]-.5))>1) return;
    }
    if(!converged || !(q[0]>0 && q[1]>0 && q[2]>0 && q[0]<1 && q[1]<1 && q[2]<1)) return;
    const depth=[Math.min(q[0],1-q[0])*g.h[0],Math.min(q[1],1-q[1])*g.h[1],Math.min(q[2],1-q[2])*g.h[2]];
    let k=depth[1]<depth[0]?1:0;
    if(depth[2]<depth[k]) k=2;
    const it=mat.transpose(inv)[k];
    const grad=vec.scale(it,g.h[k]*(q[k]>.5?1:-1));
    const normal=vec.unit(grad);
    const stiffness=50e9*g.volume/(g.h[k]*(smp<8?16:4));
    let compression=depth[k];
    const key=source+","+smp+","+target;
    // A pair first met at the moment the pieces change (newly separated,
    // or an old fragment meeting a newly separated one) starts from its
    // current overlap: nothing is released by the relabelling itself.
    if(this.previousPart && !this.initialOverlap.has(key))
      this.initialOverlap.set(key,{depth:compression,seen:true});
    const o=this.initialOverlap.get(key);
    if(o) {o.seen=true; o.depth=Math.min(o.depth,compression); compression-=o.depth;}
    const pressure=compression*stiffness;
    this.energy.contact+=.5*pressure*compression;
    const F=vec.scale(grad,pressure);
    let im=0;
    const cids=[], cw=[];
    const count=smp<8?1:4;
    for(let p=0;p<count;p++) {
      const id=this.cn[8*source+(smp<8?smp:corner((smp-8)>>1,smp%2,p))];
      const w=1/count;
      for(let c=0;c<3;c++) this.f[3*id+c]+=F[c]*w;
      im+=w*w/this.mass[id];
      cids.push(id); cw.push(w);
    }
    for(let p=0;p<8;p++) {
      const id=ids[p];
      for(let c=0;c<3;c++) this.f[3*id+c]-=F[c]*weights[p];
      im+=weights[p]**2/this.mass[id];
      cids.push(id); cw.push(-weights[p]);
    }
    this.contacts.push({normal,ids:cids,weight:cw,normalForce:vec.norm(F),
      damping:im>0?.45*vec.norm(grad)*Math.sqrt(stiffness/im):0,friction:.32,body:false});
    this.stats.collisions++;
  }

  // ---- Time integration --------------------------------------------------
  updateKinetic() {
    let k=0;
    const v=this.v, m=this.mass;
    for(let i=0;i<this.nodes;i++) k+=.5*m[i]*(v[3*i]**2+v[3*i+1]**2+v[3*i+2]**2);
    this.energy.kinetic=k;
    const t=this.tool;
    this.energy.body=t?.5*t.mass*(t.vx*t.vx+t.vz*t.vz):0;
    if(!Number.isFinite(this.total())) throw new Error("Non-finite energy");
  }
  total() {
    const E=this.energy;
    return E.kinetic+E.body+E.bulk+E.stabilization+E.crushing+E.relaxation+E.interface+E.cracking
      +E.contact+E.friction+E.dashpot+E.gravity+E.block+E.edge+E.eroded+E.settle;
  }
  step(dt=this.dt) {
    const n=this.nodes, v=this.v, x=this.x, f=this.f, m=this.mass, t=this.tool;
    for(let i=0;i<n;i++) {const h=.5*dt/m[i]; v[3*i]+=f[3*i]*h; v[3*i+1]+=f[3*i+1]*h; v[3*i+2]+=f[3*i+2]*h;}
    if(this.options.fixed) for(let i=0;i<n;i++) if(this.fixed[i]) {v[3*i]=v[3*i+1]=v[3*i+2]=0;}
    if(t) {t.vx+=t.fx*.5*dt/t.mass; t.vz+=t.fz*.5*dt/t.mass;}
    for(let i=0;i<3*n;i++) x[i]+=v[i]*dt;
    if(t) {
      for(let k=0;k<3;k++) t.nose[k]+=(t.vx*t.u[k]+t.vz*t.b[k])*dt;
      if(t.embedded) t.vz=Math.max(0,t.vz);
    }
    this.time+=dt;
    this.cutting();
    this.evaluate(dt);
    for(let i=0;i<n;i++) {const h=.5*dt/m[i]; v[3*i]+=f[3*i]*h; v[3*i+1]+=f[3*i+1]*h; v[3*i+2]+=f[3*i+2]*h;}
    if(t) {
      t.vx+=t.fx*.5*dt/t.mass; t.vz+=t.fz*.5*dt/t.mass;
      if(t.embedded) t.vz=Math.max(0,t.vz);
      t.peak=Math.max(t.peak,this.stats.toolForce);
    }
    this.dissipate(dt);
    if(this.options.fixed) for(let i=0;i<n;i++) if(this.fixed[i]) {v[3*i]=v[3*i+1]=v[3*i+2]=0;}
    this.updateKinetic();
    if(this.stale) {this.stale=false; this.dt=this.stableStep();}
  }
  // Largest speed of the wood relative to a rigid motion is not needed:
  // the explicit phase ends when nothing changes any more (see Splitter).
  maxSpeed() {
    let s=0; const v=this.v;
    for(let i=0;i<this.nodes;i++) s=Math.max(s,v[3*i]**2+v[3*i+1]**2+v[3*i+2]**2);
    return Math.sqrt(s);
  }
  toolContact() {
    // Fragments currently touched by the head.
    const t=this.tool, set=new Set();
    if(!t) return set;
    const part=this.part||this.labels();
    for(const c of this.contacts) if(c.body) {
      const id=c.ids[0];
      // find a cell of this node
      const cell=this.nodeCell?.[id];
      if(cell!==undefined) set.add(part[cell]);
    }
    return set;
  }
}
