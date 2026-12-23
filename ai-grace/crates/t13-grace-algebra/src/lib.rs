//! `t13-grace-algebra`: Zero-allocation 4D Clifford Geometric Algebra `Cl(4,0)`
//! and Portolan Odometer v4 64-bit base-3 SWAR microcode engine.

pub mod clifford;
pub mod odometer;

pub use clifford::{
    Bivector4D, GeometricAlgebraEngine, LieAlgebraRotorMap, Multivector4D, Rotor4D,
};
pub use odometer::{
    OdometerDecode, OdometerState, PortolanFrame, PortolanOdometerSWAR, PortolanOdometerWord,
};
