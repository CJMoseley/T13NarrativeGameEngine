//! Progressive Gemma 4 -> `T13-Grace` offline distillation loop.
//!
//! Enforces the canonical convergence gate: **Stage 2a (SSM Unwinder)** must
//! converge below `target_kl` before **Stage 2b (Block Diffusion / CoT / DENS)** unlocks.

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum DistillationStage {
    Stage1WarmStart,
    Stage2aSsmUnwinder,
    Stage2bAdvancedCoda,
}

#[derive(Clone, Debug)]
pub struct DistillationReport {
    pub initial_kl: f32,
    pub final_kl: f32,
    pub steps_run: usize,
    pub stage2b_unlocked: bool,
}

pub trait TeacherLogitProvider {
    fn teacher_logits(&self, vocab_size: usize) -> Vec<f32>;
}

/// Deterministic mock Gemma 4 teacher for CI/offline pipeline verification.
pub struct MockGemmaTeacher {
    pub target_logits: Vec<f32>,
}

impl TeacherLogitProvider for MockGemmaTeacher {
    fn teacher_logits(&self, _vocab_size: usize) -> Vec<f32> {
        self.target_logits.clone()
    }
}

pub fn softmax(logits: &[f32]) -> Vec<f32> {
    let max_v = logits.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    let exps: Vec<f32> = logits.iter().map(|&x| (x - max_v).exp()).collect();
    let sum: f32 = exps.iter().sum();
    exps.into_iter().map(|e| e / sum.max(1e-12)).collect()
}

/// KL divergence `D_KL(P_teacher || P_student)`.
pub fn kl_divergence(p_teacher: &[f32], p_student: &[f32]) -> f32 {
    p_teacher
        .iter()
        .zip(p_student.iter())
        .map(|(&pt, &ps)| {
            if pt > 1e-12 {
                pt * (pt / ps.max(1e-12)).ln()
            } else {
                0.0
            }
        })
        .sum()
}

/// Minimal Stage 2a SSM Unwinder student logit head for distillation verification.
pub struct SsmDistillStudent {
    pub logits: Vec<f32>,
    pub stage: DistillationStage,
}

impl SsmDistillStudent {
    pub fn new(vocab_size: usize) -> Self {
        Self {
            logits: vec![0.0; vocab_size],
            stage: DistillationStage::Stage2aSsmUnwinder,
        }
    }

    /// Runs offline KL distillation against `teacher` and unlocks Stage 2b only if converged.
    pub fn distill_stage2a(
        &mut self,
        teacher: &dyn TeacherLogitProvider,
        steps: usize,
        lr: f32,
        target_kl: f32,
    ) -> DistillationReport {
        let p_teacher = softmax(&teacher.teacher_logits(self.logits.len()));
        let initial_kl = kl_divergence(&p_teacher, &softmax(&self.logits));
        let mut final_kl = initial_kl;

        for _ in 0..steps {
            let p_student = softmax(&self.logits);
            for i in 0..self.logits.len() {
                // Exact gradient of D_KL(P_teacher || softmax(z)) w.r.t. z_i is (p_student_i - p_teacher_i).
                self.logits[i] -= lr * (p_student[i] - p_teacher[i]);
            }
            final_kl = kl_divergence(&p_teacher, &softmax(&self.logits));
        }

        let stage2b_unlocked = final_kl <= target_kl;
        if stage2b_unlocked {
            self.stage = DistillationStage::Stage2bAdvancedCoda;
        }
        DistillationReport {
            initial_kl,
            final_kl,
            steps_run: steps,
            stage2b_unlocked,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stage2a_kl_decreases_and_unlocks_stage2b() {
        let teacher = MockGemmaTeacher {
            target_logits: vec![2.5, 0.5, -0.5, 1.2, -1.0, 0.1, 3.0, -0.2],
        };
        let mut student = SsmDistillStudent::new(8);
        let report = student.distill_stage2a(&teacher, 200, 0.5, 0.01);
        assert!(report.final_kl < report.initial_kl);
        assert!(report.stage2b_unlocked);
        assert_eq!(student.stage, DistillationStage::Stage2bAdvancedCoda);
    }
}
