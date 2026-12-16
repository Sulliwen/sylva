#include "sylva/scenes.hpp"
#include <iostream>
#include <numeric>
#include <stdexcept>
#include <string>

using namespace sylva;
namespace {
int checks=0;
void check(bool ok, const char* message) {
    ++checks;
    if(!ok) throw std::runtime_error(message);
}
void near(Real a,Real b,Real tolerance,const char* message) {
    if(!(std::abs(a-b)<=tolerance)) {
        std::cerr<<message<<": "<<a<<" vs "<<b<<" ± "<<tolerance<<'\n';
        check(false,message);
    }
    ++checks;
}
void near(Vec a,Vec b,Real tolerance,const char* message) {
    near(norm(a-b),0,tolerance,message);
}
Wood equilibrium() {
    Wood w;
    w.rateGain=0; w.relaxation={};
    return w;
}
void material() {
    Wood w=equilibrium();
    Law law(w);
    Mat s=w.compliance();
    for(int i=0;i<3;i++) {
        Vec target=basis(i)*1.e6;
        Vec strain=s*target;
        Mat f=identity;
        for(int j=0;j<3;j++) f[j][j]+=strain[j];
        State virgin;
        auto r=law.update(f,virgin,0);
        near(r.normal,target,1.e-5,"uniaxial stress with free transverse faces");
        near(target[i]/strain[i],w.young[i],.001,"Young modulus");
        near(r.stored,.5*dot(target,strain),1.e-7,"elastic work");
        check(virgin.crushedWork==0,"elastic reversibility");
        f=identity;
        f[(i+2)%3][(i+1)%3]=.0001;
        r=law.update(f,virgin,0);
        near(r.tangent[i],w.shear[i]*.0001,1e-6,"shear convention");
    }
    Mat f=identity;
    State plastic;
    f.z.z=.83;
    auto r=law.update(f,plastic,.1);
    check(plastic.plastic.z>.14 && plastic.crushedWork>0,"irreversible compression");
    near(-r.normal.z,w.crush[2].resistance(plastic.plastic.z),.01,"plastic consistency");
    auto old=plastic;
    f.z.z=1-plastic.plastic.z;
    r=law.update(f,plastic,.1);
    near(r.normal,{},1e-5,"residual dent with no stress");
    near(plastic.plastic,old.plastic,1.e-15,"no healing");
    State multi;
    f.x.x=.7; f.y.y=.94; f.z.z=.6;
    r=law.update(f,multi,.1);
    for(int i=0;i<3;i++) {
        check(multi.plastic[i]>0,"triaxial active set");
        near(-r.normal[i],w.crush[i].resistance(multi.plastic[i]),.1,"coupled consistency");
    }
    State fast,slow;
    Law dynamic;
    f=identity;
    f.z.z=.94;
    auto hi=dynamic.update(f,fast,.00005), lo=dynamic.update(f,slow,1.);
    check(hi.normal.z<lo.normal.z,"strain-rate effect");
    State relaxed;
    f=identity; f.z.z=.999;
    Real initial=dynamic.update(f,relaxed,0).stored;
    for(int k=0;k<200;k++) r=dynamic.update(f,relaxed,1.e-4);
    check(relaxed.heat>0 && r.stored<initial,"Maxwell relaxation");
    bool caught=false;
    try { w.poisson.z=4; Law invalid(w); } catch(const std::invalid_argument&) {caught=true;}
    check(caught,"nonphysical coefficients rejected");
}

void element() {
    Law law(equilibrium());
    Mat Q=rotY(.83)*rotZ(-.4);
    Geometry geo(law,{.025,.038,.009},rotZ(.17)*rotY(.3));
    Corners x,force;
    for(int i=0;i<8;i++) {
        Vec p=product(geo.h,Vec{Real(i&1),Real((i>>1)&1),Real(i>>2)});
        x[i]=Q*p+Vec{.27,.23,-.81};
    }
    State state;
    auto r=integrate(law,geo,state,x,force,0);
    near(r.bulk+r.stabilization,0,1e-20,"rigid rotation");
    for(auto& f:force) near(f,{},1e-6,"zero rigid forces");
    for(int i=0;i<8;i++) near(cornerJacobian(x,geo,i),1,1e-12,"reference volume");
    for(int i=0;i<8;i++) x[i]+=Vec{std::sin(Real(i)),std::cos(.2*i),std::sin(3.1*i)}*3e-6;
    r=integrate(law,geo,state,x,force,0);
    Vec total,torque;
    for(int i=0;i<8;i++) {total+=force[i];torque+=cross(x[i],force[i]);}
    near(total,{},1e-8,"element linear momentum");
    near(torque,{},1e-8,"element angular momentum");
    check(r.stabilization>0 && state.crushedWork==0,"nonaffine elastic test");
    auto potential=[&](Corners u) {
        State temp;
        Corners g;
        auto a=integrate(law,geo,temp,u,g,0);
        return a.bulk+a.stabilization;
    };
    for(int i=0;i<24;i++) {
        Real dx=1.e-9;
        Corners a=x,b=x;
        a[i/3][i%3]+=dx; b[i/3][i%3]-=dx;
        near(force[i/3][i%3],(potential(b)-potential(a))/(2*dx),.0004,"internal force gradient");
    }
    // No zero-energy checkerboard modes, even for one element through thickness.
    for(int mask:{3,5,6,7}) for(int d=0;d<3;d++) {
        for(int p=0;p<8;p++) {
            Vec u=product(geo.h,Vec{Real(p&1),Real((p>>1)&1),Real(p>>2)});
            int sign=1;
            for(int j=1;j<=4;j*=2) if(p&mask&j) sign=-sign;
            x[p]=u+basis(d)*(sign*1e-5);
        }
        check(potential(x)>1e-9,"hourglass stabilization");
    }
}

void fracture() {
    Interface m{{3e6,6e6,1.5e6},{240,900,740}};
    for(int i=0;i<3;i++) {
        Real work=0,previous=0,w=0;
        Real dx=m.failureGap()[i]/1000;
        Bond b;
        for(int j=0;j<=1000;j++) {
            Vec u=basis(i)*(dx*j);
            Real t=b.traction(m,u,w)[i];
            work+=.5*(previous+t)*dx;
            previous=t;
            if(j==200) near(t,m.strength[i],1.e-5,"peak traction");
            if(j==500) {
                Real d=b.damage,loss=b.lost;
                near(b.traction(m,u*.5,w)[i],t*.5,1e-5,"cohesive unloading");
                check(b.damage==d && b.lost==loss,"cohesive irreversibility");
            }
        }
        near(b.lost,m.energy[i],1e-7,"analytical fracture work");
        near(work,m.energy[i],1e-7,"energy per area");
        near(w,0,1e-9,"no residual bond energy");
    }
    Bond b;
    Real w;
    near(b.traction(m,{-.001,0,0},w),{},0,"no cohesive damage in compression");
    Vec g=product(m.failureGap(),Vec{.6,.8,0});
    b.traction(m,g,w);
    near(b.lost,.36*240+.64*900,1e-7,"proportional mixed mode");
}

void topology() {
    Model m(Grid::uniform({.06,.08,.04},3,4,2),equilibrium());
    for(auto& n:m.nodes) n.v=cross(Vec{.4,1.2,0},n.x)+Vec{.1,.2,.3};
    m.initialize();
    Real mass=m.mass(),e=m.energy.kinetic;
    Vec P=m.momentum(),L=m.angularMomentum();
    std::vector<int> all(m.faces.size());
    std::iota(all.begin(),all.end(),0);
    for(int i:all) {
        m.activate({i,i});
        near(m.mass(),mass,1e-12,"mass after separation");
        near(m.momentum(),P,1e-12,"linear momentum after separation");
        near(m.angularMomentum(),L,1e-12,"angular momentum after separation");
    }
    m.updateKinetic();
    near(m.energy.kinetic,e,1e-12,"unchanged kinetic energy");
    check(m.nodes.size()==8*m.cells.size(),"fully separated connectivity");
    for(auto& n:m.nodes) check(n.mass>0,"no orphan nodes");
    Model pair(Grid::uniform({.04,.02,.02},2,1,1),equilibrium());
    pair.activate({0});
    for(int k:pair.cells[1].n) pair.nodes[k].x+=Vec{1e-5,2e-6,1e-5};
    pair.initialize();
    Vec net,torque;
    for(auto& n:pair.nodes) {net+=n.f;torque+=cross(n.x,n.f);}
    near(net,{},1.e-8,"interface action reaction");
    near(torque,{},1.e-8,"interface rotation gradient");
    for(int k:pair.cells[1].n) pair.nodes[k].x.x+=.003;
    pair.evaluate(0);
    check(pair.stats.separated==1,"full separation");
    near(pair.detachedMass(),pair.mass()/2,1e-12,"free fragment mass");
    for(auto& n:pair.nodes) n.x=n.X;
    for(int k:pair.cells[1].n) pair.nodes[k].x.x-=.00005;
    pair.evaluate(0);
    check(pair.energy.contact>0 && pair.energy.interface==0,"unilateral closure after failure");
    check(pair.stats.collisions>0,"aligned detached contacts");
    Vec force,moment;
    for(auto& n:pair.nodes) {force+=n.f;moment+=cross(n.x,n.f);}
    near(force,{},1.e-7,"debris reaction");
    near(moment,{},1.e-7,"debris moment");
    // Slip to failure under slight compression. Re-evaluating the exact
    // same configuration must not switch contact models a second time.
    Model sliding(Grid::uniform({.04,.02,.02},2,1,1),equilibrium());
    sliding.activate({0});
    for(int k:sliding.cells[1].n) sliding.nodes[k].x+=Vec{-5.e-5,.0015,0};
    sliding.initialize();
    check(sliding.stats.separated==1 && sliding.stats.collisions>0,"separation under shear");
    auto contact=sliding.energy.contact, fractureWork=sliding.energy.cracking;
    near(contact,0,1.e-12,"no instant spring work at detachment");
    auto loaded=sliding.nodes;
    sliding.evaluate(0);
    near(sliding.energy.contact,contact,1.e-12,"unique contact on separation");
    near(sliding.energy.cracking,fractureWork,1.e-12,"no repeated damage work");
    for(size_t i=0;i<loaded.size();i++)
        near(sliding.nodes[i].f,loaded[i].f,1.e-7,"same forces on re-evaluation");
    for(int k:sliding.cells[1].n) sliding.nodes[k].x.x-=.00001;
    sliding.evaluate(0);
    check(sliding.energy.contact>0,"further closure resisted");
    for(int k:sliding.cells[1].n) sliding.nodes[k].x.x+=.0002;
    sliding.evaluate(0);
    near(sliding.energy.contact,0,1.e-12,"no contact after exit");
    for(int k:sliding.cells[1].n) sliding.nodes[k].x.x-=.00015;
    sliding.evaluate(0);
    check(sliding.energy.contact>0,"new impact at original surface");
    for(int i=0;i<=40;i++) {
        for(int k:pair.cells[1].n) {
            auto& n=pair.nodes[k];
            n.x=rotY(i*pi/40)*(n.X-Vec{.03,.01,.01})+Vec{.085,.01,.01};
        }
        pair.evaluate(0);
        near(pair.energy.contact,0,1e-12,"no phantom contact on rotating fragment");
        for(auto& n:pair.nodes) near(n.f,{},1e-5,"stress-free rotating fragment");
    }
}
void motion() {
    Model m(Grid::uniform({.03,.04,.03},3,4,3),equilibrium());
    for(auto& n:m.nodes) n.v={1.2,.3,.2*std::sin(n.X.x*100)};
    m.initialize();
    Real dt=.3*m.stableStep();
    auto P=m.momentum(),L=m.angularMomentum();
    Real e0=m.referenceEnergy;
    for(int i=0;i<1000;i++) m.step(dt);
    near(m.momentum(),P,1.e-10,"unforced momentum");
    near(m.angularMomentum(),L,1.e-10,"unforced angular momentum");
    near(m.energy.total(),e0,1.e-4*e0,"elastic energy stability");
    for(int shape=1;shape<=4;shape++) {
        Indenter body;
        body.shape=Shape(shape);
        body.half={.02,.03,.04}; body.radius=.005;
        Vec n;
        near(body.distance({},n),0,1.e-13,"nose reference");
        near(n,{0,0,-1},1.e-12,"contact normal");
    }
    Setup cfg;
    cfg.name="dent"; cfg.level=0;
    auto p=door(cfg);
    Real impactStep=.4*p.stableStep();
    for(int k=0;k<1200;k++) p.step(impactStep);
    check(p.energy.friction>0 && p.energy.dashpot>0,"impact dissipation");
    near(p.energy.total(),p.referenceEnergy,.003*p.referenceEnergy,"energy with friction");
}
} // namespace
int main() try {
    material();element();fracture();topology();motion();
    std::cout<<checks<<" checks passed\n";
} catch(const std::exception& e) {
    std::cerr<<"Test failure after "<<checks<<" checks: "<<e.what()<<'\n';
    return 1;
}
