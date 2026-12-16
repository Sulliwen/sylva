#pragma once
#include "math.hpp"

namespace sylva {
// SI. Material axes in the door: R (width), L (grain), T (thickness).
// Shear components indexed by the missing axis, thus LT, TR, RL.
struct Hardening {
    Real yield, saturation, exponent, slope, onset, densification;
    Real resistance(Real p) const;
    Real derivative(Real p) const;
};

struct Wood {
    Real density=450;
    Vec young{830e6,12e9,545e6};
    Vec shear{550e6,55e6,500e6};
    // Major Poisson ratios nu_LR, nu_LT, nu_RT. Reciprocal ratios are derived.
    Vec poisson{.42,.42,.42};
    std::array<Hardening,3> crush{{
        {4.58e6,1.0e6,50,5e6,.42,650e6},
        {50e6,4e6,40,25e6,.24,1.5e9},
        {4.25e6,.9e6,50,4e6,.42,650e6}
    }};
    Vec tensile{2.75e6,50e6,3.28e6};
    Vec sliding{6.5e6,1.54e6,6.5e6};
    Vec modeI{240,12e3,240};           // J / m^2
    Vec modeII{900,740,900};
    Vec relaxation{.017,.01174561,.03698547}; // Maxwell modulus fractions
    Vec tau{.0015,.00016,.000013};            // relaxation times, seconds
    Real rateGain=.22, rateScale=20;  // saturating plastic overstress, 1/s
    Real barrier=3e9, minVolume=.27;
    Mat compliance() const;
    void validate() const;
    static Wood coupon();
};

struct State {
    Vec plastic;                        // accumulated engineering compaction (positive)
    Vec previous, previousShear;        // elastic strain at previous time level
    Vec viscous[3], viscousShear[3];    // relaxed branch strains
    Real crushedWork=0, heat=0;         // accumulated dissipation per reference volume
};
struct Response {
    Mat P;                              // first Piola in the local reference basis
    Vec normal, tangent;
    Real stored=0;
};
struct Law {
    Wood wood;
    Mat C;                              // coupled stiffness for the normal strains
    explicit Law(Wood w={});
    Response update(Mat F, State& history, Real dt) const;
};

// Co-rotating mixed-mode cohesive law for an activated face. Components:
// positive opening, slip in the first tangent, slip in the second tangent.
struct Interface {
    Vec strength, energy;
    Real peakFraction=.20;
    Vec failureGap() const { return product(energy,reciprocal(strength))*2; }
    Vec stiffness() const { return product(strength,reciprocal(failureGap()))/peakFraction; }
    Real index(Vec traction) const;
};
struct Bond {
    Real damage=0, lost=0;
    Vec traction(const Interface& m, Vec gap, Real& stored);
};
} // namespace sylva
