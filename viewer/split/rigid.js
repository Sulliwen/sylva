// Rigid fall of the pieces after the split: gravity, block top and
// ground (z=-height), Coulomb friction, sequential impulses.
export const BLOCK={radius:.2,height:.45};
const GRAVITY=9.81;
// ---- Rigid pieces after the split -------------------------------------
function quatMul(a,b) {
  return [a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
          a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
}
function rotation(q) {
  const [x,y,z,w]=q;
  return [1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)];
}
const mv=(M,v)=>[M[0]*v[0]+M[1]*v[1]+M[2]*v[2],M[3]*v[0]+M[4]*v[1]+M[5]*v[2],M[6]*v[0]+M[7]*v[1]+M[8]*v[2]];
const mtv=(M,v)=>[M[0]*v[0]+M[3]*v[1]+M[6]*v[2],M[1]*v[0]+M[4]*v[1]+M[7]*v[2],M[2]*v[0]+M[5]*v[1]+M[8]*v[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function inverse3(m) {
  const [a,b,c,d,e,f,g,h,i]=m;
  const A=e*i-f*h, B=-(d*i-f*g), C=d*h-e*g, det=a*A+b*B+c*C;
  return [A/det,-(b*i-c*h)/det,(b*f-c*e)/det,B/det,(a*i-c*g)/det,-(a*f-c*d)/det,C/det,-(a*h-b*g)/det,(a*e-b*d)/det];
}
export class Piece {
  constructor(f,x) {
    this.mass=f.mass; this.c0=f.center.slice(); this.c=f.center.slice(); this.v=f.velocity.slice();
    this.q=[0,0,0,1]; this.invI0=inverse3(f.inertia);
    this.w=mv(this.invI0,f.momentum);
    this.nodes=f.nodes;
    this.local=new Float32Array(3*f.nodes.length);
    f.nodes.forEach((n,i)=>{for(let k=0;k<3;k++) this.local[3*i+k]=x[3*n+k]-f.center[k];});
    this.rest=0;
  }
  step(dt) {
    this.v[2]-=GRAVITY*dt;
    const R=rotation(this.q);
    const invI=v=>mv(R,mv(this.invI0,mtv(R,v)));
    // Contacts with the block top and the ground, sequential impulses.
    const contacts=[];
    let deepest=0;
    for(let i=0;i<this.nodes.length;i++) {
      const r=mv(R,[this.local[3*i],this.local[3*i+1],this.local[3*i+2]]);
      const p=[this.c[0]+r[0],this.c[1]+r[1],this.c[2]+r[2]];
      const floor=Math.hypot(p[0],p[1])<BLOCK.radius?0:-BLOCK.height;
      const depth=floor-p[2];
      if(depth>0) {contacts.push(r); deepest=Math.max(deepest,depth);}
    }
    if(contacts.length) {
      const list=contacts.length>24?contacts.filter((_,i)=>i%Math.ceil(contacts.length/24)===0):contacts;
      const acc=new Float64Array(list.length);
      for(let it=0;it<8;it++) list.forEach((r,k)=>{
        const u=[this.v[0]+this.w[1]*r[2]-this.w[2]*r[1],this.v[1]+this.w[2]*r[0]-this.w[0]*r[2],this.v[2]+this.w[0]*r[1]-this.w[1]*r[0]];
        const n=[0,0,1];
        const rn=cross(r,n), kn=1/this.mass+dot(rn,invI(rn));
        let j=-(u[2]*(1+(u[2]<-.3?.25:0)))/kn;
        const old=acc[k]; acc[k]=Math.max(0,old+j); j=acc[k]-old;
        let imp=[0,0,j];
        // Coulomb friction, wood on wood.
        const tv=[u[0],u[1],0], s=Math.hypot(tv[0],tv[1]);
        if(s>1e-6) {
          const tdir=[tv[0]/s,tv[1]/s,0], rt=cross(r,tdir), kt=1/this.mass+dot(rt,invI(rt));
          const jt=Math.min(s/kt,.5*acc[k]);
          imp=[imp[0]-tdir[0]*jt,imp[1]-tdir[1]*jt,imp[2]];
        }
        for(let c=0;c<3;c++) this.v[c]+=imp[c]/this.mass;
        const dw=invI(cross(r,imp));
        for(let c=0;c<3;c++) this.w[c]+=dw[c];
      });
      this.c[2]+=.6*deepest;
    }
    for(let k=0;k<3;k++) this.c[k]+=this.v[k]*dt;
    const W=[this.w[0]*dt*.5,this.w[1]*dt*.5,this.w[2]*dt*.5,0];
    const dq=quatMul(W,this.q);
    for(let k=0;k<4;k++) this.q[k]+=dq[k];
    const l=Math.hypot(...this.q); for(let k=0;k<4;k++) this.q[k]/=l;
    const speed=Math.hypot(...this.v)+.1*Math.hypot(...this.w);
    this.rest=speed<.02?this.rest+dt:0;
  }
  place(out) {
    const R=rotation(this.q);
    for(let i=0;i<this.nodes.length;i++) {
      const r=mv(R,[this.local[3*i],this.local[3*i+1],this.local[3*i+2]]), n=this.nodes[i];
      out[3*n]=this.c[0]+r[0]; out[3*n+1]=this.c[1]+r[1]; out[3*n+2]=this.c[2]+r[2];
    }
  }
}

