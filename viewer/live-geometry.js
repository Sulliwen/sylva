import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";
import {woodMaterial} from "./geometry.js";
import {profile,lift,faceRadius} from "./hammer.js";
import {NX,NY,N,WIDTH,HEIGHT,STEP,BASE_THICKNESS,FLOOR,BIN_X,BIN_Z} from "./physics.js";

// Each particle pair owns a small volume. Intact neighbours share an
// interpolated corner. Across a break each lip follows its own particles.
export function livePanel(sim) {
  const geo=new T.BufferGeometry();
  function buffer(name,n) {
    const a=new T.BufferAttribute(new Float32Array(8*N*n),n);
    geo.setAttribute(name,a.setUsage(T.DynamicDrawUsage));
    return a;
  }
  const pos=buffer("position",3),uv=buffer("timber",3),value=buffer("value",1);
  const surface=new T.Mesh(geo,woodMaterial());
  surface.material.flatShading=true;
  surface.material.polygonOffset=true;
  surface.material.polygonOffsetFactor=1;
  surface.material.polygonOffsetUnits=1;
  surface.frustumCulled=false;
  const wireGeo=new T.BufferGeometry();
  wireGeo.setAttribute("position",pos);
  const wire=new T.LineSegments(wireGeo,new T.LineBasicMaterial({color:0x06161a,transparent:true,opacity:.45}));
  wire.visible=false;
  wire.frustumCulled=false;
  surface.add(wire);
  const triangles=new T.BufferAttribute(new Uint16Array(N*36),1);
  const edges=new T.BufferAttribute(new Uint16Array(N*48),1);
  geo.setIndex(triangles);
  wireGeo.setIndex(edges);
  const adjacent=new Int32Array(4*N);
  let broken=-1,grain=-1,thickness=0;
  function topology() {
    let count=0,line=0;
    function quad(a,b,c,d) {
      triangles.array.set([a,b,c,a,c,d],count);
      edges.array.set([a,b,b,c,c,d,d,a],line);
      count+=6; line+=8;
    }
    const {right,up,damage}=sim;
    for(let i=0;i<N;i++) {
      const col=i%NX, k=8*i;
      const l=col>0 && damage[right[i-1]]<1;
      const r=col<NX-1 && damage[right[i]]<1;
      const d=i>=NX && damage[up[i-NX]]<1;
      const u=i<N-NX && damage[up[i]]<1;
      adjacent.set([l?i-1:-1,r?i+1:-1,d?i-NX:-1,u?i+NX:-1],4*i);
      quad(k,k+1,k+3,k+2);
      quad(k+4,k+6,k+7,k+5);
      if(!l) quad(k,k+2,k+6,k+4);
      if(!r) quad(k+1,k+5,k+7,k+3);
      if(!d) quad(k,k+4,k+5,k+1);
      if(!u) quad(k+2,k+3,k+7,k+6);
    }
    triangles.needsUpdate=edges.needsUpdate=true;
    geo.setDrawRange(0,count);
    wireGeo.setDrawRange(0,line);
    broken=sim.broken;
  }
  function texture() {
    grain=sim.settings.grain;
    thickness=sim.thickness;
    for(let i=0;i<N;i++) for(let c=0;c<8;c++) {
      const u=(i%NX+(c&1))*STEP,v=(Math.floor(i/NX)+((c>>1)&1))*STEP;
      uv.setXYZ(8*i+c,grain?u:v,grain?v:u,c<4?thickness:0);
    }
    uv.needsUpdate=true;
  }
  const normal=new T.Vector3(),axisX=new T.Vector3(),axisY=new T.Vector3();
  const origin=new T.Vector3(),rotation=new T.Quaternion(),front=new T.Vector3(0,0,1);
  // Recover the missing tangent for a free splinter from its current
  // through-thickness axis. A single isolated block has no twist DOF.
  function freeAxes(i) {
    const x=sim.x;
    origin.fromArray(x,i*6);
    normal.fromArray(x,i*6+3).sub(origin).negate().normalize();
    const a=adjacent[4*i],b=adjacent[4*i+1],c=adjacent[4*i+2],d=adjacent[4*i+3];
    if(a<0 && b<0 && c<0 && d<0) {
      rotation.setFromUnitVectors(front,normal);
      axisX.set(STEP,0,0).applyQuaternion(rotation);
      axisY.set(0,STEP,0).applyQuaternion(rotation);
    } else if(a<0 && b<0) {
      axisY.fromArray(x,6*Math.max(c,d)).sub(origin).multiplyScalar(d<0?-1:1);
      axisX.crossVectors(axisY,normal).setLength(STEP);
    } else if(c<0 && d<0) {
      axisX.fromArray(x,6*Math.max(a,b)).sub(origin).multiplyScalar(b<0?-1:1);
      axisY.crossVectors(normal,axisX).setLength(STEP);
    }
  }
  function update(damageView=false) {
    if(sim.broken!==broken) topology();
    if(grain!==sim.settings.grain || thickness!==sim.thickness) texture();
    const {x,wear}=sim;
    for(let i=0;i<N;i++) for(let c=0;c<8;c++) {
      if(c===0 && sim.broken) freeAxes(i);
      const h=c&1,v=2+((c>>1)&1),layer=c<4?0:3;
      const a=adjacent[4*i+h],b=adjacent[4*i+v];
      const diag=a>=0 && b>=0?adjacent[4*a+v]:-1;
      const intact=diag>=0 && adjacent[4*b+h]===diag;
      const oa=adjacent[4*i+(h^1)],ob=adjacent[4*i+(v^1)];
      const index=i*8+c;
      for(let d=0;d<3;d++) {
        const k=layer+d,center=x[6*i+k];
        let p;
        if(intact) {
          p=.25*(center+x[6*a+k]+x[6*b+k]+x[6*diag+k]);
        } else {
          const left=a>=0?x[6*a+k]-center:oa>=0?center-x[6*oa+k]:(h?1:-1)*axisX.getComponent(d);
          const down=b>=0?x[6*b+k]-center:ob>=0?center-x[6*ob+k]:(v===3?1:-1)*axisY.getComponent(d);
          const freeX=a<0 && (i%NX)!==(h?NX-1:0);
          const freeY=b<0 && Math.floor(i/NX)!==(v===3?NY-1:0);
          p=center+left*(freeX?.41:.5)+down*(freeY?.41:.5);
        }
        pos.array[3*index+d]=p;
      }
      value.array[index]=damageView?wear[i]:-1+.38*wear[i];
    }
    pos.needsUpdate=value.needsUpdate=true;
  }
  update();
  return {surface,wire,update};
}

function steelHammer() {
  const tool=new T.Group();
  tool.name="hammer";
  tool.rotation.order="ZXY";
  const finish=(color,metalness,roughness)=>new T.MeshStandardMaterial({color,metalness,roughness});
  const satin=finish(0xb9c9d5,.55,.31), polished=finish(0xe4eeef,.62,.2);
  const oxide=finish(0x536673,.45,.44), rubber=finish(0x20333b,.04,.82);
  const accent=finish(0xff792f,.18,.38);
  // The head's origin is the centre of its striking face.
  function turned(parent,section,material) {
    const shape=section.map(([z,r])=>new T.Vector2(r,z));
    const part=new T.Mesh(new T.LatheGeometry(shape,48),material);
    parent.add(part);
    return part;
  }
  const head=turned(tool,profile,[polished,satin,oxide]);
  head.rotation.x=Math.PI/2;
  // Keep the bevels bright and the forged neck darker.
  const bands=[0,0,1,0,1,2,2,2,1,0,1];
  const geometry=head.geometry;
  const indices=geometry.index.array.slice();
  let out=0;
  for(let m=0;m<3;m++) {
    const start=out;
    for(let i=0;i<indices.length;i+=6) if(bands[(i/6)%bands.length]===m) {
      geometry.index.array.set(indices.subarray(i,i+6),out);
      out+=6;
    }
    geometry.addGroup(start,out-start,m);
  }
  const handle=new T.Group();
  handle.position.z=.087;
  handle.rotation.x=-.21;
  tool.add(handle);
  turned(handle,[[-.155,.010],[-.103,.009],[-.04,.011],[-.027,.013],[.017,.010]],satin);
  turned(handle,[[-.042,.011],[-.040,.013],[-.026,.014],[-.019,.011]],oxide);
  turned(handle,[[-.036,.0135],[-.033,.0138]],accent);
  turned(handle,[[-.251,0],[-.251,.015],[-.247,.018],[-.238,.018],
    [-.223,.0145],[-.173,.015],[-.151,.0135],[-.136,.0145],[-.132,.010]],rubber);
  turned(handle,[[-.245,.0182],[-.24,.0182]],accent);
  turned(handle,[[-.14,.0144],[-.136,.0148],[-.133,.012]],accent);
  for(let i=0;i<9;i++) {
    const y=-.221+.008*i;
    turned(handle,[[y,.014],[y+.0015,.0157],[y+.004,.0157],[y+.005,.014]],oxide);
  }
  handle.scale.x=.84;
  return tool;
}

export function apparatus(sim) {
  const root=new T.Group();
  const panel=livePanel(sim);
  root.add(panel.surface);
  const metal=new T.MeshStandardMaterial({color:0x57777b,roughness:.43,metalness:.36});
  const dark=new T.MeshStandardMaterial({color:0x20363d,roughness:.65});
  const steel=new T.MeshStandardMaterial({color:0xc2d5d4,metalness:.45,roughness:.35});
  function mesh(geo,mat,x,y,z,parent=root) {
    const item=new T.Mesh(geo,mat);
    item.position.set(x,y,z);
    parent.add(item);
    return item;
  }
  const jaws=new T.Group(),supports=[];
  root.add(jaws);
  for(const sign of [-1,1]) {
    const x=sign*WIDTH/2;
    mesh(new T.BoxGeometry(.034,.12,.033),metal,x,FLOOR+.05,-.015);
    supports.push(mesh(new RoundedBoxGeometry(.046,HEIGHT+.058,.065,3,.005),dark,x+sign*.012,0,-.013));
    mesh(new RoundedBoxGeometry(.036,HEIGHT+.036,.016,3,.003),metal,x,0,.018,jaws);
    for(const y of [-.18,0,.18]) {
      mesh(new T.CylinderGeometry(.010,.010,.001,24),dark,x,y,.026,jaws).rotation.x=Math.PI/2;
      mesh(new T.CylinderGeometry(.007,.007,.004,6),steel,x,y,.028,jaws).rotation.x=Math.PI/2;
      mesh(new T.CylinderGeometry(.003,.003,.001,6),dark,x,y,.030,jaws).rotation.x=Math.PI/2;
    }
    for(let i=-7;i<=7;i++) {
      mesh(new T.BoxGeometry(i%5===0?.009:.004,.00065,.0005),steel,x-sign*.013,i*.022,.026,jaws);
    }
  }
  mesh(new RoundedBoxGeometry(2*BIN_X+.04,.014,2*BIN_Z+.04,2,.004),dark,0,FLOOR-.017,0);
  for(const s of [-1,1]) {
    mesh(new T.BoxGeometry(.01,.023,2*BIN_Z+.04),metal,s*(BIN_X+.015),FLOOR-.005,0);
    mesh(new T.BoxGeometry(2*BIN_X+.02,.023,.01),metal,0,FLOOR-.005,s*(BIN_Z+.015));
  }
  const ball=new T.Group(), hammer=steelHammer();
  root.add(ball,hammer);
  const enamel=new T.MeshStandardMaterial({color:0xed6426,metalness:.22,roughness:.27});
  mesh(new T.SphereGeometry(1,56,36),enamel,0,0,0,ball);
  const strip=new T.MeshStandardMaterial({color:0xffe6bd,roughness:.4});
  for(const dy of [-.12,.12]) {
    const ring=mesh(new T.TorusGeometry(.994,.014,8,72),strip,0,dy,0,ball);
    ring.rotation.x=Math.PI/2;
  }
  ball.rotation.z=-.42;
  ball.rotation.x=.24;
  const target=new T.Group();
  const teal=new T.MeshBasicMaterial({color:0x9cffe0,side:T.DoubleSide});
  mesh(new T.RingGeometry(1.11,1.14,72),teal,0,0,0,target);
  for(let i=0;i<4;i++) {
    const a=i*Math.PI*.5;
    mesh(new T.PlaneGeometry(.21,.045),teal,1.21*Math.cos(a),1.21*Math.sin(a),0,target).rotation.z=a;
  }
  root.add(target);
  // Launch vector, drawn behind the ball and pointing along its path.
  // Its length grows with the launch speed.
  const arrow=new T.Group(), up=new T.Vector3(0,1,0), along=new T.Vector3();
  const shaft=mesh(new T.CylinderGeometry(.004,.004,1,12),teal,0,.5,0,arrow);
  const tip=mesh(new T.ConeGeometry(.013,.034,20),teal,0,0,0,arrow);
  arrow.name="launch-arrow";
  root.add(arrow);
  function moveTool(mode,hover,aimArrow=false) {
    const b=sim.ball, r=sim.settings.radius, h=sim.hammer;
    const aiming=mode==="hammer" && b.state==="idle";
    hammer.visible=h.state!=="idle" || (aiming && (hover || !h.count));
    hammer.position.set(h.x,h.y,sim.thickness/2-h.depth);
    // Cock the handle during the free swing, then align the head to the
    // guide before contact. Tilt the grip sideways near the tray.
    const swing=T.MathUtils.smoothstep(-h.depth,.025,lift);
    const low=T.MathUtils.smoothstep(-h.y,.015,.166);
    hammer.rotation.x=.40*swing;
    hammer.rotation.y=-.48*swing*(1-low);
    hammer.rotation.z=.76+.54*low;
    ball.visible=b.state!=="idle" || (hover && (mode==="impact" || mode==="press"));
    ball.scale.setScalar(r);
    ball.position.set(b.x,b.y,b.z);
    const tilted=b.dir[2]>-1+1e-9;
    if(mode==="impact" && b.state==="idle") ball.position.fromArray(sim.start());
    arrow.visible=mode==="impact" && b.state==="idle" && (aimArrow || (hover && tilted));
    if(arrow.visible) {
      const length=.06+.03*sim.settings.speed;
      along.fromArray(b.dir);
      arrow.quaternion.setFromUnitVectors(up,along);
      arrow.position.copy(ball.position).addScaledVector(along,-(r+.012+length));
      shaft.scale.y=length-.03;
      shaft.position.y=(length-.03)/2;
      tip.position.y=length-.017;
    }
    target.visible=(hover || (aiming && !h.count)) && b.state==="idle" && h.state==="idle" && mode!=="orbit";
    if(aiming) target.position.set(h.x,h.y,sim.thickness/2+.001);
    else if(sim.grip) {
      target.position.fromArray(sim.x,sim.grip.id);
      target.position.z+=.002;
    } else target.position.set(b.tx,b.ty,sim.thickness/2+.001);
    target.scale.setScalar(aiming?faceRadius:mode==="grip"?.016:r);
  }
  function update(mode,damageView,hover=true,aimArrow=false) {
    jaws.position.z=(sim.thickness-BASE_THICKNESS)/2;
    for(const support of supports)
      support.scale.z=1+(sim.thickness-BASE_THICKNESS)/.065;
    panel.update(damageView);
    moveTool(mode,hover,aimArrow);
  }
  function pick(ray) {
    // Chunks can have left the original bounds since the previous pick.
    panel.surface.geometry.computeBoundingSphere();
    panel.surface.updateWorldMatrix(true,false);
    const hit=ray.intersectObject(panel.surface,false)[0];
    return hit?Math.floor(hit.face.a/8):-1;
  }
  return {root,update,moveTool,pick,wire:panel.wire};
}
