// Port of the Sylva C++ wood law (src/material.cpp, include/sylva/material.hpp).
// SI units. Material axes: R (index 0), L (index 1), T (index 2).
// Shear components are indexed by the missing axis: LT, TR, RL.
// Vectors are [x,y,z]. Matrices are arrays of three columns.

export const vec={
  dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
  add:(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],
  sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],
  scale:(a,s)=>[a[0]*s,a[1]*s,a[2]*s],
  mul:(a,b)=>[a[0]*b[0],a[1]*b[1],a[2]*b[2]],
  inv:a=>[1/a[0],1/a[1],1/a[2]],
  cross:(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
  norm:a=>Math.sqrt(a[0]*a[0]+a[1]*a[1]+a[2]*a[2]),
  unit(a){const n=Math.max(1e-14,vec.norm(a));return [a[0]/n,a[1]/n,a[2]/n];},
  maxAbs:a=>Math.max(Math.abs(a[0]),Math.abs(a[1]),Math.abs(a[2]))
};
export const mat={
  identity:()=>[[1,0,0],[0,1,0],[0,0,1]],
  zero:()=>[[0,0,0],[0,0,0],[0,0,0]],
  // M*v with columns.
  apply:(m,v)=>[m[0][0]*v[0]+m[1][0]*v[1]+m[2][0]*v[2],
                m[0][1]*v[0]+m[1][1]*v[1]+m[2][1]*v[2],
                m[0][2]*v[0]+m[1][2]*v[1]+m[2][2]*v[2]],
  mul:(a,b)=>[mat.apply(a,b[0]),mat.apply(a,b[1]),mat.apply(a,b[2])],
  transpose:m=>[[m[0][0],m[1][0],m[2][0]],[m[0][1],m[1][1],m[2][1]],[m[0][2],m[1][2],m[2][2]]],
  det:m=>vec.dot(m[0],vec.cross(m[1],m[2])),
  cofactor:m=>[vec.cross(m[1],m[2]),vec.cross(m[2],m[0]),vec.cross(m[0],m[1])],
  inverse(m){
    const c=mat.cofactor(m), d=1/mat.det(m), t=mat.transpose(c);
    return t.map(col=>col.map(v=>v*d));
  }
};

export class Hardening {
  constructor(yieldStress,saturation,exponent,slope,onset,densification) {
    Object.assign(this,{yieldStress,saturation,exponent,slope,onset,densification});
  }
  resistance(p) {
    return this.yieldStress+this.saturation*(1-Math.exp(-this.exponent*p))+this.slope*p
      +this.densification*Math.max(0,p-this.onset)**2;
  }
  derivative(p) {
    return this.saturation*this.exponent*Math.exp(-this.exponent*p)+this.slope
      +2*this.densification*Math.max(0,p-this.onset);
  }
}

// Clear spruce defaults of the C++ engine (Wood in material.hpp).
export function spruce() {
  return {
    density:450,
    young:[830e6,12e9,545e6],
    shear:[550e6,55e6,500e6],
    poisson:[.42,.42,.42],             // nu_LR, nu_LT, nu_RT
    crush:[new Hardening(4.58e6,1.0e6,50,5e6,.42,650e6),
           new Hardening(50e6,4e6,40,25e6,.24,1.5e9),
           new Hardening(4.25e6,.9e6,50,4e6,.42,650e6)],
    tensile:[2.75e6,50e6,3.28e6],
    sliding:[6.5e6,1.54e6,6.5e6],
    modeI:[240,12e3,240],              // J/m²
    modeII:[900,740,900],
    relaxation:[.017,.01174561,.03698547],
    tau:[.0015,.00016,.000013],
    rateGain:.22, rateScale:20,
    barrier:3e9, minVolume:.27
  };
}

export function compliance(w) {
  const s=vec.inv(w.young);
  const rl=-w.poisson[0]*s[1], lt=-w.poisson[1]*s[1], rt=-w.poisson[2]*s[0];
  return [[s[0],rl,rt],[rl,s[1],lt],[rt,lt,s[2]]];
}

export function validate(w) {
  for(let i=0;i<3;i++) {
    const h=w.crush[i];
    for(const a of [w.young[i],w.shear[i],w.tensile[i],w.sliding[i],w.modeI[i],w.modeII[i],
                    h.yieldStress,w.density,w.tau[i],w.rateScale])
      if(!(a>0 && Number.isFinite(a))) throw new RangeError("Invalid wood property");
    for(const a of [h.saturation,h.exponent,h.slope,h.onset,h.densification,
                    w.relaxation[i],w.rateGain,w.barrier,w.minVolume])
      if(!(a>=0 && Number.isFinite(a))) throw new RangeError("Invalid hardening or damping");
  }
  const s=compliance(w);
  if(!(s[0][0]*s[1][1]>s[0][1]**2 && mat.det(s)>0 && w.minVolume<1))
    throw new RangeError("Non-positive definite compliance or invalid volume limit");
}

// History of one material point. Flat for cheap copies.
export function freshState() {
  return {plastic:[0,0,0],previous:[0,0,0],previousShear:[0,0,0],
    viscous:[[0,0,0],[0,0,0],[0,0,0]],viscousShear:[[0,0,0],[0,0,0],[0,0,0]],
    crushedWork:0,heat:0};
}

// Backward-Euler consistency for one axis, bracketed Newton (as in C++).
function increment(h,p,driving,modulus,gain,rdt) {
  const excess=driving-h.resistance(p);
  if(excess<=0) return 0;
  let lo=0, hi=excess/modulus;
  let d=excess/(modulus+h.derivative(p));
  for(let k=0;k<48;k++) {
    const inv=1/(d+rdt);
    const y=h.resistance(p+d);
    const a=1+gain*d*inv;
    const f=y*a+modulus*d-driving;
    if(Math.abs(f)<1e-12*driving) break;
    if(f>0) hi=d; else lo=d;
    const next=d-f/(modulus+h.derivative(p+d)*a+y*gain*rdt*inv*inv);
    d=(next>lo && next<hi)?next:(lo+hi)*.5;
  }
  return d;
}

export class Law {
  constructor(w=spruce()) {
    validate(w);
    this.wood=w;
    this.C=mat.inverse(compliance(w));
  }
  // F: deformation gradient whose columns are the images of R, L, T.
  // Returns first Piola stress P (columns), normal stresses, shear
  // tractions and the stored energy density.
  update(F,s,dt) {
    const w=this.wood, C=this.C;
    const l=[vec.norm(F[0]),vec.norm(F[1]),vec.norm(F[2])];
    const e=[l[0]-1+s.plastic[0],l[1]-1+s.plastic[1],l[2]-1+s.plastic[2]];
    const g=[vec.dot(F[1],F[2]),vec.dot(F[2],F[0]),vec.dot(F[0],F[1])];
    const fraction=[0,0,0], offset=[0,0,0];
    let b=0;
    for(let i=0;i<3;i++) {
      const a=dt/(2*w.tau[i]+dt), wi=w.relaxation[i];
      fraction[i]=a;
      b+=wi*(1-a);
      for(let k=0;k<3;k++) offset[k]+=(s.viscous[i][k]*(1-2*a)+s.previous[k]*a)*wi;
    }
    const stress=mat.apply(C,[e[0]*(1+b)-offset[0],e[1]*(1+b)-offset[1],e[2]*(1+b)-offset[2]]);
    if(stress[0]<-w.crush[0].yieldStress || stress[1]<-w.crush[1].yieldStress ||
       stress[2]<-w.crush[2].yieldStress) {
      const dp=[0,0,0];
      for(let iter=0;iter<36;iter++) {
        let change=0;
        for(let i=0;i<3;i++) {
          const M=(1+b)*C[i][i];
          const d=increment(w.crush[i],s.plastic[i],M*dp[i]-stress[i],M,
                            dt>0?w.rateGain:0,dt>0?w.rateScale*dt:1);
          const delta=d-dp[i];
          for(let k=0;k<3;k++) stress[k]+=C[i][k]*(1+b)*delta;
          dp[i]=d;
          change=Math.max(change,Math.abs(delta));
        }
        if(change<1e-13) break;
      }
      for(let k=0;k<3;k++) {s.plastic[k]+=dp[k]; e[k]+=dp[k];}
      s.crushedWork-=vec.dot(stress,dp);
    }
    const G=w.shear;
    const tangent=[G[0]*g[0],G[1]*g[1],G[2]*g[2]];
    let stored=.5*(vec.dot(e,mat.apply(C,e))+vec.dot(g,tangent));
    const quadratic=(r,t)=>vec.dot(r,mat.apply(C,r))+G[0]*t[0]*t[0]+G[1]*t[1]*t[1]+G[2]*t[2]*t[2];
    for(let i=0;i<3;i++) {
      const a=fraction[i], wi=w.relaxation[i];
      if(!wi) continue;
      const vi=s.viscous[i], vs=s.viscousShear[i];
      const u=[e[0]+s.previous[0]-2*vi[0],e[1]+s.previous[1]-2*vi[1],e[2]+s.previous[2]-2*vi[2]];
      const v=[g[0]+s.previousShear[0]-2*vs[0],g[1]+s.previousShear[1]-2*vs[1],g[2]+s.previousShear[2]-2*vs[2]];
      for(let k=0;k<3;k++) {vi[k]+=u[k]*a; vs[k]+=v[k]*a;}
      const r=[e[0]-vi[0],e[1]-vi[1],e[2]-vi[2]], t=[g[0]-vs[0],g[1]-vs[1],g[2]-vs[2]];
      s.heat+=.5*wi*a*(1-a)*quadratic(u,v);
      for(let k=0;k<3;k++) tangent[k]+=G[k]*t[k]*wi;
      stored+=.5*wi*quadratic(r,t);
    }
    s.previous=e.slice();
    s.previousShear=g.slice();
    const q=tangent;
    const n=[stress[0]/l[0],stress[1]/l[1],stress[2]/l[2]];
    const P=[[0,0,0],[0,0,0],[0,0,0]];
    for(let k=0;k<3;k++) {
      P[0][k]=F[0][k]*n[0]+F[1][k]*q[2]+F[2][k]*q[1];
      P[1][k]=F[1][k]*n[1]+F[2][k]*q[0]+F[0][k]*q[2];
      P[2][k]=F[2][k]*n[2]+F[0][k]*q[1]+F[1][k]*q[0];
    }
    const deficit=w.minVolume-mat.det(F);
    if(deficit>0) {
      const cof=mat.cofactor(F);
      for(let c=0;c<3;c++) for(let k=0;k<3;k++) P[c][k]-=cof[c][k]*w.barrier*deficit;
      stored+=.5*w.barrier*deficit*deficit;
    }
    return {P,normal:stress,tangent,stored};
  }
}

// Co-rotating mixed-mode cohesive law. Components: opening, slip t1, slip t2.
export class Interface {
  constructor(strength,energy,peakFraction=.2) {
    this.strength=strength; this.energy=energy; this.peakFraction=peakFraction;
    this.failureGap=[2*energy[0]/strength[0],2*energy[1]/strength[1],2*energy[2]/strength[2]];
    this.stiffness=[0,1,2].map(i=>strength[i]/this.failureGap[i]/peakFraction);
  }
  index(t) {
    const a=Math.max(0,t[0])/this.strength[0], b=t[1]/this.strength[1], c=t[2]/this.strength[2];
    return a*a+b*b+c*c;
  }
}
export class Bond {
  constructor() {this.damage=0; this.lost=0;}
  // Returns traction; out.stored receives the potential.
  traction(m,gap,out) {
    const gx=Math.max(0,gap[0]), gy=gap[1], gz=gap[2];
    out.stored=0;
    if(this.damage>=1) return [0,0,0];
    const fg=m.failureGap;
    const r=Math.sqrt((gx/fg[0])**2+(gy/fg[1])**2+(gz/fg[2])**2);
    const k=m.stiffness;
    const elastic=[k[0]*gx,k[1]*gy,k[2]*gz];
    const w=.5*(gx*elastic[0]+gy*elastic[1]+gz*elastic[2]);
    const a=m.peakFraction;
    if(r>a) {
      const d=Math.min(1,(r-a)/(r*(1-a)));
      if(d>this.damage) {
        const old=a/(1-this.damage*(1-a));
        this.lost+=w*a*(Math.min(1,r)-old)/((1-a)*r*r);
        this.damage=d;
      }
    }
    out.stored=w*(1-this.damage);
    const s=1-this.damage;
    return [elastic[0]*s,elastic[1]*s,elastic[2]*s];
  }
}

// Orthotropic face law for the face normal to mesh axis k (faceLaw in model.cpp).
// B: columns are the wood axes R, L, T expressed in mesh coordinates.
export function faceLaw(w,B,k) {
  const Bt=mat.transpose(B);
  const n=Bt[k], t1=Bt[(k+1)%3], t2=Bt[(k+2)%3];
  const effective=(d,limit)=>1/vec.norm([d[0]/limit[0],d[1]/limit[1],d[2]/limit[2]]);
  return new Interface([effective(n,w.tensile),effective(t2,w.sliding),effective(t1,w.sliding)],
                       [effective(n,w.modeI),effective(t2,w.modeII),effective(t1,w.modeII)]);
}
