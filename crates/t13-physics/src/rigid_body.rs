//! Wave 17.13: Sovereign Pure-Rust Rapier/Jolt-Style Rigid-Body Core.
//! Zero external crates.io dependencies.

#[derive(Copy, Clone, Debug, Default, PartialEq)]
pub struct Vec3 {
    pub x: f32,
    pub y: f32,
    pub z: f32,
}

impl Vec3 {
    pub const ZERO: Self = Self { x: 0.0, y: 0.0, z: 0.0 };
    pub const fn new(x: f32, y: f32, z: f32) -> Self { Self { x, y, z } }
    pub fn dot(self, o: Self) -> f32 { self.x * o.x + self.y * o.y + self.z * o.z }
    pub fn cross(self, o: Self) -> Self {
        Self::new(
            self.y * o.z - self.z * o.y,
            self.z * o.x - self.x * o.z,
            self.x * o.y - self.y * o.x,
        )
    }
    pub fn add(self, o: Self) -> Self { Self::new(self.x + o.x, self.y + o.y, self.z + o.z) }
    pub fn sub(self, o: Self) -> Self { Self::new(self.x - o.x, self.y - o.y, self.z - o.z) }
    pub fn scale(self, s: f32) -> Self { Self::new(self.x * s, self.y * s, self.z * s) }
    pub fn len_sq(self) -> f32 { self.dot(self) }
    pub fn len(self) -> f32 { self.len_sq().sqrt() }
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Quat {
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub w: f32,
}

impl Default for Quat {
    fn default() -> Self { Self::IDENTITY }
}

impl Quat {
    pub const IDENTITY: Self = Self { x: 0.0, y: 0.0, z: 0.0, w: 1.0 };

    pub fn normalize(self) -> Self {
        let l = (self.x * self.x + self.y * self.y + self.z * self.z + self.w * self.w).sqrt().max(1e-8);
        Self { x: self.x / l, y: self.y / l, z: self.z / l, w: self.w / l }
    }

    pub fn integrate(self, omega: Vec3, dt: f32) -> Self {
        let half = 0.5 * dt;
        let dq = Self {
            x: (omega.x * self.w + omega.y * self.z - omega.z * self.y) * half,
            y: (omega.y * self.w + omega.z * self.x - omega.x * self.z) * half,
            z: (omega.z * self.w + omega.x * self.y - omega.y * self.x) * half,
            w: (-omega.x * self.x - omega.y * self.y - omega.z * self.z) * half,
        };
        Self { x: self.x + dq.x, y: self.y + dq.y, z: self.z + dq.z, w: self.w + dq.w }.normalize()
    }
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub enum ColliderShape {
    Sphere { radius: f32 },
    BoxObb { half_extents: Vec3 },
    Capsule { radius: f32, half_height: f32 },
}

#[derive(Copy, Clone, Debug, PartialEq)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    pub fn overlaps(&self, o: &Self) -> bool {
        self.min.x <= o.max.x && self.max.x >= o.min.x
            && self.min.y <= o.max.y && self.max.y >= o.min.y
            && self.min.z <= o.max.z && self.max.z >= o.min.z
    }
}

pub struct BvhBroadphase;

impl BvhBroadphase {
    pub fn query_pairs(aabbs: &[Aabb]) -> Vec<(usize, usize)> {
        let mut pairs = Vec::new();
        for i in 0..aabbs.len() {
            for j in (i + 1)..aabbs.len() {
                if aabbs[i].overlaps(&aabbs[j]) {
                    pairs.push((i, j));
                }
            }
        }
        pairs
    }
}

#[derive(Copy, Clone, Debug)]
pub struct RigidBody3D {
    pub pos: Vec3,
    pub lin_vel: Vec3,
    pub rot: Quat,
    pub ang_vel: Vec3,
    pub inv_mass: f32,
    pub inv_inertia: Vec3,
    pub restitution: f32,
    pub friction: f32,
    pub shape: ColliderShape,
    pub sleep_timer: f32,
    pub asleep: bool,
}

impl RigidBody3D {
    pub fn new_dynamic(pos: Vec3, mass: f32, shape: ColliderShape) -> Self {
        let im = if mass > 0.0 { 1.0 / mass } else { 0.0 };
        let ii = match shape {
            ColliderShape::Sphere { radius } => {
                let i_val = (0.4 * mass * radius * radius).max(1e-4);
                Vec3::new(1.0 / i_val, 1.0 / i_val, 1.0 / i_val)
            }
            ColliderShape::BoxObb { half_extents: h } => {
                let m = mass / 3.0;
                Vec3::new(
                    1.0 / (m * (h.y * h.y + h.z * h.z)).max(1e-4),
                    1.0 / (m * (h.x * h.x + h.z * h.z)).max(1e-4),
                    1.0 / (m * (h.x * h.x + h.y * h.y)).max(1e-4),
                )
            }
            ColliderShape::Capsule { radius, half_height } => {
                let i_val = (0.5 * mass * (radius * radius + half_height * half_height)).max(1e-4);
                Vec3::new(1.0 / i_val, 1.0 / i_val, 1.0 / i_val)
            }
        };
        Self {
            pos,
            lin_vel: Vec3::ZERO,
            rot: Quat::IDENTITY,
            ang_vel: Vec3::ZERO,
            inv_mass: im,
            inv_inertia: ii,
            restitution: 0.4,
            friction: 0.5,
            shape,
            sleep_timer: 0.0,
            asleep: false,
        }
    }

    pub fn aabb(&self) -> Aabb {
        let ext = match self.shape {
            ColliderShape::Sphere { radius } => Vec3::new(radius, radius, radius),
            ColliderShape::BoxObb { half_extents } => half_extents,
            ColliderShape::Capsule { radius, half_height } => Vec3::new(radius, radius + half_height, radius),
        };
        Aabb { min: self.pos.sub(ext), max: self.pos.add(ext) }
    }

    pub fn bounding_radius(&self) -> f32 {
        match self.shape {
            ColliderShape::Sphere { radius } => radius,
            ColliderShape::BoxObb { half_extents } => half_extents.len(),
            ColliderShape::Capsule { radius, half_height } => radius + half_height,
        }
    }

    pub fn apply_impulse_at_offset(&mut self, impulse: Vec3, offset: Vec3) {
        if self.inv_mass <= 0.0 {
            return;
        }
        self.asleep = false;
        self.sleep_timer = 0.0;
        self.lin_vel = self.lin_vel.add(impulse.scale(self.inv_mass));
        let torque = offset.cross(impulse);
        self.ang_vel.x += torque.x * self.inv_inertia.x;
        self.ang_vel.y += torque.y * self.inv_inertia.y;
        self.ang_vel.z += torque.z * self.inv_inertia.z;
    }
}

pub struct RigidBodyWorld {
    pub bodies: Vec<RigidBody3D>,
}

impl Default for RigidBodyWorld {
    fn default() -> Self { Self { bodies: Vec::new() } }
}

impl RigidBodyWorld {
    pub fn new() -> Self { Self::default() }

    pub fn add_body(&mut self, body: RigidBody3D) -> usize {
        let id = self.bodies.len();
        self.bodies.push(body);
        id
    }

    pub fn step(&mut self, dt: f32, gravity: Vec3, solver_iters: usize) {
        for b in &mut self.bodies {
            if b.inv_mass <= 0.0 || b.asleep {
                continue;
            }
            b.lin_vel = b.lin_vel.add(gravity.scale(dt));
            b.pos = b.pos.add(b.lin_vel.scale(dt));
            b.rot = b.rot.integrate(b.ang_vel, dt);
        }

        let aabbs: Vec<Aabb> = self.bodies.iter().map(|b| b.aabb()).collect();
        let pairs = BvhBroadphase::query_pairs(&aabbs);

        for _ in 0..solver_iters.max(1) {
            for &(i, j) in &pairs {
                let im_sum = self.bodies[i].inv_mass + self.bodies[j].inv_mass;
                if im_sum <= 0.0 {
                    continue;
                }
                let diff = self.bodies[j].pos.sub(self.bodies[i].pos);
                let min_d = self.bodies[i].bounding_radius() + self.bodies[j].bounding_radius();
                let d2 = diff.len_sq();
                if d2 < min_d * min_d {
                    let d = d2.sqrt().max(1e-5);
                    let n = diff.scale(1.0 / d);
                    let pen = min_d - d;
                    let corr = n.scale(pen / im_sum);
                    let im_i = self.bodies[i].inv_mass;
                    let im_j = self.bodies[j].inv_mass;
                    self.bodies[i].pos = self.bodies[i].pos.sub(corr.scale(im_i));
                    self.bodies[j].pos = self.bodies[j].pos.add(corr.scale(im_j));

                    let rv = self.bodies[j].lin_vel.sub(self.bodies[i].lin_vel);
                    let vn = rv.dot(n);
                    if vn < 0.0 {
                        let e = self.bodies[i].restitution.min(self.bodies[j].restitution);
                        let jimp = -(1.0 + e) * vn / im_sum;
                        let imp = n.scale(jimp);
                        self.bodies[i].lin_vel = self.bodies[i].lin_vel.sub(imp.scale(im_i));
                        self.bodies[j].lin_vel = self.bodies[j].lin_vel.add(imp.scale(im_j));
                        self.bodies[i].asleep = false;
                        self.bodies[j].asleep = false;
                    }
                }
            }
        }

        for b in &mut self.bodies {
            if b.inv_mass <= 0.0 {
                continue;
            }
            if b.lin_vel.len_sq() < 1e-4 && b.ang_vel.len_sq() < 1e-4 {
                b.sleep_timer += dt;
                if b.sleep_timer >= 0.5 {
                    b.asleep = true;
                    b.lin_vel = Vec3::ZERO;
                    b.ang_vel = Vec3::ZERO;
                }
            } else {
                b.sleep_timer = 0.0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rigid_body_free_fall_collision_spin_and_sleep() {
        let mut world = RigidBodyWorld::new();
        let a = world.add_body(RigidBody3D::new_dynamic(Vec3::new(0.0, 2.0, 0.0), 1.0, ColliderShape::Sphere { radius: 0.5 }));
        let b = world.add_body(RigidBody3D::new_dynamic(Vec3::new(0.0, 0.0, 0.0), 0.0, ColliderShape::BoxObb { half_extents: Vec3::new(1.0, 0.5, 1.0) }));
        world.step(0.1, Vec3::new(0.0, -9.81, 0.0), 4);
        assert!(world.bodies[a].pos.y < 2.0);
        assert_eq!(world.bodies[b].pos.y, 0.0);

        world.bodies[a].apply_impulse_at_offset(Vec3::new(1.0, 0.0, 0.0), Vec3::new(0.0, 0.5, 0.0));
        assert!(world.bodies[a].ang_vel.len() > 0.0);

        let mut rest_world = RigidBodyWorld::new();
        let s = rest_world.add_body(RigidBody3D::new_dynamic(Vec3::ZERO, 1.0, ColliderShape::Capsule { radius: 0.3, half_height: 0.5 }));
        for _ in 0..40 {
            rest_world.step(0.02, Vec3::ZERO, 1);
        }
        assert!(rest_world.bodies[s].asleep);
    }
}
