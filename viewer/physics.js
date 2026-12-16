import {Hammer,hammerMass} from "./hammer.js";
// Interactive, reduced model. SI units for positions, mass and time. The two
// skins share short through-thickness struts. Four springs per bond carry
// extension, shear and bending. This is separate from the Hex8 solver.
export const DT=1/240;
export const NX=30, NY=18, N=NX*NY, STEP=.022;
export const BASE_THICKNESS=.018;
export const WIDTH=NX*STEP, HEIGHT=NY*STEP, FLOOR=-.31;
export const BIN_X=.4, BIN_Z=.23;
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
const density=450;
const sweeps=3;
const gravity=9.81;
export const maxTilt=Math.PI/3;
export const defaults={
  radius:.052, mass:.75, speed:2.5, depth:.048, gap:.042, stiffness:1, strength:1,
  grain:0, fracture:true, hammerSpeed:.87, hammerBase:.5, hammerMass
};

export class Timber {
  constructor({thickness=BASE_THICKNESS,...settings}={}) {
    this.settings={...defaults,...settings};
    this.x=new Float64Array(6*N);
    this.v=new Float64Array(6*N);
    this.old=new Float64Array(6*N);
    this.inv=new Float64Array(6*N);
    this.right=new Int32Array(N).fill(-1);
    this.up=new Int32Array(N).fill(-1);
    this.attached=new Uint8Array(N);
    this.queue=new Int32Array(N);
    this.wear=new Float32Array(N);
    const spans=[],ends=[],modes=[];
    function spring(a,b,mode) {
      ends.push(a,b);
      modes.push(mode);
    }
    for(let i=0;i<N;i++) {
      const col=i%NX, row=Math.floor(i/NX);
      const a=6*i;
      spring(a,a+3,0);
      for(const dir of [0,1]) {
        if(dir===0?col===NX-1:row===NY-1) continue;
        const j=i+(dir===0?1:NX), b=6*j;
        const id=spans.length;
        (dir===0?this.right:this.up)[i]=id;
        spans.push({i,j,dir,start:modes.length});
        spring(a,b,dir+1);
        spring(a+3,b+3,dir+1);
        spring(a,b+3,dir+3);
        spring(a+3,b,dir+3);
      }
    }
    this.spans=spans;
    this.damage=new Float64Array(spans.length);
    // In-plane bracing must also disappear at a crack. It belongs to the
    // intact quadrilateral, never to two particles across a free surface.
    this.braces=[];
    for(let i=0;i<N-NX;i++) if(i%NX<NX-1) {
      this.braces.push({start:modes.length,ids:[this.right[i],this.right[i+NX],this.up[i],this.up[i+1]]});
      for(const z of [0,3]) {
        spring(i*6+z,(i+NX+1)*6+z,5);
        spring((i+1)*6+z,(i+NX)*6+z,5);
      }
    }
    this.ends=Int32Array.from(ends);
    this.mode=Uint8Array.from(modes);
    this.length=new Float64Array(modes.length);
    this.rest=this.length.slice();
    this.lambda=new Float64Array(modes.length);
    this.alpha=new Float64Array(modes.length);
    this.active=new Uint8Array(modes.length);
    this.reset(thickness);
  }

  reset(thickness=this.thickness) {
    if(!(Number.isFinite(thickness) && thickness>=.005 && thickness<=.1))
      throw new RangeError("Épaisseur hors plage (5 à 100 mm)");
    this.thickness=thickness;
    this.partMass=density*STEP*STEP*thickness/2;
    const diag=Math.hypot(STEP,thickness);
    const distances=[thickness,STEP,STEP,diag,diag,STEP*Math.SQRT2];
    for(let i=0;i<this.mode.length;i++) this.length[i]=distances[this.mode[i]];
    this.v.fill(0);
    for(let i=0;i<N;i++) for(const z of [0,3]) {
      const p=6*i+z;
      this.inv[p]=(i%NX===0 || i%NX===NX-1)?0:1/this.partMass;
      this.x[p]=(i%NX-(NX-1)/2)*STEP;
      this.x[p+1]=(Math.floor(i/NX)-(NY-1)/2)*STEP;
      this.x[p+2]=z===0?this.thickness/2:-this.thickness/2;
    }
    this.rest.set(this.length);
    this.wear.fill(0);
    this.damage.fill(0);
    this.active.fill(1);
    this.attached.fill(1);
    this.broken=this.loose=this.peak=this.deflection=this.time=0;
    this.hammer=new Hammer();
    this.ball={x:0,y:0,z:this.home(),vx:0,vy:0,vz:0,tx:0,ty:0,state:"idle",
      dir:this.ball?this.ball.dir:[0,0,-1]};
    this.grip=null;
    this.sleeping=true;
    this.quiet=0;
    this.retune();
  }

  home() {return this.thickness/2+this.settings.radius+.042;}
  // Launch direction from its components parallel to the panel. The tilt
  // from the normal is limited to maxTilt so the ball still reaches the wood.
  direct(dx,dy) {
    const s=Math.hypot(dx,dy), k=s>Math.sin(maxTilt)?Math.sin(maxTilt)/s:1;
    dx*=k; dy*=k;
    this.ball.dir=[dx,dy,-Math.sqrt(Math.max(0,1-dx*dx-dy*dy))];
    return this.ball.dir;
  }
  // Ball centre before an impact launch: on the line through the target,
  // with the chosen clearance ("gap") between ball and wood along the normal.
  start() {
    const b=this.ball, [dx,dy,dz]=b.dir, s=this.settings.gap/-dz;
    return [b.tx-dx*s,b.ty-dy*s,this.thickness/2+this.settings.radius+this.settings.gap];
  }
  // Path length from the launch point to contact.
  travel() {return this.settings.gap/-this.ball.dir[2];}

  retune() {
    // XPBD compliance / dt². Ratios are deliberately softer than the
    // calibrated specimen constants so a hand gesture can bend the plate.
    const {grain,stiffness}=this.settings;
    const k=grain ? [80000,12500,49000,3400,14000,2400]
                  : [80000,49000,12500,14000,3400,2400];
    // Skin section scales with thickness. Through-thickness compliance
    // grows with depth, with a projection correction for the diagonals.
    const h=this.thickness, ratio=h/BASE_THICKNESS;
    const shear=(STEP*STEP+h*h)/(STEP*STEP+BASE_THICKNESS*BASE_THICKNESS)/ratio;
    const scale=[1/ratio,ratio,ratio,shear,shear,ratio];
    for(let m=0;m<k.length;m++) k[m]*=scale[m];
    for(let i=0;i<this.alpha.length;i++)
      this.alpha[i]=1/(k[this.mode[i]]*stiffness*.06*DT*DT);
  }

  aim(x,y) {
    const b=this.ball;
    b.tx=clamp(x,-WIDTH/2+STEP,WIDTH/2-STEP);
    b.ty=clamp(y,-HEIGHT/2,HEIGHT/2);
    if(b.state==="idle") {
      b.x=b.tx; b.y=b.ty; b.z=this.home();
    }
  }

  act(kind,x,y,selected=-1) {
    const b=this.ball;
    if(kind==="hammer") {
      if(b.state==="flight" || b.state==="press") return false;
      this.sleeping=false;
      this.quiet=0;
      if(!this.hammer.strike(x,y,this.settings.hammerSpeed)) return false;
      return true;
    }
    if(b.state==="flight" || this.hammer.state!=="idle") return false;
    this.release();
    this.aim(x,y);
    if(kind==="grip") {
      b.state="idle"; b.z=this.home();
      let best=Infinity, id=-1;
      for(let i=0;i<N;i++) {
        const p=6*i;
        if(!this.inv[p] || (selected>=0 && selected!==i)) continue;
        const r=(this.x[p]-x)**2+(this.x[p+1]-y)**2;
        if(r<best) {best=r;id=p;}
      }
      if(best>4*STEP*STEP) return false;
      // Distribute the grab over a small patch, keeping the initial
      // offsets of both skins instead of stretching one front vertex.
      const target=this.x.slice(id,id+3),patch=[];
      for(let j=0;j<N;j++) {
        const q=6*j;
        if(!this.inv[q] || (q!==id && (!this.attached[id/6] || !this.attached[j]))) continue;
        const distance=Math.hypot(this.x[q]-target[0],this.x[q+1]-target[1],this.x[q+2]-target[2]);
        if(distance>STEP*1.55) continue;
        for(const p of [q,q+3])
          patch.push({p,dx:this.x[p]-target[0],dy:this.x[p+1]-target[1],dz:this.x[p+2]-target[2]});
      }
      this.grip={id,target,patch};
    } else {
      b.x=b.tx; b.y=b.ty; b.z=this.home();
      b.start=this.time;
      b.state=kind==="impact"?"flight":"press";
      b.vx=b.vy=b.vz=0;
      if(kind==="impact") {
        [b.x,b.y,b.z]=this.start();
        b.limit=1.5+this.travel()/this.settings.speed;
        [b.vx,b.vy,b.vz]=b.dir.map(c=>c*this.settings.speed);
      }
    }
    this.quiet=0;
    this.sleeping=false;
    return true;
  }

  release() {
    this.hammer.release();
    this.grip=null;
    if(this.ball.state==="press") this.ball.state="return";
  }

  // Move the hammer target. A busy head may rest asleep while stuck, so
  // wake the solver whenever the head has to travel.
  aimHammer(x,y) {
    const h=this.hammer;
    h.aim(x,y);
    if(h.state!=="idle" && h.moving) {this.sleeping=false;this.quiet=0;}
  }

  extract() {
    if(this.hammer.state!=="stuck") return;
    this.hammer.extract();
    this.sleeping=false;
    this.quiet=0;
  }

  solve(reverse) {
    const {ends,rest,lambda,alpha,active,x,inv}=this;
    // Alternate sweep direction to reduce bias toward one fixed edge.
    const n=rest.length;
    for(let m=0;m<n;m++) {
      const s=reverse?n-1-m:m;
      if(!active[s]) continue;
      const a=ends[2*s],b=ends[2*s+1];
      const dx=x[b]-x[a],dy=x[b+1]-x[a+1],dz=x[b+2]-x[a+2];
      const len=Math.sqrt(dx*dx+dy*dy+dz*dz);
      if(len<1e-10) continue;
      const dl=(len-rest[s]-alpha[s]*lambda[s])/(inv[a]+inv[b]+alpha[s]);
      lambda[s]+=dl;
      const u=dl/len*inv[a],v=dl/len*inv[b];
      x[a]+=u*dx; x[a+1]+=u*dy; x[a+2]+=u*dz;
      x[b]-=v*dx; x[b+1]-=v*dy; x[b+2]-=v*dz;
    }
  }

  contact() {
    const {ball:b,x,inv,grip}=this;
    if(grip) {
      const {target,patch}=grip;
      for(const pin of patch) {
        const {p}=pin;
        const dx=target[0]+pin.dx-x[p],dy=target[1]+pin.dy-x[p+1],dz=target[2]+pin.dz-x[p+2];
        const k=Math.min(.38,.0035/Math.max(1e-10,Math.hypot(dx,dy,dz)));
        x[p]+=k*dx; x[p+1]+=k*dy; x[p+2]+=k*dz;
      }
    }
    if(this.hammer.state!=="idle") this.hammer.project(this);
    if(b.state==="idle") return;
    const r=this.settings.radius, m=b.state==="flight"?1/this.settings.mass:0;
    for(let i=0;i<x.length;i+=3) {
      const dx=x[i]-b.x,dy=x[i+1]-b.y,dz=x[i+2]-b.z;
      const d2=dx*dx+dy*dy+dz*dz;
      if(d2>=r*r || d2<1e-18) continue;
      const d=Math.sqrt(d2);
      // A launched ball flies freely and takes the opposite correction in
      // all three directions. A pressed ball is driven by its guide.
      const dl=(r-d)/(inv[i]+m+2);
      const k=dl*inv[i]/d, kb=dl*m/d;
      x[i]+=k*dx; x[i+1]+=k*dy; x[i+2]+=k*dz;
      b.x-=kb*dx; b.y-=kb*dy; b.z-=kb*dz;
    }
  }

  fatigue() {
    const {damage,spans,settings,lambda,alpha,rest,length,active,wear,ends,x}=this;
    let changed=false;
    for(let n=0;n<spans.length;n++) {
      if(damage[n]>=1) continue;
      const {i,j,dir,start}=spans[n];
      const along=dir===settings.grain;
      let strain=0;
      for(let s=start;s<start+4;s++) {
        const e=lambda[s]*alpha[s]/rest[s];
        strain=Math.max(strain,s<start+2?e:Math.abs(e)*.75);
        // Include unresolved geometric stretch during fast contacts.
        if(s<start+2) {
          const a=ends[2*s],b=ends[2*s+1];
          const dx=x[b]-x[a],dy=x[b+1]-x[a+1],dz=x[b+2]-x[a+2];
          strain=Math.max(strain,.39*(Math.sqrt(dx*dx+dy*dy+dz*dz)/rest[s]-1));
        }
        // Bounded irreversible shortening of compressed surface fibres.
        if(s<start+2 && e<-.035)
          rest[s]=Math.max(.92*length[s],rest[s]*(1+.035*(e+.035)));
      }
      const ratio=strain/(settings.strength*(along?.06:.036));
      if(settings.fracture && ratio>1) {
        damage[n]=Math.min(1,damage[n]+DT*32*(ratio-1)**1.4);
        wear[i]=Math.max(wear[i],damage[n]);
        wear[j]=Math.max(wear[j],damage[n]);
        if(damage[n]>=1) {
          active.fill(0,start,start+4);
          this.broken++;
          changed=true;
        }
      }
    }
    if(changed) this.components();
  }

  components() {
    const {damage,braces,attached,queue,right,up}=this;
    for(const {start,ids} of braces)
      if(ids.some(id=>damage[id]>=1)) this.active.fill(0,start,start+4);
    attached.fill(0);
    let tail=0;
    function add(i) {
      if(!attached[i]) {queue[tail++]=i; attached[i]=1;}
    }
    for(let i=0;i<N;i+=NX) {add(i); add(i+NX-1);}
    for(let head=0;head<tail;head++) {
      const i=queue[head];
      if(i%NX && damage[right[i-1]]<1) add(i-1);
      if(right[i]>=0 && damage[right[i]]<1) add(i+1);
      if(i>=NX && damage[up[i-NX]]<1) add(i-NX);
      if(up[i]>=0 && damage[up[i]]<1) add(i+NX);
    }
    this.loose=N-tail;
  }

  step() {
    if(this.sleeping) return;
    const {x,v,old,inv,ball:b}=this;
    old.set(x);
    for(let p=0;p<x.length;p+=3) if(inv[p]) {
      x[p]+=v[p]*DT;
      x[p+1]+=(v[p+1]-(this.attached[(p/6)|0]?0:gravity*DT))*DT;
      x[p+2]+=v[p+2]*DT;
    }
    this.hammer.mass=this.settings.hammerMass;
    if(this.hammer.state!=="idle") this.hammer.predict(DT);
    const last=[b.x,b.y,b.z];
    if(b.state==="flight") {b.x+=DT*b.vx; b.y+=DT*b.vy; b.z+=DT*b.vz;}
    if(b.state==="press" || b.state==="return") {
      const target=this.home()-(b.state==="press"?.042+this.settings.depth:0);
      b.z+=clamp(target-b.z,-.55*DT,.55*DT);
      if(b.state==="press") {
        const k=Math.min(1,DT*.8/Math.max(1e-10,Math.hypot(b.tx-b.x,b.ty-b.y)));
        b.x+=(b.tx-b.x)*k; b.y+=(b.ty-b.y)*k;
      } else if(b.z>=target-1e-8) {
        b.state="idle"; this.aim(b.tx,b.ty);
      }
    }
    this.lambda.fill(0);
    for(let s=0;s<sweeps;s++) {
      this.solve(s%2===1);
      this.contact();
    }
    this.fatigue();
    if(this.hammer.state!=="idle") this.hammer.finish(this,DT);
    if(b.state==="flight") {
      b.vx=clamp((b.x-last[0])/DT,-8,8);
      b.vy=clamp((b.y-last[1])/DT,-8,8);
      b.vz=clamp((b.z-last[2])/DT,-8,8);
      // Stop after the rebound, a miss, or a ball that drifts far away.
      const away=Math.hypot(b.x-b.tx,b.y-b.ty)>this.travel()+.6;
      if(this.time-b.start>b.limit || b.z<-.45 || away ||
         (b.vz>=0 && b.z>this.home())) {
        b.state="idle"; b.vx=b.vy=b.vz=0; this.aim(b.tx,b.ty);
      }
    }
    let vmax=0,deflection=0;
    for(let p=0;p<x.length;p+=3) if(inv[p]) {
      const ground=x[p+1]<FLOOR;
      if(ground) x[p+1]=FLOOR;
      const onFrame=this.attached[(p/6)|0];
      // The collection tray keeps loose pieces within reach of the pointer.
      if(!onFrame) {
        x[p]=clamp(x[p],-BIN_X,BIN_X);
        x[p+2]=clamp(x[p+2],-BIN_Z,BIN_Z);
      }
      if(onFrame && p%6===0) deflection=Math.max(deflection,Math.abs(x[p+2]-this.thickness/2));
      const drag=ground?.82:onFrame?.963:.995;
      for(let k=p;k<p+3;k++) {
        v[k]=clamp((x[k]-old[k])/DT*drag,-6,6);
        if(ground && k===p+1) v[k]=Math.max(0,v[k]);
        vmax=Math.max(vmax,Math.abs(v[k]));
      }
    }
    this.deflection=deflection;
    this.peak=Math.max(this.peak,deflection);
    this.time+=DT;
    const resting=this.hammer.state==="idle" ||
      (this.hammer.state==="stuck" && Math.abs(this.hammer.speed)<.001 && !this.hammer.moving);
    this.quiet=vmax<.006 && resting && b.state==="idle" && !this.grip?this.quiet+1:0;
    if(this.quiet>60) {this.sleeping=true;this.v.fill(0);}
  }
}
