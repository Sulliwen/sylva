#include "sylva/scenes.hpp"
#include <stdexcept>

namespace sylva {
namespace {
// Symmetric geometric grading outside the contact patch. Preserve a column
// of cells centred on the axis so that a narrow die can spread both lips.
std::vector<Real> graded(Real width, Real spacing, int core, Real ceiling, bool stagger) {
    std::vector<Real> half{stagger ? .5*spacing : 0.};
    Real dx=spacing;
    for(int i=1;half.back()<width*.5;i++) {
        if(i>core) dx=std::min(ceiling,dx*1.25);
        half.push_back(half.back()+dx);
    }
    Real scale=width*.5/half.back();
    std::vector<Real> full;
    for(int i=int(half.size())-1;i>=1;i--) full.push_back(width*.5-half[i]*scale);
    if(stagger) full.push_back(width*.5-half[0]*scale);
    for(auto x:half) full.push_back(width*.5+x*scale);
    return full;
}
} // namespace
Model door(Setup& cfg) {
    bool slam=cfg.name=="slam";
    bool narrow=cfg.name=="wedge";
    bool coupon=cfg.name=="panel";
    if(!slam && !narrow && !coupon && cfg.name!="pad" && cfg.name!="punch" && cfg.name!="dent")
        throw std::invalid_argument("Unknown scene: "+cfg.name);
    if(cfg.thickness==0) cfg.thickness=coupon?.012:.036;
    if(cfg.level<0 || cfg.level>3 || !(cfg.thickness>=.005 && cfg.thickness<=.1))
        throw std::invalid_argument("Invalid mesh level or panel thickness");
    if(cfg.threads<1 || cfg.threads>256 || !std::isfinite(cfg.grainAngle) ||
       !std::isfinite(cfg.twist) || !(cfg.speedFactor>=0 && std::isfinite(cfg.speedFactor)))
        throw std::invalid_argument("Invalid scene parameters");
    Real width=coupon?.38:.82, height=coupon?.52:2.04;
    int l=cfg.level;
    int nz=2+l*2;
    Real t=cfg.thickness;
    Real scale=2./(1+l);
    Grid grid=Grid::uniform({width,height,t},10*(l+1),20*(l+1),nz);
    if(!slam) {
        grid.x=graded(width,(narrow?.005:.009)*scale,4*(1+l),.06*scale,narrow);
        grid.y=graded(height,.016*scale,3*(1+l),.10*scale,false);
    }
    if(cfg.name=="dent") {
        // A small sphere needs several cells inside the footprint. Grade
        // the mesh outside it and through the depth below the front face.
        grid.x=graded(width,.003*scale,2*(l+1),.072*scale,false);
        grid.y=graded(height,.004*scale,2*(l+1),.13*scale,false);
        grid.z.assign(1,t);
        Real dz=.003*scale;
        while(grid.z.back()>1.6*dz) {
            grid.z.push_back(grid.z.back()-dz);
            dz*=1.32;
        }
        grid.z.push_back(0);
        auto middle=std::min_element(grid.z.begin(),grid.z.end(),[&](Real a,Real b){
            return std::abs(a-.5*t)<std::abs(b-.5*t);
        });
        if(middle==grid.z.begin() || middle+1==grid.z.end()) grid.z.insert(grid.z.begin()+1,.5*t);
        else *middle=.5*t;
        std::reverse(grid.z.begin(),grid.z.end());
    }
    for(auto& z:grid.z) z-=.5*t;
    Wood w=cfg.wood;
    if(!cfg.dynamics) {w.rateGain=0; w.relaxation={};}
    Model m(grid,w,[&](Vec X){ return rotZ(cfg.grainAngle)*rotY((X.x/width-.5)*cfg.twist); });
    m.threads=cfg.threads;
    m.fracture=cfg.fracture;
    m.stop.plane=-.5*t;
    // Three ideal hinge segments, and normal contact with the rebate.
    for(auto& n:m.nodes) if(n.X.x<1e-10 && std::abs(n.X.z)<1e-10) {
        for(Real y:{.1,.5,.9}) if(std::abs(n.X.y-height*y)<.055) n.fixed=true;
    }
    for(const auto& f:m.outside) if(f.axis==2 && !f.side) {
        const auto& c=m.cells[f.cell];
        for(int p=0;p<4;p++) {
            Node& n=m.nodes[c.n[corner(2,0,p)]];
            // Integrate an effective 12 mm rebate width along its three
            // edges independently of the face mesh spacing.
            if(n.X.x>=width-1.e-10) n.support+=.006*c.geo.h.y;
            if(n.X.y>=height-1.e-10 || n.X.y<=1e-10) n.support+=.006*c.geo.h.x;
        }
    }
    if(coupon) {
        // A separate infill panel in a rigid laboratory frame.
        for(auto& n:m.nodes) {
            n.support=0;
            n.fixed=n.X.x<1e-10 || n.X.x>width-1e-10 || n.X.y<1e-10 || n.X.y>height-1e-10;
        }
    }
    if(slam) {
        Mat open=rotY(-.010);
        for(auto& n:m.nodes) {
            n.x=open*n.X;
            n.v=cross(Vec{0,3.8*cfg.speedFactor,0},n.x);
        }
        if(!cfg.duration) cfg.duration=.038;
    } else {
        auto& body=m.tool;
        body.nose={.5*width,.5*height,.5*t+.00035};
        if(narrow) {
            body.shape=Shape::taper;
            body.half={.06,.044,.055};
            body.radius=.0035;
            body.taper=.19;
            body.mass=2.5;
            body.speed=-6;
            body.stiffness=80e9;
            body.friction=.42;
        } else if(cfg.name=="pad") {
            body.shape=Shape::pad;
            body.half={.047,.082,.047};
            body.radius=.038;
            body.mass=5;
            body.speed=-4;
            body.stiffness=.6e9;
            body.damping=.32;
        } else if(cfg.name=="dent") {
            body.shape=Shape::sphere;
            body.half={.04,.04,.04};
            body.radius=.04;
            body.mass=1;
            body.speed=-4;
        } else {
            body.shape=Shape::flat;
            body.half={.034,.034,.07};
            body.radius=.009;
            body.mass=15;
            body.speed=-9;
        }
        if(coupon) {
            body.half={.023,.023,.06};
            body.radius=.006;
            body.mass=4;
            body.speed=-10;
            if(!cfg.duration) cfg.duration=.006;
        }
        body.speed*=cfg.speedFactor;
        if(!cfg.duration) cfg.duration=cfg.name=="punch"?.012:.009;
    }
    m.initialize();
    return m;
}
} // namespace sylva
