// Free vibration of a clamped strip. SI units, no contact or external forces.
#include "sylva/model.hpp"
#include <cmath>
#include <iostream>

int main() {
    using namespace sylva;
    constexpr Real length=.223;
    Model plate(Grid::uniform({.114,length,.003},6,12,1),Wood{});
    plate.fracture=false;
    for(auto& node:plate.nodes) {
        node.fixed=node.X.y==0;
        node.v.z=.01*sq(node.X.y/length);
    }
    plate.initialize();
    const Real dt=.4*plate.stableStep();
    std::cout<<"time_s,tip_z_m,heat_J,energy_error_J\n";
    for(int i=0;i<2000;i++) {
        plate.step(dt);
        if((i+1)%20==0) {
            const auto& tip=plate.nodes.back();
            std::cout<<plate.time<<','<<tip.x.z-tip.X.z<<','<<plate.energy.relaxation
                     <<','<<plate.energy.total()-plate.referenceEnergy<<'\n';
        }
    }
    return std::abs(plate.energy.total()-plate.referenceEnergy) < .001*plate.referenceEnergy ? 0 : 1;
}
