// Port of src/hex.cpp: Hex8 on an axis-aligned reference cell, gradient at
// the centre plus condensed stabilisation modes (no shear locking).
// Corner index = ix + 2*iy + 4*iz.
import {mat,vec,compliance} from "./law.js";

function planeStiffness(law,B,k) {
  const i=(k+1)%3, j=(k+2)%3;
  const S=compliance(law.wood), Bt=mat.transpose(B);
  const s=[];
  for(let col=0;col<3;col++) {
    const stress=mat.zero();
    if(col===2) stress[i][j]=stress[j][i]=1;
    else stress[(i+col)%3][(i+col)%3]=1;
    const m=mat.mul(Bt,mat.mul(stress,B));
    const d=mat.apply(S,[m[0][0],m[1][1],m[2][2]]);
    const G=law.wood.shear;
    const e=[m[1][2]/G[0]*.5,m[2][0]/G[1]*.5,m[0][1]/G[2]*.5];
    const local=[[d[0],e[2],e[1]],[e[2],d[1],e[0]],[e[1],e[0],d[2]]];
    const strain=mat.mul(B,mat.mul(local,Bt));
    s.push([strain[i][i],strain[j][j],2*strain[i][j]]);
  }
  return mat.inverse(s);
}

export class Geometry {
  // h: edge lengths, B: columns = wood axes (R,L,T) in mesh coordinates.
  constructor(law,h,B=mat.identity()) {
    const test=mat.mul(mat.transpose(B),B);
    let err=0;
    for(let a=0;a<3;a++) for(let b=0;b<3;b++) err+=(test[a][b]-(a===b?1:0))**2;
    if(!(h[0]>0 && h[1]>0 && h[2]>0 && err<1e-14 && mat.det(B)>0))
      throw new RangeError("Invalid cell dimensions or axes");
    this.h=h.slice();
    this.scale=[2/h[0],2/h[1],2/h[2]];
    this.volume=h[0]*h[1]*h[2];
    this.grain=B;
    this.grainT=mat.transpose(B);
    this.plane=[0,1,2].map(k=>planeStiffness(law,B,k));
    this.cubic=[0,1,2].map(k=>1/mat.inverse(this.plane[(k+2)%3])[0][0]);
  }
}

// In-place butterfly over 8 vec3 stored flat (24 numbers).
function forward(u) {
  for(let stride=1;stride<8;stride*=2)
    for(let b=0;b<8;b+=2*stride)
      for(let j=b;j<b+stride;j++) {
        const p=3*j, q=3*(j+stride);
        for(let k=0;k<3;k++) {const a=u[p+k], c=u[q+k]; u[p+k]=a+c; u[q+k]=c-a;}
      }
}
function backward(u) {
  for(let stride=1;stride<8;stride*=2)
    for(let b=0;b<8;b+=2*stride)
      for(let j=b;j<b+stride;j++) {
        const p=3*j, q=3*(j+stride);
        for(let k=0;k<3;k++) {const a=u[p+k], c=u[q+k]; u[p+k]=a-c; u[q+k]=a+c;}
      }
}
const U=new Float64Array(24);
const at=(a,i)=>[a[3*i],a[3*i+1],a[3*i+2]];

// x: Float64Array(24) corner positions. force: Float64Array(24) output,
// physical nodal forces (-dU/dx). Returns {F,P,bulk,stabilization}.
export function integrate(law,g,state,x,force,dt) {
  U.set(x);
  forward(U);
  for(let k=0;k<24;k++) U[k]*=.125;
  const r=g.scale;
  const u=i=>at(U,i);
  const F=[vec.scale(u(1),r[0]),vec.scale(u(2),r[1]),vec.scale(u(4),r[2])];
  const out=law.update(mat.mul(F,g.grain),state,dt);
  const P0=mat.mul(out.P,g.grainT);
  const P=[P0[0].slice(),P0[1].slice(),P0[2].slice()];
  let stabilization=0;
  force.fill(0);
  const add=(c,v,s)=>{force[3*c]+=v[0]*s; force[3*c+1]+=v[1]*s; force[3*c+2]+=v[2]*s;};
  for(let k=0;k<3;k++) {
    const i=(k+1)%3, j=(k+2)%3;
    const ik=7^(1<<j), jk=7^(1<<i);
    const A=vec.scale(u(ik),r[i]), B=vec.scale(u(jk),r[j]);
    const strain=[vec.dot(F[i],A),vec.dot(F[j],B),vec.dot(F[i],B)+vec.dot(F[j],A)];
    const t=vec.scale(mat.apply(g.plane[k],strain),1/3);
    stabilization+=.5*vec.dot(strain,t);
    for(let c=0;c<3;c++) {
      P[i][c]+=A[c]*t[0]+B[c]*t[2];
      P[j][c]+=B[c]*t[1]+A[c]*t[2];
    }
    add(ik,F[i],t[0]*r[i]); add(ik,F[j],t[2]*r[i]);
    add(jk,F[j],t[1]*r[j]); add(jk,F[i],t[2]*r[j]);
  }
  const u7=u(7);
  for(let i=0;i<3;i++) {
    const strain=vec.dot(F[i],u7)*r[i];
    const t=g.cubic[i]*strain/9;
    stabilization+=.5*strain*t;
    for(let c=0;c<3;c++) P[i][c]+=u7[c]*t*r[i];
    add(7,F[i],t*r[i]);
    const b=1<<i;
    force[3*b]=P[i][0]*r[i]; force[3*b+1]=P[i][1]*r[i]; force[3*b+2]=P[i][2]*r[i];
  }
  backward(force);
  const s=-g.volume*.125;
  for(let k=0;k<24;k++) force[k]*=s;
  return {F,P:P0,bulk:out.stored*g.volume,stabilization:stabilization*g.volume};
}
