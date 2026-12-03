import * as THREE from 'three';
import ProcGen from '../ProcGen.js';
import { createMaterialSkin } from '../skin/MaterialSkins.js';
import { buildLOD } from '../lod/LODPolicy.js';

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
    const seed = component?.id || component?.instanceID || 'component';
    const profile = String(component?.usage || 'component').toLowerCase();
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'component-mesh'));
    const baseColor = component?.brochure?.accentColor ?? component?.culture?.palette?.primary ?? 0x5f6c78;
    const damaged = component?.condition === 'scrapyard';
    const corrosion = Number(component?.visual?.corrosion ?? (damaged ? 0.45 : 0));

    const lod = buildLOD((levelSpec) => {
        const group = new THREE.Group();
        group.name = component?.name || 'Ship Component';

        const material = createMaterialSkin({
            materialId: component?.materialId || null,
            skinKind: component?.culture ? null : 'brushed',
            formation: component?.incarna || 'Craft',
            culture: component?.culture || null,
            color: baseColor,
            texSize: levelSpec.texSize,
            seed,
            corrosion
        });

        let bodyGeometry;
        if (['engine', 'thruster', 'thrusters', 'vortex-drive', 'generator', 'power-plant'].includes(profile)) {
            bodyGeometry = new THREE.CylinderGeometry(0.56, 0.72, 1.65, levelSpec.seg(8, 4));
        } else if (['shield', 'weapon', 'turret'].includes(profile)) {
            bodyGeometry = new THREE.IcosahedronGeometry(0.75, 0);
        } else if (['cockpit', 'sensors'].includes(profile)) {
            bodyGeometry = new THREE.SphereGeometry(0.72, levelSpec.seg(10, 5), levelSpec.seg(6, 3));
        } else {
            bodyGeometry = new THREE.BoxGeometry(1.25, 0.74, 1.4, 2, 1, 2);
        }
        bodyGeometry.rotateX(profile.includes('engine') || profile.includes('drive') ? Math.PI / 2 : 0);
        const body = new THREE.Mesh(bodyGeometry, material);
        group.add(body);

        const accent = createMaterialSkin({
            skinKind: damaged ? 'hammered' : 'polished',
            formation: component?.incarna || 'Craft',
            culture: component?.culture || null,
            color: damaged ? 0x8f3f2d : (component?.brochure?.accentColor || 0x55d6d4),
            emissive: damaged ? 0x000000 : 0x173333,
            texSize: Math.max(8, Math.floor(levelSpec.texSize / 2)),
            seed: `${seed}:accent`,
            corrosion
        });

        const detailCount = levelSpec.keep(1)
            ? Math.min(8, component?.visual?.greebleBudget || 4)
            : (levelSpec.keep(2) ? 2 : 0);

        const detailPrng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'detail-layout'));
        for (let i = 0; i < detailCount; i++) {
            if (damaged && i < (component.visual?.missingPanels || 0)) continue;
            const detail = new THREE.Mesh(
                i % 2 ? new THREE.BoxGeometry(0.16, 0.16, 0.36) : new THREE.CylinderGeometry(0.08, 0.1, 0.5, levelSpec.seg(5, 3)),
                accent
            );
            const angle = (i / Math.max(1, detailCount)) * Math.PI * 2;
            const radius = 0.64 + detailPrng.nextDouble() * 0.12;
            detail.position.set(Math.cos(angle) * radius, (detailPrng.nextDouble() - 0.5) * 0.5, Math.sin(angle) * radius);
            detail.rotation.y = angle;
            group.add(detail);
        }
        return group;
    }, { size: 1.5, name: component?.name || 'Ship Component' });

    if (damaged) lod.rotation.z = (prng.nextDouble() - 0.5) * 0.24;
    return lod;
}
