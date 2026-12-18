// The standing tree as a beam, for what the felling model holds still: the
// tree above the computed length of trunk. A blow lasts a few milliseconds
// and the tree is far too heavy to move meanwhile, but it does move
// afterwards, and it stands on what the notch leaves.
//
// Euler-Bernoulli beam clamped in the ground, bending in the two vertical
// planes (x: the strike direction, y: along the edge). The notch is a
// hinge: a rotational spring at the cut, elastic up to the plastic moments
// of the remaining section (fell.js), then yielding. The weight of the tree
// acts through the geometric stiffness (it lowers the stiffness as the tree
// tips: a hinge too soft lets the tree go under its own weight).
//
// Only what the notch changes is computed. The tree as drawn, leaning
// toward -x, is the equilibrium of the uncut tree: its lean enters as the
// moment the uncut trunk carried at the cut.
const G=9.81;
const SUB=1/240;                // time step (s), implicit (Newmark, average acceleration)

// Dense LU with partial pivoting, in place. Returns the pivots.
function factor(A,n) {
  const piv=new Int32Array(n);
  for(let k=0;k<n;k++) {
    let p=k, best=Math.abs(A[k*n+k]);
    for(let i=k+1;i<n;i++) {const v=Math.abs(A[i*n+k]); if(v>best) {best=v; p=i;}}
    piv[k]=p;
    if(p!==k) for(let j=0;j<n;j++) {const t=A[k*n+j]; A[k*n+j]=A[p*n+j]; A[p*n+j]=t;}
    const d=A[k*n+k];
    if(!d) continue;
    for(let i=k+1;i<n;i++) {
      const f=A[i*n+k]/=d;
      if(f) for(let j=k+1;j<n;j++) A[i*n+j]-=f*A[k*n+j];
    }
  }
  return piv;
}
function solve(A,piv,n,b) {
  // The rows were exchanged whole: all the exchanges first.
  for(let k=0;k<n;k++) {const p=piv[k]; if(p!==k) {const t=b[k]; b[k]=b[p]; b[p]=t;}}
  for(let k=0;k<n;k++) {
    const v=b[k];
    if(v) for(let i=k+1;i<n;i++) b[i]-=A[i*n+k]*v;
  }
  for(let k=n-1;k>=0;k--) {
    let v=b[k];
    for(let j=k+1;j<n;j++) v-=A[k*n+j]*b[j];
    b[k]=v/A[k*n+k];
  }
  return b;
}
function times(A,n,x,out) {
  for(let i=0;i<n;i++) {let s=0; const r=i*n; for(let j=0;j<n;j++) s+=A[r+j]*x[j]; out[i]=s;}
  return out;
}

export class Stem {
  // radius: of the trunk at the foot (m). height: of the tree. base: top of
  // the computed length of trunk. cut: height of the hinge. young: modulus along the grain. form, density, centre: as in
  // fell.js (stem volume over that of the cylinder, density, height of the
  // centre of gravity over the height). lean in degrees, toward -x.
  // damping: share of the critical damping, at the first mode and at 8 Hz.
  constructor(o) {
    const s=this.options={radius:.09,height:14,base:.5,cut:.25,young:9.5e9,form:.45,density:750,centre:.35,
      lean:3,damping:.05,elements:18,gravity:G,...o};
    const H=s.height, R=s.radius;
    // Radius R (1 - z/H)^q: the form factor fixes q. Mass per unit length
    // a (1 - z/H)^p: the mass and the centre of gravity fix a and p. The
    // crown is in that mass, not in the stiffness.
    const q=(1/s.form-1)/2, p=1/s.centre-2;
    this.mass=s.density*s.form*Math.PI*R*R*H;
    const a=this.mass*(p+1)/H, above=z=>this.mass*(1-z/H)**(p+1);
    const z=this.z=[0,s.cut,s.base];
    for(let j=1;j<=s.elements;j++) z.push(s.base+(H-s.base)*j/s.elements);
    const ne=this.elements=z.length-1, n=this.n=2*ne+1;
    // Unknowns: node 1 (the cut) has one deflection and two slopes, below
    // and above the hinge; the next nodes a deflection and a slope each.
    const map=this.map=[[-1,-1,0,1],[0,2,3,4]];
    for(let e=2;e<ne;e++) map.push([2*e-1,2*e,2*e+1,2*e+2]);
    const Ks=this.Ks=new Float64Array(n*n), Kg=this.Kg=new Float64Array(n*n), M=this.M=new Float64Array(n*n);
    let moment=0;
    for(let e=0;e<ne;e++) {
      const L=z[e+1]-z[e], zm=(z[e]+z[e+1])/2, r=R*(1-zm/H)**q;
      const k=s.young*Math.PI*r**4/4/L**3, m=(above(z[e])-above(z[e+1]))/L, N=s.gravity*above(zm);
      if(e) moment+=m*L*(zm-s.cut);
      const kk=[[12,6*L,-12,6*L],[6*L,4*L*L,-6*L,2*L*L],[-12,-6*L,12,-6*L],[6*L,2*L*L,-6*L,4*L*L]];
      const mm=[[156,22*L,54,-13*L],[22*L,4*L*L,13*L,-3*L*L],[54,13*L,156,-22*L],[-13*L,-3*L*L,-22*L,4*L*L]];
      const gg=[[36,3*L,-36,3*L],[3*L,4*L*L,-3*L,-L*L],[-36,-3*L,36,-3*L],[3*L,-L*L,-3*L,4*L*L]];
      for(let i=0;i<4;i++) for(let j=0;j<4;j++) {
        const I=map[e][i], J=map[e][j];
        if(I<0 || J<0) continue;
        Ks[I*n+J]+=k*kk[i][j]; M[I*n+J]+=m*L/420*mm[i][j]; Kg[I*n+J]+=N/(30*L)*gg[i][j];
      }
    }
    // Moment of the leaning tree at the cut (N.m), what its weight adds to
    // it per radian of tilt, and the stiffness that stands for an uncut trunk.
    this.leanMoment=s.gravity*moment*Math.sin(s.lean*Math.PI/180);
    this.tipping=s.gravity*moment;
    this.rigid=1e3*s.young*Math.PI*R**4/4/(s.base-s.cut);
    this.time=0; this.carry=0; this.awake=false;
    this.plane=[0,1].map(()=>({u:new Float64Array(n),v:new Float64Array(n),a:new Float64Array(n),
      load:new Float64Array(n),set:0,stiffness:Infinity,rest:0,limit:[Infinity,Infinity],lean:0}));
    this.t1=new Float64Array(n); this.t2=new Float64Array(n); this.t3=new Float64Array(n);
    // A tree too slender to stand under its own weight (it would buckle
    // before any blow): the effect of the weight on its bending is left out.
    this.slender=!this.frequency();
    if(this.slender) Kg.fill(0);
    // Rayleigh damping from the first frequency of the uncut tree.
    this.build();
    const f=this.frequency();
    const w1=2*Math.PI*f, w2=2*Math.PI*8;
    this.alpha=2*s.damping*w1*w2/(w1+w2); this.beta=2*s.damping/(w1+w2);
    this.first=f;
    this.build();
  }
  // Stiffness of plane k with its hinge, weight included.
  stiff(k) {
    const n=this.n, K=Float64Array.from(this.Ks), Kg=this.Kg, h=Math.min(this.plane[k].stiffness,this.rigid);
    for(let i=0;i<n*n;i++) K[i]-=Kg[i];
    K[1*n+1]+=h; K[2*n+2]+=h; K[1*n+2]-=h; K[2*n+1]-=h;
    return K;
  }
  // Matrices of the time step, after any change of a hinge.
  build() {
    const n=this.n, M=this.M, al=this.alpha||0, be=this.beta||0;
    for(const [k,P] of this.plane.entries()) {
      const K=this.stiff(k), h=Math.min(P.stiffness,this.rigid);
      // Damping on the elastic stiffness, not on the weight.
      const C=P.C=new Float64Array(n*n), A=P.A=new Float64Array(n*n), Kg=this.Kg;
      for(let i=0;i<n*n;i++) {C[i]=al*M[i]+be*(K[i]+Kg[i]); A[i]=4/SUB**2*M[i]+2/SUB*C[i]+K[i];}
      P.piv=factor(A,n);
      // What a unit of plastic rotation changes in the solution.
      const s=P.sense=new Float64Array(n);
      s[2]=h; s[1]=-h;
      solve(A,P.piv,n,s);
      P.hinge=h;
    }
  }
  // First natural frequency (Hz) of plane k: inverse iteration. 0 when the
  // tree cannot stand (stiffness no longer positive).
  frequency(k=0) {
    const n=this.n, K=this.stiff(k);
    // Cholesky: fails when the stiffness is no longer positive.
    for(let j=0;j<n;j++) {
      let d=K[j*n+j];
      for(let q=0;q<j;q++) d-=K[j*n+q]**2;
      if(!(d>0)) return 0;
      d=K[j*n+j]=Math.sqrt(d);
      for(let i=j+1;i<n;i++) {
        let v=K[i*n+j];
        for(let q=0;q<j;q++) v-=K[i*n+q]*K[j*n+q];
        K[i*n+j]=v/d;
      }
    }
    const back=b=>{
      for(let i=0;i<n;i++) {let v=b[i]; for(let q=0;q<i;q++) v-=K[i*n+q]*b[q]; b[i]=v/K[i*n+i];}
      for(let i=n-1;i>=0;i--) {let v=b[i]; for(let q=i+1;q<n;q++) v-=K[q*n+i]*b[q]; b[i]=v/K[i*n+i];}
    };
    // Inverse iteration on K x = w² M x.
    const x=new Float64Array(n).fill(1), y=this.t1, z=this.t2;
    let w=0;
    for(let it=0;it<80;it++) {
      times(this.M,n,x,y); back(y);              // y = K^-1 M x
      times(this.M,n,y,z);
      let yMy=0, xMy=0; for(let i=0;i<n;i++) {yMy+=y[i]*z[i]; xMy+=x[i]*z[i];}
      const next=xMy/yMy, norm=Math.sqrt(yMy);
      for(let i=0;i<n;i++) x[i]=y[i]/norm;
      if(Math.abs(next-w)<1e-12*next) {w=next; break;}
      w=next;
    }
    return Math.sqrt(w)/(2*Math.PI);
  }
  // The hinge after a blow, from Trunk.hinge() (fell.js): for each plane the
  // spring (N.m/rad), the rotation the weight gives the wood left when it is
  // off the axis (rad), and the plastic moments about the trunk axis against
  // tipping toward - and toward +.
  setHinge(h) {
    for(const [k,P] of this.plane.entries()) {
      const [lo,hi]=h.limit[k];
      // Nothing can be carried: no wood, or wood crushed under the weight.
      const gone=!(h.stiffness[k]>0) || !(-lo<=hi);
      P.stiffness=gone?0:h.stiffness[k]; P.rest=gone?0:h.rest[k]; P.limit=gone?[0,0]:[lo,hi];
      P.lean=k?0:-this.leanMoment;
      // A tree cut through and standing straight would stay balanced: it
      // starts a third of a degree off.
      if(gone) {P.set=0; if(!k) P.lean=-Math.max(this.leanMoment,.005*this.tipping);}
    }
    this.build();
    this.awake=true;
  }
  // Impulse (N.s) along x and y of a blow at height z.
  push(z,j) {
    const {e,N}=this.shape(z), map=this.map[e];
    // Spread over one step: the blow is shorter than that.
    for(const [k,P] of this.plane.entries()) for(let i=0;i<4;i++) if(map[i]>=0) P.load[map[i]]+=N[i]*j[k]/SUB;
    this.awake=true;
  }
  // Moment the hinge of a plane carries (N.m), against tipping towards +.
  moment(P) {return P.hinge*(P.u[2]-P.u[1]-P.set+P.rest);}
  advance() {
    const n=this.n, M=this.M, x=this.t1, y=this.t2, r=this.t3, h=SUB;
    let moving=0;
    for(const P of this.plane) {
      const {u,v,a,C}=P;
      P.yields=false;
      // Newmark, average acceleration: A u1 = F + M (4u/h² + 4v/h + a) + C (2u/h + v).
      for(let i=0;i<n;i++) {x[i]=4/h**2*u[i]+4/h*v[i]+a[i]; y[i]=2/h*u[i]+v[i];}
      times(M,n,x,r); times(C,n,y,x);
      const hm=P.hinge*(P.set-P.rest)+P.lean;
      for(let i=0;i<n;i++) r[i]+=x[i]+P.load[i];
      r[2]+=hm; r[1]-=hm;
      P.load.fill(0);
      solve(P.A,P.piv,n,r);
      // Yielding hinge: the plastic rotation that brings the moment back to
      // the limit, in one step since the rest is linear.
      if(P.hinge) {
        const m=P.hinge*(r[2]-r[1]-P.set+P.rest), s=P.sense, give=P.hinge*(1-(s[2]-s[1]));
        const over=m>P.limit[1]?m-P.limit[1]:m<-P.limit[0]?m+P.limit[0]:0;
        if(over && give>0) {
          const d=over/give;
          P.set+=d; P.yields=true;
          for(let i=0;i<n;i++) r[i]+=s[i]*d;
        }
      }
      for(let i=0;i<n;i++) {
        const a1=4/h**2*(r[i]-u[i])-4/h*v[i]-a[i];
        v[i]+=h/2*(a[i]+a1); a[i]=a1; u[i]=r[i];
        // Deflections (not slopes): speed, and what the acceleration will
        // make of it within a second.
        if(!i || i>2 && i&1) moving=Math.max(moving,Math.abs(v[i]),Math.abs(a1));
      }
      if(P.yields) moving=1;
    }
    this.time+=h;
    return moving;
  }
  // Advance by dt (s). Returns false once the tree is at rest.
  step(dt) {
    if(!this.awake) return false;
    this.carry=Math.min(this.carry+dt,8*SUB);
    let moving=1;
    while(this.carry>=SUB) {this.carry-=SUB; moving=this.advance();}
    // At rest: slower than a hundredth of a millimetre a second, and not
    // about to move.
    if(moving<1e-5) this.awake=false;
    return true;
  }
  // Element holding height z, its shape functions and their slopes.
  shape(z) {
    const zs=this.z;
    let e=zs.length-2;
    while(e>0 && zs[e]>z) e--;
    const L=zs[e+1]-zs[e], t=Math.max(0,Math.min(1,(z-zs[e])/L));
    return {e,N:[1-3*t*t+2*t**3,L*(t-2*t*t+t**3),3*t*t-2*t**3,L*(t**3-t*t)],
      D:[6*(t*t-t)/L,1-4*t+3*t*t,6*(t-t*t)/L,3*t*t-2*t]};
  }
  // Deflection toward +x and +y (m) and slope (rad) at height z.
  at(z) {
    const {e,N,D}=this.shape(z), map=this.map[e], out=[0,0,0,0];
    this.plane.forEach((P,k)=>{for(let i=0;i<4;i++) if(map[i]>=0) {out[k]+=N[i]*P.u[map[i]]; out[2+k]+=D[i]*P.u[map[i]];}});
    return out;
  }
  // The same for the rates.
  rate(z) {
    const {e,N,D}=this.shape(z), map=this.map[e], out=[0,0,0,0];
    this.plane.forEach((P,k)=>{for(let i=0;i<4;i++) if(map[i]>=0) {out[k]+=N[i]*P.v[map[i]]; out[2+k]+=D[i]*P.v[map[i]];}});
    return out;
  }
  // Moment at the hinge over what the section can take, the worse plane.
  // Infinity when nothing holds any more.
  load() {
    let worst=0;
    for(const P of this.plane) {
      if(!P.hinge) return Infinity;
      // Where the moment stands between the two limits, from their middle.
      const m=this.moment(P), [lo,hi]=P.limit, half=(hi+lo)/2;
      worst=Math.max(worst,half>0?Math.abs(m-(hi-lo)/2)/half:Infinity);
    }
    return worst;
  }
}
