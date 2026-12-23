/**
 * @module Packs/GenrePackRegistry
 * @description Wave 16: Canonical Omniversal Genre Packs, Era Profiles,
 * Scope Tags (matching `src/t13ne/data/tagging/scopes.json`), and the
 * 7-Axis Game Configuration schema (4 Tabletop + 3 Video-Game Axes).
 * Zero static node:* imports; headless-safe.
 */

export const T13_GAME_CONTAINER_TYPES = Object.freeze([
    'Core',
    'World-building',
    'Collaborative',
    'Sandbox',
    'Plotted',
    'Random',
    'Adventure',
    'Campaign'
]);

export const T13_GAMEPLAY_EMPHASES = Object.freeze([
    'Narrative',
    'Character',
    'Realistic'
]);

export const T13_GAME_AXES = Object.freeze({
    // 4 canonical Tabletop Axes from Types-of-Games.json
    narrative: Object.freeze(['none', 'weak', 'strong', 'complete']),
    simulationist: Object.freeze(['pure', 'loose', 'winging_it']),
    tactical: Object.freeze(['battle_minis', 'cinematic', 'arena_of_mind', 'theatre_of_mind']),
    creative: Object.freeze(['fixed', 'restricted', 'world_building', 'reflexive_continuity', 'fluid']),
    // 3 Video-Game Axes added in Author 2.0
    temporalMode: Object.freeze([
        'STRICT_TURN',
        'HYBRID_TIME_SLICED',
        'CONTINUOUS_INITIATIVE_PACED',
        'RHYTHM_QUANTIZED_TURN',
        'FREE_FORM'
    ]),
    presentation: Object.freeze([
        '2D_TOP_DOWN',
        '2D_SIDE_SCROLL',
        '2D_VISUAL_NOVEL',
        'ISOMETRIC_TACTICAL',
        '3D_FIRST_PERSON',
        '3D_THIRD_PERSON',
        'HYBRID_TOPDOWN_FP',
        'VTT_TABLETOP'
    ]),
    controlLoop: Object.freeze([
        'POINT_AND_CLICK',
        'DIRECT_ACTION_6DOF',
        'DIRECT_CHARACTER_CTRL',
        'SQUAD_COMMAND',
        'CARD_AND_MENU'
    ])
});

/**
 * Canonical Scope Tags mirroring `src/t13ne/data/tagging/scopes.json` (`0..=9`).
 */
export const T13_SCOPE_TAGS = Object.freeze({
    dev: Object.freeze({ id: 0, slug: 'dev', name: 'Development', bit: 1 << 0, public: false }),
    omni: Object.freeze({ id: 1, slug: 'omni', name: 'Omniversal', bit: 1 << 1, public: true }),
    limited: Object.freeze({ id: 2, slug: 'limited', name: 'Limited', bit: 1 << 2, public: true }),
    ref: Object.freeze({ id: 3, slug: 'ref', name: 'Referee', bit: 1 << 3, public: false }),
    multi: Object.freeze({ id: 4, slug: 'multi', name: 'Multiversal', bit: 1 << 4, public: true }),
    game: Object.freeze({ id: 5, slug: 'game', name: 'Game', bit: 1 << 5, public: true }),
    verse: Object.freeze({ id: 6, slug: 'verse', name: 'Universal', bit: 1 << 6, public: true }),
    location: Object.freeze({ id: 7, slug: 'location', name: 'Location', bit: 1 << 7, public: true }),
    plot: Object.freeze({ id: 8, slug: 'plot', name: 'Plot Specific', bit: 1 << 8, public: true }),
    private: Object.freeze({ id: 9, slug: 'private', name: 'Private', bit: 1 << 9, public: false })
});

export function buildScopeBitmask(slugs = []) {
    let mask = 0;
    for (const s of slugs) {
        const entry = T13_SCOPE_TAGS[s];
        if (entry) mask |= entry.bit;
    }
    return mask;
}

/**
 * Enforces canonical T13 scope visibility rules across Author, Referee, and Player contexts.
 */
export function isScopeAccessible(item = {}, context = {}) {
    const scope = typeof item === 'string' ? item : (item.scope || 'game');
    const role = String(context.role || 'player').toLowerCase();
    const isAuthority = role === 'referee' || role === 'author';

    if (scope === 'dev') return Boolean(context.includeDev);
    if (scope === 'omni') return true;
    if (scope === 'ref') return isAuthority;
    if (scope === 'multi') return true;
    if (scope === 'limited') return true;
    if (scope === 'game') {
        if (!item.gameId || !context.gameId) return true;
        return item.gameId === context.gameId;
    }
    if (scope === 'verse') {
        if (!item.universeId || !context.universeId) return true;
        return item.universeId === context.universeId;
    }
    if (scope === 'location') {
        if (!item.locationId) return true;
        if (Array.isArray(context.locationChain)) {
            return context.locationChain.includes(item.locationId);
        }
        return item.locationId === context.locationId;
    }
    if (scope === 'plot') {
        if (!item.plotId || !context.plotId) return true;
        return item.plotId === context.plotId;
    }
    if (scope === 'private') {
        if (isAuthority) return true;
        if (!context.actorId) return false;
        if (item.ownerId && item.ownerId === context.actorId) return true;
        if (Array.isArray(item.sharedWith) && item.sharedWith.includes(context.actorId)) return true;
        return false;
    }
    return false;
}

export const GENRE_PACKS = Object.freeze({
    core: Object.freeze({
        slug: 'core',
        label: 'T13 Core',
        defaultScope: 'omni',
        systems: ['T13Rules', 'T13Boons', 'T13Plots', 'T13ECS'],
        defaultRenderGrading: 'earth_daylight',
        defaultTemporalMode: 'STRICT_TURN',
        recommendedTags: ['omni']
    }),
    'science-fiction': Object.freeze({
        slug: 'science-fiction',
        label: 'Science-Fiction',
        defaultScope: 'multi',
        systems: ['ShipFactory', 'GalaxyGenerator', 'WormholeAmbiance', 'Vehicle6DOF'],
        defaultRenderGrading: 'space_deep',
        defaultTemporalMode: 'CONTINUOUS_INITIATIVE_PACED',
        recommendedTags: ['multi', 'starship', 'ftl']
    }),
    sports: Object.freeze({
        slug: 'sports',
        label: 'Sports & Racing',
        defaultScope: 'multi',
        systems: ['LeagueBrackets', 'RaceTiming', 'TelemetryHUD'],
        defaultRenderGrading: 'arcade_90s',
        defaultTemporalMode: 'RHYTHM_QUANTIZED_TURN',
        recommendedTags: ['multi', 'league', 'timed']
    }),
    war: Object.freeze({
        slug: 'war',
        label: 'Warfare & Tactical',
        defaultScope: 'multi',
        systems: ['OverwatchTriggers', 'SquadMorale', 'Ballistics', 'CoverMap'],
        defaultRenderGrading: 'earth_twilight',
        defaultTemporalMode: 'HYBRID_TIME_SLICED',
        recommendedTags: ['multi', 'squad', 'tactical']
    }),
    horror: Object.freeze({
        slug: 'horror',
        label: 'Horror & Supernatural',
        defaultScope: 'multi',
        systems: ['FogOfWar', 'MimicProps', 'NightmareZones', 'SensoryLens'],
        defaultRenderGrading: 'gaslight_horror',
        defaultTemporalMode: 'HYBRID_TIME_SLICED',
        recommendedTags: ['multi', 'nightmare', 'sensory']
    }),
    fantasy: Object.freeze({
        slug: 'fantasy',
        label: 'Fantasy & Occult',
        defaultScope: 'multi',
        systems: ['SigilVM', 'AlchemicalBiorhythm', 'FantasyMagicPalettes'],
        defaultRenderGrading: 'earth_golden_hour',
        defaultTemporalMode: 'FREE_FORM',
        recommendedTags: ['multi', 'magic', 'ritual']
    }),
    'science-fantasy': Object.freeze({
        slug: 'science-fantasy',
        label: 'Science-Fantasy',
        defaultScope: 'multi',
        systems: ['ShipFactory', 'GalaxyGenerator', 'SigilVM', 'FantasyMagicPalettes'],
        defaultRenderGrading: 'earth_golden_hour',
        defaultTemporalMode: 'FREE_FORM',
        recommendedTags: ['multi', 'starship', 'magic']
    }),
    weird: Object.freeze({
        slug: 'weird',
        label: 'Weird Fiction',
        defaultScope: 'multi',
        systems: ['FogOfWar', 'NightmareZones', 'SensoryLens', 'SigilVM'],
        defaultRenderGrading: 'sepia_vintage',
        defaultTemporalMode: 'HYBRID_TIME_SLICED',
        recommendedTags: ['multi', 'anomalous', 'sensory']
    }),
    crime: Object.freeze({
        slug: 'crime',
        label: 'Crime & Noir',
        defaultScope: 'multi',
        systems: ['OverwatchTriggers', 'AcousticEcology', 'EvidenceLedger'],
        defaultRenderGrading: 'sepia_vintage',
        defaultTemporalMode: 'HYBRID_TIME_SLICED',
        recommendedTags: ['multi', 'investigation', 'noir']
    }),
    historical: Object.freeze({
        slug: 'historical',
        label: 'Historical',
        defaultScope: 'multi',
        systems: ['CelestialClock', 'EvidenceLedger'],
        defaultRenderGrading: 'earth_daylight',
        defaultTemporalMode: 'STRICT_TURN',
        recommendedTags: ['multi', 'historical']
    })
});

export const ERA_PROFILES = Object.freeze({
    timeless: Object.freeze({ slug: 'timeless', swayPotencyDefault: 'Intrepid', gridWeight: 0.5, techTier: 3 }),
    ancient: Object.freeze({ slug: 'ancient', swayPotencyDefault: 'Bold', gridWeight: 0.2, techTier: 1 }),
    medieval: Object.freeze({ slug: 'medieval', swayPotencyDefault: 'Intrepid', gridWeight: 0.15, techTier: 2 }),
    victorian: Object.freeze({ slug: 'victorian', swayPotencyDefault: 'Intrepid', gridWeight: 0.85, techTier: 4 }),
    edwardian: Object.freeze({ slug: 'edwardian', swayPotencyDefault: 'Intrepid', gridWeight: 0.9, techTier: 5 }),
    interbellum: Object.freeze({ slug: 'interbellum', swayPotencyDefault: 'Banal', gridWeight: 0.92, techTier: 5 }),
    ww2: Object.freeze({ slug: 'ww2', swayPotencyDefault: 'Banal', gridWeight: 0.95, techTier: 6 }),
    'cold-war': Object.freeze({ slug: 'cold-war', swayPotencyDefault: 'Banal', gridWeight: 0.95, techTier: 7 }),
    modern: Object.freeze({ slug: 'modern', swayPotencyDefault: 'Banal', gridWeight: 1.0, techTier: 8 }),
    future: Object.freeze({ slug: 'future', swayPotencyDefault: 'Bold', gridWeight: 1.0, techTier: 10 })
});

/**
 * Deterministically composes any combination of Genre Packs, Eras, and Scopes
 * into a single omniversal engine boot profile.
 */
export function composeGenrePacks(genreSlugs = ['core'], eraSlugs = ['timeless'], scopeSlugs = ['omni', 'multi']) {
    const resolvedGenres = Array.from(new Set(['core', ...genreSlugs.filter((g) => Boolean(GENRE_PACKS[g]))]));
    const resolvedEras = Array.from(new Set(eraSlugs.filter((e) => Boolean(ERA_PROFILES[e]))));
    if (resolvedEras.length === 0) resolvedEras.push('timeless');

    const systems = new Set();
    const recommendedTags = new Set();
    let defaultRenderGrading = 'earth_daylight';
    let defaultTemporalMode = 'STRICT_TURN';

    for (const slug of resolvedGenres) {
        const pack = GENRE_PACKS[slug];
        pack.systems.forEach((s) => systems.add(s));
        pack.recommendedTags.forEach((t) => recommendedTags.add(t));
        if (slug !== 'core') {
            defaultRenderGrading = pack.defaultRenderGrading;
            defaultTemporalMode = pack.defaultTemporalMode;
        }
    }

    const era = ERA_PROFILES[resolvedEras[0]];
    return {
        genres: resolvedGenres,
        eras: resolvedEras,
        scopes: Array.from(new Set(scopeSlugs.filter((s) => Boolean(T13_SCOPE_TAGS[s])))),
        scopeBitmask: buildScopeBitmask(scopeSlugs),
        systems: Array.from(systems),
        recommendedTags: Array.from(recommendedTags),
        defaultRenderGrading,
        defaultTemporalMode,
        swayPotencyDefault: era.swayPotencyDefault,
        gridWeight: era.gridWeight,
        techTier: era.techTier,
        requiresSpacePack: systems.has('ShipFactory') || systems.has('GalaxyGenerator')
    };
}
