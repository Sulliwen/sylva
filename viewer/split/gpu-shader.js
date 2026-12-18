// The felling blow in WebGPU (f32). Same model as log.js, with these
// differences: leapfrog instead of kick-drift-kick, frictional impulses
// solved in parallel instead of one after the other, no contact between
// loose chips and the wood beyond the crack face they left, and loose cells
// that leave one by one once nothing presses them.
// Passes of a step: elem (cells), face (cracks, stress criterion, crack
// front, faces reached by the edge), node (assembly, contact with the head,
// motion), tool (head).
//
// The mesh changes on the card itself, with no trip to the processor. Each
// corner of each cell has its own slot (8 x cell + corner) for the motion
// of its node. Around each vertex of the grid, the cells that still hold
// together through a face that has not opened share one node, as split()
// makes them in log.js: the node pass works these groups out at every step
// for the vertices a crack or a missing cell has touched, and takes the
// others whole. A face that opens only writes the step it opens at.
// Times are counted in steps, from 1: a face opened or a cell removed
// during step n carries n + 1, the first step it acts at.
// Buffers: C constants (law, kinds of cell, faces), L connectivity (cells,
// faces, vertices, faces under the edge), D vertices then slots (what a
// cell gives its corner), N slots then one block per vertex (what its
// nodes do to the head), S cells then faces, F forces (cells then faces),
// T head, then one flag per vertex, face and cell that a crack has
// touched. Everything is read in blocks of four numbers (layouts in
// gpu.js).
export const wgsl=`
struct Par {
  nc:u32, nv:u32, nf:u32, spare:u32, nu:u32, oF:u32, oV:u32, oT:u32,
  oFc:u32, oKd:u32, hasTool:u32, cutAxis:u32, sideAxis:u32, far0:u32, far1:u32, edgeAxis:u32,
  dt:f32, keep:f32, loose:f32, pad:f32, nose:vec4f, u:vec4f, a:vec4f, b:vec4f,
  half:vec4f, taper:f32, width:f32, mass:f32, stiff:f32, damp:f32, fric:f32, edge:f32, limit:f32
}
struct Head {opened:atomic<u32>, cut:atomic<u32>, gone:atomic<u32>, pad:u32, s:array<f32,32>, flag:array<atomic<u32>>}
@group(0) @binding(0) var<uniform> p:Par;
@group(0) @binding(1) var<storage,read> C:array<vec4f>;
@group(0) @binding(2) var<storage,read> L:array<vec4i>;
@group(0) @binding(3) var<storage,read> D:array<vec4f>;
@group(0) @binding(4) var<storage,read_write> N:array<vec4f>;
@group(0) @binding(5) var<storage,read_write> S:array<vec4f>;
@group(0) @binding(6) var<storage,read_write> F:array<vec4f>;
@group(0) @binding(7) var<storage,read_write> T:Head;
const BIG=1e6;
fn disp(q:u32)->vec3f {return N[4u*q].xyz;}
fn corner(axis:u32,side:u32,q:u32)->u32 {return (side<<axis)|((q&1u)<<((axis+1u)%3u))|((q>>1u)<<((axis+2u)%3u));}
fn vertexAt(e:u32,c:u32)->u32 {return u32(L[6u*e+4u+(c>>2u)][c&3u]);}
fn kind(e:u32)->u32 {return 13u+16u*u32(L[6u*e].x);}
// Face of cell e on side j (2 x axis, + 1 for the far side), -1 if none.
fn faceOf(e:u32,j:u32)->i32 {let q=2u+j; return L[6u*e+(q>>2u)][q&3u];}
fn gone(e:u32,tick:f32)->bool {let w=S[15u*e+12u].w; return w>0. && w<=tick;}
// State of a face: step it opens at, step the edge reaches it at (-1: not
// on the blade plane), edge crushing its way in (1) or past (2), broken.
fn state(f:u32)->vec4f {return S[p.oKd+4u*f+3u];}
fn cellF(e:u32,k:u32)->vec3f {return S[15u*e+9u+k].xyz;}
fn cellP(e:u32,k:u32)->vec3f {return S[15u*e+12u+k].xyz;}
fn unit(v:vec3f)->vec3f {return v/max(1e-14,length(v));}
fn res(i:u32,q:f32)->f32 {let a=C[6u+2u*i]; let b=C[7u+2u*i]; let o=max(0.,q-b.x); return a.x+a.y*(1.-exp(-a.z*q))+a.w*q+b.y*o*o;}
fn der(i:u32,q:f32)->f32 {let a=C[6u+2u*i]; let b=C[7u+2u*i]; return a.y*a.z*exp(-a.z*q)+a.w+2.*b.y*max(0.,q-b.x);}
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
@compute @workgroup_size(64) fn elem(@builtin(global_invocation_id) id:vec3u) {
  let e=id.x; if(e>=p.nc || T.s[15]!=0.) {return;}
  let o=15u*e; let tick=T.s[11]+1.; let odd=u32(T.s[11])&1u;
  let w4=S[o+4u]; let w5=S[o+5u]; let w6=S[o+6u]; var away=w6.w;
  if(away>0. && away<=tick) {S[o+5u-odd].w=BIG; return;}
  // Hops to the clamped ends through the faces that still hold, read from
  // the neighbours as they were a step ago (two values, for even and odd
  // steps). In a piece cut loose the count climbs for ever: past p.loose
  // the cell is in a loose piece.
  let c0=L[6u*e]; var hops=0.;
  if(c0.y==0) {
    let c2=L[6u*e+2u]; let c3=L[6u*e+3u]; var nb=array<i32,6>(c2.x,c2.y,c2.z,c2.w,c3.x,c3.y);
    hops=BIG;
    if(atomicLoad(&T.flag[p.nv+p.nf+e])==0u) {
      for(var j=0u;j<6u;j++) {if(nb[j]>=0) {hops=min(hops,S[15u*u32(nb[j])+4u+odd].w+1.);}}
    } else {
      let c1=L[6u*e+1u]; var fc=array<i32,6>(c0.z,c0.w,c1.x,c1.y,c1.z,c1.w);
      for(var j=0u;j<6u;j++) {
        if(nb[j]<0) {continue;}
        let st=state(u32(fc[j])); if(st.x>0. && st.x<=tick && st.w!=0.) {continue;}
        hops=min(hops,S[15u*u32(nb[j])+4u+odd].w+1.);
      }
    }
    hops=min(hops,BIG);
  }
  let loose=select(w4.w,w5.w,odd==1u)>p.loose;
  let w7=S[o+7u]; let w8=S[o+8u];
  // A loose cell that nothing presses for 50 microseconds, neither the head
  // nor an open face, leaves the model: it flies off as a chip (why = 1).
  // Left in, it would wander and meet the wood it left on the wrong side.
  var idle=0.; var why=w8.w;
  if(loose) {
    var pressed=false;
    for(var i=0u;i<8u;i++) {if(N[4u*(8u*e+i)+2u].x>0.) {pressed=true;}}
    let d1=L[6u*e+1u]; let d2=L[6u*e+2u]; let d3=L[6u*e+3u];
    var mine=array<i32,6>(c0.z,c0.w,d1.x,d1.y,d1.z,d1.w); var next=array<i32,6>(d2.x,d2.y,d2.z,d2.w,d3.x,d3.y);
    for(var j=0u;j<6u;j++) {
      if(next[j]>=0 && !gone(u32(next[j]),tick)) {
        let st=state(u32(mine[j]));
        if(st.x>0. && st.x<=tick && S[p.oKd+4u*u32(mine[j])+2u].x>1e-7) {pressed=true;}
      }
    }
    idle=select(w7.w+1.,0.,pressed);
    if(idle*p.dt>50e-6) {
      away=tick+1.; why=1.; atomicAdd(&T.gone,1u);
      for(var c=0u;c<8u;c++) {atomicStore(&T.flag[vertexAt(e,c)],1u);}
    }
  }
  let dt=p.dt; let go=13u+16u*u32(c0.x);
  var U:array<vec3f,8>;
  for(var i=0u;i<8u;i++) {U[i]=disp(8u*e+i);}
  for(var s=1u;s<8u;s*=2u) {for(var b=0u;b<8u;b+=2u*s) {for(var j=b;j<b+s;j++) {let a=U[j]; let c=U[j+s]; U[j]=a+c; U[j+s]=c-a;}}}
  for(var i=0u;i<8u;i++) {U[i]*=.125;}
  let g0=C[go]; let r=g0.xyz; let vol=g0.w; let B=mat3x3f(C[go+1].xyz,C[go+2].xyz,C[go+3].xyz);
  let Gm=mat3x3f(U[1]*r.x,U[2]*r.y,U[4]*r.z);
  let Fm=mat3x3f(Gm[0]+vec3f(1,0,0),Gm[1]+vec3f(0,1,0),Gm[2]+vec3f(0,0,1));
  let H=Gm*B; let Fw=B+H;
  let l2=vec3f(2.*dot(B[0],H[0])+dot(H[0],H[0]),2.*dot(B[1],H[1])+dot(H[1],H[1]),2.*dot(B[2],H[2])+dot(H[2],H[2]));
  let l=sqrt(1.+l2);
  let w0=S[o]; let w1=S[o+1]; let w2=S[o+2];
  var vn=array<vec3f,3>(S[o+3].xyz,w4.xyz,w5.xyz); var vs=array<vec3f,3>(w6.xyz,w7.xyz,w8.xyz);
  var work=w0.w; var heat=w1.w;
  var pl=w0.xyz;
  var ee=l2/(l+1.)+pl;
  let g=vec3f(dot(B[1],H[2])+dot(H[1],B[2])+dot(H[1],H[2]),dot(B[2],H[0])+dot(H[2],B[0])+dot(H[2],H[0]),dot(B[0],H[1])+dot(H[0],B[1])+dot(H[0],H[1]));
  let pe=w1.xyz; let pg=w2.xyz;
  let Cm=mat3x3f(C[0].xyz,C[1].xyz,C[2].xyz); let G=C[3].xyz;
  let tau=C[4].xyz; let relax=C[5].xyz;
  let fr=dt/(2.*tau+dt); let b=dot(relax,1.-fr);
  var off=vec3f(0.);
  for(var i=0u;i<3u;i++) {off+=(vn[i]*(1.-2.*fr[i])+pe*fr[i])*relax[i];}
  var st=Cm*(ee*(1.+b)-off);
  let Y=vec3f(C[6].x,C[8].x,C[10].x);
  if(any(st<-Y)) {
    var dp=vec3f(0.);
    for(var it=0;it<12;it++) {
      var ch=0.;
      for(var i=0u;i<3u;i++) {
        let M=(1.+b)*Cm[i][i];
        let d=incr(i,pl[i],M*dp[i]-st[i],M,C[3].w,C[4].w*dt);
        let de=d-dp[i]; st+=Cm[i]*(1.+b)*de; dp[i]=d; ch=max(ch,abs(de));
      }
      if(ch<1e-9) {break;}
    }
    pl+=dp; ee+=dp; work-=dot(st,dp);
  }
  var tg=G*g;
  for(var i=0u;i<3u;i++) {
    let a=fr[i]; let uu=ee+pe-2.*vn[i]; let ww=g+pg-2.*vs[i];
    heat+=.5*relax[i]*a*(1.-a)*(dot(uu,Cm*uu)+dot(G*ww,ww));
    vn[i]+=uu*a; vs[i]+=ww*a;
    tg+=G*(g-vs[i])*relax[i];
  }
  var en=.5*(dot(ee,Cm*ee)+dot(g,G*g));
  for(var i=0u;i<3u;i++) {let r=ee-vn[i]; let t=g-vs[i]; en+=.5*relax[i]*(dot(r,Cm*r)+dot(G*t,t));}
  let n=st/l;
  var Pw=mat3x3f(Fw[0]*n.x+Fw[1]*tg.z+Fw[2]*tg.y,Fw[1]*n.y+Fw[2]*tg.x+Fw[0]*tg.z,Fw[2]*n.z+Fw[0]*tg.y+Fw[1]*tg.x);
  let J=determinant(Fw); let def=C[5].w-J;
  // A loose chip ground to less than 45 % of its volume leaves the model:
  // its stiffness grows as 1/length and would outrun the time step.
  if(J<.45 && loose && away==0.) {
    away=tick+1.; atomicAdd(&T.gone,1u);
    for(var c=0u;c<8u;c++) {atomicStore(&T.flag[vertexAt(e,c)],1u);}
  }
  if(def>0.) {let s=C[12].x*def; en+=.5*s*def; Pw-=s*mat3x3f(cross(Fw[1],Fw[2]),cross(Fw[2],Fw[0]),cross(Fw[0],Fw[1]));}
  var Pm=Pw*transpose(B);
  for(var c=0u;c<3u;c++) {S[o+9+c]=vec4f(Fm[c],0.); S[o+12+c]=vec4f(Pm[c],away);}
  var sb=0.; let cubic=C[go+13].xyz;
  var f:array<vec3f,8>;
  for(var k=0u;k<3u;k++) {
    let i=(k+1u)%3u; let j=(k+2u)%3u; let ik=7u^(1u<<j); let jk=7u^(1u<<i);
    let A=U[ik]*r[i]; let V=U[jk]*r[j];
    let s=vec3f(dot(Fm[i],A),dot(Fm[j],V),dot(Fm[i],V)+dot(Fm[j],A));
    let q=go+4u+3u*k;
    let t=mat3x3f(C[q].xyz,C[q+1].xyz,C[q+2].xyz)*s/3.; sb+=.5*dot(s,t);
    Pm[i]+=A*t.x+V*t.z; Pm[j]+=V*t.y+A*t.z;
    f[ik]+=(Fm[i]*t.x+Fm[j]*t.z)*r[i]; f[jk]+=(Fm[j]*t.y+Fm[i]*t.z)*r[j];
  }
  for(var i=0u;i<3u;i++) {
    let strain=dot(Fm[i],U[7])*r[i]; let t=cubic[i]*strain/9.; sb+=.5*strain*t;
    Pm[i]+=U[7]*t*r[i]; f[7]+=Fm[i]*t*r[i]; f[1u<<i]=Pm[i]*r[i];
  }
  for(var s=1u;s<8u;s*=2u) {for(var b2=0u;b2<8u;b2+=2u*s) {for(var j=b2;j<b2+s;j++) {let a=f[j]; let c=f[j+s]; f[j]=a-c; f[j+s]=a+c;}}}
  S[o]=vec4f(pl,work); S[o+1]=vec4f(ee,heat); S[o+2]=vec4f(g,en*vol); S[o+3]=vec4f(vn[0],sb*vol);
  S[o+4]=vec4f(vn[1],select(hops,w4.w,odd==0u)); S[o+5]=vec4f(vn[2],select(w5.w,hops,odd==0u)); S[o+6]=vec4f(vs[0],away);
  S[o+7]=vec4f(vs[1],idle); S[o+8]=vec4f(vs[2],why);
  let sc=-vol*.125;
  for(var i=0u;i<8u;i++) {F[8u*e+i]=vec4f(f[i]*sc,0.);}
}

const GA=.57735026919;
fn window(w:f32)->vec2f {let q=clamp(abs(w)-.5,0.,1.); return vec2f(1.-q*q*(3.-2.*q),-6.*q*(1.-q)*select(-1.,1.,w>=0.));}
// Cohesion and contact of an open face (log.js, cohesive). Returns 1 once
// the face holds nothing any more.
fn crack(f:u32,a:u32,b:u32,k:u32)->f32 {
  let kf=p.oFc+5u*f; let kd=p.oKd+4u*f; let fo=8u*(p.nc+f);
  var out:array<vec3f,8>; var apart:array<bool,4>;
  var dx:array<vec3f,4>; var dv:array<vec3f,4>; var u=vec3f(0.); var v=vec3f(0.); var im:array<f32,4>;
  for(var i=0u;i<4u;i++) {
    let ca=corner(k,1u,i); let l=4u*(8u*a+ca); let r=4u*(8u*b+corner(k,0u,i));
    let ul=N[l]; let ur=N[r]; let vl=N[l+1u]; let vr=N[r+1u];
    apart[i]=ul.w!=ur.w;
    dx[i]=ur.xyz-ul.xyz; dv[i]=vr.xyz-vl.xyz; im[i]=select(0.,vl.w+vr.w,apart[i]);
    let mid=(D[2u*vertexAt(a,ca)].xyz+.5*(ul.xyz+ur.xyz))*.5;
    u+=mid*select(-1.,1.,(i&1u)!=0u); v+=mid*select(-1.,1.,(i&2u)!=0u);
  }
  let uv=cross(u,v); let n=unit(uv); let t=unit(u); let s=cross(n,t);
  let c0=C[kf]; let c1=C[kf+1]; let c2=C[kf+2]; var damage=S[kd]; var lost=S[kd+1];
  let fa=c1.z; let area=fa*.25; let ratio=length(uv)/fa;
  let bl=clamp((ratio-.55)/.3,0.,1.); let proj=bl*bl*(3.-2.*bl); let deriv=6.*bl*(1.-bl)/.3;
  let gapF=c0.xyz; let kk=vec3f(c0.w,c1.xy);
  let stiff=min(300e9,c1.w/c2.x); let hi=c2.y; let hj=c2.z; let pf=.2;
  var ag=0.; var dn=vec3f(0.); var dt_=vec3f(0.); var stored=0.; var fric=0.;
  for(var q=0u;q<4u;q++) {
    var w:array<f32,4>; var diff=vec3f(0.); var rv=vec3f(0.); var inv=0.;
    for(var i=0u;i<4u;i++) {
      w[i]=.25*(1.+select(GA,-GA,((i^q)&1u)!=0u))*(1.+select(GA,-GA,((i^q)&2u)!=0u));
      diff+=dx[i]*w[i]; rv+=dv[i]*w[i]; inv+=w[i]*w[i]*im[i];
    }
    let gap=vec3f(dot(n,diff),dot(t,diff),dot(s,diff));
    var tr=vec3f(0.); var dmg=damage[q];
    if(dmg<1.) {
      let g=vec3f(max(0.,gap.x),gap.yz); let r=length(g/gapF); let el=kk*g; let wk=.5*dot(g,el);
      if(r>pf) {
        let d=min(1.,(r-pf)/(r*(1.-pf)));
        if(d>dmg) {let old=pf/(1.-dmg*(1.-pf)); lost[q]+=wk*pf*(min(1.,r)-old)/((1.-pf)*r*r); dmg=d; damage[q]=d;}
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
          let fo2=sl/sp*(J/p.dt);
          for(var i=0u;i<4u;i++) {if(apart[i]) {out[i]+=fo2*w[i]; out[i+4u]-=fo2*w[i];}}
        }
      }
    }
    let fq=(n*tr.x+t*tr.y+s*tr.z)*area;
    for(var i=0u;i<4u;i++) {out[i]+=fq*w[i]; out[i+4u]-=fq*w[i];}
    dn+=(diff*tr.x+cross(t,diff)*tr.z)*area; dt_+=(diff*tr.y+cross(diff,n)*tr.z)*area;
  }
  // A front that reached a free surface (log.js, ligament).
  let beside=L[p.oF+2u*f+1u];
  for(var d=0u;d<2u;d++) {for(var g=0u;g<2u;g++) {if(beside[2u*d+g]<0) {
    var all=true; for(var i=0u;i<4u;i++) {if(((i>>d)&1u)!=g && damage[i]<1.) {all=false;}}
    if(all) {damage=vec4f(1.);}
  }}}
  let nuv=max(1e-14,length(uv)); let gn=(dn-n*dot(dn,n))/nuv+n*ag; let nu=max(1e-14,length(u));
  let gu=cross(v,gn)+(dt_-t*dot(dt_,t))/nu; let gv=cross(gn,u);
  for(var i=0u;i<4u;i++) {let z=gu*select(.25,-.25,(i&1u)!=0u)+gv*select(.25,-.25,(i&2u)!=0u); out[i]+=z; out[i+4u]+=z;}
  for(var i=0u;i<8u;i++) {F[fo+i]=vec4f(out[i],0.);}
  S[kd]=damage; S[kd+1]=lost; S[kd+2]=vec4f(stored,S[kd+2].y+fric,0.,0.);
  return select(0.,1.,all(damage>=vec4f(1.)));
}
fn frame(a:u32,b:u32,k:u32)->mat3x3f {
  let i=(k+1u)%3u; let j=(k+2u)%3u; let t=unit(cellF(a,i)+cellF(b,i));
  let n=unit(cross(t,cellF(a,j)+cellF(b,j))); return mat3x3f(n,t,cross(n,t));
}
// Crack front: energy released by an intact face beside an open one
// (log.js, release).
fn front(f:u32,a:u32,b:u32,k:u32,tick:f32)->bool {
  let beside=L[p.oF+2u*f+1u]; let en=C[p.oFc+5u*f+4u]; let ha=C[kind(a)+14u].xyz;
  var fr:mat3x3f; var have=false;
  for(var j=0u;j<4u;j++) {
    if(beside[j]<0) {continue;}
    let g=u32(beside[j]); let gs=state(g); if(gs.x<=0. || gs.x>tick) {continue;}
    let lg=L[p.oF+2u*g]; let ga=u32(lg.x); let gb=u32(lg.y);
    if(gone(ga,tick) || gone(gb,tick)) {continue;}
    if(!have) {fr=frame(a,b,k); have=true;}
    let d=(k+select(2u,1u,j<2u))%3u; let e=3u-k-d; let bit=j&1u;
    let shift=sqrt(ha[d]/C[kind(ga)+14u][d]);
    var G=vec3f(0.); var n=0.;
    for(var be=0u;be<2u;be++) {
      let low=(bit<<d)|(be<<e); let ca=(1u<<k)|low; let tip=N[4u*(8u*a+ca)].w;
      if(tip!=N[4u*(8u*b+low)].w) {continue;}
      let pa=N[4u*(8u*ga+ca)]; let pb=N[4u*(8u*gb+low)]; if(pa.w==pb.w) {continue;}
      let v=vertexAt(a,ca); let s0=L[p.oV+5u*v]; let s1=L[p.oV+5u*v+1u];
      var star=array<i32,8>(s0.x,s0.y,s0.z,s0.w,s1.x,s1.y,s1.z,s1.w);
      var Z=vec3f(0.); var area=0.;
      for(var q=0u;q<8u;q++) {
        if(star[q]<0) {continue;}
        let cu=u32(star[q]); if(gone(cu,tick) || N[4u*(8u*cu+q)].w!=tip) {continue;}
        let below=((q>>k)&1u)==1u;
        Z+=select(.5,-.5,below)*F[8u*cu+q].xyz;
        if(below) {
          let f2=faceOf(cu,2u*k+1u);
          if(f2>=0) {let s2=state(u32(f2)); if(s2.x<=0. || s2.x>tick) {area+=.5*C[p.oFc+5u*u32(f2)+1u].z;}}
        }
      }
      if(area<=0.) {continue;}
      let op=(pb.xyz-pa.xyz)*fr*shift; let z=Z*fr; let w=1./(2.*area);
      if(z.x>0. && op.x>0.) {G.x+=z.x*op.x*w;}
      G.y+=max(0.,z.y*op.y)*w; G.z+=max(0.,z.z*op.z)*w; n+=1.;
    }
    if(n==0.) {continue;}
    G/=n;
    if(sqrt(G.x/en.x)+G.y/en.y+G.z/en.z>=1.) {return true;}
  }
  return false;
}
fn local(x:vec3f)->vec3f {let r=x-p.nose.xyz; return vec3f(dot(r,p.u.xyz)-T.s[0],dot(r,p.a.xyz),dot(r,p.b.xyz)-T.s[1]);}
// A face that opens: its vertices, the faces beside it and its two cells
// are no longer taken whole.
fn mark(f:u32,a:u32,b:u32,k:u32) {
  for(var c=0u;c<4u;c++) {atomicStore(&T.flag[vertexAt(a,corner(k,1u,c))],1u);}
  let beside=L[p.oF+2u*f+1u];
  for(var j=0u;j<4u;j++) {if(beside[j]>=0) {atomicStore(&T.flag[p.nv+u32(beside[j])],1u);}}
  atomicStore(&T.flag[p.nv+p.nf+a],1u); atomicStore(&T.flag[p.nv+p.nf+b],1u);
}
@compute @workgroup_size(64) fn face(@builtin(global_invocation_id) id:vec3u) {
  let f=id.x; if(f>=p.nf || T.s[15]!=0.) {return;}
  let tick=T.s[11]+1.; let l0=L[p.oF+2u*f]; let a=u32(l0.x); let b=u32(l0.y); let k=u32(l0.z);
  let Pa=S[15u*a+12u+k]; let Pb=S[15u*b+12u+k];
  if((Pa.w>0. && Pa.w<=tick) || (Pb.w>0. && Pb.w<=tick)) {return;}
  let kd=p.oKd+4u*f; var st=S[kd+3u]; let was=st;
  // The edge reaches a face of the blade plane: a cohesive surface is put
  // there (log.js, cutting), which splits the nodes in this very step.
  // Judged with the head where it was before its last move.
  if(st.y==0. && p.hasTool!=0u) {
    var top=-1e9;
    for(var c=0u;c<4u;c++) {
      let ca=corner(k,1u,c); let r=D[2u*vertexAt(a,ca)].xyz+disp(8u*a+ca)-p.nose.xyz;
      top=max(top,dot(r,p.b.xyz)-T.s[17]);
    }
    if(top>=0.) {
      st.y=tick+1.; atomicAdd(&T.cut,1u);
      // Not opened by a crack yet: the edge has to crush its way in.
      if(st.x==0.) {st.x=tick+1.; st.z=1.; atomicAdd(&T.opened,1u);}
    }
  }
  if(st.x>0.) {if(st.x<=tick) {st.w=crack(f,a,b,k);}}
  else {
    // Stress criterion, then the crack front where a face beside is open.
    let lim=C[p.oFc+5u*f+3u]; let P=(Pa.xyz+Pb.xyz)*.5; var open=false;
    if(dot(P,P)*4.>=lim.w) {var t=P*frame(a,b,k); t.x=max(0.,t.x); let r=t/lim.xyz; open=dot(r,r)>=1.;}
    if(!open && atomicLoad(&T.flag[p.nv+f])!=0u) {open=front(f,a,b,k,tick);}
    if(open) {st.x=tick+1.; atomicAdd(&T.opened,1u);}
  }
  if(st.x!=was.x) {mark(f,a,b,k);}
  if(any(st!=was)) {S[kd+3u]=st;}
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
    cap=-lip*x-(p.width*.5-r); if(cap>d) {d=cap; nx=-lip; nz=0.;}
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
// Motion of a node over one step. x: its vertex, s0: one of its slots,
// f: the force on it, im: 1/m, then what the head needs to meet it.
// near: within a millimetre of the head, further than a node goes in a step.
struct Move {u:vec3f, vel:vec3f, R:f32, sum:vec3f, near:bool}
fn advance(x:vec3f,s0:u32,f:vec3f,im:f32,area:f32,side:f32,lip:f32)->Move {
  let n0=N[4u*s0]; let n1=N[4u*s0+1u];
  var m:Move; m.u=n0.xyz; m.vel=n1.xyz; m.R=0.; m.sum=vec3f(0.); m.near=false;
  let v0=n1.xyz; var vel=v0*p.keep+f*im*p.dt; vel.z-=9.81*p.dt;
  if(p.hasTool!=0u && im!=0.) {
    let q=local(x+n0.xyz); let r=p.half.w; let far=r+.001;
    m.near=q.z>-.001 && q.z<=p.half.z+.001 && abs(q.y)<=p.half.y+far && abs(q.x)<=p.half.x+far;
    if(q.z>0. && q.z<=p.half.z && abs(q.y)<=p.half.y+r && abs(q.x)<=p.half.x+r) {
      var l:vec3f; let depth=-head(q,side,lip,&l);
      if(depth>0.) {
        let kn=p.stiff*area; let R=kn*depth; let mi=im+(l.x*l.x+l.z*l.z)/p.mass;
        let nn=p.u.xyz*l.x+p.a.xyz*l.y+p.b.xyz*l.z; let bv=p.u.xyz*T.s[2]+p.b.xyz*T.s[3];
        var J=nn*R*p.dt; vel+=J*im;
        let vr=dot(vel-bv,nn); let c=2.*p.damp*sqrt(kn/mi);
        let jn=max(0.,-vr)*(1.-exp(-c*p.dt*mi))/mi;
        vel+=nn*jn*im; J+=nn*jn; var jf=vec3f(0.);
        let rel=vel-bv; let sl=rel-nn*dot(nn,rel); let sp=length(sl);
        if(sp>1e-9) {
          let dir=-sl/sp; let du=dot(dir,p.u.xyz); let db=dot(dir,p.b.xyz); let ef=im+(du*du+db*db)/p.mass;
          let jt=min(p.fric*(p.dt*R+jn),sp/ef); vel+=dir*jt*im; jf=dir*jt; J+=jf;
        }
        // Work of an impulse in leapfrog: over the mean of the velocities
        // before and after the whole step.
        let mean=.5*(v0+vel)-bv; let acc=N[4u*s0+3u];
        N[4u*s0+3u]=vec4f(acc.x-dot(jf,mean),acc.y-jn*dot(nn,mean),0.,0.);
        // The grip on the head counts the standing wood only: a loose chip
        // riding on the blade does not hold it.
        let hops=S[15u*(s0>>3u)+5u-(u32(T.s[11])&1u)].w;
        m.sum=vec3f(-dot(J,p.u.xyz),-dot(J,p.b.xyz),select(0.,R,hops<=p.loose)); m.R=R;
      }
    }
  }
  if(im!=0.) {m.vel=vel; m.u=n0.xyz+vel*p.dt;}
  return m;
}
// The cells around a vertex.
fn starOf(v:u32)->array<i32,8> {
  let a=L[p.oV+5u*v]; let b=L[p.oV+5u*v+1u];
  return array<i32,8>(a.x,a.y,a.z,a.w,b.x,b.y,b.z,b.w);
}
// One vertex of the grid: its nodes, the forces on each and their motion.
// Slot: u and group (first octant of its node), v and 1/m, normal force of
// the head with the contact area and the lip, energies lost to friction
// and to the dashpot.
// The contact with the head is written once for both cases, and a vertex
// nothing has touched goes through no table: on an Intel card a second
// copy of the contact, or tables every vertex fills, make the pass several
// times slower.
@compute @workgroup_size(64) fn node(@builtin(global_invocation_id) id:vec3u) {
  let v=id.x;
  if(v<p.nv && T.s[15]==0.) {
    let ref_=D[2u*v]; let d1=D[2u*v+1u]; var cell=starOf(v); let whole=atomicLoad(&T.flag[v])==0u;
    var on:array<bool,8>; var g:array<u32,8>;
    var fs:array<vec3f,8>; var ms:array<f32,8>; var ar:array<f32,8>; var sd:array<f32,8>; var half:array<u32,8>;
    var count=8u; var one=vec3f(0.);
    if(whole) {
      // No crack and no missing cell around it: one node, as the mesh was
      // built, with nothing to work out.
      count=select(0u,1u,ref_.w!=0.);
      for(var q=0u;q<8u;q++) {if(cell[q]>=0) {one+=F[8u*u32(cell[q])+q].xyz;}}
    } else {
      let tick=T.s[11]+1.; let k=p.cutAxis;
      for(var q=0u;q<8u;q++) {g[q]=q; on[q]=false; if(cell[q]>=0) {on[q]=!gone(u32(cell[q]),tick);}}
      // Octants joined by a face that has not opened hold the same node.
      // The faces between them: four along each axis.
      var vf=array<vec4i,3>(L[p.oV+5u*v+2u],L[p.oV+5u*v+3u],L[p.oV+5u*v+4u]);
      var open:array<u32,12>; var no=0u; var cut=0u;
      for(var d=0u;d<3u;d++) {
        for(var x=0u;x<4u;x++) {
          let fi=vf[d][x];
          let i=((x>>d)<<(d+1u))|(1u<<d)|(x&((1u<<d)-1u)); let j=i^(1u<<d);
          if(fi>=0 && on[i] && on[j]) {
            let st=state(u32(fi));
            if(d==k && st.y==tick+1.) {cut|=(1u<<i)|(1u<<j);}
            if(st.x>0. && st.x<=tick) {open[no]=(u32(fi)<<5u)|(i<<2u)|d; no++;}
            else if(!(st.x>0. && st.y==st.x)) {
              let lo=min(g[i],g[j]); let hi=max(g[i],g[j]);
              if(lo!=hi) {for(var q=0u;q<8u;q++) {if(g[q]==hi) {g[q]=lo;}}}
            }
          }
        }
      }
      for(var i=0u;i<8u;i++) {
        if(on[i]) {
          let r=g[i]; let s=8u*u32(cell[i])+i; let w=D[2u*p.nv+s];
          fs[r]+=F[s].xyz; ms[r]+=w.x; ar[r]+=w.y; sd[r]+=w.z;
          // Bit 0: a cell below the blade plane, 1: above, 2: just cut.
          half[r]|=select(2u,1u,((i>>k)&1u)==1u)|(((cut>>i)&1u)<<2u);
        }
      }
      for(var c=0u;c<no;c++) {
        let f=open[c]>>5u; let i=(open[c]>>2u)&7u; let d=open[c]&3u;
        let fo=8u*(p.nc+f)+(((i>>((d+1u)%3u))&1u)|(((i>>((d+2u)%3u))&1u)<<1u));
        fs[g[i]]+=F[fo].xyz; fs[g[i^(1u<<d)]]+=F[fo+4u].xyz;
      }
    }
    var sum=vec3f(0.); var near=!whole;
    for(var r=0u;r<count;r++) {
      var act=whole; var s0=u32(d1.w); var lead=s0&7u;
      var f=one; var im=d1.x; var area=d1.y; var side=d1.z; var lip=0.;
      if(!whole) {
        act=on[r] && g[r]==r;
        if(act) {
          s0=8u*u32(cell[r])+r; lead=r; lip=N[4u*s0+2u].z;
          // Lips of the cut: nodes left with cells of one side only.
          if(half[r]==5u) {lip=-1.;} else if(half[r]==6u) {lip=1.;}
          f=fs[r]; im=select(0.,1./ms[r],ref_.w!=0.); area=ar[r]; side=select(0.,sign(sd[r]),abs(sd[r])>1e-12);
        }
      }
      if(act) {
        let m=advance(ref_.xyz,s0,f,im,area,side,lip);
        sum+=m.sum; near=near || m.near;
        for(var i=0u;i<8u;i++) {
          var mine=cell[i]>=0;
          if(!whole) {mine=on[i] && g[i]==r;}
          if(mine) {
            let s=4u*(8u*u32(cell[i])+i);
            N[s]=vec4f(m.u,f32(lead)); N[s+1u]=vec4f(m.vel,im);
            // Away from the head, an untouched vertex keeps what it has.
            if(near) {N[s+2u]=vec4f(m.R,area,lip,0.);}
          }
        }
      }
    }
    if(near) {N[32u*p.nc+v]=vec4f(sum,0.);}
  }
}
// Change of velocity of the node of corner c of cell e, in all its slots.
fn kick(e:u32,c:u32,dv:vec3f,tick:f32) {
  let v=vertexAt(e,c); let own=N[4u*(8u*e+c)].w; let to=N[4u*(8u*e+c)+1u];
  let s0=L[p.oV+5u*v]; let s1=L[p.oV+5u*v+1u];
  var star=array<i32,8>(s0.x,s0.y,s0.z,s0.w,s1.x,s1.y,s1.z,s1.w);
  for(var q=0u;q<8u;q++) {
    if(star[q]<0) {continue;}
    let s=4u*(8u*u32(star[q])+q); if(gone(u32(star[q]),tick) || N[s].w!=own) {continue;}
    N[s+1u]=vec4f(to.xyz+dv,to.w);
  }
}
// A face under the edge (log.js, edgeImpulse): its two far corners along
// the strike, on each side. bottom: how far the edge still is from going
// past it; open: how wide the crack already is there; M, w: mass and
// momentum along the strike of the nodes it pushes; ids: those nodes (8 x
// vertex + group, NONE for a far side still joined to the near one), ms:
// their masses.
const NONE=0xffffffffu;
struct Under {bottom:f32, open:f32, M:f32, w:f32, ids:vec4u, ms:vec4f}
fn under(ea:u32,eb:u32,k:u32)->Under {
  var o:Under; o.bottom=1e9; o.open=0.; o.M=0.; o.w=0.; o.ids=vec4u(NONE); o.ms=vec4f(0.);
  for(var c2=0u;c2<2u;c2++) {
    let fc=select(p.far0,p.far1,c2==1u); let ca=corner(k,1u,fc);
    let na=4u*(8u*ea+ca); let nb=4u*(8u*eb+corner(k,0u,fc)); let v=vertexAt(ea,ca);
    let ua=N[na]; let ub=N[nb]; let va=N[na+1u]; let ma=1./max(va.w,1e-9);
    o.bottom=min(o.bottom,local(D[2u*v].xyz+ua.xyz).z); o.open=max(o.open,dot(ub.xyz-ua.xyz,p.u.xyz));
    o.M+=ma; o.w+=dot(va.xyz,p.b.xyz)*ma; o.ids[2u*c2]=8u*v+u32(ua.w); o.ms[2u*c2]=ma;
    if(ub.w!=ua.w) {
      let vb=N[nb+1u]; let mb=1./max(vb.w,1e-9); o.M+=mb; o.w+=dot(vb.xyz,p.b.xyz)*mb;
      o.ids[2u*c2+1u]=8u*v+u32(ub.w); o.ms[2u*c2+1u]=mb;
    }
  }
  return o;
}
var<workgroup> part:array<vec3f,64>;
// The faces the edge is in, by their rank in the list.
var<workgroup> hit:array<atomic<u32>,32>;
@compute @workgroup_size(64) fn tool(@builtin(local_invocation_index) i:u32) {
  let on=T.s[15]==0.; let tick=T.s[11]+1.; let wd=2.*p.half.w/sqrt(1.+p.taper*p.taper);
  var a=vec3f(0.);
  if(on && p.hasTool!=0u) {
    for(var k=i;k<p.nv;k+=64u) {a+=N[32u*p.nc+k].xyz;}
    // Faces the edge crushes its way into: those it reached before a crack
    // had opened them, until it has gone past or a cell has left.
    for(var c=i;c<p.nu;c+=64u) {
      let f=u32(L[p.oT+(c>>2u)][c&3u]); let kd=p.oKd+4u*f+3u; let st=S[kd];
      if(st.z==1.) {
        let l0=L[p.oF+2u*f]; let ea=u32(l0.x); let eb=u32(l0.y);
        var past=gone(ea,tick) || gone(eb,tick);
        if(!past) {
          let e=under(ea,eb,u32(l0.z)); past=e.bottom>0.;
          // A crack open ahead: no contact.
          if(!past && e.open<=wd) {atomicOr(&hit[c>>5u],1u<<(c&31u));}
        }
        if(past) {S[kd]=vec4f(st.xy,2.,st.w);}
      }
    }
  }
  part[i]=a;
  workgroupBarrier();
  if(i!=0u || !on) {return;}
  var s=vec3f(0.); for(var k=0u;k<64u;k++) {s+=part[k];}
  // A value written to a buffer is never read back in the same pass: some
  // drivers hand back the value read earlier (seen on Intel: the step
  // count tested after its increment was the old one).
  let dt=p.dt; let time=T.s[4]+dt; var end=T.s[13];
  T.s[11]=tick; T.s[4]=time;
  if(p.hasTool!=0u) {
    var vu=T.s[2]+s.x/p.mass-9.81*p.u.z*dt; var vb=T.s[3]+s.y/p.mass-9.81*p.b.z*dt; let vb0=vb;
    let was=vec2f(T.s[0],T.s[1]); var crushed=0.;
    // One face after the other, each holding the head back for the next
    // and pushing nodes the next may share: the changes of speed are kept
    // here per node and only written at the end.
    var key:array<u32,96>; var dv:array<f32,96>; var src:array<u32,96>; var nk=0u;
    for(var wi=0u;32u*wi<p.nu;wi++) {
      var bits=atomicLoad(&hit[wi]);
      while(bits!=0u) {
        let c=32u*wi+countTrailingZeros(bits); bits&=bits-1u;
        if(nk>92u) {break;}
        let l0=L[p.oF+2u*u32(L[p.oT+(c>>2u)][c&3u])]; let ea=u32(l0.x);
        let e=under(ea,u32(l0.y),u32(l0.z)); var w=e.w; var slot=array<u32,4>(nk,nk,nk,nk);
        for(var j=0u;j<4u;j++) {
          if(e.ids[j]==NONE) {continue;}
          for(var t=0u;t<nk;t++) {if(key[t]==e.ids[j]) {slot[j]=t; w+=e.ms[j]*dv[t]; break;}}
        }
        let r=vb-w/e.M; if(r>=0.) {continue;}
        let hk=C[kind(ea)+14u]; let me=1./(1./p.mass+1./e.M);
        let J=min(p.edge*wd*min(hk.w*hk[p.edgeAxis],2.*p.half.y)*dt,-r*me); vb+=J/p.mass;
        let n0=nk;
        for(var j=0u;j<4u;j++) {
          if(e.ids[j]==NONE) {continue;}
          if(slot[j]<n0) {dv[slot[j]]-=J/e.M;} else {key[nk]=e.ids[j]; dv[nk]=-J/e.M; src[nk]=4u*c+j; nk++;}
        }
        crushed+=J*(-r)-.5*J*J/me;
      }
    }
    for(var t=0u;t<nk;t++) {
      let c=src[t]>>2u; let j=src[t]&3u;
      let l0=L[p.oF+2u*u32(L[p.oT+(c>>2u)][c&3u])]; let fc=select(p.far0,p.far1,j>1u);
      kick(u32(l0[j&1u]),corner(u32(l0.z),1u-(j&1u),fc),dv[t]*p.b.xyz,tick);
    }
    // The head moves with the speed it had before the edge was held back.
    let at=was+vec2f(vu,vb0)*dt;
    T.s[16]=was.x; T.s[17]=was.y; T.s[0]=at.x; T.s[1]=at.y; T.s[2]=vu; T.s[3]=vb; T.s[8]+=crushed;
    let most=max(T.s[6],s.z); var still=0.;
    T.s[5]=s.z; T.s[6]=most; T.s[9]=s.y/dt; T.s[10]=max(T.s[10],s.y/dt); T.s[12]=min(T.s[12],at.y);
    if(time>5e-4) {
      if(abs(vb)<.05) {still=T.s[7]+dt; if(still>3e-4) {end=1.;}}
      if(vb>0. && s.z<.02*most) {end=2.;}
    }
    T.s[7]=still;
    if(time>p.limit) {end=3.;}
    T.s[13]=end;
  }
  if(end!=0. || tick>=T.s[14]) {T.s[15]=1.;}
}
`;
