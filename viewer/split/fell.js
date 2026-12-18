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
  {fine:.004,along:.007,across:.011,growth:1.3,ceiling:.03},
  // Real time: about 1,400 cells, a blow in half a second on a graphics card.
  {fine:.0129,along:.0175,across:.0225,growth:1.6,ceiling:.06,band:.007}
];

// The cheeks drive ahead of them a band of wood crushed across the grain to
// about half its size. Whatever the mesh, that band is one cell thick along
// the grain, so the work it takes grows with the cell. "band" is the
// thickness the crushing strengths stand for: they are scaled by
// band / along (crack band method, Bažant and Oh 1983), here to the cells of
// the fine level. See docs/validation.md.
function banded(wood,L) {
  if(!L.band) return wood;
  const c=L.band/L.along;
  const soft=h=>new Hardening(h.yieldStress*c,h.saturation*c,h.exponent,h.slope*c,h.onset,h.densification*c);
  return {...wood,crush:[soft(wood.crush[0]),wood.crush[1],soft(wood.crush[2])]};
}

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

// Plastic moment about the trunk axis of a section that also carries the
// weight W: compression sc on the fall side of the neutral axis, tension st
// beyond. list: [position toward the fall, area], from the fall side.
// null when the section is crushed under W.
function plastic(list,W,sc,st) {
  let area=0, comp=0;
  for(const [,a] of list) area+=a;
  for(let i=0;i<=list.length;i++) {
    const N=sc*comp-st*(area-comp);
    if(N>=W) {
      // Neutral axis inside element i-1: split it for N=W exactly.
      const [s,a]=list[i-1], need=(W+st*area)/(sc+st)-(comp-a);
      let Mp=0;
      for(let j=0;j<i-1;j++) Mp+=sc*list[j][1]*list[j][0];
      Mp+=sc*need*s-st*(a-need)*s;
      for(let j=i;j<list.length;j++) Mp-=st*list[j][1]*list[j][0];
      return Mp;
    }
    if(i<list.length) comp+=list[i][1];
  }
  return null;
}
// Area, centroid and second moments about it of faces [x, y, area, hx, hy].
function moments(rows) {
  let A=0, cx=0, cy=0, Ix=0, Iy=0;
  for(const [x,y,a] of rows) {A+=a; cx+=a*x; cy+=a*y;}
  if(A>0) {cx/=A; cy/=A;}
  for(const [x,y,a,hx,hy] of rows) {Ix+=a*((x-cx)**2+hx*hx/12); Iy+=a*((y-cy)**2+hy*hy/12);}
  return {area:A,centre:[cx,cy],I:[Ix,Iy]};
}
// Length over which a notch weakens the trunk beyond its own height, in
// depths of the remaining wood: the stress needs that length to spread
// back over the whole section (fitted on the finite elements, see
// docs/validation.md).
const SPREAD=2;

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
    let y=Array.from({length:ny+1},(_,j)=>-R+2*R*j/ny);
    if(L.band) {
      // Large cells: lines at the corners of the edge, or its footprint
      // depends on the diameter.
      const b=Math.min(.045,R/2), n=2*Math.max(1,Math.round(b/L.across)), side=Math.max(1,Math.round((R-b)/(1.2*L.across)));
      const rim=Array.from({length:side},(_,j)=>b+(R-b)*(j+1)/side);
      y=[...rim.map(v=>-v).reverse(),...Array.from({length:n+1},(_,j)=>-b+2*b*j/n),...rim];
    }
    const z=grow(grow(spaced(cut[0],cut[1],L.along),0,L.along,L.growth,L.ceiling),H,L.along,L.growth,L.ceiling);
    super({radius:R,length:H,grid:{x,y,z},block:null,fill:!!L.band,wood:banded(opts.wood||greenSpruce(),L),
      fixed:(X,Y,Z)=>Z<1e-9||Z>H-1e-9,...(opts.options||{})});
    this.sideAxis=2;
    this.quick=!!L.band;
    // The edge meets the wood itself, not the band.
    this.edgeStress=(opts.wood||greenSpruce()).crush[0].yieldStress;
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
  // Where the middle of the edge can land across the trunk: mesh lines, not
  // too close to the rim.
  offsets() {return this.grid.y.filter(y=>Math.abs(y)<=.62*this.options.radius);}
  // One horizontal blow at height z, from side -1 (-x bark) or +1, the
  // middle of the edge at y. Returns false when the head meets no wood.
  chop(axe,z,side=-1,y=0) {
    const a=axe;
    z=this.snap(z);
    y=this.offsets().reduce((b,v)=>Math.abs(v-y)<Math.abs(b-y)?v:b,0);
    const u=[0,0,1], A=[0,-side,0], B=[side,0,0];   // b = u x a, strike along -b
    this.markLips(z);
    // Nose 0.4 mm short of the first contact.
    const out=this.firstContact(z,a,side,y);
    if(out===null) return false;
    const nose=[out+side*.0004,y,z];
    this.tool={nose,half:[a.width/2,a.edge/2,a.length],radius:a.radius,
      taper:Math.tan(a.angle*Math.PI/360),width:a.width,mass:a.mass,vx:0,vz:-a.speed,fx:0,fz:0,
      stiffness:80e9,damping:.2,friction:a.friction,start:this.time,embedded:false,peak:0,stopped:-1,
      u,a:A,b:B,cutAxis:2,edgeAxis:1,
      // Far corners of an axis-2 face along the strike (x bit is p&1).
      far:side<0?[1,3]:[0,2],
      // The edge pushes the fibres sideways: crushing across the grain.
      edgeStress:this.edgeStress,
      side,plane:z};
    this.cut=[]; this.edge=[];
    const g=this.cgrid;
    for(let i=0;i<this.faces.length;i++) {
      const f=this.faces[i];
      if(f.axis!==2 || f.crack>=0 || this.eroded[f.a] || this.eroded[f.b]) continue;
      const plane=this.grid.z[g[3*f.a+2]+1];
      if(Math.abs(plane-z)>1e-9) continue;
      // Cut where the middle of the face is under the edge.
      const j=g[3*f.a+1], mid=(this.grid.y[j]+this.grid.y[j+1])/2;
      if(Math.abs(mid-y)>a.edge/2+1e-9) continue;
      this.cut.push(i);
    }
    this.blows++;
    this.dt=this.stableStep();
    this.evaluate(0);
    // Old splinters in the way: start a little further back.
    for(let i=0;i<30 && this.energy.contact>.2;i++) {nose[0]+=side*.001; this.evaluate(0);}
    this.updateKinetic();
    this.referenceEnergy=this.total();
    return true;
  }
  // Lips of the plane about to be struck: its nodes held by cells of one
  // side only. Those of a kerf at another height lie wholly beside the
  // blade: kept as lips, they would be pushed through the head.
  markLips(z) {
    this.lip.fill(0,0,this.nodes);
    const sides=new Uint8Array(this.nodes);
    for(let e=0;e<this.cellCount;e++) {
      if(this.eroded[e]) continue;
      for(let p=0;p<8;p++) {
        const n=this.cn[8*e+p];
        if(Math.abs(this.X[3*n+2]-z)<1e-9) sides[n]|=p>>2?1:2;     // cell below or above
      }
    }
    for(let i=0;i<this.nodes;i++) if(sides[i]===1) this.lip[i]=-1; else if(sides[i]===2) this.lip[i]=1;
  }
  // x of the nose when the head, coming from side dir, first touches the
  // wood: a node beside the blade plane meets the cheek once the nose is
  // past it. Nothing happens before, along a kerf already open.
  firstContact(z,a,dir,y) {
    const x=this.x, taper=Math.tan(a.angle*Math.PI/360);
    let best=Infinity;
    for(let i=0;i<this.nodes;i++) {
      if(this.dead[i]) continue;
      const u=x[3*i+2]-z, dz=Math.abs(u), lip=this.lip[i];
      if(dz>a.width/2 || Math.abs(x[3*i+1]-y)>a.edge/2+1e-6) continue;
      // A lip that has closed past the plane is met by the edge itself.
      const back=Math.max(0,lip?lip*u:dz-a.radius)/taper;
      if(back<a.length) best=Math.min(best,-dir*x[3*i]+back);
    }
    return best<Infinity?-dir*best:null;
  }
  // Depth of the edge past the bark it started from.
  depth() {
    const t=this.tool;
    if(!t) return 0;
    const R=Math.sqrt(this.options.radius**2-t.nose[1]**2);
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
  // True area of the trunk over the area of its cells, which large cells
  // miss by a few percent.
  roundness() {
    let A=0; const g=this.cgrid;
    for(const f of this.faces) if(f.axis===2 && g[3*f.a+2]===0) A+=f.area;
    return Math.PI*this.options.radius**2/A;
  }
  // Wood left on each horizontal plane of the cut zone: faces [x, y, area,
  // hx, hy], carrying in proportion to their remaining cohesion.
  // uncut: the planes as they were.
  remaining(uncut=false) {
    const g=this.cgrid, planes=new Map(), whole=this.quick?this.roundness():1;
    for(const f of this.faces) {
      if(f.axis!==2) continue;
      const z=this.grid.z[g[3*f.a+2]+1];
      if(z<this.zone[0]-1e-9 || z>this.zone[1]+1e-9) continue;
      let keep=1;
      if(!uncut) {
        if(this.eroded[f.a] || this.eroded[f.b]) continue;
        if(f.crack>=0) keep=1-this.crackDamage(this.cracks[f.crack]);
        if(keep<=0) continue;
      }
      if(!planes.has(z)) planes.set(z,[]);
      const h=this.geo[f.a].h;
      planes.get(z).push([this.center[3*f.a],this.center[3*f.a+1],f.area*keep*whole,h[0],h[1]]);
    }
    return planes;
  }
  // Weakest horizontal section in the cut zone against the tree's weight
  // and lean, at rest (the tree in motion: hinge() and stem.js).
  // fall: direction the tree leans (-1 toward -x, +1 toward +x).
  section(fall=-1) {
    const T=this.tree, w=this.options.wood, R=this.options.radius;
    const sc=w.crush[1].yieldStress, st=w.tensile[1];
    const mass=T.density*T.form*Math.PI*R*R*T.height;
    const W=mass*GRAVITY, e=T.centre*T.height*Math.sin(T.lean*Math.PI/180);
    const M=W*e;
    const planes=this.remaining();
    let worst=null;
    for(const z of this.planes()) {
      // Position along the fall direction (compression side positive).
      const list=(planes.get(z)||[]).map(r=>[fall*r[0],r[2]]).sort((a,b)=>b[0]-a[0]);
      let area=0; for(const [,a] of list) area+=a;
      const best=plastic(list,W,sc,st);
      const capacity=best===null?0:best;     // null: crushed under W
      // Nothing left to balance the weight (section crushed, or too far
      // behind the axis): the tree goes, even with no lean at all.
      const ratio=capacity>0?M/capacity:Infinity;
      // Hinge: the edge of the remaining section on the fall side.
      const edge=list.length?fall*list[0][0]:0;
      if(!worst || ratio>worst.ratio) worst={z,area,capacity,ratio,hinge:edge};
    }
    return {weight:W,mass,moment:M,...worst,fall,falls:worst.ratio>=1};
  }
  // The cut as a hinge under the tree (stem.js), in the two vertical planes
  // of bending (0: along x, the strike direction; 1: along y):
  // stiffness (N.m/rad): each plane of the zone is a length of trunk with
  //   the second moment of what is left of it; the weakest one counts over
  //   SPREAD times its depth more. Infinity for an uncut trunk.
  // rest (rad): rotation the weight gives the hinge on its own, the wood
  //   left being off the axis of the tree (positive: centroid toward +).
  // limit (N.m): plastic moments about the trunk axis against tipping
  //   toward - and toward +, of the weakest plane for each.
  // pivot: centroid of the plane with the least wood, and its faces.
  hinge() {
    const T=this.tree, w=this.options.wood, R=this.options.radius;
    const sc=w.crush[1].yieldStress, st=w.tensile[1];
    const W=T.density*T.form*Math.PI*R*R*T.height*GRAVITY, EI=w.young[1]*Math.PI*R**4/4;
    const left=this.remaining(), all=this.remaining(true), gz=this.grid.z, full=Math.PI*R*R;
    const flex=[0,0], turn=[0,0], weak=[null,null], limit=[[Infinity,Infinity],[Infinity,Infinity]];
    let least=null;
    for(const z of this.planes()) {
      const i=gz.findIndex(v=>Math.abs(v-z)<1e-9), dz=(gz[i+1]-gz[i-1])/2;
      const rows=left.get(z)||[], now=moments(rows), ref=moments(all.get(z));
      const area=now.area/ref.area;
      if(!least || area<least.area) least={z,area,centre:now.centre,rows};
      for(const k of [0,1]) {
        for(const s of [0,1]) {
          const list=rows.map(r=>[(s?1:-1)*r[k],r[2]]).sort((a,b)=>b[0]-a[0]);
          limit[k][s]=Math.min(limit[k][s],plastic(list,W,sc,st)??-Infinity);
        }
        // Second moment left, as a share of the uncut plane's.
        const share=now.I[k]/ref.I[k], c=now.centre[k];
        if(!(share>1e-9)) {flex[k]=Infinity; continue;}
        flex[k]+=dz*(1/share-1)/EI; turn[k]+=dz*W*c/(share*EI);
        if(!weak[k] || share<weak[k].share) weak[k]={share,c,depth:R*Math.sqrt(3*share/area)};
      }
    }
    for(const k of [0,1]) if(weak[k] && flex[k]<Infinity) {
      const {share,c,depth}=weak[k];
      flex[k]+=SPREAD*depth*(1/share-1)/EI;
      if(share<1-1e-9) turn[k]+=SPREAD*depth*W*c/(share*EI);
    }
    return {weight:W,
      stiffness:flex.map(f=>f===Infinity?0:f>0?1/f:Infinity),
      rest:turn.map((v,k)=>flex[k]===Infinity?0:v),
      limit,
      area:least.area,
      pivot:[...least.centre,least.z],
      faces:least.rows.map(r=>[r[0],r[1]])};
  }
}
