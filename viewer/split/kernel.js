// Allocation-free version of Law.update + integrate (law.js, hex8.js) for
// the explicit loop. Same equations, checked against them in split-check.mjs.
// Per-cell history in a Float64Array, 29 numbers per cell:
// plastic 0-2, previous 3-5, previousShear 6-8, viscous 9-17,
// viscousShear 18-26, crushedWork 27, heat 28.
export const STATE=29;

const U=new Float64Array(24);
const Fm=new Float64Array(9), Fw=new Float64Array(9), Pw=new Float64Array(9), Pm=new Float64Array(9);
const e=new Float64Array(3), g=new Float64Array(3), l=new Float64Array(3), stress=new Float64Array(3);
const frac=new Float64Array(3), off=new Float64Array(3), tang=new Float64Array(3), dp=new Float64Array(3);
const uu=new Float64Array(3), vv=new Float64Array(3), A=new Float64Array(3), Bv=new Float64Array(3);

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

// Flat constants of a Law, prepared once.
export function prepare(law) {
  const w=law.wood, C=law.C;
  return {w,C:Float64Array.from([C[0][0],C[0][1],C[0][2],C[1][0],C[1][1],C[1][2],C[2][0],C[2][1],C[2][2]]),
    G:Float64Array.from(w.shear),tau:Float64Array.from(w.tau),relax:Float64Array.from(w.relaxation),
    yieldStress:Float64Array.from(w.crush.map(h=>h.yieldStress))};
}
// Flat constants of a Geometry.
export function flatten(geo) {
  const B=geo.grain;
  return {h:geo.h,scale:geo.scale,volume:geo.volume,
    B:Float64Array.from([B[0][0],B[0][1],B[0][2],B[1][0],B[1][1],B[1][2],B[2][0],B[2][1],B[2][2]]),
    plane:geo.plane.map(m=>Float64Array.from([m[0][0],m[0][1],m[0][2],m[1][0],m[1][1],m[1][2],m[2][0],m[2][1],m[2][2]])),
    cubic:Float64Array.from(geo.cubic)};
}

// Material update. F: wood-frame gradient (9, column-major) in Fw.
// Writes Pw; returns stored energy density.
function material(K,S,o,dt) {
  const {w,C,G,tau,relax}=K;
  for(let c=0;c<3;c++) l[c]=Math.sqrt(Fw[3*c]*Fw[3*c]+Fw[3*c+1]*Fw[3*c+1]+Fw[3*c+2]*Fw[3*c+2]);
  for(let c=0;c<3;c++) e[c]=l[c]-1+S[o+c];
  g[0]=Fw[3]*Fw[6]+Fw[4]*Fw[7]+Fw[5]*Fw[8];
  g[1]=Fw[6]*Fw[0]+Fw[7]*Fw[1]+Fw[8]*Fw[2];
  g[2]=Fw[0]*Fw[3]+Fw[1]*Fw[4]+Fw[2]*Fw[5];
  let b=0;
  off[0]=off[1]=off[2]=0;
  for(let i=0;i<3;i++) {
    const a=dt/(2*tau[i]+dt), wi=relax[i];
    frac[i]=a;
    b+=wi*(1-a);
    const vo=o+9+3*i;
    for(let k=0;k<3;k++) off[k]+=(S[vo+k]*(1-2*a)+S[o+3+k]*a)*wi;
  }
  const s0=e[0]*(1+b)-off[0], s1=e[1]*(1+b)-off[1], s2=e[2]*(1+b)-off[2];
  for(let k=0;k<3;k++) stress[k]=C[k]*s0+C[3+k]*s1+C[6+k]*s2;
  const crush=w.crush;
  if(stress[0]<-K.yieldStress[0] || stress[1]<-K.yieldStress[1] || stress[2]<-K.yieldStress[2]) {
    dp[0]=dp[1]=dp[2]=0;
    for(let iter=0;iter<36;iter++) {
      let change=0;
      for(let i=0;i<3;i++) {
        const M=(1+b)*C[4*i];
        const d=increment(crush[i],S[o+i],M*dp[i]-stress[i],M,dt>0?w.rateGain:0,dt>0?w.rateScale*dt:1);
        const delta=d-dp[i];
        for(let k=0;k<3;k++) stress[k]+=C[3*i+k]*(1+b)*delta;
        dp[i]=d;
        change=Math.max(change,Math.abs(delta));
      }
      if(change<1e-13) break;
    }
    for(let k=0;k<3;k++) {S[o+k]+=dp[k]; e[k]+=dp[k];}
    S[o+27]-=stress[0]*dp[0]+stress[1]*dp[1]+stress[2]*dp[2];
  }
  for(let k=0;k<3;k++) tang[k]=G[k]*g[k];
  const Ce0=C[0]*e[0]+C[3]*e[1]+C[6]*e[2], Ce1=C[1]*e[0]+C[4]*e[1]+C[7]*e[2], Ce2=C[2]*e[0]+C[5]*e[1]+C[8]*e[2];
  let stored=.5*(e[0]*Ce0+e[1]*Ce1+e[2]*Ce2+g[0]*tang[0]+g[1]*tang[1]+g[2]*tang[2]);
  for(let i=0;i<3;i++) {
    const a=frac[i], wi=relax[i];
    if(!wi) continue;
    const vo=o+9+3*i, so=o+18+3*i;
    for(let k=0;k<3;k++) {
      uu[k]=e[k]+S[o+3+k]-2*S[vo+k];
      vv[k]=g[k]+S[o+6+k]-2*S[so+k];
    }
    let q=0;
    {const c0=C[0]*uu[0]+C[3]*uu[1]+C[6]*uu[2], c1=C[1]*uu[0]+C[4]*uu[1]+C[7]*uu[2], c2=C[2]*uu[0]+C[5]*uu[1]+C[8]*uu[2];
     q=uu[0]*c0+uu[1]*c1+uu[2]*c2+G[0]*vv[0]*vv[0]+G[1]*vv[1]*vv[1]+G[2]*vv[2]*vv[2];}
    for(let k=0;k<3;k++) {S[vo+k]+=uu[k]*a; S[so+k]+=vv[k]*a;}
    const r0=e[0]-S[vo], r1=e[1]-S[vo+1], r2=e[2]-S[vo+2];
    const t0=g[0]-S[so], t1=g[1]-S[so+1], t2=g[2]-S[so+2];
    S[o+28]+=.5*wi*a*(1-a)*q;
    tang[0]+=G[0]*t0*wi; tang[1]+=G[1]*t1*wi; tang[2]+=G[2]*t2*wi;
    const c0=C[0]*r0+C[3]*r1+C[6]*r2, c1=C[1]*r0+C[4]*r1+C[7]*r2, c2=C[2]*r0+C[5]*r1+C[8]*r2;
    stored+=.5*wi*(r0*c0+r1*c1+r2*c2+G[0]*t0*t0+G[1]*t1*t1+G[2]*t2*t2);
  }
  for(let k=0;k<3;k++) {S[o+3+k]=e[k]; S[o+6+k]=g[k];}
  const n0=stress[0]/l[0], n1=stress[1]/l[1], n2=stress[2]/l[2];
  const q0=tang[0], q1=tang[1], q2=tang[2];
  for(let k=0;k<3;k++) {
    Pw[k]=Fw[k]*n0+Fw[3+k]*q2+Fw[6+k]*q1;
    Pw[3+k]=Fw[3+k]*n1+Fw[6+k]*q0+Fw[k]*q2;
    Pw[6+k]=Fw[6+k]*n2+Fw[k]*q1+Fw[3+k]*q0;
  }
  // det and cofactor of Fw
  const c00=Fw[4]*Fw[8]-Fw[5]*Fw[7], c01=Fw[5]*Fw[6]-Fw[3]*Fw[8], c02=Fw[3]*Fw[7]-Fw[4]*Fw[6];
  const J=Fw[0]*c00+Fw[1]*c01+Fw[2]*c02;
  const deficit=w.minVolume-J;
  if(deficit>0) {
    const s=w.barrier*deficit;
    const cof=[c00,c01,c02,
      Fw[7]*Fw[2]-Fw[8]*Fw[1],Fw[8]*Fw[0]-Fw[6]*Fw[2],Fw[6]*Fw[1]-Fw[7]*Fw[0],
      Fw[1]*Fw[5]-Fw[2]*Fw[4],Fw[2]*Fw[3]-Fw[0]*Fw[5],Fw[0]*Fw[4]-Fw[1]*Fw[3]];
    for(let k=0;k<9;k++) Pw[k]-=cof[k]*s;
    stored+=.5*w.barrier*deficit*deficit;
  }
  return stored;
}

// Pair lists of the three butterfly stages: (j, j+stride) as offsets.
const PAIRS=(()=>{const out=[];for(let stride=1;stride<8;stride*=2)for(let b=0;b<8;b+=2*stride)for(let j=b;j<b+stride;j++)out.push(3*j,3*(j+stride));return Int32Array.from(out);})();
function forward(u) {
  for(let n=0;n<24;n+=2) {
    const p=PAIRS[n], q=PAIRS[n+1];
    let a=u[p], c=u[q]; u[p]=a+c; u[q]=c-a;
    a=u[p+1]; c=u[q+1]; u[p+1]=a+c; u[q+1]=c-a;
    a=u[p+2]; c=u[q+2]; u[p+2]=a+c; u[q+2]=c-a;
  }
}
function backward(u) {
  for(let n=0;n<24;n+=2) {
    const p=PAIRS[n], q=PAIRS[n+1];
    let a=u[p], c=u[q]; u[p]=a-c; u[q]=a+c;
    a=u[p+1]; c=u[q+1]; u[p+1]=a-c; u[q+1]=a+c;
    a=u[p+2]; c=u[q+2]; u[p+2]=a-c; u[q+2]=a+c;
  }
}

// X: 24 corner coordinates. force: 24 outputs. outF, outP: 9 each (mesh
// frame, column-major; P before stabilisation). res[0]=bulk, res[1]=stab.
export function element(K,geo,S,o,X,force,dt,outF,outP,po,res) {
  for(let k=0;k<24;k++) U[k]=X[k];
  forward(U);
  for(let k=0;k<24;k++) U[k]*=.125;
  const r=geo.scale, Bm=geo.B;
  for(let k=0;k<3;k++) {Fm[k]=U[3+k]*r[0]; Fm[3+k]=U[6+k]*r[1]; Fm[6+k]=U[12+k]*r[2];}
  // Fw = Fm * B
  for(let c=0;c<3;c++) {
    const b0=Bm[3*c], b1=Bm[3*c+1], b2=Bm[3*c+2];
    for(let k=0;k<3;k++) Fw[3*c+k]=Fm[k]*b0+Fm[3+k]*b1+Fm[6+k]*b2;
  }
  const stored=material(K,S,o,dt);
  // Pm = Pw * B^T : column c = sum_k Pw[k] * B[k][c]
  for(let c=0;c<3;c++) for(let k=0;k<3;k++)
    Pm[3*c+k]=Pw[k]*Bm[c]+Pw[3+k]*Bm[3+c]+Pw[6+k]*Bm[6+c];
  for(let k=0;k<9;k++) {outF[po+k]=Fm[k]; outP[po+k]=Pm[k];}
  let stab=0;
  force.fill(0);
  for(let k=0;k<3;k++) {
    const i=(k+1)%3, j=(k+2)%3;
    const ik=7^(1<<j), jk=7^(1<<i);
    for(let c=0;c<3;c++) {A[c]=U[3*ik+c]*r[i]; Bv[c]=U[3*jk+c]*r[j];}
    const Fi=3*i, Fj=3*j;
    const s0=Fm[Fi]*A[0]+Fm[Fi+1]*A[1]+Fm[Fi+2]*A[2];
    const s1=Fm[Fj]*Bv[0]+Fm[Fj+1]*Bv[1]+Fm[Fj+2]*Bv[2];
    const s2=Fm[Fi]*Bv[0]+Fm[Fi+1]*Bv[1]+Fm[Fi+2]*Bv[2]+Fm[Fj]*A[0]+Fm[Fj+1]*A[1]+Fm[Fj+2]*A[2];
    const pl=geo.plane[k];
    const t0=(pl[0]*s0+pl[3]*s1+pl[6]*s2)/3, t1=(pl[1]*s0+pl[4]*s1+pl[7]*s2)/3, t2=(pl[2]*s0+pl[5]*s1+pl[8]*s2)/3;
    stab+=.5*(s0*t0+s1*t1+s2*t2);
    for(let c=0;c<3;c++) {
      Pm[Fi+c]+=A[c]*t0+Bv[c]*t2;
      Pm[Fj+c]+=Bv[c]*t1+A[c]*t2;
      force[3*ik+c]+=(Fm[Fi+c]*t0+Fm[Fj+c]*t2)*r[i];
      force[3*jk+c]+=(Fm[Fj+c]*t1+Fm[Fi+c]*t2)*r[j];
    }
  }
  for(let i=0;i<3;i++) {
    const Fi=3*i;
    const strain=(Fm[Fi]*U[21]+Fm[Fi+1]*U[22]+Fm[Fi+2]*U[23])*r[i];
    const t=geo.cubic[i]*strain/9;
    stab+=.5*strain*t;
    const b=3*(1<<i);
    for(let c=0;c<3;c++) {
      Pm[Fi+c]+=U[21+c]*t*r[i];
      force[21+c]+=Fm[Fi+c]*t*r[i];
      force[b+c]=Pm[Fi+c]*r[i];
    }
  }
  backward(force);
  const s=-geo.volume*.125;
  for(let k=0;k<24;k++) force[k]*=s;
  res[0]=stored*geo.volume;
  res[1]=stab*geo.volume;
}
