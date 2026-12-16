#pragma once
#include "model.hpp"

namespace sylva {
struct Setup {
    std::string name="slam";
    int level=1;
    Real duration=0;
    Real cfl=.48;
    Real grainAngle=0;                  // radians in the plane
    Real twist=0;                       // change of annual ring angle across width
    Real speedFactor=1;
    Real thickness=0;                   // 0 selects the scene's default
    int frames=81;
    int threads=1;
    bool fracture=true;
    bool dynamics=true;
    bool vtk=true;
    Wood wood;
};
Model door(Setup&);
} // namespace sylva
