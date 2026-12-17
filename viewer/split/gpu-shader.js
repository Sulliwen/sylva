// The felling blow in WebGPU (f32). Same model as log.js, with these
// differences: leapfrog instead of kick-drift-kick, frictional impulses
// solved in parallel instead of one after the other, and no contact between
// loose chips and the wood beyond the crack face they left.
// Passes of a step: elem (cells), face (cracks, stress criterion, crack
// front), node (assembly, contact with the head, motion), tool (head).
// When a face must open, "flag" freezes the following steps: the
// topology is then changed by log.js on the CPU (see gpu.js).
// Buffers: C constants and geometry, L connectivity, D node constants,
// N nodes (u, v, impulses, energies), S cells then cracks, F forces, T head.
export const wgsl=`
struct Par {
  nc:u32, nv:u32, nk:u32, nf:u32, nr:u32, nt:u32, nu:u32, ne:u32,
  oAdj:u32, oKi:u32, oFi:u32, oRi:u32, oLi:u32, oKf:u32, oFf:u32, oRf:u32,
  oKd:u32, hasTool:u32, dt:f32, keep:f32, nose:vec4f, u:vec4f, a:vec4f, b:vec4f,
  half:vec4f, taper:f32, width:f32, mass:f32, stiff:f32, damp:f32, fric:f32, edge:f32, limit:f32
}
struct Head {flag:atomic<u32>, count:atomic<u32>, ids:array<u32,510>, s:array<f32,32>}
@group(0) @binding(0) var<uniform> p:Par;
@group(0) @binding(1) var<storage,read> C:array<f32>;
@group(0) @binding(2) var<storage,read> L:array<i32>;
@group(0) @binding(3) var<storage,read> D:array<f32>;
@group(0) @binding(4) var<storage,read_write> N:array<f32>;
@group(0) @binding(5) var<storage,read_write> S:array<f32>;
@group(0) @binding(6) var<storage,read_write> F:array<f32>;
@group(0) @binding(7) var<storage,read_write> T:Head;
fn ask(id:u32,kind:u32) {let i=atomicAdd(&T.count,1u); if(i<510u) {T.ids[i]=id*4u+kind;} atomicStore(&T.flag,1u);}
fn disp(n:u32)->vec3f {return vec3f(N[12*n],N[12*n+1],N[12*n+2]);}
fn velo(n:u32)->vec3f {return vec3f(N[12*n+3],N[12*n+4],N[12*n+5]);}
fn ref3(n:u32)->vec3f {return vec3f(D[8*n],D[8*n+1],D[8*n+2]);}
fn cellF(e:u32,k:u32)->vec3f {let o=49u*e+29u+3u*k; return vec3f(S[o],S[o+1],S[o+2]);}
fn cellP(e:u32,k:u32)->vec3f {let o=49u*e+38u+3u*k; return vec3f(S[o],S[o+1],S[o+2]);}
fn unit(v:vec3f)->vec3f {return v/max(1e-14,length(v));}
fn k3(i:u32)->vec3f {return vec3f(C[i],C[i+1],C[i+2]);}
fn res(i:u32,q:f32)->f32 {let h=12u+6u*i; let o=max(0.,q-C[h+4]); return C[h]+C[h+1]*(1.-exp(-C[h+2]*q))+C[h+3]*q+C[h+5]*o*o;}
fn der(i:u32,q:f32)->f32 {let h=12u+6u*i; return C[h+1]*C[h+2]*exp(-C[h+2]*q)+C[h+3]+2.*C[h+5]*max(0.,q-C[h+4]);}
fn incr(i:u32,q:f32,drive:f32,M:f32,gain:f32,rdt:f32)->f32 {
  let ex=drive-res(i,q); if(ex<=0.) {return 0.;}
  var lo=0.; var hi=ex/M; var d=ex/(M+der(i,q));
  for(var k=0;k<14;k++) {
    let inv=1./(d+rdt); let y=res(i,q+d); let a=1.+gain*d*inv; let f=y*a+M*d-drive;
    if(abs(f)<2e-6*drive) {break;}
    if(f>0.) {hi=d;} else {lo=d;}
    let nx=d-f/(M+der(i,q+d)*a+y*gain*rdt*inv*inv);
    d=select((lo+hi)*.5,nx,nx>lo && nx<hi);
  }
  return d;
}
fn gs(o:u32)->vec3f {return vec3f(S[o],S[o+1],S[o+2]);}
fn ss(o:u32,v:vec3f) {S[o]=v.x;S[o+1]=v.y;S[o+2]=v.z;}
@compute @workgroup_size(64) fn elem(@builtin(global_invocation_id) id:vec3u) {
  let e=id.x; if(e>=p.nc || T.s[15]!=0.) {return;}
  if(L[9u*e+8u]<0) {for(var i=0u;i<24u;i++) {F[24u*e+i]=0.;} return;}
  let dt=p.dt; let o=49u*e; let go=40u+43u*(u32(L[9u*e+8u])&0xffffffu);
  var U:array<vec3f,8>;
  for(var i=0u;i<8u;i++) {let n=12u*u32(L[9u*e+i]); U[i]=vec3f(N[n],N[n+1],N[n+2]);}
  for(var s=1u;s<8u;s*=2u) {for(var b=0u;b<8u;b+=2u*s) {for(var j=b;j<b+s;j++) {let a=U[j]; let c=U[j+s]; U[j]=a+c; U[j+s]=c-a;}}}
  for(var i=0u;i<8u;i++) {U[i]*=.125;}
  let r=vec3f(C[go],C[go+1],C[go+2]); let vol=C[go+3];
  let B=mat3x3f(C[go+4],C[go+5],C[go+6],C[go+7],C[go+8],C[go+9],C[go+10],C[go+11],C[go+12]);
  let Gm=mat3x3f(U[1]*r.x,U[2]*r.y,U[4]*r.z);
  let Fm=mat3x3f(Gm[0]+vec3f(1,0,0),Gm[1]+vec3f(0,1,0),Gm[2]+vec3f(0,0,1));
  let H=Gm*B; let Fw=B+H;
  let l2=vec3f(2.*dot(B[0],H[0])+dot(H[0],H[0]),2.*dot(B[1],H[1])+dot(H[1],H[1]),2.*dot(B[2],H[2])+dot(H[2],H[2]));
  let l=sqrt(1.+l2);
  var pl=gs(o);
  var ee=l2/(l+1.)+pl;
  let g=vec3f(dot(B[1],H[2])+dot(H[1],B[2])+dot(H[1],H[2]),dot(B[2],H[0])+dot(H[2],B[0])+dot(H[2],H[0]),dot(B[0],H[1])+dot(H[0],B[1])+dot(H[0],H[1]));
  let pe=gs(o+3); let pg=gs(o+6);
  let Cm=mat3x3f(C[0],C[1],C[2],C[3],C[4],C[5],C[6],C[7],C[8]); let G=k3(9);
  let tau=k3(30); let relax=k3(33);
  let fr=dt/(2.*tau+dt); let b=dot(relax,1.-fr);
  var off=vec3f(0.);
  for(var i=0u;i<3u;i++) {off+=(gs(o+9+3*i)*(1.-2.*fr[i])+pe*fr[i])*relax[i];}
  var st=Cm*(ee*(1.+b)-off);
  let Y=vec3f(C[12],C[18],C[24]);
  if(any(st<-Y)) {
    var dp=vec3f(0.);
    for(var it=0;it<12;it++) {
      var ch=0.;
      for(var i=0u;i<3u;i++) {
        let M=(1.+b)*Cm[i][i];
        let d=incr(i,pl[i],M*dp[i]-st[i],M,select(0.,C[36],dt>0.),select(1.,C[37]*dt,dt>0.));
        let de=d-dp[i]; st+=Cm[i]*(1.+b)*de; dp[i]=d; ch=max(ch,abs(de));
      }
      if(ch<1e-9) {break;}
    }
    pl+=dp; ee+=dp; ss(o,pl); S[o+27]-=dot(st,dp);
  }
  var tg=G*g;
  for(var i=0u;i<3u;i++) {
    let a=fr[i]; let vo=o+9u+3u*i; let so=o+18u+3u*i;
    var vv=gs(vo); var sv=gs(so);
    let uu=ee+pe-2.*vv; let ww=g+pg-2.*sv;
    S[o+28]+=.5*relax[i]*a*(1.-a)*(dot(uu,Cm*uu)+dot(G*ww,ww));
    vv+=uu*a; sv+=ww*a; ss(vo,vv); ss(so,sv);
    tg+=G*(g-sv)*relax[i];
  }
  var en=.5*(dot(ee,Cm*ee)+dot(g,G*g));
  for(var i=0u;i<3u;i++) {let r=ee-gs(o+9+3*i); let t=g-gs(o+18+3*i); en+=.5*relax[i]*(dot(r,Cm*r)+dot(G*t,t));}
  ss(o+3,ee); ss(o+6,g);
  let n=st/l;
  var Pw=mat3x3f(Fw[0]*n.x+Fw[1]*tg.z+Fw[2]*tg.y,Fw[1]*n.y+Fw[2]*tg.x+Fw[0]*tg.z,Fw[2]*n.z+Fw[0]*tg.y+Fw[1]*tg.x);
  let J=determinant(Fw); let def=C[38]-J;
  // A loose chip ground to less than 45 % of its volume leaves the model:
  // its stiffness grows as 1/length and would outrun the time step.
  if(J<.45 && u32(L[9u*e+8u])>=0x1000000u) {ask(e,2u);}
  if(def>0.) {let s=C[39]*def; en+=.5*C[39]*def*def; Pw-=s*mat3x3f(cross(Fw[1],Fw[2]),cross(Fw[2],Fw[0]),cross(Fw[0],Fw[1]));}
  var Pm=Pw*transpose(B);
  for(var c=0u;c<3u;c++) {ss(o+29+3*c,Fm[c]); ss(o+38+3*c,Pm[c]);}
  var sb=0.;
  var f:array<vec3f,8>;
  for(var k=0u;k<3u;k++) {
    let i=(k+1u)%3u; let j=(k+2u)%3u; let ik=7u^(1u<<j); let jk=7u^(1u<<i);
    let A=U[ik]*r[i]; let V=U[jk]*r[j];
    let s=vec3f(dot(Fm[i],A),dot(Fm[j],V),dot(Fm[i],V)+dot(Fm[j],A));
    let q=go+13u+9u*k;
    let t=mat3x3f(C[q],C[q+1],C[q+2],C[q+3],C[q+4],C[q+5],C[q+6],C[q+7],C[q+8])*s/3.; sb+=.5*dot(s,t);
    Pm[i]+=A*t.x+V*t.z; Pm[j]+=V*t.y+A*t.z;
    f[ik]+=(Fm[i]*t.x+Fm[j]*t.z)*r[i]; f[jk]+=(Fm[j]*t.y+Fm[i]*t.z)*r[j];
  }
  for(var i=0u;i<3u;i++) {
    let strain=dot(Fm[i],U[7])*r[i]; let t=C[go+40u+i]*strain/9.; sb+=.5*strain*t;
    Pm[i]+=U[7]*t*r[i]; f[7]+=Fm[i]*t*r[i]; f[1u<<i]=Pm[i]*r[i];
  }
  for(var s=1u;s<8u;s*=2u) {for(var b2=0u;b2<8u;b2+=2u*s) {for(var j=b2;j<b2+s;j++) {let a=f[j]; let c=f[j+s]; f[j]=a-c; f[j+s]=a+c;}}}
  S[o+47]=en*vol; S[o+48]=sb*vol;
  let sc=-vol*.125;
  for(var i=0u;i<8u;i++) {let q=24u*e+3u*i; let w=f[i]*sc; F[q]=w.x; F[q+1]=w.y; F[q+2]=w.z;}
}

const GA=.57735026919;
fn window(w:f32)->vec2f {let q=clamp(abs(w)-.5,0.,1.); return vec2f(1.-q*q*(3.-2.*q),-6.*q*(1.-q)*select(-1.,1.,w>=0.));}
fn crack(c:u32) {
  let ki=p.oKi+9u*c; let kf=p.oKf+12u*c; let kd=p.oKd+10u*c; let fo=24u*(p.nc+c);
  var out:array<vec3f,8>; var id:array<u32,8>;
  if(L[ki]<0) {for(var q=0u;q<24u;q++) {F[fo+q]=0.;} return;}
  var dx:array<vec3f,4>; var dv:array<vec3f,4>; var u=vec3f(0.); var v=vec3f(0.); var im:array<f32,4>;
  for(var i=0u;i<8u;i++) {id[i]=u32(L[ki+i]);}
  for(var i=0u;i<4u;i++) {
    let l=id[i]; let r=id[i+4u]; let ul=disp(l); let ur=disp(r);
    dx[i]=ur-ul; dv[i]=velo(r)-velo(l); im[i]=select(D[8*l+3]+D[8*r+3],0.,l==r);
    let mid=(ref3(l)+.5*(ul+ur))*.5;
    u+=mid*select(-1.,1.,(i&1u)!=0u); v+=mid*select(-1.,1.,(i&2u)!=0u);
  }
  let uv=cross(u,v); let n=unit(uv); let t=unit(u); let s=cross(n,t);
  let fa=C[kf+6]; let area=fa*.25; let ratio=length(uv)/fa;
  let bl=clamp((ratio-.55)/.3,0.,1.); let proj=bl*bl*(3.-2.*bl); let deriv=6.*bl*(1.-bl)/.3;
  let gapF=vec3f(C[kf],C[kf+1],C[kf+2]); let kk=vec3f(C[kf+3],C[kf+4],C[kf+5]);
  let stiff=min(300e9,C[kf+7]/C[kf+8]); let hi=C[kf+9]; let hj=C[kf+10]; let pf=.2;
  var ag=0.; var dn=vec3f(0.); var dt_=vec3f(0.); var stored=0.; var fric=0.;
  for(var q=0u;q<4u;q++) {
    var w:array<f32,4>; var diff=vec3f(0.); var rv=vec3f(0.); var inv=0.;
    for(var i=0u;i<4u;i++) {
      w[i]=.25*(1.+select(GA,-GA,((i^q)&1u)!=0u))*(1.+select(GA,-GA,((i^q)&2u)!=0u));
      diff+=dx[i]*w[i]; rv+=dv[i]*w[i]; inv+=w[i]*w[i]*im[i];
    }
    let gap=vec3f(dot(n,diff),dot(t,diff),dot(s,diff));
    var tr=vec3f(0.); var dmg=S[kd+q];
    if(dmg<1.) {
      let g=vec3f(max(0.,gap.x),gap.yz); let r=length(g/gapF); let el=kk*g; let wk=.5*dot(g,el);
      if(r>pf) {
        let d=min(1.,(r-pf)/(r*(1.-pf)));
        if(d>dmg) {let old=pf/(1.-dmg*(1.-pf)); S[kd+4u+q]+=wk*pf*(min(1.,r)-old)/((1.-pf)*r*r); dmg=d; S[kd+q]=d;}
      }
      stored+=area*wk*(1.-dmg); tr=el*(1.-dmg);
    }
    if(gap.x<0. && proj>0.) {
      let wa=window(gap.y/hi); let wb=window(gap.z/hj); let ww=wa.x*wb.x;
      var pr=-gap.x*stiff; var e=-.5*gap.x*pr;
      ag+=area*e*ww*deriv/fa; pr*=proj; e*=proj;
      tr+=vec3f(-pr*ww,e*wa.y*wb.x/hi,e*wb.y*wa.x/hj);
      stored+=area*e*ww;
      if(dmg>0. && ww>0. && inv>0.) {
        let sl=rv-n*dot(n,rv); let sp=length(sl);
        if(sp>1e-9) {
          // A sixth each: several samples act on the same node at once.
          let J=min(.32*dmg*p.dt*area*pr*ww,.17*sp/inv);
          fric+=J*sp-.5*J*J*inv;
          let f=sl/sp*(J/p.dt);
          for(var i=0u;i<4u;i++) {if(id[i]!=id[i+4u]) {out[i]+=f*w[i]; out[i+4u]-=f*w[i];}}
        }
      }
    }
    let f=(n*tr.x+t*tr.y+s*tr.z)*area;
    for(var i=0u;i<4u;i++) {out[i]+=f*w[i]; out[i+4u]-=f*w[i];}
    dn+=(diff*tr.x+cross(t,diff)*tr.z)*area; dt_+=(diff*tr.y+cross(diff,n)*tr.z)*area;
  }
  // A front that reached a free surface (log.js, ligament).
  let lig=u32(L[ki+8]);
  for(var d=0u;d<2u;d++) {for(var g=0u;g<2u;g++) {if((lig&(1u<<(2u*d+g)))!=0u) {
    var all=true; for(var i=0u;i<4u;i++) {if(((i>>d)&1u)!=g && S[kd+i]<1.) {all=false;}}
    if(all) {for(var i=0u;i<4u;i++) {S[kd+i]=1.;}}
  }}}
  let nuv=max(1e-14,length(uv)); let gn=(dn-n*dot(dn,n))/nuv+n*ag; let nu=max(1e-14,length(u));
  let gu=cross(v,gn)+(dt_-t*dot(dt_,t))/nu; let gv=cross(gn,u);
  for(var i=0u;i<4u;i++) {let z=gu*select(.25,-.25,(i&1u)!=0u)+gv*select(.25,-.25,(i&2u)!=0u); out[i]+=z; out[i+4u]+=z;}
  for(var i=0u;i<8u;i++) {F[fo+3*i]=out[i].x; F[fo+3*i+1]=out[i].y; F[fo+3*i+2]=out[i].z;}
  S[kd+8]=stored; S[kd+9]+=fric;
}
fn frame(a:u32,b:u32,k:u32)->mat3x3f {
  let i=(k+1u)%3u; let j=(k+2u)%3u; let t=unit(cellF(a,i)+cellF(b,i));
  let n=unit(cross(t,cellF(a,j)+cellF(b,j))); return mat3x3f(n,t,cross(n,t));
}
fn stress(c:u32) {
  let i=p.oFi+4u*c; let o=p.oFf+4u*c; let a=u32(L[i]); let b=u32(L[i+1]); let k=u32(L[i+2]);
  let P=(cellP(a,k)+cellP(b,k))*.5;
  if(dot(P,P)*4.<C[o+3]) {return;}
  var t=P*frame(a,b,k); t.x=max(0.,t.x); let r=t/vec3f(C[o],C[o+1],C[o+2]);
  if(dot(r,r)>=1.) {ask(u32(L[i+3]),0u);}
}
fn front(c:u32) {
  let i=p.oRi+26u*c; let o=p.oRf+6u*c; let fr=frame(u32(L[i]),u32(L[i+1]),u32(L[i+2]));
  var G=vec3f(0.); var n=0.;
  for(var b=0u;b<2u;b++) {
    let q=i+4u+11u*b; if(L[q]<0) {continue;}
    var Z=vec3f(0.);
    for(var j=0u;j<8u;j++) {let s=L[q+2u+j]; if(s!=0) {let f=u32(abs(s))-1u; Z+=select(-.5,.5,s>0)*vec3f(F[f],F[f+1],F[f+2]);}}
    let op=(disp(u32(L[q+1]))-disp(u32(L[q])))*fr*C[o+3]; let z=Z*fr; let w=C[o+4+b];
    if(z.x>0. && op.x>0.) {G.x+=z.x*op.x*w;}
    G.y+=max(0.,z.y*op.y)*w; G.z+=max(0.,z.z*op.z)*w; n+=1.;
  }
  if(n==0.) {return;}
  G/=n;
  if(sqrt(G.x/C[o])+G.y/C[o+1]+G.z/C[o+2]>=1.) {ask(u32(L[i+3]),0u);}
}
@compute @workgroup_size(64) fn face(@builtin(global_invocation_id) id:vec3u) {
  var i=id.x;
  if(T.s[15]!=0.) {return;}
  if(i<p.nk) {crack(i); return;} i-=p.nk;
  if(i<p.nr) {front(i); return;} i-=p.nr;
  if(i<p.nf) {stress(i);}
}
// Signed distance to the head in its own frame (log.js, localDistance).
fn head(q0:vec3f,hint:f32,lip:f32,n:ptr<function,vec3f>)->f32 {
  let x=q0.x; let y=q0.y; var z=q0.z; let r=p.half.w;
  let s=select(select(-1.,1.,x>=0.),select(hint,1.,hint==0.),abs(x)<=1e-9);
  let inv=1./sqrt(1.+p.taper*p.taper);
  var d:f32; var nx:f32; var nz:f32; var cap:f32;
  if(lip!=0.) {
    let far=-1e-4;
    d=(max(far,lip*x)-p.taper*z)*inv+r; nx=select(0.,lip*inv,lip*x>far); nz=-p.taper*inv;
    cap=lip*x-(p.width*.5-r); if(cap>d) {d=cap; nx=lip; nz=0.;}
  } else {
    z-=r; d=(abs(x)-p.taper*z)*inv; nx=s*inv; nz=-p.taper*inv;
    if(z+p.taper*abs(x)<0.) {let l=length(vec2f(x,z)); d=l; nx=select(0.,x/l,l>1e-12); nz=select(-1.,z/l,l>1e-12);}
    cap=abs(x)-(p.width*.5-r); if(cap>d) {d=cap; nx=s; nz=0.;}
  }
  let e=abs(y)-p.half.y; let sy=select(-1.,1.,y>=0.);
  if(d>0. && e>0.) {let l=length(vec2f(d,e)); *n=vec3f(nx*d/l,sy*e/l,nz*d/l); return l-r;}
  *n=select(vec3f(0.,sy,0.),vec3f(nx,0.,nz),d>=e);
  return max(d,e)-r;
}
fn local(x:vec3f)->vec3f {let r=x-p.nose.xyz; return vec3f(dot(r,p.u.xyz)-T.s[0],dot(r,p.a.xyz),dot(r,p.b.xyz)-T.s[1]);}
@compute @workgroup_size(64) fn node(@builtin(global_invocation_id) id:vec3u) {
  let n=id.x; if(n>=p.nv || T.s[15]!=0.) {return;}
  let im=D[8*n+3]; let o=12u*n;
  if(im==0.) {return;}
  var f=vec3f(0.);
  for(var i=0u;i<20u;i++) {let q=L[p.oAdj+20u*n+i]; if(q<0) {break;} let j=u32(q); f+=vec3f(F[j],F[j+1],F[j+2]);}
  let v0=velo(n); var v=v0*p.keep+f*im*p.dt; v.z-=9.81*p.dt;
  var ju=0.; var jb=0.; var R=0.;
  if(p.hasTool!=0u) {
    let x=ref3(n)+disp(n); let q=local(x);
    if(q.z>0. && q.z<=p.half.z && abs(q.y)<=p.half.y+p.half.w && abs(q.x)<=p.half.x+p.half.w) {
      var l:vec3f; let depth=-head(q,D[8*n+6],D[8*n+5],&l);
      if(depth>0.) {
        let k=p.stiff*D[8*n+4]; R=k*depth; let mi=im+(l.x*l.x+l.z*l.z)/p.mass;
        let nn=p.u.xyz*l.x+p.a.xyz*l.y+p.b.xyz*l.z; let bv=p.u.xyz*T.s[2]+p.b.xyz*T.s[3];
        var J=nn*R*p.dt; v+=J*im;
        let vr=dot(v-bv,nn); let c=2.*p.damp*sqrt(k/mi);
        let jn=max(0.,-vr)*(1.-exp(-c*p.dt*mi))/mi;
        v+=nn*jn*im; J+=nn*jn; var jf=vec3f(0.);
        let rel=v-bv; let sl=rel-nn*dot(nn,rel); let sp=length(sl);
        if(sp>1e-9) {
          let dir=-sl/sp; let du=dot(dir,p.u.xyz); let db=dot(dir,p.b.xyz); let ef=im+(du*du+db*db)/p.mass;
          let jt=min(p.fric*(p.dt*R+jn),sp/ef); v+=dir*jt*im; jf=dir*jt; J+=jf;
        }
        // Work of an impulse in leapfrog: over the mean of the velocities
        // before and after the whole step.
        let mean=.5*(v0+v)-bv; N[o+9]-=dot(jf,mean); N[o+10]-=jn*dot(nn,mean);
        ju=-dot(J,p.u.xyz); jb=-dot(J,p.b.xyz);
      }
    }
  }
  N[o+3]=v.x; N[o+4]=v.y; N[o+5]=v.z; N[o+6]=ju; N[o+7]=jb; N[o+8]=R;
  N[o]+=v.x*p.dt; N[o+1]+=v.y*p.dt; N[o+2]+=v.z*p.dt;
}
var<workgroup> part:array<vec3f,64>;
var<workgroup> grip:array<vec4f,64>;   // edge faces: engaged, 1/M, w/M, length
@compute @workgroup_size(64) fn tool(@builtin(local_invocation_index) i:u32) {
  let on=T.s[15]==0.; let wd=2.*p.half.w/sqrt(1.+p.taper*p.taper);
  var a=vec3f(0.); var g=vec4f(0.);
  if(on) {
    for(var k=i;k<p.nt;k+=64u) {let m=u32(L[p.oLi+k]); let o=12u*m; a+=vec3f(N[o+6],N[o+7],N[o+8]*D[8*m+7]);}
    if(p.hasTool!=0u) {
      // Faces of the blade plane reached by the edge.
      for(var k=i;k<p.nu;k+=64u) {
        let q=p.oLi+p.nt+5u*k; var top=-1e9;
        for(var c=0u;c<4u;c++) {let m=u32(L[q+c]); top=max(top,local(ref3(m)+disp(m)).z);}
        if(top>=0.) {ask(u32(L[q+4u]),1u);}
      }
      if(i<p.ne) {
        let q=p.oLi+p.nt+p.nu*5u+5u*i; var bottom=1e9; var open=0.; var M=0.; var w=0.;
        for(var c=0u;c<2u;c++) {
          let na=u32(L[q+2u*c]); let nb=u32(L[q+2u*c+1u]); let ma=1./max(D[8*na+3],1e-9);
          bottom=min(bottom,local(ref3(na)+disp(na)).z); open=max(open,dot(disp(nb)-disp(na),p.u.xyz));
          M+=ma; w+=dot(velo(na),p.b.xyz)*ma;
          if(nb!=na) {let mb=1./max(D[8*nb+3],1e-9); M+=mb; w+=dot(velo(nb),p.b.xyz)*mb;}
        }
        g=vec4f(select(0.,1.,bottom<=0. && open<=wd),1./M,w/M,bitcast<f32>(L[q+4u]));
      }
    }
  }
  part[i]=a; grip[i]=g;
  workgroupBarrier();
  if(i!=0u || !on) {return;}
  var s=vec3f(0.); for(var k=0u;k<64u;k++) {s+=part[k];}
  let dt=p.dt;
  T.s[11]+=1.; T.s[4]+=dt;
  if(p.hasTool!=0u) {
    var vu=T.s[2]+s.x/p.mass-9.81*p.u.z*dt; var vb=T.s[3]+s.y/p.mass-9.81*p.b.z*dt;
    T.s[0]+=vu*dt; T.s[1]+=vb*dt;
    // Edge crushing its way in where no crack has run ahead (edgeImpulse).
    for(var k=0u;k<min(64u,p.ne);k++) {
      let e=grip[k]; let r=vb-e.z; if(e.x==0. || r>=0.) {continue;}
      let me=1./(1./p.mass+e.y); let J=min(p.edge*wd*e.w*dt,-r*me); vb+=J/p.mass;
      let q=p.oLi+p.nt+p.nu*5u+5u*k;
      for(var c=0u;c<4u;c++) {
        let nn=u32(L[q+c]); if(c%2u==1u && L[q+c]==L[q+c-1u]) {continue;}
        for(var d=0u;d<3u;d++) {N[12*nn+3+d]-=J*e.y*p.b[d];}
      }
      T.s[8]+=J*(-r)-.5*J*J/me;
    }
    T.s[2]=vu; T.s[3]=vb;
    T.s[5]=s.z; T.s[6]=max(T.s[6],s.z); T.s[9]=s.y/dt; T.s[10]=max(T.s[10],T.s[9]); T.s[12]=min(T.s[12],T.s[1]);
    if(T.s[4]>5e-4) {
      if(abs(vb)<.05) {T.s[7]+=dt; if(T.s[7]>3e-4) {T.s[13]=1.;}} else {T.s[7]=0.;}
      if(vb>0. && s.z<.02*T.s[6]) {T.s[13]=2.;}
    }
    if(T.s[4]>p.limit) {T.s[13]=3.;}
  }
  if(T.s[13]!=0. || T.s[11]>=T.s[14]) {atomicStore(&T.flag,1u);}
  if(atomicLoad(&T.flag)!=0u) {T.s[15]=1.;}
}
`;
