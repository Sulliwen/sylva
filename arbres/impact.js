// Hammer blow on a standing trunk. The trunk is rigid at the scale of
// the blow: only a local crush zone under the face deforms. Each cell of the
// bark surface behaves as a short column loaded across the grain, with the
// transverse crushing law fitted to Aalto specimen 1 (src/material.cpp,
// Wood::coupon). Plastic strain persists between blows.

// Norway spruce, compression perpendicular to grain, effective uniaxial fit.
export const law={E:177.288e6,yield:1.12276e6,sat:1.41904e6,rate:222.032,
  slope:4.39477e6,onset:.42,dens:650e6};
// Partial-area loading: wood beside the footprint helps carry the load.
// Order of magnitude of kc,90 in EN 1995-1-1.
export const support=1.5;
// Depth of wood that shares the crushing under a 50 mm face.
export const zone=.05;
export const faceRadius=.025;
export const cell=.005;

// Basic densities (dry mass / green volume) are typical values. Only the
// spruce law is measured. Others scale it by (density ratio)^2, a common
// rule for strength across the grain: an extrapolation, not a calibration.
export const species=[
  {id:"epicea",name:"Épicéa",latin:"Picea abies",density:380,radius:.16,height:17,fn:.35,calibrated:true},
  {id:"pin",name:"Pin sylvestre",latin:"Pinus sylvestris",density:420,radius:.15,height:16,fn:.4},
  {id:"bouleau",name:"Bouleau",latin:"Betula pendula",density:490,radius:.12,height:14,fn:.5},
  {id:"chene",name:"Chêne",latin:"Quercus robur",density:560,radius:.2,height:15,fn:.45}
].map(s=>({...s,factor:(s.density/380)**2}));

function resist(p,k) {
  const l=law;
  const over=Math.max(0,p-l.onset);
  return k*(l.yield+l.sat*(1-Math.exp(-l.rate*p))+l.slope*p+l.dens*over*over);
}
function slope(p,k) {
  const l=law;
  return k*(l.sat*l.rate*Math.exp(-l.rate*p)+l.slope+2*l.dens*Math.max(0,p-l.onset));
}
// Stress for a total strain e with plastic strain p, updated in place.
// Elastic unloading, plastic loading with backward-Euler return mapping.
function stress(e,state,i,k) {
  const E=law.E*k, p=state[i];
  let s=E*(e-p);
  if(s<=0) return 0;
  const y=support*resist(p,k);
  if(s<=y) return s;
  let d=0;
  for(let n=0;n<30;n++) {
    const f=E*(e-p-d)-support*resist(p+d,k);
    if(Math.abs(f)<1e-3) break;
    d+=f/(E+support*slope(p+d,k));
    if(d<0) d=0;
  }
  state[i]=p+d;
  return E*(e-p-d);
}

// Surface of one trunk band: plastic strain per 5 mm cell, around and along.
export class Bark {
  constructor(radius,low=.3,high=2.1) {
    this.radius=radius;
    this.low=low; this.high=high;
    this.cols=Math.round(2*Math.PI*radius/cell);
    this.rows=Math.round((high-low)/cell);
    this.dth=2*Math.PI/this.cols;
    this.dz=(high-low)/this.rows;
    this.plastic=new Float32Array((this.rows+1)*this.cols);
  }
  dent(i) {return this.plastic[i]*zone;}
  // Cells under the face, centred on angle th and height z.
  footprint(th,z) {
    const out=[], R=this.radius;
    const j0=Math.round(th/this.dth), i0=Math.round((z-this.low)/this.dz);
    const nj=Math.ceil(faceRadius/(R*this.dth))+1, ni=Math.ceil(faceRadius/this.dz)+1;
    for(let i=i0-ni;i<=i0+ni;i++) {
      if(i<0 || i>this.rows) continue;
      for(let dj=-nj;dj<=nj;dj++) {
        const j=((j0+dj)%this.cols+this.cols)%this.cols;
        const a=(j0+dj)*this.dth-th;
        const u=R*Math.sin(a), v=this.low+i*this.dz-z;
        if(u*u+v*v>faceRadius*faceRadius) continue;
        out.push({k:i*this.cols+j,a,area:R*this.dth*Math.cos(a)*this.dz});
      }
    }
    return out;
  }
}

// Strike at angle th and height z, along the inward normal, with normal
// speed v (m/s) and head mass m (kg). Returns the force history and the
// rebound. The trunk does not move during the ~1 ms contact.
export function strike(bark,th,z,v,m,kind,dt=1e-6) {
  const k=kind.factor, cells=bark.footprint(th,z);
  if(!cells.length || v<=0) return null;
  const R=bark.radius;
  // Distance of each cell surface from the first point the face reaches.
  const level=cells.map(c=>(R-bark.dent(c.k))*Math.cos(c.a));
  const top=Math.max(...level);
  const gap=level.map(s=>top-s);
  const start=cells.map(c=>bark.plastic[c.k]);
  let x=0,u=v,t=0,peak=0,work=0,area=0,step=0;
  const trace=[[0,0]];
  while(t<.02) {
    let F=0,touch=0;
    for(let n=0;n<cells.length;n++) {
      const d=x-gap[n];
      if(d<=0) continue;
      const s=stress(start[n]+d/zone,bark.plastic,cells[n].k,k);
      if(s>0) {F+=s*cells[n].area;touch+=cells[n].area;}
    }
    u-=F/m*dt;
    const dx=u*dt;
    work+=F*dx;
    x+=dx;
    t+=dt;
    if(F>peak) {peak=F;area=touch;}
    if(++step%20===0) trace.push([t,F]);
    if(u<0 && F===0) break;
  }
  trace.push([t,0]);
  let deepest=0;
  for(const c of cells) deepest=Math.max(deepest,bark.dent(c.k));
  const rebound=Math.max(0,-u);
  const energy=.5*m*v*v;
  return {
    speed:v,energy,peak,duration:t,trace,rebound,
    restitution:rebound/v,
    absorbed:energy-.5*m*rebound*rebound,
    impulse:m*(v+rebound),
    dent:deepest,
    pressure:area?peak/area:0
  };
}

// First bending mode of the standing tree as a cantilever, with the
// Rayleigh shape 1-cos(pi z / 2H). Green wood about 900 kg/m3 with the
// crown. Returns the top amplitude (m) for impulse J at height z.
export function sway(kind,J,z) {
  const H=kind.height, mass=900*Math.PI*kind.radius**2*H*.5;
  const shape=1-Math.cos(Math.PI*z/(2*H));
  const modal=mass*(1.5-4/Math.PI);
  return J*shape/(modal*2*Math.PI*kind.fn);
}
