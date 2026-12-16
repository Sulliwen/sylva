// Axisymmetric steel head. The renderer and contact solver share the same
// meridian [distance from striking face, radius], in metres.
export const faceRadius=.025;
export const profile=[
  [0,0],[0,.022],[.003,faceRadius],[.022,faceRadius],[.026,.022],[.030,.013],
  [.033,.012],[.057,.012],[.071,.020],[.105,.020],[.111,.016],[.111,0]
];
const segments=profile.slice(1).map(([z,r],i)=>{
  const [a,b]=profile[i],dz=z-a,dr=r-b;
  return {a,b,dz,dr,sq:dz*dz+dr*dr};
});
export const hammerMass=7850*Math.PI*segments.reduce((vol,{dz,b,dr})=>
  vol+dz*(b*b+b*dr+dr*dr/3),0);
export const lift=.108, reach=.076;
const pad=.0025, halfCell=.011, radiusLimit=faceRadius+halfCell;
const headLength=profile.at(-1)[0];
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
// Lateral guide speed. At 1/240 s this moves the head at most 5 mm per step,
// well under the 11 mm sampling half-cell, so contacts cannot be skipped.
export const sideSpeed=1.2;
// Aiming range, beyond the panel edges: the width of the debris tray
// (BIN_X in physics.js) and from just above the tray to above the panel.
export const aimRange={x:.4,low:-.28,high:.3};

export class Hammer {
  constructor() {
    this.x=this.y=this.tx=this.ty=this.speed=this.count=this.peak=this.dragImpulse=0;
    this.depth=-lift;
    this.state="idle";
    this.inPath=false;
    this.held=this.passed=this.caught=this.assist=false;
    // Adjustable mass. The shape stays the same for contacts and rendering.
    this.mass=hammerMass;
  }
  // Set the target position. At rest the head jumps there. During a blow,
  // a hold or a withdrawal, predict() guides it there at a bounded speed.
  aim(x,y) {
    this.tx=clamp(x,-aimRange.x,aimRange.x);
    this.ty=clamp(y,aimRange.low,aimRange.high);
    if(this.state==="idle") {this.x=this.tx;this.y=this.ty;}
  }
  get moving() {
    return this.x!==this.tx || this.y!==this.ty;
  }
  strike(x,y,speed) {
    if(!["idle","hold","strike"].includes(this.state)) return false;
    this.aim(x,y);
    this.lastX=this.tx;
    this.lastY=this.ty;
    this.held=true;
    this.passed=this.caught=this.assist=false;
    this.count++;
    this.peak=this.stall=this.dragImpulse=0;
    // A new blow drives the head at the charged speed. It does not add to a
    // head still moving forward, so the charged maximum is the real maximum.
    this.speed=Math.max(this.speed,speed);
    this.state="strike";
    return true;
  }
  release() {
    this.held=false;
    if(this.state!=="idle") {
      this.assist=false;
      this.state="return";
      this.stall=0;
    }
  }
  extract() {
    if(this.state!=="stuck" && this.state!=="return") return;
    this.assist=true;
    this.state="return";
    this.stall=0;
  }
  predict(dt) {
    const invMass=1/this.mass;
    this.previous=this.depth;
    this.reaction=0;
    if(this.state==="return" || this.state==="stuck") {
      // The return command uses one steady acceleration throughout the stroke.
      // Wood contact can slow or stop the head, without a speed jump at its exit.
      const pull=this.assist?48:8;
      this.speed=Math.max(-.9,this.speed-(pull+this.speed*2)*invMass*dt);
    } else if(this.state==="hold") {
      this.speed=0;
    }
    this.inPath=false;
    this.depth=Math.min(reach,this.depth+this.speed*dt);
    const dx=this.tx-this.x, dy=this.ty-this.y, gap=Math.hypot(dx,dy), max=sideSpeed*dt;
    if(gap<=max) {this.x=this.tx;this.y=this.ty;}
    else {this.x+=dx*max/gap;this.y+=dy*max/gap;}
  }
  // XPBD contact at sampled points of the wood columns. The head moves
  // along -Z. Wood and head receive opposite projected corrections.
  project(sim) {
    const {x,old,inv,thickness}=sim;
    // Sample the inward edge of a half-cell (11 mm) with a small
    // rounded lip. A full half-cell at the front would hit too early.
    const slices=Math.ceil(thickness/halfCell);
    const moving=this.state!=="hold"?1/this.mass:0;
    for(let i=0;i<x.length;i+=6) {
      if(Math.min(x[i],x[i+3])>this.x+radiusLimit || Math.max(x[i],x[i+3])<this.x-radiusLimit ||
         Math.min(x[i+1],x[i+4])>this.y+radiusLimit || Math.max(x[i+1],x[i+4])<this.y-radiusLimit) continue;
      for(let j=0;j<=slices;j++) {
        const w=j/slices, u=1-w;
        const z=x[i+2]*u+x[i+5]*w+this.depth-thickness/2;
        if(z< -pad || z>headLength+pad) continue;
        const dx=x[i]*u+x[i+3]*w-this.x, dy=x[i+1]*u+x[i+4]*w-this.y;
        const radius=Math.sqrt(dx*dx+dy*dy);
        if(radius>radiusLimit) continue;
        this.inPath=true;
        const r=Math.max(0,radius-(halfCell-pad));
        let dist2=Infinity,nr=0,nz=0,inside=false;
        for(const s of segments) {
          if(s.dz>0 && z>=s.a && z<=s.a+s.dz && r<=s.b+s.dr*(z-s.a)/s.dz) inside=true;
          const t=clamp(((r-s.b)*s.dr+(z-s.a)*s.dz)/s.sq,0,1);
          const er=r-s.b-t*s.dr,ez=z-s.a-t*s.dz;
          const sq=er*er+ez*ez;
          if(sq>=dist2) continue;
          dist2=sq;
          nr=sq>1e-20?er:s.dz; nz=sq>1e-20?ez:-s.dr;
        }
        // Nearest segment gives the outward direction. Use the actual
        // direction from the closest point around the rounded edges.
        const norm=Math.hypot(nr,nz)*(inside && dist2>1e-20?-1:1);
        nr/=norm;nz/=norm;
        const gap=pad+(inside?1:-1)*Math.sqrt(dist2);
        if(gap<=0) continue;
        const im=inv[i]*(u*u+w*w);
        const dl=gap/(im+moving*nz*nz+.8);
        const slide=(x[i+2]-old[i+2])*u+(x[i+5]-old[i+5])*w+this.depth-this.previous;
        const friction=clamp(-slide/(im+moving+.8),-.32*dl,.32*dl);
        const axial=nz*dl+nr*nr*friction;
        const radial=nr*(dl-nz*friction)/Math.max(radius,1e-10);
        x[i]+=u*inv[i]*dx*radial;
        x[i+1]+=u*inv[i]*dy*radial;
        x[i+2]+=u*inv[i]*axial;
        x[i+3]+=w*inv[i]*dx*radial;
        x[i+4]+=w*inv[i]*dy*radial;
        x[i+5]+=w*inv[i]*axial;
        this.depth+=moving*axial;
        this.reaction+=axial;
      }
    }
  }
  clear(sim) {
    // A deflected intact panel may travel behind its original plane.
    // Require an opening at the tool, not just a large displacement.
    if(!sim.broken || this.depth<sim.thickness+.030) return false;
    const {x,attached}=sim;
    for(let i=0;i<attached.length;i++) if(attached[i]) {
      const p=6*i;
      if(Math.hypot(x[p+3]-this.x,x[p+4]-this.y)<.029 &&
         x[p+5]<sim.thickness/2-this.depth+.029) return false;
    }
    return true;
  }
  finish(sim,dt) {
    this.speed=clamp((this.depth-this.previous)/dt,-5,5);
    this.peak=Math.max(this.peak,this.depth);
    // Divide the axial constraint corrections by dt to get impulse.
    // Count only wood pushing against withdrawal, never the incoming blow.
    if(this.state==="return" || this.state==="stuck")
      this.dragImpulse+=Math.max(0,this.reaction)/dt;
    if(!this.passed && this.clear(sim)) this.passed=true;
    if(this.state==="strike" && (this.speed<.015 || this.depth>=reach-1e-8)) {
      this.state=this.held?"hold":"return";
      this.speed=0;
    }
    if(this.state!=="return" && this.state!=="stuck") return;
    if(this.depth<=-lift) {
      this.depth=-lift;
      this.speed=0;
      this.state="idle";
      return;
    }
    if(this.inPath && this.reaction>0 && this.speed>-.035) this.stall+=dt;
    else this.stall=Math.max(0,this.stall-2*dt);
    if(this.stall>.085) {
      this.state="stuck";
      this.caught=true;
    } else if(this.speed<-.08) this.state="return";
  }
}
