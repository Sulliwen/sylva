// Felling with an axe: horizontal blows across the grain of a standing
// trunk, repeated until the remaining section gives way.
//
// The finite element segment is a length of trunk around the cut, clamped
// at the stump below and at the rest of the tree above (far too heavy to
// move during a blow). Each blow uses the cutting model of the log
// (log.js): a cohesive surface is inserted on the blade plane as the edge
// reaches it and costs the fracture energy across the grain (modeI L,
// about 12 kJ/m², Jeronimidis 1980; Atkins 2009); the edge crushes the
// fibres it pushes sideways; the cheeks wedge the lips apart along the
// grain, where the wood is stiffest, and rub on them. The axe stops in a
// few centimetres and stays clamped when friction exceeds the wedge's
// self-release (mu > tan(angle/2)).
//
// Between blows the axe is pulled out with the force the clamped cheeks
// require, the wood comes to rest, and loose pieces (chips split off along
// the grain between two kerfs) fall away. The tree falls when the weakest
// remaining section can no longer carry the tree's weight and the moment
// of its lean: fully plastic section, compression on the fall side
// (crush L), tension on the other (tensile L).
import {Log,GRAVITY} from "./log.js";
import {spruce,Hardening} from "./law.js";

// Green spruce for a standing tree. Ratios green / 12 % moisture from the
// Wood Handbook (FPL-GTR-282, table 5-3a, Sitka spruce): modulus 0.79,
// compression parallel and perpendicular 0.48, shear strength 0.66,
// tension perpendicular 0.65; tension parallel 0.8 (Kretschmann and Green
// 1996). Fracture energies kept. Density with the water of green wood.
export function greenSpruce() {
  const w=spruce(), c=.48;
  const soft=h=>new Hardening(h.yieldStress*c,h.saturation*c,h.exponent,h.slope*c,h.onset,h.densification);
  return {...w,density:750,
    young:w.young.map(v=>v*.79), shear:w.shear.map(v=>v*.79),
    crush:w.crush.map(soft),
    tensile:[w.tensile[0]*.65,w.tensile[1]*.8,w.tensile[2]*.65],
    sliding:w.sliding.map(v=>v*.66)};
}

// fine: across the trunk (strike direction); along: along the grain in the
// cut zone (spacing of the blow planes); across: along the edge.
export const trunkLevels=[
  {fine:.006,along:.01,across:.016,growth:1.4,ceiling:.04},
  {fine:.004,along:.007,across:.011,growth:1.3,ceiling:.03}
];

export function fellingAxe() {
  // Felling axe: thinner bit than a splitting axe, green wood friction.
  return {mass:1.6,speed:11,angle:25,width:.03,edge:.09,length:.13,radius:.0003,friction:.4};
}

export function treeDefaults() {
  // Green Norway spruce; centre of mass at about 0.35 of the height for a
  // trunk of form factor 0.45 with its crown.
  return {height:15,lean:4,form:.45,density:750,centre:.35};
}

function spaced(lo,hi,fine) {
  // Uniform, about "fine", between lo and hi.
  const out=[];
  const n=Math.max(1,Math.round((hi-lo)/fine));
  for(let i=0;i<=n;i++) out.push(lo+(hi-lo)*i/n);
  return out;
}
function grow(list,bound,fine,growth,ceiling) {
  // Extend list (sorted) to bound, cells growing from fine.
  const dir=Math.sign(bound-(dir0(list,bound)));
  function dir0(l,b) {return b>l[l.length-1]?l[l.length-1]:l[0];}
  let d=fine*growth;
  if(dir>0) {
    while(list[list.length-1]<bound-1e-9) {list.push(Math.min(bound,list[list.length-1]+d)); d=Math.min(ceiling,d*growth);}
    if(list.length>2 && bound-list[list.length-2]<.4*(list[list.length-2]-list[list.length-3])) list.splice(list.length-2,1);
  } else {
    while(list[0]>bound+1e-9) {list.unshift(Math.max(bound,list[0]-d)); d=Math.min(ceiling,d*growth);}
    if(list.length>2 && list[1]-bound<.4*(list[2]-list[1])) list.splice(1,1);
  }
  return list;
}

export class Trunk extends Log {
  // radius, height (segment), cut: [low, high] fine zone of the cut,
  // level.
  constructor(opts={}) {
    const R=opts.radius??.1, H=opts.height??.5, cut=opts.cut??[.18,.32];
    const L=typeof opts.level==="object"?opts.level:trunkLevels[opts.level??0];
    // Across the trunk (x, the strike direction): fine all the way, the
    // notch can go past the pith.
    const x=spaced(-R,R,L.fine);
    const ny=Math.max(4,2*Math.round(R/L.across));
    const y=Array.from({length:ny+1},(_,j)=>-R+2*R*j/ny);
    const z=grow(grow(spaced(cut[0],cut[1],L.along),0,L.along,L.growth,L.ceiling),H,L.along,L.growth,L.ceiling);
    super({radius:R,length:H,grid:{x,y,z},block:null,wood:opts.wood||greenSpruce(),
      fixed:(X,Y,Z)=>Z<1e-9||Z>H-1e-9,...(opts.options||{})});
    this.sideAxis=2;
    this.tree={...treeDefaults(),...(opts.tree||{})};
    this.zone=cut;
    this.blows=0; this.lost={volume:0,mass:0,chips:0};
  }
  planes() {
    return this.grid.z.filter(z=>z>this.zone[0]-1e-9 && z<this.zone[1]+1e-9);
  }
  snap(z) {
    let best=this.grid.z[1];
    for(const g of this.planes()) if(Math.abs(g-z)<Math.abs(best-z)) best=g;
    return best;
  }
  // One horizontal blow at height z, from side -1 (-x bark) or +1.
  chop(axe,z,side=-1) {
    const a=axe;
    z=this.snap(z);
    const u=[0,0,1], A=[0,-side,0], B=[side,0,0];   // b = u x a, strike along -b
    // Nose 0.4 mm outside the outermost wood in the head's footprint.
    const out=this.boundAlong(z,a,side)[0];
    const nose=[out+side*.0004,0,z];
    this.tool={nose,half:[a.width/2,a.edge/2,a.length],radius:a.radius,
      taper:Math.tan(a.angle*Math.PI/360),width:a.width,mass:a.mass,vx:0,vz:-a.speed,fx:0,fz:0,
      stiffness:80e9,damping:.2,friction:a.friction,start:this.time,embedded:false,peak:0,stopped:-1,
      u,a:A,b:B,cutAxis:2,edgeAxis:1,
      // Far corners of an axis-2 face along the strike (x bit is p&1).
      far:side<0?[1,3]:[0,2],
      // The edge pushes the fibres sideways: crushing across the grain.
      edgeStress:this.options.wood.crush[0].yieldStress,
      side,plane:z};
    this.cut=[]; this.edge=[];
    const g=this.cgrid;
    for(let i=0;i<this.faces.length;i++) {
      const f=this.faces[i];
      if(f.axis!==2 || f.crack>=0 || this.eroded[f.a] || this.eroded[f.b]) continue;
      const plane=this.grid.z[g[3*f.a+2]+1];
      if(Math.abs(plane-z)>1e-9) continue;
      const y0=this.grid.y[g[3*f.a+1]], y1=this.grid.y[g[3*f.a+1]+1];
      if(y1<-a.edge/2 || y0>a.edge/2) continue;
      this.cut.push(i);
    }
    this.blows++;
    this.dt=this.stableStep();
    this.evaluate(0);
    this.updateKinetic();
    this.referenceEnergy=this.total();
  }
  boundAlong(z,a,dir) {
    // Outermost x of the wood in the head's footprint, on side dir.
    const x=this.x;
    let best=dir<0?Infinity:-Infinity;
    for(let i=0;i<this.nodes;i++) {
      if(this.dead[i]) continue;
      if(Math.abs(x[3*i+2]-z)>a.width/2+.002 || Math.abs(x[3*i+1])>a.edge/2) continue;
      best=dir<0?Math.min(best,x[3*i]):Math.max(best,x[3*i]);
    }
    return [best];
  }
  // Depth of the edge past the bark it started from.
  depth() {
    const t=this.tool;
    if(!t) return 0;
    const R=this.options.radius;
    return t.side<0?t.nose[0]+R:R-t.nose[0];
  }
  // Deepest point of the cut, from the bark on either side: faces of the
  // blade planes that are fully open, and eroded cells.
  notch() {
    const R=this.options.radius, g=this.cgrid;
    let d=0;
    for(const f of this.faces) {
      if(f.axis!==2) continue;
      const open=this.eroded[f.a] || this.eroded[f.b] || (f.crack>=0 && this.crackDamage(this.cracks[f.crack])>=.99);
      if(!open) continue;
      const x0=this.grid.x[g[3*f.a]], x1=this.grid.x[g[3*f.a]+1];
      d=Math.max(d,x0<0?R+x1:R-x0);
    }
    return Math.min(d,2*R);
  }
  // Pull needed to start the head moving backwards (+b) from the contact
  // forces on it: normal component plus Coulomb friction at each contact,
  // plus its weight along b.
  pullForce() {
    const t=this.tool;
    if(!t) return 0;
    let P=t.mass*GRAVITY*t.b[2];
    for(const c of this.contacts) {
      if(!c.body) continue;
      const n=c.normal, N=c.normalForce;
      const nb=n[0]*t.b[0]+n[1]*t.b[1]+n[2]*t.b[2];
      P+=N*(nb+t.friction*Math.sqrt(Math.max(0,1-nb*nb)));
    }
    return Math.max(0,P);
  }
  // Clamp of the cheeks: sum of normal forces.
  clamp() {
    let N=0;
    for(const c of this.contacts) if(c.body) N+=c.normalForce;
    return N;
  }
  // Take the head out (quasi-statically: no energy given to the wood).
  extract() {
    const force=this.pullForce();
    this.removeTool();
    return force;
  }
  // Bring the wood to rest: kinetic damping (Cundall), the standard way to
  // reach static equilibrium with an explicit scheme. Velocities are zeroed
  // at each peak of kinetic energy; what is taken away stands for the
  // damping during the seconds between blows.
  relax(steps=3000,tolerance=2e-4) {
    let prev=0, done=0;
    for(let s=0;s<steps;s++) {
      this.step();
      const k=this.energy.kinetic;
      if(k<prev) {
        this.energy.settle+=k;
        this.v.fill(0,0,3*this.nodes);
        this.updateKinetic();
        this.referenceEnergy=this.total();
        prev=0;
        if(k<tolerance) {if(++done>=3) return s;}
        else done=0;
        continue;
      }
      prev=k;
    }
    return steps;
  }
  // Pieces held by no clamped node fall away: chips. Their cells leave the
  // model; volume and mass are counted as lost.
  // keep(cells): true for a loose piece that stays in the model for now.
  chips(keep=null) {
    this.components();
    const part=this.part, held=new Set(), groups=new Map();
    for(let e=0;e<this.cellCount;e++) {
      if(this.eroded[e]) continue;
      if(!groups.has(part[e])) groups.set(part[e],[]);
      groups.get(part[e]).push(e);
      for(let p=0;p<8;p++) if(this.fixed[this.cn[8*e+p]]) {held.add(part[e]); break;}
    }
    const out=[], rho=this.options.wood.density;
    for(const [k,cells] of groups) {
      if(held.has(k) || keep?.(cells)) continue;
      let vol=0;
      const c=[0,0,0], v=[0,0,0];
      for(const e of cells) {
        const w=this.geo[e].volume; vol+=w;
        for(let d=0;d<3;d++) c[d]+=w*this.center[3*e+d];
        for(let p=0;p<8;p++) {const n=this.cn[8*e+p]; for(let d=0;d<3;d++) v[d]+=w/8*this.v[3*n+d];}
      }
      for(let d=0;d<3;d++) {c[d]/=vol; v[d]/=vol;}
      out.push({cells,volume:vol,mass:rho*vol,center:c,velocity:v});
      for(const e of cells) this.erode(e);
      this.lost.volume+=vol; this.lost.mass+=rho*vol; this.lost.chips++;
    }
    if(out.length) {
      this.components();
      this.dt=this.stableStep();
      this.updateKinetic();
      this.referenceEnergy=this.total();
    }
    return out;
  }
  // Weakest horizontal section in the cut zone against the tree's weight
  // and lean. Faces carry in proportion to their remaining cohesion.
  // fall: direction the tree leans (-1 toward -x, +1 toward +x).
  section(fall=-1) {
    const T=this.tree, w=this.options.wood, R=this.options.radius;
    const sc=w.crush[1].yieldStress, st=w.tensile[1];
    const mass=T.density*T.form*Math.PI*R*R*T.height;
    const W=mass*GRAVITY, e=T.centre*T.height*Math.sin(T.lean*Math.PI/180);
    const M=W*e;
    const g=this.cgrid, planes=new Map();
    for(const f of this.faces) {
      if(f.axis!==2 || this.eroded[f.a] || this.eroded[f.b]) continue;
      const z=this.grid.z[g[3*f.a+2]+1];
      if(z<this.zone[0]-1e-9 || z>this.zone[1]+1e-9) continue;
      const keep=f.crack<0?1:1-this.crackDamage(this.cracks[f.crack]);
      if(keep<=0) continue;
      if(!planes.has(z)) planes.set(z,[]);
      // Position along the fall direction (compression side positive).
      planes.get(z).push([fall*this.center[3*f.a],f.area*keep]);
    }
    let worst=null;
    for(const z of this.planes()) {
      const list=(planes.get(z)||[]).sort((a,b)=>b[0]-a[0]);
      let area=0; for(const [,a] of list) area+=a;
      // Fully plastic: compression sc on the fall side of the neutral axis,
      // tension st beyond. Find the axis where the axial force equals W.
      let comp=0, best=null;
      for(let i=0;i<=list.length;i++) {
        const N=sc*comp-st*(area-comp);
        if(N>=W) {
          // Neutral axis inside element i-1: split it for N=W exactly.
          const [s,a]=list[i-1], need=(W+st*area)/(sc+st)-(comp-a);
          let Mp=0;
          for(let j=0;j<i-1;j++) Mp+=sc*list[j][1]*list[j][0];
          Mp+=sc*need*s-st*(a-need)*s;
          for(let j=i;j<list.length;j++) Mp-=st*list[j][1]*list[j][0];
          best=Mp; break;
        }
        if(i<list.length) comp+=list[i][1];
      }
      const capacity=best===null?0:best;     // null: crushed under W
      const ratio=M/Math.max(capacity,1e-9);
      // Hinge: the edge of the remaining section on the fall side.
      const edge=list.length?fall*list[0][0]:0;
      if(!worst || ratio>worst.ratio) worst={z,area,capacity,ratio,hinge:edge};
    }
    return {weight:W,mass,moment:M,...worst,fall,falls:worst.ratio>=1};
  }
}
