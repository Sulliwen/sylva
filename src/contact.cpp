#include "sylva/model.hpp"

namespace sylva {
namespace {
constexpr Real gauss=.57735026918962576451;
Real sign(Real x) { return x>=0?1:-1; }
Real box(Vec x,Vec half,Vec& n) {
    Vec q{std::abs(x.x)-half.x,std::abs(x.y)-half.y,std::abs(x.z)-half.z};
    Vec pos{positive(q.x),positive(q.y),positive(q.z)};
    Real depth=norm(pos);
    if(depth>0) n=pos/depth;
    else {
        int i=q.x>q.y ? 0 : 1;
        if(q.z>q[i]) i=2;
        n=basis(i);
        depth=q[i];
    }
    n=product(n,{sign(x.x),sign(x.y),sign(x.z)});
    return depth;
}
// C1 window for recontact of originally neighbouring patches after sliding.
Real window(Real u, Real& derivative) {
    Real s=clip(std::abs(u)-.5,0,1);
    derivative=-6*s*(1-s)*sign(u);
    return 1-s*s*(3-2*s);
}
} // namespace

Real Indenter::distance(Vec point, Vec& outward) const {
    Vec x=point-nose;
    if(shape==Shape::sphere) {
        x.z-=radius;
        outward=unit(x);
        return norm(x)-radius;
    }
    if(shape==Shape::taper) {
        // Signed distance to a rounded prismatic indentation die. The shank
        // extends to positive z, beyond all possible contacts in this scene.
        x.z-=radius;
        Real inv=1/std::sqrt(1+sq(taper));
        Real d=(std::abs(x.x)-taper*x.z)*inv;
        Vec n{sign(x.x)*inv,0,-taper*inv};
        if(x.z+taper*std::abs(x.x)<0) {
            Vec u{x.x,0,x.z};
            d=norm(u); n=unit(u);
        }
        Real e=std::abs(x.y)-half.y;
        Vec t{0,sign(x.y),0};
        if(d>0 && e>0) {
            Real l=std::sqrt(d*d+e*e);
            outward=(n*d+t*e)/l;
            return l-radius;
        }
        outward=d>=e?n:t;
        return std::max(d,e)-radius;
    }
    x.z-=half.z;
    return box(x,half-Vec{radius,radius,radius},outward)-radius;
}

// Kick-drift-kick with a dissipative impulse at the full velocity. Actual kinetic
// energy loss of each impulse is recorded, including the guided body's recoil.
// The tangential impulse is limited by both the Coulomb cone and the impulse
// required to stop slipping. A sticking contact cannot reverse its own slip.
void Model::dissipate(Real dt) {
    for(const Impulse& c:contacts) {
        Real inv=0;
        Vec v;
        for(int p=0;p<c.count;p++) {
            const auto& n=nodes[c.ids[p]];
            if(!n.fixed) {
                inv+=sq(c.weight[p])/n.mass;
                v+=n.v*c.weight[p];
            }
        }
        Real body=c.body?1/tool.mass:0;
        if(c.body) v.z-=tool.speed;
        auto apply=[&](Vec dir, Real impulse) {
            if(impulse==0) return 0.;
            Vec J=dir*impulse;
            for(int p=0;p<c.count;p++) {
                auto& n=nodes[c.ids[p]];
                if(!n.fixed) n.v+=J*(c.weight[p]/n.mass);
            }
            if(c.body) {
                tool.speed-=J.z*body;
                stats.toolForce-=J.z/dt;
            } else if(c.count==1) stats.stopForce+=J.z/dt;
            Vec delta=J*inv+Vec{0,0,J.z*body};
            Real loss=-dot(J,v+delta*.5);
            v+=delta;
            return loss;
        };
        Real jn=0;
        if(c.damping>0) {
            Real im=inv+sq(c.normal.z)*body;
            if(im>0) {
                jn=positive(-dot(c.normal,v))*(-std::expm1(-c.damping*dt*im))/im;
                energy.dashpot+=apply(c.normal,jn);
            }
        }
        if(c.friction<=0) continue;
        Vec slip=v-c.normal*dot(c.normal,v);
        Real speed=norm(slip);
        if(speed<1e-14) continue;
        Vec dir=slip*(-1/speed);
        Real effective=inv+sq(dir.z)*body;
        if(effective>0)
            energy.friction+=apply(dir,std::min(c.friction*(dt*c.normalForce+jn),speed/effective));
    }
}

void Model::external() {
    tool.force=0;
    for(int id=0;id<int(nodes.size());id++) {
        auto& n=nodes[id];
        if(n.support>0 && n.x.z<stop.plane) {
            Real k=stop.stiffness*n.support, depth=stop.plane-n.x.z;
            Real c=stop.impedance*n.support;
            Real reaction=k*depth;
            stats.stopForce+=reaction;
            n.f.z+=reaction;
            energy.contact+=.5*k*depth*depth;
            contacts.push_back({{0,0,1},{id},{1},1,reaction,c,0,false});
        }
        if(tool.shape==Shape::none || n.x.z<=tool.nose.z ||
           std::abs(n.x.y-tool.nose.y)>tool.half.y+tool.radius ||
           std::abs(n.x.x-tool.nose.x)>tool.half.x+tool.radius) continue;
        Vec normal;
        Real depth=-tool.distance(n.x,normal);
        if(depth<=0) continue;
        Real k=tool.stiffness*n.area;
        Real c=2*tool.damping*std::sqrt(k/(1/n.mass+sq(normal.z)/tool.mass));
        Real reaction=k*depth;
        n.f+=normal*reaction;
        tool.force-=reaction*normal.z;
        stats.maxPressure=std::max(stats.maxPressure,reaction/n.area);
        energy.contact+=.5*k*depth*depth;
        contacts.push_back({normal,{id},{1},1,reaction,c,tool.friction,true});
    }
}
void Model::cohesive(Crack& z) {
    const Face& face=faces[z.face];
    const Cell &a=cells[face.a], &b=cells[face.b];
    if(!part.empty() && part[face.a]!=part[face.b]) {
        for(auto& q:z.sample) energy.cracking+=face.area*.25*q.lost;
        stats.lostArea+=face.area;
        stats.separated++;
        return;
    }
    int k=face.axis, i=(k+1)%3, j=(k+2)%3;
    Node *left[4], *right[4];
    Vec u,v,dx[4];
    for(int p=0;p<4;p++) {
        left[p]=&nodes[a.n[corner(k,1,p)]];
        right[p]=&nodes[b.n[corner(k,0,p)]];
        dx[p]=right[p]->x-left[p]->x;
        Vec mid=(right[p]->x+left[p]->x)*.25;
        u+=mid*((p&1)?1:-1);
        v+=mid*((p&2)?1:-1);
    }
    Vec n=unit(cross(u,v)), t=unit(u), s=cross(n,t);
    Mat frame{n,t,s};
    Real area=face.area*.25;
    // A folded mid-surface is no longer a valid projection for paired
    // normal contact. Fade out the contact potential before its normal
    // becomes singular. The area derivative enters virtual work below.
    Real areaRatio=norm(cross(u,v))/face.area;
    Real blend=clip((areaRatio-.55)/.30,0,1);
    Real projection=sq(blend)*(3-2*blend);
    Real derivative=6*blend*(1-blend)/.30;
    Real areaGradient=0;
    Vec dn,dtan;
    for(int q=0;q<4;q++) {
        Real N[4];
        Vec diff;
        for(int p=0;p<4;p++) {
            N[p]=.25*(1+(((p^q)&1)?-gauss:gauss))*(1+(((p^q)&2)?-gauss:gauss));
            diff+=dx[p]*N[p];
        }
        Vec gap=frame.transposed()*diff;
        Real potential;
        auto& bond=z.sample[q];
        Vec tr=bond.traction(face.law,gap,potential);
        energy.interface+=area*potential;
        energy.cracking+=area*bond.lost;
        stats.lostArea+=area*bond.damage;
        if(gap.x<0 && projection>0) {
            Real da,db;
            Real wa=window(gap.y/a.geo.h[i],da), wb=window(gap.z/a.geo.h[j],db);
            Real stiffness=std::min(300.e9,law.wood.young[k]/a.geo.h[k]);
            Real pressure=-gap.x*stiffness;
            Real w=-.5*gap.x*pressure;
            areaGradient+=area*w*wa*wb*derivative/face.area;
            pressure*=projection;
            w*=projection;
            tr.x-=pressure*wa*wb;
            tr.y+=w*da*wb/a.geo.h[i];
            tr.z+=w*db*wa/a.geo.h[j];
            energy.contact+=area*w*wa*wb;
            if(bond.damage>0 && wa*wb>0) {
                Impulse c{n,{},{},0,area*pressure*wa*wb,0,.32*bond.damage,false};
                for(int p=0;p<4;p++) if(left[p]!=right[p]) {
                    c.ids[c.count]=int(left[p]-nodes.data()); c.weight[c.count++]=-N[p];
                    c.ids[c.count]=int(right[p]-nodes.data()); c.weight[c.count++]=N[p];
                }
                contacts.push_back(c);
            }
        }
        Vec f=frame*tr*area;
        for(int p=0;p<4;p++) {
            left[p]->f+=f*N[p];
            right[p]->f-=f*N[p];
        }
        // Virtual work from the rotation of the cohesive mid-surface.
        dn+=(diff*tr.x+cross(t,diff)*tr.z)*area;
        dtan+=(diff*tr.y+cross(diff,n)*tr.z)*area;
    }
    if(z.damage()>=1-1.e-10) stats.separated++;
    Vec gn=(dn-n*dot(dn,n))/std::max(1e-14,norm(cross(u,v)));
    gn+=n*areaGradient;
    Vec gu=cross(v,gn)+(dtan-t*dot(dtan,t))/std::max(1e-14,norm(u));
    Vec gv=cross(gn,u);
    for(int p=0;p<4;p++) {
        Vec f=gu*((p&1)?-.25:.25)+gv*((p&2)?-.25:.25);
        left[p]->f+=f;
        right[p]->f+=f;
    }
}
} // namespace sylva
