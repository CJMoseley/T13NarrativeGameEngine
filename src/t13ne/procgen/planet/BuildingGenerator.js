import Logger from '../../core/Logger.js';
import ProcGen from '../ProcGen.js';
import { realizeArchitecturalAffordances } from '../culture/CulturalArtifactRealizer.js';

// Signature architectural archetypes for all 32 T13 Eras and 22 T13 Genres
export const ERA_BUILDING_CATALOG = Object.freeze({
    'paleolithic': ['mammoth_rib_shelter', 'hearth_longhouse'],
    'pleistocene': ['mammoth_rib_shelter', 'turf_pit_dwelling'],
    'ice-age': ['turf_pit_dwelling', 'stone_cairn_lodge'],
    'mesolithic': ['timber_stilt_lodge', 'hearth_longhouse'],
    'neolithic': ['hearth_longhouse', 'mudbrick_courtyard_house'],
    'stone-age': ['hearth_longhouse', 'megalith_sanctuary'],
    'pre-history': ['hearth_longhouse', 'earthen_roundhouse_hall'],
    'bronze-age': ['mudbrick_courtyard_house', 'megaron_palace_hall'],
    'iron-age': ['timber_hillfort_hall', 'watermill_workshop'],
    'ancient': ['courtyard_villa', 'peristyle_temple', 'agri_granary_complex'],
    'egyptian': ['pylon_courtyard_temple', 'mudbrick_courtyard_house', 'agri_granary_complex'],
    'sumerians': ['stepped_ziggurat_hall', 'mudbrick_courtyard_house'],
    'minoan': ['lightwell_palace_complex', 'courtyard_villa'],
    'greek': ['peristyle_temple', 'covered_market_arcade', 'courtyard_villa'],
    'roman': ['courtyard_villa', 'classical_townhall', 'covered_market_arcade', 'cruciform_sanctuary'],
    'medieval': ['timber_guildhall', 'manor', 'cruciform_sanctuary', 'watermill_workshop', 'cottage'],
    'renaissance': ['covered_market_arcade', 'courtyard_academy', 'classical_townhall', 'townhouse'],
    'baroque': ['courtyard_academy', 'classical_townhall', 'cruciform_sanctuary', 'manor'],
    'enlightenment': ['classical_townhall', 'courtyard_academy', 'terraced_bay_townhouse', 'watermill_workshop'],
    'romantic': ['terraced_bay_townhouse', 'gothic_mansard_manor', 'classical_townhall', 'clerestory_foundry'],
    'industrial-revolution': ['sawtooth_factory', 'clerestory_foundry', 'terraced_bay_townhouse', 'transit_concourse'],
    'victorian': ['sawtooth_factory', 'terraced_bay_townhouse', 'gothic_mansard_manor', 'covered_market_arcade', 'transit_concourse'],
    'edwardian': ['terraced_bay_townhouse', 'classical_townhall', 'sawtooth_factory', 'clinic_pavilion'],
    'ww1': ['sawtooth_factory', 'clerestory_foundry', 'logistics_distribution_hub', 'clinic_pavilion'],
    'interbellum': ['stepped_deco_civic_hall', 'sawtooth_factory', 'chemical_refinery', 'apartment_block'],
    'ww2': ['sawtooth_factory', 'chemical_refinery', 'logistics_distribution_hub', 'hangar'],
    'cold-war': ['brutalist_civic_ministry', 'chemical_refinery', 'apartment_block', 'logistics_distribution_hub'],
    'modern': ['stepped_office_plaza', 'logistics_distribution_hub', 'sawtooth_factory', 'clinic_pavilion', 'transit_concourse', 'townhouse'],
    '20-mins': ['stepped_office_plaza', 'automated_cleanroom_fab', 'transit_concourse', 'clinic_pavilion'],
    'singularity': ['automated_cleanroom_fab', 'arcology_terrace_module', 'fusion_substation'],
    'human-space': ['modular_hab_cluster', 'automated_cleanroom_fab', 'spaceport_terminal', 'fusion_substation', 'agri_biodome_annex'],
    'post-human': ['arcology_terrace_module', 'crystalline_resonator_spire', 'automated_cleanroom_fab']
});

export const GENRE_BUILDING_CATALOG = Object.freeze({
    'low-fantasy': ['timber_guildhall', 'watermill_workshop', 'manor', 'cottage'],
    'swords-sorcery': ['stepped_ziggurat_hall', 'pylon_courtyard_temple', 'courtyard_villa'],
    'high-fantasy': ['arcane_spire_manor', 'cruciform_sanctuary', 'courtyard_academy', 'timber_guildhall'],
    'dark-fantasy': ['gothic_mansard_manor', 'cruciform_sanctuary', 'clerestory_foundry'],
    'urban-fantasy': ['terraced_bay_townhouse', 'gothic_mansard_manor', 'stepped_office_plaza', 'covered_market_arcade'],
    'paranormal': ['gothic_mansard_manor', 'clinic_pavilion', 'terraced_bay_townhouse'],
    'gothic-horror': ['gothic_mansard_manor', 'cruciform_sanctuary', 'watermill_workshop'],
    'cosmic-horror': ['gothic_mansard_manor', 'observatory', 'brutalist_civic_ministry'],
    'weird': ['arcane_spire_manor', 'chemical_refinery', 'stepped_deco_civic_hall'],
    'science-fantasy': ['arcane_spire_manor', 'modular_hab_cluster', 'crystalline_resonator_spire'],
    'steam-punk': ['clerestory_foundry', 'sawtooth_factory', 'covered_market_arcade', 'transit_concourse'],
    'diesel-punk': ['stepped_deco_civic_hall', 'clerestory_foundry', 'chemical_refinery', 'hangar'],
    'atom-punk': ['transit_concourse', 'automated_cleanroom_fab', 'fusion_substation'],
    'cyberpunk': ['neon_megablock_annex', 'automated_cleanroom_fab', 'chemical_refinery', 'logistics_distribution_hub'],
    'post-cyberpunk': ['stepped_office_plaza', 'automated_cleanroom_fab', 'transit_concourse'],
    'neon-noir': ['neon_megablock_annex', 'stepped_deco_civic_hall', 'sawtooth_factory'],
    'biopunk': ['agri_biodome_annex', 'chemical_refinery', 'clinic_pavilion'],
    'sci-fi': ['modular_hab_cluster', 'automated_cleanroom_fab', 'spaceport_terminal', 'logistics_distribution_hub'],
    'space-opera': ['spaceport_terminal', 'courtyard_academy', 'modular_hab_cluster', 'arcology_terrace_module'],
    'new-space-opera': ['arcology_terrace_module', 'spaceport_terminal', 'automated_cleanroom_fab'],
    'space-western': ['frontier_boardwalk_hall', 'agri_granary_complex', 'modular_hab_cluster', 'watermill_workshop'],
    'apocalypse': ['frontier_boardwalk_hall', 'chemical_refinery', 'logistics_distribution_hub', 'salvage_compound']
});

export class BuildingGenerator {
    constructor(planetData, procGen) {
        const funcName = 'BuildingGenerator.constructor';
        Logger.start(funcName);
        this.planetData = planetData;
        this.procGen = procGen || ProcGen;
        Logger.end(funcName);
    }

    _getSeededRandom(seedParts) {
        // This is a low-level utility, so logging start/end might be too verbose.
        // We'll skip detailed logging here to avoid clutter.
        const prng = this.procGen.createPRNG(seedParts.join(','));
        return prng.nextDouble();
    }

    generateBuildings(count, densityMap, terrainGenerator, placedFootprints = []) {
        const funcName = 'BuildingGenerator.generateBuildings';
        Logger.start(funcName, { count });
        const buildings = [];
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const settlementPoints = (terrainGenerator.pointsOfInterest || []).filter(point =>
            ['settlement', 'research_station', 'ruins'].includes(point.type)
        );
        const fallbackCenters = settlementPoints.length ? settlementPoints : [{ x: 0, z: 0, type: 'settlement' }];
        const maxAttempts = Math.max(count * 12, 160);
        for (let i = 0; i < maxAttempts && buildings.length < count; i++) {
            const center = fallbackCenters[i % fallbackCenters.length];
            const angle = this._getSeededRandom([...seeds, i, 0.8]) * Math.PI * 2;
            const distance = Math.pow(this._getSeededRandom([...seeds, i, 0.9]), 1.7) * (18 + (i % 4) * 18);
            const x = center.x + Math.cos(angle) * distance;
            const z = center.z + Math.sin(angle) * distance;
            if (terrainGenerator.getTerrainHeight(x, z) <= terrainGenerator.waterLevel + 0.8) continue;
            const density = densityMap.getDensity(x, z);
            const slope = terrainGenerator.getSlope
                ? terrainGenerator.getSlope(x, z)
                : Math.abs(terrainGenerator.getTerrainHeight(x + 2, z) - terrainGenerator.getTerrainHeight(x - 2, z)) / 4;
            if (density > -0.65 && slope <= 0.38) {
                const building = this.generateBuilding(x, z, terrainGenerator, center.type, i);
                const radius = Math.hypot(building.size.x, building.size.z) * 0.5;
                if (terrainGenerator.isInLakeOrSea?.(x, z, 1.0)) continue;
                if (terrainGenerator.isNearRiver?.(x, z, radius + 2.0)) continue;
                if (terrainGenerator.isNearRoad?.(x, z, radius + 3.5)) continue;
                if (placedFootprints.some(b => Math.hypot(x - b.x, z - b.z) < radius + b.radius + 2.5)) continue;
                placedFootprints.push({ x, z, radius });
                buildings.push(building);
            }
        }
        Logger.end(funcName, `Generated ${buildings.length} buildings.`);
        return buildings;
    }
    generateBuilding(x, z, terrainGenerator, district = 'settlement', index = 0, options = {}) {
        const funcName = 'BuildingGenerator.generateBuilding';
        Logger.start(funcName, { x, z });

        const y = terrainGenerator.getTerrainHeight(x, z);
        const position = { x, y, z };
        const seeds = (this.planetData && this.planetData.seeds) ? this.planetData.seeds : [0.1, 0.2, 0.3, 0.4];
        const roll = this._getSeededRandom([...seeds, x, y, z, 0.4]);
        const eras = this.planetData?.eras || this.planetData?.culture?.eras || [];
        const genres = this.planetData?.genres || this.planetData?.culture?.genres || [];
        const eraTypes = eras.flatMap(e => ERA_BUILDING_CATALOG[String(e).toLowerCase()] || []);
        const genreTypes = genres.flatMap(g => GENRE_BUILDING_CATALOG[String(g).toLowerCase()] || []);

        const defaultSettlementPool = [
            // Residential & Mixed-Use
            'cottage', 'terraced_bay_townhouse', 'townhouse', 'manor', 'courtyard_villa', 'timber_guildhall', 'frontier_boardwalk_hall',
            // Civic & Commercial
            'classical_townhall', 'covered_market_arcade', 'courtyard_academy', 'cruciform_sanctuary', 'clinic_pavilion', 'transit_concourse', 'stepped_office_plaza', 'shop',
            // Diverse Industrial & Agricultural (not just 17th-c brick mills!)
            'sawtooth_factory', 'chemical_refinery', 'clerestory_foundry', 'logistics_distribution_hub', 'automated_cleanroom_fab', 'agri_granary_complex', 'watermill_workshop', 'warehouse',
            // Era/Genre crossovers
            ...eraTypes,
            ...genreTypes
        ];

        const types = district === 'ruins'
            ? ['ruined_tower', 'arch', 'buried_dome']
            : district === 'research_station'
                ? ['observatory', 'automated_cleanroom_fab', 'modular_hab_cluster', 'agri_biodome_annex', 'laboratory', 'communications']
                : defaultSettlementPool;
        const type = types[Math.floor(roll * types.length) % types.length];

        const isIndustrial = ['factory', 'foundry', 'sawtooth_factory', 'chemical_refinery', 'clerestory_foundry', 'logistics_distribution_hub', 'automated_cleanroom_fab', 'warehouse', 'hangar', 'power_station', 'fusion_substation', 'salvage_compound'].includes(type);
        const isCivic = ['townhall', 'classical_townhall', 'covered_market_arcade', 'courtyard_academy', 'cruciform_sanctuary', 'clinic_pavilion', 'transit_concourse', 'stepped_office_plaza', 'stepped_deco_civic_hall', 'brutalist_civic_ministry', 'spaceport_terminal', 'peristyle_temple', 'pylon_courtyard_temple', 'stepped_ziggurat_hall'].includes(type);
        const isFuturistic = ['modular_hab_cluster', 'automated_cleanroom_fab', 'spaceport_terminal', 'fusion_substation', 'arcology_terrace_module', 'crystalline_resonator_spire', 'neon_megablock_annex', 'agri_biodome_annex'].includes(type);

        const style = isIndustrial
            ? 'industrial'
            : isFuturistic
                ? 'brutalist'
                : isCivic
                    ? 'civic'
                    : ['vernacular', 'civic', 'industrial', 'organic', 'nomadic'][Math.floor(this._getSeededRandom([...seeds, index, 0.5]) * 5)];

        const seed = this.procGen.deriveSeed(this.planetData?.seed ?? seeds.join(','), 'building', index, type);
        const prng = this.procGen.createPRNG(seed);
        const rng = () => prng.nextDouble();

        let size;
        if (['cottage', 'habitat', 'mammoth_rib_shelter', 'turf_pit_dwelling', 'stone_cairn_lodge', 'timber_stilt_lodge'].includes(type)) {
            size = { x: 6.8 + rng() * 3.2, y: 3.2 + rng() * 2.8, z: 5.8 + rng() * 2.6 };
        } else if (['townhouse', 'terraced_bay_townhouse', 'frontier_boardwalk_hall', 'mudbrick_courtyard_house', 'hearth_longhouse'].includes(type)) {
            size = { x: 8.2 + rng() * 3.8, y: 6.4 + rng() * 3.4, z: 8.5 + rng() * 4.5 };
        } else if (['apartment_block', 'office_block', 'stepped_office_plaza', 'neon_megablock_annex', 'brutalist_civic_ministry', 'arcology_terrace_module'].includes(type)) {
            size = { x: 14.0 + rng() * 6.5, y: 9.6 + rng() * 6.4, z: 10.5 + rng() * 4.5 };
        } else if (['shop', 'clinic', 'clinic_pavilion', 'garage', 'modular_hab_cluster', 'agri_biodome_annex'].includes(type)) {
            size = { x: 9.5 + rng() * 5.0, y: 3.4 + rng() * 3.2, z: 8.2 + rng() * 3.8 };
        } else if (isCivic || ['manor', 'market_hall', 'courtyard_villa', 'timber_guildhall', 'gothic_mansard_manor', 'arcane_spire_manor', 'lightwell_palace_complex', 'megaron_palace_hall'].includes(type)) {
            size = { x: 12.5 + rng() * 6.5, y: 6.8 + rng() * 3.6, z: 9.5 + rng() * 4.5 };
        } else if (['sawtooth_factory', 'logistics_distribution_hub', 'automated_cleanroom_fab'].includes(type)) {
            size = { x: 17.0 + rng() * 9.0, y: 5.8 + rng() * 2.4, z: 12.5 + rng() * 5.5 };
        } else if (['chemical_refinery', 'clerestory_foundry', 'factory', 'foundry', 'fusion_substation'].includes(type)) {
            size = { x: 15.0 + rng() * 8.0, y: 7.2 + rng() * 3.4, z: 11.5 + rng() * 5.0 };
        } else if (['warehouse', 'hangar', 'agri_granary_complex', 'salvage_compound'].includes(type)) {
            size = { x: 15.0 + rng() * 9.0, y: 5.8 + rng() * 3.0, z: 10.0 + rng() * 5.0 };
        } else if (['mill', 'watermill_workshop'].includes(type)) {
            size = { x: 9.0 + rng() * 3.5, y: 7.2 + rng() * 3.4, z: 7.5 + rng() * 2.8 };
        } else if (type === 'silo') {
            const d = 6.5 + rng() * 2.5;
            size = { x: d, y: 11.0 + rng() * 5.0, z: d };
        } else {
            size = {
                x: this._getSeededRandom([...seeds, x, 0.1]) * 5 + 7.0,
                y: this._getSeededRandom([...seeds, y, 0.2]) * 5.5 + 3.4,
                z: this._getSeededRandom([...seeds, z, 0.3]) * 5 + 7.0,
            };
        }

        const storyCount = ['tower', 'ruined_tower', 'observatory', 'communications', 'crystalline_resonator_spire'].includes(type)
            ? 2 + Math.floor(rng() * 3)
            : ['apartment_block', 'office_block', 'stepped_office_plaza', 'neon_megablock_annex', 'brutalist_civic_ministry', 'arcology_terrace_module'].includes(type)
                ? 3 + Math.floor(rng() * 2)
                : ['sawtooth_factory', 'logistics_distribution_hub', 'warehouse', 'hangar', 'cottage', 'hearth_longhouse'].includes(type)
                    ? 1
                    : Math.max(1, Math.min(3, Math.round(size.y / 3.3)));
        const storyHeight = ['sawtooth_factory', 'clerestory_foundry', 'logistics_distribution_hub', 'warehouse', 'hangar', 'classical_townhall', 'cruciform_sanctuary', 'transit_concourse', 'spaceport_terminal'].includes(type)
            ? 4.6 + rng() * 1.4
            : 3.1 + rng() * 0.35;
        size.y = storyCount * storyHeight;
        const stories = [];
        let currentY = 0;
        const isSteppedMass = ['stepped_office_plaza', 'stepped_deco_civic_hall', 'stepped_ziggurat_hall', 'arcology_terrace_module', 'neon_megablock_annex'].includes(type);
        for (let s = 0; s < storyCount; s++) {
            const scale = isSteppedMass ? Math.max(0.52, 1 - s * 0.18) : Math.max(0.88, 1 - s * 0.02);
            stories.push({
                level: s,
                width: size.x * scale,
                depth: size.z * scale,
                height: storyHeight,
                y: currentY,
                offsetX: isSteppedMass && s > 0 ? (size.x * (1 - scale) * 0.25) : 0,
                offsetZ: 0,
                setback: 1 - scale
            });
            currentY += storyHeight;
        }

        // Compound non-rectangular floorplan silhouettes: EVERY non-ruin building gets at least one wing/extension + an entrance porch/portico/steps!
        const isPureRoundOrRuin = ['dome', 'buried_dome', 'arch', 'ruined_tower', 'silo'].includes(type);
        let planShape = 'L_plan';
        if (isPureRoundOrRuin) {
            planShape = 'cylindrical';
        } else if (['cruciform_sanctuary', 'arcane_spire_manor'].includes(type)) {
            planShape = 'cruciform';
        } else if (['courtyard_villa', 'courtyard_academy', 'mudbrick_courtyard_house', 'lightwell_palace_complex', 'clinic_pavilion'].includes(type)) {
            planShape = 'U_courtyard';
        } else if (['terraced_bay_townhouse', 'gothic_mansard_manor'].includes(type)) {
            planShape = 'bay_fronted';
        } else if (['classical_townhall', 'peristyle_temple', 'covered_market_arcade', 'transit_concourse', 'spaceport_terminal'].includes(type)) {
            planShape = 'T_plan';
        } else {
            const planChoices = ['L_plan', 'T_plan', 'U_courtyard', 'stepped_wing', 'bay_fronted'];
            planShape = planChoices[Math.floor(rng() * planChoices.length)];
        }

        const wings = [];
        const addWing = (id, side, wingW, wingH, wingD, alignShift = 0) => {
            const offsetX = side === 'left'
                ? -(size.x * 0.5 + wingW * 0.5 - 0.15)
                : side === 'right'
                    ? (size.x * 0.5 + wingW * 0.5 - 0.15)
                    : alignShift;
            const offsetZ = side === 'front'
                ? (size.z * 0.5 + wingD * 0.5 - 0.15)
                : side === 'back'
                    ? -(size.z * 0.5 + wingD * 0.5 - 0.15)
                    : alignShift;
            wings.push({ id, side, width: wingW, height: wingH, depth: wingD, offsetX, offsetZ });
        };

        if (!isPureRoundOrRuin) {
            if (planShape === 'U_courtyard') {
                const wW = size.x * 0.30;
                const wD = size.z * (0.48 + rng() * 0.18);
                const wH = Math.min(size.y, storyHeight * Math.max(1, storyCount - (storyCount > 2 ? 1 : 0)));
                addWing('wing-left', 'front', wW, wH, wD, -(size.x * 0.5 - wW * 0.5));
                addWing('wing-right', 'front', wW, wH, wD, (size.x * 0.5 - wW * 0.5));
            } else if (planShape === 'cruciform') {
                const trW = size.x * 0.36;
                const trD = size.z * 0.42;
                const trH = size.y * 0.82;
                addWing('transept-left', 'left', trW, trH, trD, 0);
                addWing('transept-right', 'right', trW, trH, trD, 0);
                addWing('apse-back', 'back', size.x * 0.48, size.y * 0.68, size.z * 0.34, 0);
            } else if (planShape === 'T_plan') {
                const side = rng() < 0.5 ? 'left' : 'right';
                addWing('wing-side', side, size.x * 0.38, size.y * 0.75, size.z * 0.48, 0);
                addWing('wing-rear', 'back', size.x * 0.46, size.y * 0.72, size.z * 0.42, 0);
            } else if (planShape === 'bay_fronted') {
                // Projecting front bay window extension + rear scullery/kitchen wing
                addWing('front-bay', 'front', Math.min(3.2, size.x * 0.32), size.y * 0.88, 1.45, size.x * 0.24);
                addWing('rear-extension', 'back', size.x * 0.48, Math.min(size.y, storyHeight), size.z * 0.40, -size.x * 0.16);
            } else {
                // L_plan / stepped_wing: flush corner cross-wing + optional lean-to loading bay/annex
                const side = rng() < 0.5 ? 'left' : 'right';
                const wD = size.z * (0.46 + rng() * 0.20);
                const flushShift = (size.z * 0.5 - wD * 0.5) * (rng() < 0.5 ? 1 : -1);
                addWing('cross-wing', side, size.x * (0.38 + rng() * 0.22), size.y * (0.65 + rng() * 0.35), wD, flushShift);
                if (isIndustrial || rng() < 0.45) {
                    addWing('loading-annex', 'back', size.x * 0.45, Math.min(size.y * 0.6, 4.2), size.z * 0.35, 0);
                }
            }
        }

        // Entrance porch / portico / steps / canopy / airlock on the front (+Z) facade
        let entrance = null;
        if (!['arch', 'ruined_tower', 'silo'].includes(type)) {
            let eKind = 'gabled_porch';
            if (['classical_townhall', 'peristyle_temple', 'courtyard_academy', 'courtyard_villa', 'stepped_deco_civic_hall'].includes(type)) {
                eKind = 'columned_portico';
            } else if (['frontier_boardwalk_hall', 'gothic_mansard_manor', 'timber_stilt_lodge'].includes(type)) {
                eKind = 'veranda_boardwalk';
            } else if (isFuturistic) {
                eKind = 'airlock_vestibule';
            } else if (isIndustrial || ['stepped_office_plaza', 'transit_concourse', 'clinic_pavilion', 'shop', 'logistics_distribution_hub'].includes(type)) {
                eKind = 'cantilevered_canopy';
            } else if (rng() < 0.35) {
                eKind = 'arched_stoop';
            }
            const eWidth = eKind === 'veranda_boardwalk'
                ? size.x * 0.88
                : eKind === 'columned_portico'
                    ? Math.min(size.x * 0.62, 7.2)
                    : Math.min(size.x * 0.42, 3.6);
            const eDepth = eKind === 'columned_portico' ? 2.6 : eKind === 'veranda_boardwalk' ? 2.2 : 1.7;
            entrance = {
                kind: eKind,
                width: Number(eWidth.toFixed(2)),
                depth: Number(eDepth.toFixed(2)),
                height: Number(Math.min(storyHeight * 0.92, 3.3).toFixed(2)),
                steps: isCivic ? 4 : 3
            };
        }

        const worldClass = terrainGenerator?.biome?.worldClass || 'earth';
        const roofStyles = worldClass === 'earth'
            ? ['gabled', 'hipped', 'flat_parapet']
            : ['gabled', 'hipped', 'dome', 'spire', 'flat_parapet', 'pagoda', 'mushroom_cap', 'crystal_crest'];
        let roofStyle = roofStyles[Math.floor(rng() * roofStyles.length)];
        if (['dome', 'buried_dome', 'observatory', 'silo', 'agri_biodome_annex', 'earthen_roundhouse_hall'].includes(type)) {
            roofStyle = 'dome';
        } else if (type === 'sawtooth_factory') {
            roofStyle = 'sawtooth';
        } else if (['clerestory_foundry', 'covered_market_arcade', 'transit_concourse', 'spaceport_terminal'].includes(type)) {
            roofStyle = 'clerestory';
        } else if (['tower', 'shrine', 'arcane_spire_manor', 'crystalline_resonator_spire'].includes(type)) {
            roofStyle = (worldClass === 'earth' || rng() < 0.5) ? 'spire' : 'pagoda';
        } else if (['chemical_refinery', 'logistics_distribution_hub', 'automated_cleanroom_fab', 'factory', 'foundry', 'warehouse', 'power_station', 'fusion_substation', 'hangar', 'apartment_block', 'office_block', 'stepped_office_plaza', 'stepped_deco_civic_hall', 'brutalist_civic_ministry', 'neon_megablock_annex', 'modular_hab_cluster', 'arcology_terrace_module', 'pylon_courtyard_temple', 'stepped_ziggurat_hall', 'mudbrick_courtyard_house', 'garage'].includes(type)) {
            roofStyle = 'flat_parapet';
        } else if (['classical_townhall', 'courtyard_academy', 'cruciform_sanctuary', 'peristyle_temple', 'timber_guildhall', 'manor', 'cottage', 'terraced_bay_townhouse', 'watermill_workshop', 'agri_granary_complex'].includes(type)) {
            roofStyle = rng() < 0.65 ? 'gabled' : 'hipped';
        }
        const roof = {
            style: roofStyle,
            pitch: 0.30 + rng() * 0.42,
            overhang: 0.30 + rng() * 0.35
        };

        const floorplan = {
            planShape,
            scaleMetersPerUnit: 1.0,
            doorway: { width: 1.0, height: 2.1 },
            rooms: this.generateFloorplan(size.x, size.z, storyCount, style, type, rng, wings, entrance)
        };
        const flattenGround = !['mountain_castle', 'castle', 'ruined_tower'].includes(type);

        const building = {
            id: `building-${Math.round(x * 10)}-${Math.round(z * 10)}-${index}`,
            position,
            size,
            type,
            style,
            planShape,
            district,
            rotation: this._getSeededRandom([...seeds, x, z, 0.6]) * Math.PI * 2,
            attachments: this.generateAttachments(type, seeds, index),
            entrance,
            seed,
            floorplan,
            stories,
            wings,
            roof,
            flattenGround
        };

        const culturalState = options?.culturalState ?? this.planetData?.culturalState ?? this.planetData?.culture;
        if (options?.culturalAffordances || culturalState) {
            building.affordances = realizeArchitecturalAffordances(
                culturalState || {},
                building,
                options
            );
        }

        Logger.end(funcName, building);
        return building;
    }

    generateFloorplan(width, depth, stories = 1, style = 'vernacular', type = 'habitat', rng = Math.random, wings = [], entrance = null) {
        const roomNames = ['foyer', 'hallway', 'living_room', 'kitchen', 'bedroom', 'office', 'shop_floor', 'stairwell', 'loading_bay', 'workshop', 'control_room', 'storage', 'assembly_hall', 'gallery'];
        const rooms = [];
        let roomCounter = 0;

        const split = (x, z, w, d, depthLevel, section = 'main') => {
            const minSize = 2.6;
            const canSplitX = w >= minSize * 2;
            const canSplitZ = d >= minSize * 2;
            if (depthLevel <= 0 || (!canSplitX && !canSplitZ)) {
                let name = roomNames[Math.floor(rng() * roomNames.length)];
                if (roomCounter === 0) name = 'foyer';
                else if (stories > 1 && roomCounter === 1) name = 'stairwell';
                else if (['shrine', 'cruciform_sanctuary', 'peristyle_temple'].includes(type) && roomCounter === 1) name = 'sanctuary';
                else if (['classical_townhall', 'covered_market_arcade', 'timber_guildhall'].includes(type) && roomCounter === 1) name = 'assembly_hall';
                else if (['sawtooth_factory', 'clerestory_foundry', 'chemical_refinery', 'automated_cleanroom_fab', 'factory', 'laboratory'].includes(type)) name = rng() < 0.55 ? 'workshop' : 'control_room';
                rooms.push({
                    id: `room-${roomCounter++}`,
                    name,
                    section,
                    x: Number(x.toFixed(2)),
                    z: Number(z.toFixed(2)),
                    w: Number(w.toFixed(2)),
                    d: Number(d.toFixed(2))
                });
                return;
            }

            const splitHorizontal = canSplitZ && (!canSplitX || (d > w ? rng() < 0.75 : rng() < 0.25));
            const ratio = 0.35 + rng() * 0.3;
            if (splitHorizontal) {
                const d1 = d * ratio;
                const d2 = d - d1;
                split(x, z, w, d1, depthLevel - 1, section);
                split(x, z + d1, w, d2, depthLevel - 1, section);
            } else {
                const w1 = w * ratio;
                const w2 = w - w1;
                split(x, z, w1, d, depthLevel - 1, section);
                split(x + w1, z, w2, d, depthLevel - 1, section);
            }
        };

        // Main volume rooms
        split(-width * 0.5, -depth * 0.5, width, depth, Math.min(4, 1 + Math.floor(Math.max(width, depth) / 5)), 'main');

        // Subdivide every non-rectangular wing extension into functional rooms so the floorplan matches the L/T/U/cruciform silhouette!
        for (const wing of wings || []) {
            const wx = (wing.offsetX || 0) - wing.width * 0.5;
            const wz = (wing.offsetZ || 0) - wing.depth * 0.5;
            const wingDepthLvl = Math.max(0, Math.min(2, Math.floor(Math.max(wing.width, wing.depth) / 5.5)));
            split(wx, wz, wing.width, wing.depth, wingDepthLvl, wing.id || 'wing');
        }

        // Include the projecting entrance porch / portico / airlock vestibule in the VTT floorplan
        if (entrance && entrance.width && entrance.depth) {
            rooms.push({
                id: `room-${roomCounter++}`,
                name: entrance.kind === 'airlock_vestibule' ? 'airlock' : 'entrance_porch',
                section: 'entrance',
                x: Number((-entrance.width * 0.5).toFixed(2)),
                z: Number((depth * 0.5).toFixed(2)),
                w: Number(entrance.width.toFixed(2)),
                d: Number(entrance.depth.toFixed(2))
            });
        }
        return rooms;
    }

    generateAttachments(type, seeds, index) {
        const attachments = [];
        if (['tower', 'communications', 'spaceport_terminal', 'modular_hab_cluster', 'neon_megablock_annex', 'transit_concourse'].includes(type)) {
            attachments.push({ type: 'antenna', height: 4.5 + this._getSeededRandom([...seeds, index, 1.1]) * 6.5 });
        }
        // Only true heavy thermal foundries/powerplants get tall flues — NOT every factory!
        if (['clerestory_foundry', 'foundry', 'power_station'].includes(type)) {
            attachments.push({ type: 'exhausts', count: 1, height: 11 + this._getSeededRandom([...seeds, index, 1.2]) * 5 });
        }
        if (['chemical_refinery', 'fusion_substation'].includes(type)) {
            attachments.push({ type: 'process_tanks', count: 2 });
        }
        if (['agri_granary_complex'].includes(type)) {
            attachments.push({ type: 'grain_silos', count: 2 });
        }
        if (['classical_townhall', 'courtyard_academy', 'covered_market_arcade', 'cruciform_sanctuary', 'stepped_deco_civic_hall'].includes(type)) {
            attachments.push({ type: 'cupola' });
        }
        if (['cottage', 'townhouse', 'terraced_bay_townhouse', 'manor', 'gothic_mansard_manor', 'timber_guildhall', 'watermill_workshop', 'habitat'].includes(type)) {
            attachments.push({
                type: 'chimney',
                side: this._getSeededRandom([...seeds, index, 1.4]) < 0.5 ? 'left' : 'right',
                pots: this._getSeededRandom([...seeds, index, 1.5]) < 0.5 ? 1 : 2
            });
        }
        if (['warehouse', 'hangar', 'laboratory', 'sawtooth_factory', 'logistics_distribution_hub', 'automated_cleanroom_fab', 'stepped_office_plaza'].includes(type)) {
            attachments.push({ type: 'roof_equipment', count: 2 });
        }
        return attachments;
    }
}
