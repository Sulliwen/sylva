import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";

// Tie grain coordinates to the undeformed nodes, including newly exposed
// interior surfaces. This procedural texture never modifies simulation data.
export function woodMaterial() {
  const mat = new T.MeshStandardMaterial({roughness:.79, side:T.DoubleSide});
  mat.onBeforeCompile=(shader)=>{
    shader.vertexShader = "attribute vec3 timber; attribute float value; varying vec3 vTimber; varying float vValue;\n"+shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\nvTimber = timber; vValue = value;");
    shader.fragmentShader = `
      varying vec3 vTimber;
      varying float vValue;
      float hash(vec2 p) { return fract(sin(dot(mod(p, 2000.), vec2(41.173, 279.3)))*45315.123); }
      float woodNoise(vec2 p) {
        vec2 i=floor(p), f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
      }
      vec3 colour(float x) {
        vec3 a=vec3(.024,.076,.16),b=vec3(.007,.55,.44),c=vec3(.88,.7,.08);
        vec3 d=vec3(1.,.18,.026),e=vec3(.64,.009,.05);
        return mix(mix(mix(mix(a,b,smoothstep(0.,.25,x)),c,smoothstep(.25,.5,x)),d,smoothstep(.5,.75,x)),
                   e,smoothstep(.75,1.,x));
      }
      vec3 grain(vec3 p) {
        float longWave=.003*woodNoise(p.xy*vec2(23.,3.))+.0009*woodNoise(p.xy*vec2(68.,7.));
        float r=length(vec2(p.x+.15,p.z+.05))+longWave;
        float phase=238.*r + .21*woodNoise(vec2(31.*r,p.y*1.6));
        float width=fwidth(phase);
        float rings=pow(.5+.5*cos(6.283*phase),5.)*(1.-smoothstep(.1,.6,width));
        float streak=woodNoise(vec2(r*2700.,p.y*23.));
        float grain=woodNoise(vec2(r*710.,p.y*12.));
        float board=woodNoise(vec2(r*31.,p.y*1.4));
        vec3 early=vec3(.82,.48,.217), late=vec3(.35,.133,.045);
        float amount=clamp(.17+.5*rings+.21*(grain-.5)+.28*(board-.5)+.12*(streak-.5),0.,1.);
        return mix(early,late,amount);
      }
    `+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace("#include <color_fragment>",
      "diffuseColor.rgb = vValue < 0. ? grain(vTimber)*(-vValue) : colour(vValue);");
  };
  return mat;
}

export function createPanel(run) {
  const {cells,nodes,ref,connectivity:ids,position,scale,dims:[nx,ny,nz],cuts,values,damage,cracks}=run;
  const geom=new T.BufferGeometry();
  const maxFaces=2*(nx*ny+ny*nz+nx*nz)+2*cuts.length+nx*nz;
  function attribute(name,n) {
    const buffer=new T.BufferAttribute(new Float32Array(maxFaces*6*n),n);
    geom.setAttribute(name,buffer.setUsage(T.DynamicDrawUsage));
    return buffer;
  }
  const pos=attribute("position",3),uv=attribute("timber",3),data=attribute("value",1);
  const surface=new T.Mesh(geom,woodMaterial());
  surface.frustumCulled=false;
  const edgeGeometry=new T.BufferGeometry();
  const lines=new T.BufferAttribute(new Float32Array(maxFaces*24),3);
  edgeGeometry.setAttribute("position",lines.setUsage(T.DynamicDrawUsage));
  const wire=new T.LineSegments(edgeGeometry,new T.LineBasicMaterial({color:0x192a2d,transparent:true,opacity:.48}));
  wire.frustumCulled=false;
  wire.visible=false;
  surface.material.polygonOffset=true;
  surface.material.polygonOffsetFactor=1;
  surface.material.polygonOffsetUnits=1;
  surface.add(wire);
  const nodeX=new Float32Array(nodes*3);
  const timber=ref.slice();
  const cos=Math.cos(run.grainRad),sin=Math.sin(run.grainRad);
  for(let i=0;i<ref.length;i+=3) {
    timber[i]=cos*ref[i]+sin*ref[i+1];
    timber[i+1]=-sin*ref[i]+cos*ref[i+1];
  }
  const owner=new Uint32Array(maxFaces);
  const cellValues=new Float32Array(cells),cellDamage=new Float32Array(cells);
  const [sx,sy,sz]=run.extent;
  const stride=[1,nx,nx*ny];
  const external=[],half=[];
  const keep=id=>Math.floor(id/nx)%ny<Math.floor(ny/2);
  for(let id=0;id<cells;id++) {
    const c=[id%nx,Math.floor(id/nx)%ny,Math.floor(id/(nx*ny))];
    for(let k=0;k<3;k++) {
      for(let side=0;side<2;side++) {
        const f=[id,k,side];
        if(c[k]===(side?run.dims[k]-1:0)) {
          external.push(f);
          if(keep(id)) half.push(f);
        } else if(k===1 && side && c[k]===Math.floor(ny/2)-1) half.push(f);
      }
    }
  }
  // Connectivity is final. Positions are shared by all clones until the
  // corresponding split. Draw an internal face only after its activation.
  const order=[0,1,3,0,3,2],edges=[0,1,1,3,3,2,2,0];
  const corners=Array.from({length:6},(_,f)=>{
    const k=f>>1;
    return [0,1,2,3].map(p=>((f&1)<<k)|((p&1)<<((k+1)%3))|((p>>1)<<((k+2)%3)));
  });
  const maxPlastic=Math.max(.01,Math.ceil(run.maxPlastic*100)/100);
  const maxStress=run.scene==="slam"?8:run.scene==="pad"?20:50;
  let frame=0,blend=0;
  function scalar(id,offset) {
    const i=frame*2*cells+offset*cells+id;
    const a=values[i]/255,b=values[i+2*cells]/255;
    return a*a*(1-blend)+b*b*blend;
  }
  function update(sample,field,cut) {
    frame=Math.min(run.frames-2,Math.floor(sample));
    blend=sample-frame;
    const nearest=Math.round(sample);
    const count=cracks[nearest];
    for(let k=0;k<3;k++) {
      const a=(3*frame+k)*nodes;
      for(let p=0;p<nodes;p++) {
        const dis=position[a+p]*(1-blend)+blend*position[a+p+3*nodes];
        nodeX[3*p+k]=ref[3*p+k]+dis*scale[k];
      }
    }
    const current=cut?half:external;
    const extra=[];
    cellDamage.fill(0);
    for(let i=0;i<count;i++) {
      const k=cuts[i]%3,a=Math.floor(cuts[i]/3),b=a+stride[k];
      const d=(damage[frame*cuts.length+i]*(1-blend)+damage[(frame+1)*cuts.length+i]*blend)/255;
      cellDamage[a]=Math.max(d,cellDamage[a]);
      cellDamage[b]=Math.max(d,cellDamage[b]);
      if(!cut || (keep(a) && keep(b))) {
        extra.push([a,k,1],[b,k,0]);
      }
    }
    for(let i=0;i<cells;i++) {
      if(field==="wood") cellValues[i]=-1+Math.min(.6,scalar(i,0)*2);
      if(field==="plastic") cellValues[i]=scalar(i,0)/maxPlastic;
      if(field==="stress") cellValues[i]=scalar(i,1)*100/maxStress;
      if(field==="damage") cellValues[i]=cellDamage[i];
    }
    let face=0;
    for(const faces of [current,extra]) for(const [id,k,s] of faces) {
      const cornersHere=corners[k*2+s];
      owner[face]=id;
      for(let p=0;p<6;p++) {
        const corner=order[s?p:5-p];
        const node=3*ids[id*8+cornersHere[corner]], ix=face*6+p;
        pos.setXYZ(ix,nodeX[node],nodeX[node+1],nodeX[node+2]);
        uv.setXYZ(ix,timber[node],timber[node+1],timber[node+2]);
        data.setX(ix,cellValues[id]*(field==="wood" && faces===extra ? .59 : 1));
      }
      if(wire.visible) for(let j=0;j<8;j++) {
        const node=3*ids[id*8+cornersHere[edges[j]]];
        lines.setXYZ(face*8+j,nodeX[node],nodeX[node+1],nodeX[node+2]);
      }
      face++;
    }
    pos.needsUpdate=uv.needsUpdate=data.needsUpdate=true;
    geom.setDrawRange(0,face*6);
    // Normals and the raycast bounds must follow the actual deformed surface.
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    if(wire.visible) {
      edgeGeometry.setDrawRange(0,face*8);
      lines.needsUpdate=true;
    }
  }
  function inspect(index) {
    const cell=owner[Math.floor(index/2)];
    return {cell,damage:100*cellDamage[cell],stress:100*scalar(cell,1),plastic:100*scalar(cell,0)};
  }
  return {surface,wire,update,inspect,maxPlastic,maxStress,center:new T.Vector3(sx/2,sy/2,0),thickness:sz};
}

function metal(color,roughness=.55) {
  return new T.MeshStandardMaterial({color,metalness:.2,roughness});
}

export function indenter(run) {
  const {shape,half:[x,y,z],radius:r,taper}=run.indenter;
  const group=new T.Group();
  if(!shape) return group;
  const mat=metal(shape===1?0x3b7072:0xb8c9cd);
  if(shape===3) {
    // Surface of the rounded extruded wedge used by the distance function.
    const path=new T.Shape();
    const angle=Math.atan(taper), height=2*z;
    path.moveTo(-taper*height,r+height);
    path.lineTo(-r*Math.cos(angle),r-r*Math.sin(angle));
    path.absarc(0,r,r,-Math.PI+angle,-angle,false);
    path.lineTo(taper*height,r+height);
    path.closePath();
    const geo=new T.ExtrudeGeometry(path,{depth:2*y,bevelEnabled:false,curveSegments:18});
    geo.translate(0,0,-y);
    geo.rotateX(Math.PI/2);
    group.add(new T.Mesh(geo,mat));
  } else {
    const geo=shape===4?new T.SphereGeometry(r,56,36):new RoundedBoxGeometry(2*x,2*y,2*z,9,r);
    const obj=new T.Mesh(geo,mat);
    obj.position.z=z;
    group.add(obj);
  }
  return group;
}

export function support(run) {
  const group=new T.Group();
  const [x,y,z]=run.extent;
  const rig=metal(0x57777b), steel=metal(0xb9cacc);
  function box(w,h,d,cx,cy,cz,mat) {
    const piece=new T.Mesh(new T.BoxGeometry(w,h,d),mat);
    piece.position.set(cx,cy,cz);
    group.add(piece);
  }
  if(run.scene==="panel") {
    const s=.014;
    for(const cy of [-s/2,y+s/2]) box(x+2*s,s,z+.012,x/2,cy,0,rig);
    for(const cx of [-s/2,x+s/2]) box(s,y,z+.012,cx,y/2,0,rig);
  } else {
    box(.037,y+.052,.035,x+.006,y/2,-z/2-.0175,rig);
    for(const cy of [-.006,y+.006]) box(x,.037,.035,x/2,cy,-z/2-.0175,rig);
    for(const cy of [.1,.5,.9]) {
      const pin=new T.Mesh(new T.CylinderGeometry(.013,.013,.112,32),steel);
      pin.position.set(-.011,cy*y,0);
      group.add(pin);
    }
  }
  return group;
}
