import * as THREE from 'three';
import ProcGen from '../ProcGen.js';
import { createProceduralTexture } from '../ProceduralTexture.js';

export function createComponentBrochure(component, { seed = component?.id } = {}) {
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'brochure'));
    const accentHue = prng.nextDouble();
    return {
        id: `${component?.id || 'component'}_brochure`,
        title: component?.name || 'Unidentified Ship Component',
        manufacturer: component?.corporation || component?.manufacturer || 'Independent Orbital Works',
        condition: component?.condition || 'factory',
        backgroundColor: new THREE.Color().setHSL(accentHue, 0.24, 0.16).getHex(),
        accentColor: new THREE.Color().setHSL(accentHue, 0.72, 0.56).getHex(),
        camera: {
            azimuth: 0.55 + prng.nextDouble() * 0.7,
            elevation: 0.28 + prng.nextDouble() * 0.28,
            distance: 3.2 + prng.nextDouble() * 1.2
        },
        specificationLines: [
            `${component?.usage || 'component'} / ${component?.incarna || 'Craft'}`,
            `${Number(component?.frequency_characteristics?.base_frequency_hz || 0).toFixed(2)} Hz · harmonic ${component?.frequency_characteristics?.harmonicOrder || 1}`,
            `${component?.wealthSway || component?.cost || 0} Wealth Sway · ${component?.wealthTier || 'Salvaged'}`
        ],
        photo: {
            subject: 'procedural-three-model',
            resolution: '512x320',
            lighting: 'catalog-softbox',
            modelBuilder: 'buildComponentBrochureMesh',
            transparentBackground: true
        },
        renderKey: `${component?.id || 'component'}:${component?.condition || 'factory'}:${ProcGen.deriveSeed(seed, 'render')}`,
        lowPolyBudget: 96 + Math.floor(prng.nextDouble() * 160)
    };
}

export function createScrapyardComponent(component, {
    seed = component?.id,
    minimumIntegrity = 0.28
} = {}) {
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'scrapyard'));
    const integrity = minimumIntegrity + prng.nextDouble() * (0.76 - minimumIntegrity);
    const missing = integrity < 0.45 ? 'missing-fairing'
        : integrity < 0.65 ? 'scored-casing'
        : 'worn-paint';
    const salvage = structuredClone(component);
    salvage.id = `${component.id || 'component'}_salvage`;
    salvage.instanceID = `${component.instanceID || component.id || 'component'}_salvage_${100 + Math.floor(prng.nextDouble() * 900)}`;
    salvage.condition = 'scrapyard';
    salvage.integrity = integrity;
    salvage.hp = Math.max(1, Math.round((component.maxHp || 100) * integrity));
    salvage.maxHp = component.maxHp || 100;
    salvage.wealthSway = Math.max(1, Math.round((component.wealthSway || 1) * integrity * 0.58));
    salvage.wealthTier = integrity < 0.5 ? 'Banal' : 'Intrepid';
    salvage.frequency_characteristics = {
        ...(component.frequency_characteristics || {}),
        base_frequency_hz: Number(((component.frequency_characteristics?.base_frequency_hz || 440) * (0.96 + integrity * 0.04)).toFixed(2)),
        amplitude: (component.frequency_characteristics?.amplitude || 0.4) * integrity
    };
    salvage.visual = {
        ...(component.visual || {}),
        condition: 'scrapyard',
        damage: missing,
        missingPanels: integrity < 0.7 ? 1 + Math.floor(prng.nextDouble() * 3) : 0,
        corrosion: 1 - integrity
    };
    salvage.hitches = [
        ...(component.hitches || []),
        { id: missing, severity: integrity < 0.5 ? 'major' : 'minor', repairable: true }
    ];
    salvage.brochure = createComponentBrochure(salvage, { seed: salvage.instanceID });
    return salvage;
}

export function buildComponentBrochureMesh(component) {
    const group = new THREE.Group();
    group.name = component?.name || 'Ship Component';
    const seed = component?.id || component?.instanceID || 'component';
    const profile = String(component?.usage || 'component').toLowerCase();
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'component-mesh'));
    const baseColor = component?.brochure?.accentColor ?? 0x5f6c78;
    const damaged = component?.condition === 'scrapyard';
    const material = new THREE.MeshLambertMaterial({
        color: baseColor,
        map: createProceduralTexture(seed, [baseColor, 0x23272d, 0xb8c0c6], { width: 32, height: 16, scale: 0.21 }),
        flatShading: true
    });

    let bodyGeometry;
    if (['engine', 'thruster', 'thrusters', 'vortex-drive', 'generator', 'power-plant'].includes(profile)) {
        bodyGeometry = new THREE.CylinderGeometry(0.56, 0.72, 1.65, 8);
    } else if (['shield', 'weapon', 'turret'].includes(profile)) {
        bodyGeometry = new THREE.IcosahedronGeometry(0.75, 0);
    } else if (['cockpit', 'sensors'].includes(profile)) {
        bodyGeometry = new THREE.SphereGeometry(0.72, 10, 6);
    } else {
        bodyGeometry = new THREE.BoxGeometry(1.25, 0.74, 1.4, 2, 1, 2);
    }
    bodyGeometry.rotateX(profile.includes('engine') || profile.includes('drive') ? Math.PI / 2 : 0);
    const body = new THREE.Mesh(bodyGeometry, material);
    group.add(body);

    const accent = new THREE.MeshLambertMaterial({
        color: damaged ? 0x8f3f2d : component?.brochure?.accentColor || 0x55d6d4,
        emissive: damaged ? 0x000000 : 0x173333,
        emissiveIntensity: damaged ? 0 : 0.65
    });
    const detailCount = Math.min(8, component?.visual?.greebleBudget || 4);
    for (let i = 0; i < detailCount; i++) {
        if (damaged && i < (component.visual?.missingPanels || 0)) continue;
        const detail = new THREE.Mesh(
            i % 2 ? new THREE.BoxGeometry(0.16, 0.16, 0.36) : new THREE.CylinderGeometry(0.08, 0.1, 0.5, 5),
            accent
        );
        const angle = (i / detailCount) * Math.PI * 2;
        detail.position.set(Math.cos(angle) * (0.64 + prng.nextDouble() * 0.12), (prng.nextDouble() - 0.5) * 0.5, Math.sin(angle) * (0.64 + prng.nextDouble() * 0.12));
        detail.rotation.y = angle;
        group.add(detail);
    }
    if (damaged) group.rotation.z = (prng.nextDouble() - 0.5) * 0.24;
    return group;
}
