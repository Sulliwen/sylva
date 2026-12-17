// Axe blows on a standing trunk, reduced model for real time. Each blow is
// fitted to the finite element runs of Sylva's felling mode (viewer/split/
// fell.js: orthotropic green spruce, cohesive cut across the grain, steel
// cheeks with friction), where the head was simulated millisecond by
// millisecond. Those runs show:
//  - the energy a blow leaves in the wood grows with the depth reached D:
//    a constant part (cutting the fibres at the edge) per metre of new cut,
//    and a part growing with D (the cheeks wedging the lips apart along
//    the grain and rubbing on them), so  E = A (D1 - D0) + B (D1² - D0²)/2
//    for a blow that takes the kerf from D0 to D1;
//  - the head is pushed back by the lips (restitution about 0.2) and does
//    not stay planted;
//  - wood between two kerfs a few centimetres apart breaks out.
// The tree falls when its weakest section can no longer carry its weight
// and lean: fully plastic section, compression on the fall side, tension on
// the other, as in fell.js.

// Fit to the finite element runs (felling axe 1.6 kg, 25°, friction 0.4,
// 9 cm edge, green spruce, trunk 18 cm). See docs/validation.md.
export const fit={A:3771,B:173470,restitution:.25,edge:.09,angle:25};

// Green Norway spruce along the grain: crushing and tension strengths of
// fell.js (Wood Handbook green / 12 % ratios).
export const along={compression:24e6,tension:40e6};

// Removal: wood between two kerfs of the same face closer than this.
export const chipSpan=.07;

const TAU=2*Math.PI;
const wrap=a=>((a%TAU)+TAU)%TAU;
const gap=(a,b)=>{const d=Math.abs(wrap(a)-wrap(b)); return Math.min(d,TAU-d);};

export class Trunk {
  // radius (m), kind.factor scales the cutting resistance (density ratio
  // squared, an extrapolation for species other than spruce).
  constructor(radius,kind) {
    this.radius=radius; this.kind=kind;
    this.kerfs=[];      // {z, th, depth}
    this.blocks=[];     // removed wood: {z0, z1, th, depth}
    this.removed=0;     // m³
    this.blows=0;
  }
  reset() {this.kerfs=[]; this.blocks=[]; this.removed=0; this.blows=0;}
  // Kerf already at this height and face, if any.
  find(th,z) {
    let best=null;
    for(const k of this.kerfs) if(Math.abs(k.z-z)<.008 && gap(k.th,th)<.17 && (!best || k.depth>best.depth)) best=k;
    return best;
  }
  // Depth to which the lip on side "side" (-1 below the kerf, +1 above)
  // has broken out.
  lip(th,z,side) {
    let d=0;
    for(const b of this.blocks) if(gap(b.th,th)<.17 && Math.abs((side<0?b.z1:b.z0)-z)<.008) d=Math.max(d,b.depth);
    return d;
  }
  // Depth already open at (th, z): an older kerf, or a removed block.
  open(th,z) {
    let d=0;
    for(const b of this.blocks) if(z>=b.z0-1e-9 && z<=b.z1+1e-9 && gap(b.th,th)<.17) d=Math.max(d,b.depth);
    return d;
  }
  // One blow of energy E (J) at angle th (outward normal toward the
  // woodcutter) and height z. Returns what happened.
  blow(th,z,energy) {
    const k=this.kind.factor, A=fit.A*k, B=fit.B*k;
    const e=fit.restitution, kept=energy*(1-e*e);
    let kerf=this.find(th,z);
    const D0=Math.max(kerf?kerf.depth:0,this.open(th,z));
    // The cheek term comes from the two lips, half each. A lip whose wood
    // has broken out (a block above or below the kerf) only touches the
    // cheek beyond the bottom of the block: that is why an open notch
    // deepens faster.
    const lips=[this.lip(th,z,-1),this.lip(th,z,1)];
    const work=D=>A*(D-D0)+lips.reduce((s,b)=>s+B/2*(Math.max(0,D-b)**2-Math.max(0,D0-b)**2)/2,0);
    let lo=D0, hi=2*this.radius;
    if(work(hi)<=kept) lo=hi;
    else for(let i=0;i<60;i++) {const m=(lo+hi)/2; if(work(m)<kept) lo=m; else hi=m;}
    const D1=lo;
    if(!kerf) {kerf={z,th,depth:0}; this.kerfs.push(kerf);}
    kerf.depth=D1; kerf.th=th;
    this.blows++;
    const chips=this.breakOut(kerf);
    const force=d=>A+lips.reduce((s,b)=>s+B/2*Math.max(0,d-b),0);   // resistance (N) at depth d
    return {energy,kept,rebound:e,from:D0,depth:D1,cut:D1-D0,chips,force,peak:force(D1)};
  }
  // Wood between this kerf and another of the same face breaks out down to
  // the shallower of the two.
  breakOut(kerf) {
    const out=[];
    for(const o of this.kerfs) {
      if(o===kerf || gap(o.th,kerf.th)>.17) continue;
      const span=Math.abs(o.z-kerf.z);
      if(span<.009 || span>chipSpan) continue;
      const depth=Math.min(o.depth,kerf.depth);
      const z0=Math.min(o.z,kerf.z), z1=Math.max(o.z,kerf.z);
      const already=this.blocks.filter(b=>b.z0<=z0+1e-9 && b.z1>=z1-1e-9 && gap(b.th,kerf.th)<.17)
        .reduce((m,b)=>Math.max(m,b.depth),0);
      if(depth<=already+.002) continue;
      const volume=(z1-z0)*(this.segment(depth)-this.segment(already));
      this.blocks.push({z0,z1,th:kerf.th,depth});
      this.removed+=volume;
      out.push({z0,z1,depth,volume,th:kerf.th});
    }
    return out;
  }
  // Area of the part of the cross-section beyond depth d from the bark,
  // within the width of the edge.
  segment(d) {
    const R=this.radius, w=fit.edge/2, n=48;
    let a=0;
    for(let i=0;i<n;i++) {
      const s=R-d+(i+.5)*d/n;                 // distance from the centre along the normal
      const half=Math.min(w,Math.sqrt(Math.max(0,R*R-s*s)));
      a+=2*half*d/n;
    }
    return a;
  }
  // Is the point (x, y) of the cross-section at height z still wood that
  // carries load? x, y in the trunk frame (y = sin th side).
  carries(x,y,z,plane) {
    const R=this.radius, w=fit.edge/2;
    const inside=(th,depth)=>{const c=Math.cos(th), s=Math.sin(th), n=x*c+y*s, t=-x*s+y*c; return n>=R-depth && Math.abs(t)<=w;};
    for(const k of this.kerfs) if(Math.abs(k.z-plane)<1e-6 && inside(k.th,k.depth)) return false;
    for(const b of this.blocks) if(z>=b.z0 && z<=b.z1 && inside(b.th,b.depth)) return false;
    return true;
  }
  // Weakest plane against the weight and lean of the tree. mass (kg),
  // height H (m), lean (rad) toward the deepest cut.
  section(mass,H,lean) {
    const R=this.radius, cell=.004, W=mass*9.81, e=.4*H*Math.sin(lean), M=W*e;
    const f=this.kind.density/380;     // along the grain: linear in density (extrapolation)
    const sc=along.compression*f, st=along.tension*f;
    // Fall toward the deepest kerf.
    let deepest=null;
    for(const k of this.kerfs) if(!deepest || k.depth>deepest.depth) deepest=k;
    if(!deepest) return {ratio:0,falls:false};
    const fx=Math.cos(deepest.th), fy=Math.sin(deepest.th);
    let worst={ratio:0,falls:false};
    for(const plane of new Set(this.kerfs.map(k=>k.z))) {
      const list=[];
      let area=0;
      for(let x=-R+cell/2;x<R;x+=cell) for(let y=-R+cell/2;y<R;y+=cell) {
        if(x*x+y*y>R*R || !this.carries(x,y,plane,plane)) continue;
        list.push(x*fx+y*fy); area+=cell*cell;
      }
      list.sort((a,b)=>b-a);
      const a=cell*cell;
      // Neutral axis where compression minus tension carries W.
      const need=(W+st*area)/(sc+st);
      let comp=0, Mp=0, i=0;
      for(;i<list.length && comp+a<=need;i++) {comp+=a; Mp+=sc*a*list[i];}
      if(i===list.length) {worst={plane,ratio:Infinity,falls:true,hinge:0,fx,fy}; break;}
      const part=need-comp;
      Mp+=sc*part*list[i]-st*(a-part)*list[i];
      for(let j=i+1;j<list.length;j++) Mp-=st*a*list[j];
      const ratio=M/Math.max(Mp,1e-9);
      if(ratio>worst.ratio) worst={plane,ratio,falls:ratio>=1,hinge:list[0]??0,fx,fy,area,capacity:Mp,moment:M};
    }
    return worst;
  }
}
