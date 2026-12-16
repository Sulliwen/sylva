#include "sylva/io.hpp"
#include <iomanip>
#include <stdexcept>

namespace sylva {
namespace {
// Zero transverse tractions. Iterate the two free strains, returning from
// the same initial state every time. Backstress and heat update only once.
Response freeSides(const Law& law,Real compression,State& s) {
    Mat F=identity;
    F.z.z-=compression;
    Mat S=law.wood.compliance();
    for(int k=0;k<40;k++) {
        State trial=s;
        auto r=law.update(F,trial,0);
        if(std::hypot(r.normal.x,r.normal.y)<.001) {
            s=trial;
            return r;
        }
        Vec correction=S*Vec{r.normal.x,r.normal.y,0};
        F.x.x-=correction.x;
        F.y.y-=correction.y;
    }
    throw std::runtime_error("Coupon iteration failed");
}

// Element tangent by centred differences of the actual force kernel. This
// isolates assembly and eigensolving from constitutive/discretisation choices.
void tangent(const fs::path& path,int nx,int ny,int nz,bool dcb=false) {
    Wood w;
    w.young={700e6,13e9,390e6};
    w.shear={620e6,23e6,668e6};
    w.poisson={.51,.50,.45};
    w.density=473.9;
    w.rateGain=0; w.relaxation={};
    if(dcb) {
        w.young={860e6,10750e6,538e6};
        w.shear={724e6,77e6,768e6};
        w.poisson={.37,.42,.47};
        w.density=411.1;
    }
    Law law(w);
    Geometry geo(law,dcb?Vec{.015/nx,.300/ny,.010/nz}:Vec{.114/nx,.223/ny,.003/nz});
    Corners x;
    for(int p=0;p<8;p++) for(int d=0;d<3;d++) x[p][d]=(p&(1<<d))?geo.h[d]:0;
    std::ofstream out(path);
    out<<std::setprecision(16)<<nx<<" "<<ny<<" "<<nz<<" "<<geo.volume*w.density/8<<'\n';
    for(int i=0;i<24;i++) {
        Corners a=x,b=x,fa,fb;
        Real delta=geo.h.z*1e-6;
        a[i/3][i%3]+=delta;
        b[i/3][i%3]-=delta;
        State sa,sb;
        integrate(law,geo,sa,a,fa,0);
        integrate(law,geo,sb,b,fb,0);
        for(int j=0;j<24;j++) out<<(fb[j/3][j%3]-fa[j/3][j%3])/(2*delta)<<" ";
        out<<'\n';
    }
    if(!out) throw std::runtime_error("Cannot write stiffness matrix");
}
} // namespace
void exportCalibration(const fs::path& path) {
    fs::create_directories(path);
    std::ofstream out(path/"compression.csv");
    out<<"strain,stress_MPa,permanent_strain,work_MJ_m3\n"<<std::setprecision(12);
    State state;
    Law law(Wood::coupon());
    for(int k=0;k<=2500;k++) {
        Real e=k*.0001;
        Real stress=-freeSides(law,e,state).normal.z;
        out<<e<<','<<stress/1e6<<','<<state.plastic.z<<','<<state.crushedWork/1e6<<'\n';
    }
    if(!out) throw std::runtime_error("Cannot write compression curve");
    // Estimate half the loss tangent of the actual time-discrete update
    // by lock-in detection after transients, within the linear regime.
    std::ofstream damping(path/"damping.csv");
    damping<<"frequency_Hz,zeta\n"<<std::setprecision(12);
    Law dynamic;
    for(Real freq:{50.,100.,250.,500.,1000.,2686.,5833.,9038.,2658.,5618.,8617.,
                   2673.,5770.,9041.,2698.,5793.,9060.}) {
        State material;
        int n=std::max(300,int(1.e6/freq));
        int cycles=std::max(5,int(std::ceil(.023*freq)));
        Real inPhase=0,quadrature=0;
        for(int i=1;i<=n*(cycles+1);i++) {
            Real phi=2*pi*(i%n)/n;
            Mat f=identity;
            f.y.y+=1.e-5*std::sin(phi);
            auto response=dynamic.update(f,material,1./(n*freq));
            if(i>n*cycles) {
                inPhase+=response.normal.y*std::sin(phi);
                quadrature+=response.normal.y*std::cos(phi);
            }
        }
        damping<<freq<<','<<.5*quadrature/inPhase<<'\n';
    }
    if(!damping) throw std::runtime_error("Cannot write damping table");
    std::ofstream curve(path/"bond.csv");
    // Pure opening with the DCB peak, initial stiffness and propagation energy.
    Interface cz{{.9e6,5.85e6,5.85e6},{240,900,900},sq(.9e6)/(2*240*26.6e9)};
    Bond bond;
    curve<<"opening_m,traction_Pa,damage,work_J_m2\n"<<std::setprecision(12);
    for(int i=0;i<=2000;i++) {
        Real opening=i*3e-7,stored=0;
        Real f=bond.traction(cz,{opening,0,0},stored).x;
        curve<<opening<<','<<f<<','<<bond.damage<<','<<bond.lost<<'\n';
    }
    if(!curve) throw std::runtime_error("Cannot write cohesive curve");
    for(int l=1;l<=3;l++) tangent(path/("DCB"+std::to_string(l)+".txt"),2*l,60*l,l,true);
    for(int l=1;l<=4;l++) tangent(path/("K"+std::to_string(l)+".txt"),6*l,12*l,l);
}
} // namespace sylva
