//! Zero-allocation, cache-line aligned `FibrePage` (exact 64 KiB), `GelePacket`,
//! `PCodeHeader`, and `TileBlock` layouts.

pub const TILE_DIM: usize = 32;
pub const TILE_ELEMENTS: usize = TILE_DIM * TILE_DIM; // 1024 (2 KiB at f16)
pub const SSM_STATE_DIM: usize = 128;
pub const LOCAL_CTX_SLOTS: usize = 8;
pub const PAGE_SIZE_BYTES: usize = 65536; // Exact 64 KiB page

/// Modal state machine governing Fibre execution lifecycles.
#[repr(u8)]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum ModalState {
    Cold = 0,
    Priming = 1,
    Firing = 2,
    Refractory = 3,
    Consolidation = 4,
    FrozenCore = 5,
}

/// 64-byte Pheremonic Code (P-code) contract header.
#[repr(C, align(64))]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct PCodeHeader {
    pub v_dim: [f32; 4],
    pub h_genome: [u64; 4],
    pub tau_balance: f32,
    pub priority_class: u32,
    pub reserved_padding: [u8; 8],
}

/// 256-byte Geometric Element (GELE) core packet.
#[repr(C, align(64))]
#[derive(Copy, Clone, Debug, PartialEq)]
pub struct GelePacket {
    pub multivector_channels: [f32; 16],
    pub meta_kv: [f32; 16],
    pub p_code: PCodeHeader,
    pub metabolic_half_life: f32,
    pub reserved_padding: [u8; 60],
}

/// SIMD-aligned weight tile block (2 KiB).
#[repr(C, align(64))]
#[derive(Copy, Clone, Debug)]
pub struct TileBlock {
    pub weights: [u16; TILE_ELEMENTS],
}

/// 64-byte state machine container for Fibre pages.
#[repr(C, align(64))]
#[derive(Copy, Clone, Debug)]
pub struct FibreStateMachine {
    pub mode: ModalState,
    pub _mode_pad: [u8; 3],
    pub sub_threshold_potential: f32,
    pub excitation_threshold: f32,
    pub refractory_timer: u32,
    pub tau_last: u64,
    pub phase_accumulator: f32,
    pub dirty_flag: u8,
    pub reserved_padding: [u8; 35],
}

/// Core-bounded Fibre page layout (exact 64 KiB total size).
#[repr(C, align(64))]
#[derive(Copy, Clone, Debug)]
pub struct FibrePage {
    pub header_magic: [u8; 8], // b"T13GRACE"
    pub fibre_id: u64,
    pub domain_id: u32,
    pub _header_pad: [u8; 44],
    pub state_machine: FibreStateMachine,
    pub ssm_a: [f32; SSM_STATE_DIM],
    pub ssm_b: [f32; SSM_STATE_DIM],
    pub ssm_c: [f32; SSM_STATE_DIM],
    pub ssm_hidden_state: [f32; SSM_STATE_DIM],
    pub in_projection: TileBlock,
    pub out_projection: TileBlock,
    pub context_history: [f32; LOCAL_CTX_SLOTS * SSM_STATE_DIM],
    pub tail_padding: [u8; 55168],
}

const _: () = assert!(core::mem::size_of::<PCodeHeader>() == 64);
const _: () = assert!(core::mem::align_of::<PCodeHeader>() == 64);
const _: () = assert!(core::mem::size_of::<GelePacket>() == 256);
const _: () = assert!(core::mem::align_of::<GelePacket>() == 64);
const _: () = assert!(core::mem::size_of::<TileBlock>() == 2048);
const _: () = assert!(core::mem::size_of::<FibreStateMachine>() == 64);
const _: () = assert!(core::mem::size_of::<FibrePage>() == PAGE_SIZE_BYTES);
const _: () = assert!(core::mem::align_of::<FibrePage>() == 64);

pub trait FibreExecutionLifecycle {
    fn evaluate_excitation(&mut self, incoming_packet: &GelePacket) -> bool;
    fn step_ssm_recurrence(&mut self, input_signal: &[f32; SSM_STATE_DIM]) -> [f32; SSM_STATE_DIM];
    fn transition_state(&mut self, target_mode: ModalState);
}

pub trait PCodeAttractionResolver {
    fn compute_trophic_resonance(node_pcode: &PCodeHeader, wave_pcode: &PCodeHeader) -> f32;
}

impl Default for PCodeHeader {
    fn default() -> Self {
        Self {
            v_dim: [1.0, 0.0, 0.0, 0.0],
            h_genome: [0; 4],
            tau_balance: 1.0,
            priority_class: 0,
            reserved_padding: [0; 8],
        }
    }
}

impl Default for GelePacket {
    fn default() -> Self {
        Self {
            multivector_channels: [0.0; 16],
            meta_kv: [0.0; 16],
            p_code: PCodeHeader::default(),
            metabolic_half_life: 1.0,
            reserved_padding: [0; 60],
        }
    }
}

impl FibrePage {
    pub fn zeroed(fibre_id: u64, domain_id: u32) -> Box<Self> {
        let mut page = Box::new(Self {
            header_magic: *b"T13GRACE",
            fibre_id,
            domain_id,
            _header_pad: [0; 44],
            state_machine: FibreStateMachine {
                mode: ModalState::Cold,
                _mode_pad: [0; 3],
                sub_threshold_potential: 0.0,
                excitation_threshold: 0.5,
                refractory_timer: 0,
                tau_last: 0,
                phase_accumulator: 0.0,
                dirty_flag: 0,
                reserved_padding: [0; 35],
            },
            ssm_a: [0.85; SSM_STATE_DIM],
            ssm_b: [0.15; SSM_STATE_DIM],
            ssm_c: [1.0; SSM_STATE_DIM],
            ssm_hidden_state: [0.0; SSM_STATE_DIM],
            in_projection: TileBlock {
                weights: [0; TILE_ELEMENTS],
            },
            out_projection: TileBlock {
                weights: [0; TILE_ELEMENTS],
            },
            context_history: [0.0; LOCAL_CTX_SLOTS * SSM_STATE_DIM],
            tail_padding: [0; 55168],
        });
        page.state_machine.dirty_flag = 0;
        page
    }
}

impl PCodeAttractionResolver for PCodeHeader {
    fn compute_trophic_resonance(node_pcode: &PCodeHeader, wave_pcode: &PCodeHeader) -> f32 {
        let mut dot = 0.0_f32;
        let mut na = 0.0_f32;
        let mut nb = 0.0_f32;
        for i in 0..4 {
            dot += node_pcode.v_dim[i] * wave_pcode.v_dim[i];
            na += node_pcode.v_dim[i] * node_pcode.v_dim[i];
            nb += wave_pcode.v_dim[i] * wave_pcode.v_dim[i];
        }
        let cos = if na > 1e-8 && nb > 1e-8 {
            dot / (na.sqrt() * nb.sqrt())
        } else {
            0.0
        };

        let mut and_bits = 0u32;
        let mut or_bits = 0u32;
        for i in 0..4 {
            and_bits += (node_pcode.h_genome[i] & wave_pcode.h_genome[i]).count_ones();
            or_bits += (node_pcode.h_genome[i] | wave_pcode.h_genome[i]).count_ones();
        }
        let jaccard = if or_bits > 0 {
            and_bits as f32 / or_bits as f32
        } else {
            0.0
        };

        0.6 * cos + 0.4 * jaccard
    }
}

impl FibreExecutionLifecycle for FibrePage {
    fn evaluate_excitation(&mut self, incoming_packet: &GelePacket) -> bool {
        if self.state_machine.mode == ModalState::Refractory {
            if self.state_machine.refractory_timer > 0 {
                self.state_machine.refractory_timer -= 1;
                return false;
            }
            self.transition_state(ModalState::Cold);
        }

        let energy: f32 = incoming_packet
            .multivector_channels
            .iter()
            .map(|v| v * v)
            .sum::<f32>()
            .sqrt();
        self.state_machine.sub_threshold_potential += energy * incoming_packet.metabolic_half_life;
        if self.state_machine.sub_threshold_potential >= self.state_machine.excitation_threshold {
            self.transition_state(ModalState::Firing);
            self.state_machine.sub_threshold_potential = 0.0;
            self.state_machine.dirty_flag = 1;
            true
        } else {
            self.transition_state(ModalState::Priming);
            false
        }
    }

    fn step_ssm_recurrence(&mut self, input_signal: &[f32; SSM_STATE_DIM]) -> [f32; SSM_STATE_DIM] {
        // Shift context history slots left by one SSM_STATE_DIM slot.
        let keep = (LOCAL_CTX_SLOTS - 1) * SSM_STATE_DIM;
        self.context_history.copy_within(SSM_STATE_DIM.., 0);
        self.context_history[keep..].copy_from_slice(&self.ssm_hidden_state);

        let mut output = [0.0_f32; SSM_STATE_DIM];
        for i in 0..SSM_STATE_DIM {
            let h = (self.ssm_a[i] * self.ssm_hidden_state[i] + self.ssm_b[i] * input_signal[i])
                .tanh();
            self.ssm_hidden_state[i] = h;
            output[i] = self.ssm_c[i] * h;
        }
        self.state_machine.tau_last += 1;
        self.state_machine.dirty_flag = 1;
        output
    }

    fn transition_state(&mut self, target_mode: ModalState) {
        self.state_machine.mode = target_mode;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fibre_excitation_and_ssm_recurrence() {
        let mut page = FibrePage::zeroed(42, 7);
        assert_eq!(&page.header_magic, b"T13GRACE");

        let mut pkt = GelePacket::default();
        pkt.multivector_channels[0] = 0.9;
        assert!(page.evaluate_excitation(&pkt));
        assert_eq!(page.state_machine.mode, ModalState::Firing);

        let input = [1.0_f32; SSM_STATE_DIM];
        let y1 = page.step_ssm_recurrence(&input);
        let y2 = page.step_ssm_recurrence(&input);
        assert!(y1[0].abs() > 0.0);
        assert!(y2[0] > y1[0]);
        assert_eq!(page.state_machine.tau_last, 2);
    }

    #[test]
    fn pcode_trophic_resonance_bounds() {
        let a = PCodeHeader {
            v_dim: [1.0, 0.0, 0.0, 0.0],
            h_genome: [0b1111, 0, 0, 0],
            ..Default::default()
        };
        let b = PCodeHeader {
            v_dim: [1.0, 0.0, 0.0, 0.0],
            h_genome: [0b1100, 0, 0, 0],
            ..Default::default()
        };
        let score = PCodeHeader::compute_trophic_resonance(&a, &b);
        assert!((score - (0.6 + 0.4 * 0.5)).abs() < 1e-5);
    }
}
