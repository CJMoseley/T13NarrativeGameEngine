/**
 * @module Games/WormholeRacers/ShipDesignerController
 * @description Stage 8.2 In-Game Ship Designer & Engineering Workbench controller.
 * Manages corporate component catalogs (distinct musical Modes & Wealth Sway pricing via
 * T13SwayPurse), installing/removing canonical T13 Descendant components, Engineer wiring
 * conduit subharmonic tuning, interior room inspection, and capability validation.
 */
import { ComponentDefs } from '../../procgen/ships/components/ComponentDefs.js';
import {
    T13_CREW_ROLES,
    computeWiringSubharmonicRatio,
    createShipComponentDescendant,
    createBasicWormholeRacer
} from '../../procgen/ships/T13ShipBlueprint.js';
import T13SwayPurse from '../../modules/mechanics/T13SwayPurse.js';
import {
    buildComponentBrochureMesh,
    createComponentBrochure,
    createScrapyardComponent
} from '../../procgen/ships/ComponentBrochureGenerator.js';

export const CORPORATE_COMPONENT_CATALOG = Object.freeze([
    {
        id: 'corp_aetherion_ionian_drive',
        name: 'Aetherion Precision Vortex Drive',
        corporation: 'Aetherion Dynamics',
        preferredMode: 'Ionian',
        usage: 'vortex-drive',
        incarna: 'Zeal',
        techLevel: 5,
        mass: 0.48,
        power: 4.0,
        frequencyHz: 440,
        amplitude: 0.85,
        harmonicOrder: 1,
        materialsBits: ComponentDefs.MATERIALS.PLASMA_WAVEGUIDE | ComponentDefs.MATERIALS.DARK_MATTER,
        tasksBits: ComponentDefs.TASKS.WORMHOLE | ComponentDefs.TASKS.DARK_ENERGY | ComponentDefs.TASKS.FREQUENCY_CHANGING
    },
    {
        id: 'corp_obsidian_phrygian_drive',
        name: 'Obsidian Rift Shear Vortex Drive',
        corporation: 'Obsidian Syndicate',
        preferredMode: 'Phrygian',
        usage: 'vortex-drive',
        incarna: 'Zeal',
        techLevel: 6,
        mass: 0.55,
        power: 5.5,
        frequencyHz: 550,
        amplitude: 1.05,
        harmonicOrder: 2,
        materialsBits: ComponentDefs.MATERIALS.DARK_MATTER | ComponentDefs.MATERIALS.HYPERDENSE,
        tasksBits: ComponentDefs.TASKS.WORMHOLE | ComponentDefs.TASKS.DARK_ENERGY | ComponentDefs.TASKS.FREQUENCY_CHANGING | ComponentDefs.TASKS.ACCELERATOR
    },
    {
        id: 'corp_veridian_slide_shield',
        name: 'Veridian Phase-Glide Shield Sphere',
        corporation: 'Veridian Guild',
        preferredMode: 'Lydian',
        usage: 'shield',
        incarna: 'Rook',
        techLevel: 4,
        mass: 0.32,
        power: 2.5,
        frequencyHz: 586.67,
        amplitude: 0.5,
        harmonicOrder: 2,
        elasticity: 0.42,
        shieldFriction: 0.14,
        materialsBits: ComponentDefs.MATERIALS.PLASMA_WAVEGUIDE | ComponentDefs.MATERIALS.NANO_ALLOYS,
        tasksBits: ComponentDefs.TASKS.SHIELD | ComponentDefs.TASKS.SHIELD_SLIDE | ComponentDefs.TASKS.SHIELD_RELEASE | ComponentDefs.TASKS.TRACTION_CONTROL | ComponentDefs.TASKS.DEFENCE
    },
    {
        id: 'corp_helios_antimatter_core',
        name: 'Helios Micro-Annihilator Reactor',
        corporation: 'Helios Industrial',
        preferredMode: 'Mixolydian',
        usage: 'power-plant',
        incarna: 'Virtue',
        techLevel: 6,
        mass: 0.4,
        power: 7.5,
        frequencyHz: 330,
        amplitude: 0.35,
        harmonicOrder: 2,
        materialsBits: ComponentDefs.MATERIALS.CATALYST | ComponentDefs.MATERIALS.ELECTRICAL_CONDUCTOR | ComponentDefs.MATERIALS.RADIOACTIVE,
        tasksBits: ComponentDefs.TASKS.GENERATION | ComponentDefs.TASKS.ELECTRICAL | ComponentDefs.TASKS.PLASMA
    },
    {
        id: 'corp_braided_superconduit',
        name: 'Lyra Cryo-Braided Wiring Loom',
        corporation: 'Lyra Harmonics',
        preferredMode: 'Dorian',
        usage: 'wiring',
        incarna: 'Craft',
        techLevel: 4,
        mass: 0.1,
        power: 0.8,
        frequencyHz: 495,
        amplitude: 0.2,
        harmonicOrder: 4,
        wiringLengthMeters: 6,
        wiringBends: 0,
        materialsBits: ComponentDefs.MATERIALS.SEMI_CONDUCTOR | ComponentDefs.MATERIALS.ELECTRICAL_CONDUCTOR,
        tasksBits: ComponentDefs.TASKS.FREQUENCY_CHANGING | ComponentDefs.TASKS.ELECTRICAL
    },
    {
        id: 'corp_valkyrie_disruptor',
        name: 'Valkyrie Dual Pulse Disruptor',
        corporation: 'Valkyrie Defense',
        preferredMode: 'Aeolian',
        usage: 'weapon',
        incarna: 'Trial',
        techLevel: 5,
        mass: 0.28,
        power: 2.0,
        frequencyHz: 620,
        amplitude: 0.35,
        harmonicOrder: 3,
        materialsBits: ComponentDefs.MATERIALS.METAL | ComponentDefs.MATERIALS.PLASMA_WAVEGUIDE,
        tasksBits: ComponentDefs.TASKS.WEAPON | ComponentDefs.TASKS.DISRUPTER | ComponentDefs.TASKS.LASER | ComponentDefs.TASKS.TARGETING
    }
]);

export class ShipDesignerController {
    /**
     * @param {object} [shipBlueprint]
     * @param {T13SwayPurse} [walletPurse] Optional Wealth Sway purse for transaction validation.
     */
    constructor(shipBlueprint = null, walletPurse = null) {
        this.ship = shipBlueprint || createBasicWormholeRacer();
        this.walletPurse = walletPurse || new T13SwayPurse({ Wealth: 120 });
        this.transactionLog = [];
    }

    getCorporateCatalog(filter = {}) {
        const list = CORPORATE_COMPONENT_CATALOG.map(spec => createShipComponentDescendant({
            ...spec,
            corporation: spec.corporation,
            preferredMode: spec.preferredMode
        }));
        return list.filter(item => {
            if (filter.usage && item.usage !== filter.usage) return false;
            if (filter.preferredMode && item.preferredMode !== filter.preferredMode) return false;
            return true;
        }).map((desc, idx) => ({
            ...desc,
            corporation: CORPORATE_COMPONENT_CATALOG.find(c => c.id === desc.id)?.corporation || 'Independent',
            preferredMode: CORPORATE_COMPONENT_CATALOG.find(c => c.id === desc.id)?.preferredMode || 'Ionian',
            catalogIndex: idx,
            brochure: createComponentBrochure(desc, { seed: `${desc.id}-brochure-${idx}` })
        }));
    }

    getScrapyardCatalog(seed = this.ship?.id || 'scrapyard', count = 6) {
        const corporate = CORPORATE_COMPONENT_CATALOG.map(spec => createShipComponentDescendant(spec));
        return Array.from({ length: count }, (_, index) => {
            const source = corporate[index % corporate.length];
            return createScrapyardComponent(source, { seed: `${seed}-${index}-${source.id}` });
        });
    }

    getBrochureModel(component) {
        return buildComponentBrochureMesh(component);
    }

    /**
     * Installs or upgrades a ship component using Wealth Sway economy rules.
     */
    installComponent(specOrId, { replaceUsage = null, position = null, chargeWallet = true } = {}) {
        const template = typeof specOrId === 'string'
            ? CORPORATE_COMPONENT_CATALOG.find(c => c.id === specOrId)
            : specOrId;
        if (!template) {
            return { ok: false, error: 'UNKNOWN_COMPONENT' };
        }

        const newComp = createShipComponentDescendant({
            ...template,
            instanceID: `${template.usage || 'comp'}_${template.id || 'custom'}_${this.ship.components.length + 1}`,
            position: position || template.position || { x: 0, y: 0, z: 0 }
        });

        let salvageCredit = 0;
        let replaced = null;
        if (replaceUsage) {
            const idx = this.ship.components.findIndex(c => c.usage === replaceUsage);
            if (idx >= 0) {
                replaced = this.ship.components[idx];
                salvageCredit = Math.floor((replaced.wealthSway || 0) * 0.5);
            }
        }

        const netCost = Math.max(0, newComp.wealthSway - salvageCredit);
        const currentWealth = this.walletPurse.get('Wealth');
        if (chargeWallet && currentWealth < netCost) {
            return {
                ok: false,
                error: 'INSUFFICIENT_WEALTH_SWAY',
                requiredWealth: netCost,
                availableWealth: currentWealth
            };
        }

        if (replaced) {
            const rIdx = this.ship.components.indexOf(replaced);
            if (rIdx >= 0) this.ship.components.splice(rIdx, 1);
        }
        this.ship.components.push(newComp);
        this.ship.recalculateStats();

        if (chargeWallet && netCost !== 0) {
            this.walletPurse.add('Wealth', -netCost);
        } else if (chargeWallet && salvageCredit > newComp.wealthSway) {
            this.walletPurse.add('Wealth', salvageCredit - newComp.wealthSway);
        }

        const tx = {
            type: 'install',
            installedId: newComp.instanceID,
            replacedId: replaced?.instanceID || null,
            grossWealthSway: newComp.wealthSway,
            salvageCredit,
            netCost,
            remainingWealth: this.walletPurse.get('Wealth')
        };
        this.transactionLog.push(tx);

        return { ok: true, component: newComp, replaced, transaction: tx };
    }

    removeComponent(instanceID, { refundWallet = true } = {}) {
        const idx = this.ship.components.findIndex(c => c.instanceID === instanceID || c.id === instanceID);
        if (idx < 0) return { ok: false, error: 'COMPONENT_NOT_FOUND' };
        const [removed] = this.ship.components.splice(idx, 1);
        const salvage = Math.floor((removed.wealthSway || 0) * 0.5);
        if (refundWallet && salvage > 0) {
            this.walletPurse.add('Wealth', salvage);
        }
        this.ship.recalculateStats();
        return { ok: true, removed, salvageWealth: salvage, remainingWealth: this.walletPurse.get('Wealth') };
    }

    /**
     * Adjusts electrical/plasma conduit length & bends (Engineer customization), shifting subharmonic resonance.
     */
    routeWiringConduit(instanceID = null, { lengthMeters = 6, bends = 1 } = {}) {
        const target = instanceID
            ? this.ship.components.find(c => c.instanceID === instanceID || c.id === instanceID)
            : this.ship.components.find(c => c.usage === 'wiring' || c.usage === 'vortex-drive');
        if (!target) return { ok: false, error: 'CONDUIT_NOT_FOUND' };

        target.wiring = {
            lengthMeters: Math.max(0.5, Number(lengthMeters) || 6),
            bends: Math.max(0, Math.round(Number(bends) || 0)),
            subharmonicRatio: computeWiringSubharmonicRatio(lengthMeters, bends)
        };
        this.ship.recalculateStats();
        return {
            ok: true,
            componentId: target.instanceID,
            wiring: target.wiring,
            wiringSubharmonicFactor: this.ship.wiringSubharmonicFactor
        };
    }

    /**
     * Explorable internal deck layout mapping components and 5-role crew stations into interior rooms.
     */
    getInteriorLayout() {
        const rooms = [
            {
                id: 'cockpit',
                name: 'Helm & Astrogation Pod',
                roles: [T13_CREW_ROLES.pilot.id, T13_CREW_ROLES.navigator.id],
                usages: ['cockpit', 'sensors']
            },
            {
                id: 'engineering',
                name: 'Vortex Core & Wiring Conduit Bay',
                roles: [T13_CREW_ROLES.engineer.id],
                usages: ['vortex-drive', 'power-plant', 'wiring', 'thrusters']
            },
            {
                id: 'turret_deck',
                name: 'Dorsal Shield & Weapons Deck',
                roles: [T13_CREW_ROLES.gunner.id],
                usages: ['weapon', 'shield']
            },
            {
                id: 'security_cargo_bay',
                name: 'Cargo Hold & Security Airlock',
                roles: [T13_CREW_ROLES.marine_security.id],
                usages: ['fuselage', 'life_support']
            }
        ];

        return rooms.map(room => ({
            ...room,
            occupants: (room.roles || []).map(r => this.ship.crew?.[r]).filter(Boolean),
            components: this.ship.components.filter(c =>
                room.components?.includes(c.instanceID) || room.usages?.includes(c.usage)
            ).map(c => ({
                instanceID: c.instanceID,
                name: c.name,
                usage: c.usage,
                wounds: Array.isArray(c.wounds) ? c.wounds : [],
                stressState: c.stressState || null
            }))
        }));
    }

    /**
     * Evaluates ship readiness (required T13 bitmask tasks, net power margin, Wealth value, crew count).
     */
    getDesignSummary() {
        this.ship.recalculateStats();
        const mask = this.ship.capabilityMask || 0n;
        const missingCapabilities = [];
        if ((mask & ComponentDefs.TASKS.WORMHOLE) === 0n) missingCapabilities.push('WORMHOLE');
        if ((mask & ComponentDefs.TASKS.SHIELD) === 0n) missingCapabilities.push('SHIELD');
        if ((mask & ComponentDefs.TASKS.GENERATION) === 0n) missingCapabilities.push('GENERATION');
        if ((mask & ComponentDefs.TASKS.THRUSTERS) === 0n) missingCapabilities.push('THRUSTERS');

        let powerGenerated = 0;
        let powerConsumed = 0;
        for (const c of this.ship.components) {
            if ((BigInt(c.tasksBits || 0) & ComponentDefs.TASKS.GENERATION) > 0n || c.usage === 'power-plant') {
                powerGenerated += Number(c.power) || 0;
            } else {
                powerConsumed += (Number(c.power) || 0) * 0.5;
            }
        }

        return {
            shipName: this.ship.name,
            raceReady: missingCapabilities.length === 0 && powerGenerated >= powerConsumed,
            missingCapabilities,
            mass: this.ship.mass,
            totalWealthSway: this.ship.totalWealthSway,
            walletRemainingWealth: this.walletPurse.get('Wealth'),
            vortexPower: this.ship.vortexPower,
            wiringSubharmonicFactor: this.ship.wiringSubharmonicFactor,
            powerGenerated: Number(powerGenerated.toFixed(2)),
            powerConsumed: Number(powerConsumed.toFixed(2)),
            crewRolesCount: Object.keys(this.ship.crew || {}).length
        };
    }
}
