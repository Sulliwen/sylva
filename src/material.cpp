#include "sylva/material.hpp"
#include <stdexcept>

namespace sylva {
Real Hardening::resistance(Real p) const {
    return yield + saturation*(1-std::exp(-exponent*p)) + slope*p
        + densification*sq(positive(p-onset));
}
Real Hardening::derivative(Real p) const {
    return saturation*exponent*std::exp(-exponent*p)+slope+2*densification*positive(p-onset);
}
Mat Wood::compliance() const {
    Vec s=reciprocal(young);
    Real rl=-poisson.x*s.y, lt=-poisson.y*s.y, rt=-poisson.z*s.x;
    return {{s.x,rl,rt},{rl,s.y,lt},{rt,lt,s.z}};
}
void Wood::validate() const {
    for(int i=0;i<3;i++) {
        const auto& h=crush[i];
        for(Real a:{young[i],shear[i],tensile[i],sliding[i],modeI[i],modeII[i],
                    h.yield,density,tau[i],rateScale})
            if(!(a>0 && std::isfinite(a))) throw std::invalid_argument("Invalid wood property");
        for(Real a:{h.saturation,h.exponent,h.slope,h.onset,h.densification,
                    relaxation[i],rateGain,barrier,minVolume})
            if(!(a>=0 && std::isfinite(a))) throw std::invalid_argument("Invalid hardening or damping");
    }
    Mat s=compliance();
    if(!(s.x.x*s.y.y>sq(s.x.y) && s.det()>0 && minVolume<1))
        throw std::invalid_argument("Non-positive definite compliance or invalid volume limit");
}
Wood Wood::coupon() {
    // Effective uniaxial fit to Aalto specimen 1, distinct from clear-wood constants.
    Wood w;
    w.young.z=177.288e6;
    w.crush[2]={1.12276e6,1.41904e6,222.032,4.39477e6,.42,650e6};
    w.rateGain=0; w.relaxation={};
    return w;
}
Law::Law(Wood w):wood(w) {
    w.validate();
    C=w.compliance().inverse();
}

namespace {
// Solve the scalar backward-Euler consistency condition. The bracket is
// essential when a short time step makes the initial viscous slope very high.
Real increment(const Hardening& h, Real p, Real driving, Real modulus, Real gain, Real rdt) {
    Real excess=driving-h.resistance(p);
    if(excess<=0) return 0;
    Real lo=0, hi=excess/modulus;
    Real d=excess/(modulus+h.derivative(p));
    for(int k=0;k<48;k++) {
        Real inv=1/(d+rdt);
        Real y=h.resistance(p+d);
        Real a=1+gain*d*inv;
        Real f=y*a+modulus*d-driving;
        if(std::abs(f)<1.e-12*driving) break;
        if(f>0) hi=d; else lo=d;
        Real next=d-f/(modulus+h.derivative(p+d)*a+y*gain*rdt*inv*inv);
        d=(next>lo && next<hi) ? next : (lo+hi)*.5;
    }
    return d;
}
} // namespace

Response Law::update(Mat F, State& s, Real dt) const {
    // Objective stretch energy and material engineering shears 2 E_ij.
    Vec l{norm(F.x),norm(F.y),norm(F.z)};
    Vec e=l-Vec{1,1,1}+s.plastic;
    Vec g{dot(F.y,F.z),dot(F.z,F.x),dot(F.x,F.y)};
    // Implicit midpoint for each Maxwell arm. Condense its internal
    // strain analytically before solving the coupled plastic return.
    Vec fraction,offset;
    Real b=0;
    for(int i=0;i<3;i++) {
        Real a=dt/(2*wood.tau[i]+dt), w=wood.relaxation[i];
        fraction[i]=a;
        b+=w*(1-a);
        offset+=(s.viscous[i]*(1-2*a)+s.previous*a)*w;
    }
    Vec stress=C*(e*(1+b)-offset);
    // Convex unilateral return on all active axes, accounting for Poisson
    // coupling. Non-negative increments are relative to the old state.
    Vec dp;
    if(stress.x<-wood.crush[0].yield || stress.y<-wood.crush[1].yield ||
       stress.z<-wood.crush[2].yield) {
        for(int iter=0;iter<36;iter++) {
            Real change=0;
            for(int i=0;i<3;i++) {
                Real M=(1+b)*C[i][i];
                Real d=increment(wood.crush[i],s.plastic[i],M*dp[i]-stress[i],
                                 M,dt>0?wood.rateGain:0,dt>0?wood.rateScale*dt:1);
                Real delta=d-dp[i];
                stress+=C[i]*((1+b)*delta);
                dp[i]=d;
                change=std::max(change,std::abs(delta));
            }
            if(change<1e-13) break;
        }
        s.plastic+=dp;
        e+=dp;
        s.crushedWork-=dot(stress,dp);
    }
    Response out;
    out.normal=stress;
    Vec G=wood.shear;
    out.tangent=product(G,g);
    out.stored=.5*(dot(e,C*e)+dot(g,out.tangent));
    auto quadratic=[&](Vec r,Vec t){ return dot(r,C*r)+dot(t,product(G,t)); };
    for(int i=0;i<3;i++) {
        Real a=fraction[i],w=wood.relaxation[i];
        if(!w) continue;
        Vec u=e+s.previous-s.viscous[i]*2;
        Vec v=g+s.previousShear-s.viscousShear[i]*2;
        s.viscous[i]+=u*a;
        s.viscousShear[i]+=v*a;
        Vec r=e-s.viscous[i], t=g-s.viscousShear[i];
        s.heat+=.5*w*a*(1-a)*quadratic(u,v);
        out.tangent+=product(G,t)*w;
        out.stored+=.5*w*quadratic(r,t);
    }
    s.previous=e;
    s.previousShear=g;
    Vec q=out.tangent;
    Vec n=product(stress,reciprocal(l));
    out.P={F.x*n.x+F.y*q.z+F.z*q.y,
           F.y*n.y+F.z*q.x+F.x*q.z,
           F.z*n.z+F.x*q.y+F.y*q.x};
    Real deficit=wood.minVolume-F.det();
    if(deficit>0) {
        out.P=out.P-F.cofactor()*(wood.barrier*deficit);
        out.stored+=.5*wood.barrier*sq(deficit);
    }
    return out;
}

Real Interface::index(Vec traction) const {
    traction.x=positive(traction.x);
    return norm2(product(traction,reciprocal(strength)));
}
Vec Bond::traction(const Interface& m, Vec gap, Real& stored) {
    gap.x=positive(gap.x); // closure belongs to the separate contact law
    stored=0;
    if(damage>=1) return {};
    Real r=norm(product(gap,reciprocal(m.failureGap())));
    Vec elastic=product(m.stiffness(),gap);
    Real w=.5*dot(gap,elastic);
    Real a=m.peakFraction;
    if(r>a) {
        Real d=std::min(1.,(r-a)/(r*(1-a)));
        if(d>damage) {
            // Integrate Y dd exactly along a proportional opening increment.
            Real old=a/(1-damage*(1-a));
            lost+=w*a*(std::min(1.,r)-old)/((1-a)*r*r);
            damage=d;
        }
    }
    stored=w*(1-damage);
    return elastic*(1-damage);
}
} // namespace sylva
