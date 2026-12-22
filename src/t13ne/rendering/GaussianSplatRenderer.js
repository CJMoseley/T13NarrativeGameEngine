import * as THREE from 'three';

/**
 * @module Rendering/GaussianSplatRenderer
 * @description Gaussian Splatting & Painterly Brushstroke renderer supporting JS splat arrays
 * and C-ABI 64B/32B SplatAttributeStruct ArrayBuffer views, with GLSL + WGSL shaders,
 * back-to-front camera sorting, and 0-150m / 150m+ Nanite-style cluster LOD transitions.
 */

export const SPLAT_RENDER_MODES = Object.freeze({
    PAINTERLY_BRUSHSTROKE: 'PAINTERLY_BRUSHSTROKE',
    VOLUMETRIC_GAUSSIAN_NANITE: 'VOLUMETRIC_GAUSSIAN_NANITE'
});

export const SPLAT_STRUCT_64B_BYTES = 64;
export const SPLAT_STRUCT_32B_BYTES = 32;

export const PAINTERLY_SPLAT_GLSL = Object.freeze({
    vertexShader: /* glsl */ `
        attribute float aOpacity;
        attribute float aBrushAngle;
        attribute vec3 aSh1;

        varying vec2 vUv;
        varying vec3 vColor;
        varying float vOpacity;
        varying float vBrushAngle;
        varying vec3 vViewNormal;

        void main() {
            vUv = uv;
            #ifdef USE_INSTANCING_COLOR
                vColor = instanceColor;
            #else
                vColor = vec3(1.0);
            #endif
            vOpacity = aOpacity;
            vBrushAngle = aBrushAngle;

            mat4 mvMat = modelViewMatrix;
            #ifdef USE_INSTANCING
                mvMat = modelViewMatrix * instanceMatrix;
            #endif
            vViewNormal = normalize(mat3(mvMat) * normal);
            vec4 mvPosition = mvMat * vec4(position, 1.0);
            gl_Position = projectionMatrix * mvPosition;
        }
    `,
    fragmentShader: /* glsl */ `
        uniform float uWatercolorBleed;
        uniform float uImpastoStrength;
        uniform float uInkRimStrength;

        varying vec2 vUv;
        varying vec3 vColor;
        varying float vOpacity;
        varying float vBrushAngle;
        varying vec3 vViewNormal;

        void main() {
            vec2 centered = vUv * 2.0 - 1.0;
            float c = cos(vBrushAngle);
            float s = sin(vBrushAngle);
            vec2 rotated = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
            // Anisotropic brushstroke disc
            vec2 aniso = vec2(rotated.x * 0.75, rotated.y * 1.45);
            float dist = length(aniso);
            if (dist > 1.0) discard;

            // Watercolor pigment bleed towards edges
            float edge = smoothstep(0.45, 1.0, dist);
            vec3 pigment = mix(vColor, vColor * (1.0 - 0.25 * uWatercolorBleed), edge);

            // Impasto highlight near center
            float impasto = exp(-dist * dist * 4.5) * uImpastoStrength;
            pigment += vec3(impasto * 0.35);

            // Calligraphy ink rim
            float rim = smoothstep(0.72, 0.98, dist) * uInkRimStrength;
            pigment = mix(pigment, vec3(0.05, 0.05, 0.07), rim);

            float alpha = vOpacity * (1.0 - smoothstep(0.78, 1.0, dist));
            gl_FragColor = vec4(pigment, alpha);
        }
    `
});

export const VOLUMETRIC_SPLAT_GLSL = Object.freeze({
    vertexShader: /* glsl */ `
        attribute float aOpacity;
        attribute vec3 aSh1;

        varying vec2 vUv;
        varying vec3 vColor;
        varying float vOpacity;
        varying vec3 vSh1;
        varying vec3 vViewDir;

        void main() {
            vUv = uv;
            #ifdef USE_INSTANCING_COLOR
                vColor = instanceColor;
            #else
                vColor = vec3(1.0);
            #endif
            vOpacity = aOpacity;
            vSh1 = aSh1;

            mat4 mvMat = modelViewMatrix;
            #ifdef USE_INSTANCING
                mvMat = modelViewMatrix * instanceMatrix;
            #endif
            vec4 mvPosition = mvMat * vec4(position, 1.0);
            vViewDir = normalize(-mvPosition.xyz);
            gl_Position = projectionMatrix * mvPosition;
        }
    `,
    fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vOpacity;
        varying vec3 vSh1;
        varying vec3 vViewDir;

        void main() {
            vec2 centered = vUv * 2.0 - 1.0;
            float r2 = dot(centered, centered);
            if (r2 > 1.0) discard;

            // Gaussian falloff + SH-0/1 directional evaluation
            float gaussian = exp(-2.5 * r2);
            vec3 shEval = max(vec3(0.0), vColor + vSh1 * dot(vViewDir, vec3(0.0, 1.0, 0.0)) * 0.35);
            gl_FragColor = vec4(shEval, vOpacity * gaussian);
        }
    `
});

export const PAINTERLY_SPLAT_WGSL = /* wgsl */ `
struct SplatUniforms {
    mvp : mat4x4<f32>,
    watercolorBleed : f32,
    impastoStrength : f32,
    inkRimStrength : f32,
    _pad : f32,
};

@group(0) @binding(0) var<uniform> u : SplatUniforms;

struct VertexIn {
    @location(0) position : vec3<f32>,
    @location(1) uv : vec2<f32>,
    @location(2) color : vec3<f32>,
    @location(3) opacity : f32,
    @location(4) brushAngle : f32,
};

struct VertexOut {
    @builtin(position) clipPos : vec4<f32>,
    @location(0) uv : vec2<f32>,
    @location(1) color : vec3<f32>,
    @location(2) opacity : f32,
    @location(3) brushAngle : f32,
};

@vertex
fn vs_main(in : VertexIn) -> VertexOut {
    var out : VertexOut;
    out.clipPos = u.mvp * vec4<f32>(in.position, 1.0);
    out.uv = in.uv;
    out.color = in.color;
    out.opacity = in.opacity;
    out.brushAngle = in.brushAngle;
    return out;
}

@fragment
fn fs_main(in : VertexOut) -> @location(0) vec4<f32> {
    let centered = in.uv * 2.0 - vec2<f32>(1.0, 1.0);
    let c = cos(in.brushAngle);
    let s = sin(in.brushAngle);
    let rotated = vec2<f32>(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
    let aniso = vec2<f32>(rotated.x * 0.75, rotated.y * 1.45);
    let dist = length(aniso);
    if (dist > 1.0) {
        discard;
    }
    let edge = smoothstep(0.45, 1.0, dist);
    var pigment = mix(in.color, in.color * (1.0 - 0.25 * u.watercolorBleed), edge);
    let impasto = exp(-dist * dist * 4.5) * u.impastoStrength;
    pigment = pigment + vec3<f32>(impasto * 0.35);
    let rim = smoothstep(0.72, 0.98, dist) * u.inkRimStrength;
    pigment = mix(pigment, vec3<f32>(0.05, 0.05, 0.07), rim);
    let alpha = in.opacity * (1.0 - smoothstep(0.78, 1.0, dist));
    return vec4<f32>(pigment, alpha);
}
`;

export const VOLUMETRIC_SPLAT_WGSL = /* wgsl */ `
struct VolumetricUniforms {
    mvp : mat4x4<f32>,
    cameraPos : vec3<f32>,
    _pad : f32,
};

@group(0) @binding(0) var<uniform> u : VolumetricUniforms;

struct VertexIn {
    @location(0) position : vec3<f32>,
    @location(1) uv : vec2<f32>,
    @location(2) sh0 : vec3<f32>,
    @location(3) sh1 : vec3<f32>,
    @location(4) opacity : f32,
};

struct VertexOut {
    @builtin(position) clipPos : vec4<f32>,
    @location(0) uv : vec2<f32>,
    @location(1) sh0 : vec3<f32>,
    @location(2) sh1 : vec3<f32>,
    @location(3) opacity : f32,
    @location(4) viewDir : vec3<f32>,
};

@vertex
fn vs_main(in : VertexIn) -> VertexOut {
    var out : VertexOut;
    out.clipPos = u.mvp * vec4<f32>(in.position, 1.0);
    out.uv = in.uv;
    out.sh0 = in.sh0;
    out.sh1 = in.sh1;
    out.opacity = in.opacity;
    out.viewDir = normalize(u.cameraPos - in.position);
    return out;
}

@fragment
fn fs_main(in : VertexOut) -> @location(0) vec4<f32> {
    let centered = in.uv * 2.0 - vec2<f32>(1.0, 1.0);
    let r2 = dot(centered, centered);
    if (r2 > 1.0) {
        discard;
    }
    let gaussian = exp(-2.5 * r2);
    let shEval = max(vec3<f32>(0.0), in.sh0 + in.sh1 * dot(in.viewDir, vec3<f32>(0.0, 1.0, 0.0)) * 0.35);
    return vec4<f32>(shEval, in.opacity * gaussian);
}
`;

/**
 * Parses a C-ABI 64B or 32B SplatAttributeStruct ArrayBuffer into typed arrays.
 * @param {ArrayBuffer|ArrayBufferView} bufferOrView
 * @param {number} [strideBytes=64]
 */
export function parseSplatBuffer(bufferOrView, strideBytes = SPLAT_STRUCT_64B_BYTES) {
    const buffer = ArrayBuffer.isView(bufferOrView) ? bufferOrView.buffer : bufferOrView;
    const byteOffset = ArrayBuffer.isView(bufferOrView) ? bufferOrView.byteOffset : 0;
    const byteLength = ArrayBuffer.isView(bufferOrView) ? bufferOrView.byteLength : buffer.byteLength;
    const stride = strideBytes === SPLAT_STRUCT_32B_BYTES ? SPLAT_STRUCT_32B_BYTES : SPLAT_STRUCT_64B_BYTES;
    const count = Math.floor(byteLength / stride);
    const floatsPerSplat = stride / 4;
    const f32 = new Float32Array(buffer, byteOffset, count * floatsPerSplat);

    const positions = new Float32Array(count * 3);
    const scales = new Float32Array(count * 3);
    const rotations = new Float32Array(count * 4);
    const colors = new Float32Array(count * 3);
    const opacities = new Float32Array(count);
    const sh1 = new Float32Array(count * 3);
    const brushAngles = new Float32Array(count);

    for (let i = 0; i < count; i++) {
        const base = i * floatsPerSplat;
        positions[i * 3] = f32[base];
        positions[i * 3 + 1] = f32[base + 1];
        positions[i * 3 + 2] = f32[base + 2];
        opacities[i] = f32[base + 3];

        if (stride === SPLAT_STRUCT_64B_BYTES) {
            scales[i * 3] = f32[base + 4] || 1.0;
            scales[i * 3 + 1] = f32[base + 5] || 1.0;
            scales[i * 3 + 2] = f32[base + 6] || 1.0;
            brushAngles[i] = f32[base + 7] || 0.0;
            rotations[i * 4] = f32[base + 8] || 0.0;
            rotations[i * 4 + 1] = f32[base + 9] || 0.0;
            rotations[i * 4 + 2] = f32[base + 10] || 0.0;
            rotations[i * 4 + 3] = f32[base + 11] ?? 1.0;
            colors[i * 3] = f32[base + 12];
            colors[i * 3 + 1] = f32[base + 13];
            colors[i * 3 + 2] = f32[base + 14];
            const sh1Scalar = f32[base + 15] || 0.0;
            sh1[i * 3] = sh1Scalar;
            sh1[i * 3 + 1] = sh1Scalar;
            sh1[i * 3 + 2] = sh1Scalar;
        } else {
            colors[i * 3] = f32[base + 4];
            colors[i * 3 + 1] = f32[base + 5];
            colors[i * 3 + 2] = f32[base + 6];
            const s = f32[base + 7] || 1.0;
            scales[i * 3] = s;
            scales[i * 3 + 1] = s;
            scales[i * 3 + 2] = s;
            rotations[i * 4 + 3] = 1.0;
        }
    }

    return { count, positions, scales, rotations, colors, opacities, sh1, brushAngles };
}

function _normalizeSplatArray(splats) {
    const count = splats.length;
    const positions = new Float32Array(count * 3);
    const scales = new Float32Array(count * 3);
    const rotations = new Float32Array(count * 4);
    const colors = new Float32Array(count * 3);
    const opacities = new Float32Array(count);
    const sh1 = new Float32Array(count * 3);
    const brushAngles = new Float32Array(count);

    for (let i = 0; i < count; i++) {
        const s = splats[i] || {};
        const pos = s.position || [0, 0, 0];
        positions[i * 3] = pos[0] ?? 0;
        positions[i * 3 + 1] = pos[1] ?? 0;
        positions[i * 3 + 2] = pos[2] ?? 0;

        const sc = Array.isArray(s.scale) ? s.scale : [s.scale ?? 1, s.scale ?? 1, s.scale ?? 1];
        scales[i * 3] = sc[0] ?? 1;
        scales[i * 3 + 1] = sc[1] ?? 1;
        scales[i * 3 + 2] = sc[2] ?? 1;

        const rot = s.rotation || [0, 0, 0, 1];
        rotations[i * 4] = rot[0] ?? 0;
        rotations[i * 4 + 1] = rot[1] ?? 0;
        rotations[i * 4 + 2] = rot[2] ?? 0;
        rotations[i * 4 + 3] = rot[3] ?? 1;

        const col = s.sh0 || s.color || [1, 1, 1];
        colors[i * 3] = col[0] ?? 1;
        colors[i * 3 + 1] = col[1] ?? 1;
        colors[i * 3 + 2] = col[2] ?? 1;

        opacities[i] = s.opacity ?? 1.0;
        brushAngles[i] = s.brushAngle ?? 0.0;

        if (Array.isArray(s.sh1)) {
            sh1[i * 3] = s.sh1[0] ?? 0;
            sh1[i * 3 + 1] = s.sh1[1] ?? 0;
            sh1[i * 3 + 2] = s.sh1[2] ?? 0;
        } else {
            const v = Number(s.sh1 ?? 0);
            sh1[i * 3] = v;
            sh1[i * 3 + 1] = v;
            sh1[i * 3 + 2] = v;
        }
    }

    return { count, positions, scales, rotations, colors, opacities, sh1, brushAngles };
}

export class GaussianSplatRenderer {
    constructor(options = {}) {
        this.mode = SPLAT_RENDER_MODES[options.mode] || SPLAT_RENDER_MODES.PAINTERLY_BRUSHSTROKE;
        this.lodThresholdMeters = Number.isFinite(options.lodThresholdMeters) ? options.lodThresholdMeters : 150;
        this.watercolorBleed = Number.isFinite(options.watercolorBleed) ? options.watercolorBleed : 0.45;
        this.impastoStrength = Number.isFinite(options.impastoStrength) ? options.impastoStrength : 0.35;
        this.inkRimStrength = Number.isFinite(options.inkRimStrength) ? options.inkRimStrength : 0.55;

        this.group = new THREE.Group();
        this.group.name = 'gaussian-splat-cluster';
        this.instancedMesh = null;
        this.points = null;
        this._splatData = null;
        this._activeLOD = 'SPLATS';
    }

    loadSplats(splatsOrBuffer, options = {}) {
        const mode = SPLAT_RENDER_MODES[options.mode] || this.mode;
        this.mode = mode;

        const data = (splatsOrBuffer instanceof ArrayBuffer || ArrayBuffer.isView(splatsOrBuffer))
            ? parseSplatBuffer(splatsOrBuffer, options.strideBytes || SPLAT_STRUCT_64B_BYTES)
            : _normalizeSplatArray(Array.isArray(splatsOrBuffer) ? splatsOrBuffer : []);

        this._splatData = data;
        this.dispose();

        const count = data.count;
        const baseGeo = new THREE.PlaneGeometry(1, 1);
        baseGeo.setAttribute('aOpacity', new THREE.InstancedBufferAttribute(data.opacities.slice(), 1));
        baseGeo.setAttribute('aBrushAngle', new THREE.InstancedBufferAttribute(data.brushAngles.slice(), 1));
        baseGeo.setAttribute('aSh1', new THREE.InstancedBufferAttribute(data.sh1.slice(), 3));

        const glsl = mode === SPLAT_RENDER_MODES.VOLUMETRIC_GAUSSIAN_NANITE
            ? VOLUMETRIC_SPLAT_GLSL
            : PAINTERLY_SPLAT_GLSL;

        const splatMat = new THREE.ShaderMaterial({
            vertexShader: glsl.vertexShader,
            fragmentShader: glsl.fragmentShader,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            uniforms: {
                uWatercolorBleed: { value: this.watercolorBleed },
                uImpastoStrength: { value: this.impastoStrength },
                uInkRimStrength: { value: this.inkRimStrength }
            }
        });
        splatMat.userData = {
            wgslSource: mode === SPLAT_RENDER_MODES.VOLUMETRIC_GAUSSIAN_NANITE
                ? VOLUMETRIC_SPLAT_WGSL
                : PAINTERLY_SPLAT_WGSL,
            renderMode: mode
        };

        this.instancedMesh = new THREE.InstancedMesh(baseGeo, splatMat, Math.max(1, count));
        this.instancedMesh.name = 'gaussian-splats-near';

        const dummy = new THREE.Object3D();
        const color = new THREE.Color();
        for (let i = 0; i < count; i++) {
            dummy.position.set(data.positions[i * 3], data.positions[i * 3 + 1], data.positions[i * 3 + 2]);
            dummy.quaternion.set(data.rotations[i * 4], data.rotations[i * 4 + 1], data.rotations[i * 4 + 2], data.rotations[i * 4 + 3]);
            dummy.scale.set(data.scales[i * 3], data.scales[i * 3 + 1], data.scales[i * 3 + 2]);
            dummy.updateMatrix();
            this.instancedMesh.setMatrixAt(i, dummy.matrix);
            color.setRGB(data.colors[i * 3], data.colors[i * 3 + 1], data.colors[i * 3 + 2]);
            this.instancedMesh.setColorAt(i, color);
        }
        this.instancedMesh.count = count;
        this.instancedMesh.instanceMatrix.needsUpdate = true;
        if (this.instancedMesh.instanceColor) {
            this.instancedMesh.instanceColor.needsUpdate = true;
        }

        // Far LOD (150m+): THREE.Points
        const pointsGeo = new THREE.BufferGeometry();
        pointsGeo.setAttribute('position', new THREE.BufferAttribute(data.positions.slice(), 3));
        pointsGeo.setAttribute('color', new THREE.BufferAttribute(data.colors.slice(), 3));
        const pointsMat = new THREE.PointsMaterial({
            size: 1.5,
            vertexColors: true,
            transparent: true,
            opacity: 0.9
        });
        this.points = new THREE.Points(pointsGeo, pointsMat);
        this.points.name = 'gaussian-splats-far-points';
        this.points.visible = false;

        this.group.add(this.instancedMesh);
        this.group.add(this.points);

        return {
            group: this.group,
            instancedMesh: this.instancedMesh,
            points: this.points,
            count,
            mode: this.mode
        };
    }

    sortSplatsForCamera(camera) {
        if (!this._splatData || !this.instancedMesh || !camera) return [];
        const data = this._splatData;
        const count = data.count;
        const camPos = camera.position || new THREE.Vector3();

        const order = new Array(count);
        for (let i = 0; i < count; i++) {
            const dx = data.positions[i * 3] - camPos.x;
            const dy = data.positions[i * 3 + 1] - camPos.y;
            const dz = data.positions[i * 3 + 2] - camPos.z;
            order[i] = { index: i, distSq: dx * dx + dy * dy + dz * dz };
        }
        // Back-to-front (largest distance first)
        order.sort((a, b) => b.distSq - a.distSq);

        const dummy = new THREE.Object3D();
        const color = new THREE.Color();
        const opacityAttr = this.instancedMesh.geometry.getAttribute('aOpacity');
        const angleAttr = this.instancedMesh.geometry.getAttribute('aBrushAngle');
        const sh1Attr = this.instancedMesh.geometry.getAttribute('aSh1');

        for (let slot = 0; slot < count; slot++) {
            const i = order[slot].index;
            dummy.position.set(data.positions[i * 3], data.positions[i * 3 + 1], data.positions[i * 3 + 2]);
            dummy.quaternion.set(data.rotations[i * 4], data.rotations[i * 4 + 1], data.rotations[i * 4 + 2], data.rotations[i * 4 + 3]);
            dummy.scale.set(data.scales[i * 3], data.scales[i * 3 + 1], data.scales[i * 3 + 2]);
            dummy.updateMatrix();
            this.instancedMesh.setMatrixAt(slot, dummy.matrix);
            color.setRGB(data.colors[i * 3], data.colors[i * 3 + 1], data.colors[i * 3 + 2]);
            this.instancedMesh.setColorAt(slot, color);
            if (opacityAttr) opacityAttr.array[slot] = data.opacities[i];
            if (angleAttr) angleAttr.array[slot] = data.brushAngles[i];
            if (sh1Attr) {
                sh1Attr.array[slot * 3] = data.sh1[i * 3];
                sh1Attr.array[slot * 3 + 1] = data.sh1[i * 3 + 1];
                sh1Attr.array[slot * 3 + 2] = data.sh1[i * 3 + 2];
            }
        }
        this.instancedMesh.instanceMatrix.needsUpdate = true;
        if (this.instancedMesh.instanceColor) this.instancedMesh.instanceColor.needsUpdate = true;
        if (opacityAttr) opacityAttr.needsUpdate = true;
        if (angleAttr) angleAttr.needsUpdate = true;
        if (sh1Attr) sh1Attr.needsUpdate = true;

        return order.map(o => o.index);
    }

    updateClusterLOD(camera) {
        if (!camera || !this.instancedMesh || !this.points) {
            return { distance: 0, activeLOD: this._activeLOD };
        }
        const camPos = camera.position || new THREE.Vector3();
        const groupPos = this.group.position;
        const distance = camPos.distanceTo(groupPos);
        const useSplats = distance < this.lodThresholdMeters;
        this.instancedMesh.visible = useSplats;
        this.points.visible = !useSplats;
        this._activeLOD = useSplats ? 'SPLATS' : 'POINTS';
        return { distance, activeLOD: this._activeLOD };
    }

    dispose() {
        if (this.instancedMesh) {
            this.group.remove(this.instancedMesh);
            this.instancedMesh.geometry?.dispose?.();
            this.instancedMesh.material?.dispose?.();
            this.instancedMesh = null;
        }
        if (this.points) {
            this.group.remove(this.points);
            this.points.geometry?.dispose?.();
            this.points.material?.dispose?.();
            this.points = null;
        }
    }
}
