//! `t13-grace-algebra`: Zero-allocation 4D Clifford Geometric Algebra `Cl(4,0)`,
//! Portolan Odometer v4 64-bit base-3 SWAR microcode engine, and canonical
//! 2-bit packed ternary arithmetic (`00=0, 01=+1, 10=-1`).

pub mod clifford;
pub mod odometer;
pub mod ternary;

pub use clifford::{
    Bivector4D, GeometricAlgebraEngine, LieAlgebraRotorMap, Multivector4D, Rotor4D,
};
pub use odometer::{
    OdometerDecode, OdometerState, PortolanFrame, PortolanOdometerSWAR, PortolanOdometerWord,
};
pub use ternary::{
    pack_ternary_4, pack_ternary_slice, quantize_absmean_ternary, ternary_packed_dot,
    unpack_ternary_4,
};
