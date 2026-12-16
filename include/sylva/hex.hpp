#pragma once
#include "material.hpp"

namespace sylva {
using Corners=std::array<Vec,8>;
using Indices=std::array<int,8>;

struct Geometry {
    Vec h, scale;                     // edge lengths and 2/h
    Real volume;
    Mat grain;                         // columns of wood frame relative to mesh
    Mat plane[3];                      // plane-stress moduli for the linear modes
    Vec cubic;
    Geometry(const Law&, Vec size, Mat axes=identity);
};
struct ElementResult {
    Mat F, P;
    Real bulk=0, stabilization=0;
};

// Hex8, axis-aligned reference cell. Corner index = ix + 2*iy + 4*iz.
// Element forces are physical forces (-dU/dx), in newtons.
ElementResult integrate(const Law&, const Geometry&, State&, const Corners& x,
                        Corners& force, Real dt);
Mat gradient(const Corners&, const Geometry&);
Real cornerJacobian(const Corners&, const Geometry&, int corner);
} // namespace sylva
