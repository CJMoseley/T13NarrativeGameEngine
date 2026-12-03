import * as THREE from 'three';

export const generateInteriors = (components) => {
    const interior = [];
    
    // Identify habitable components to connect
    const habitable = components.filter(c => 
        c.usage && (c.usage.includes('cockpit') || c.usage.includes('bridge') || c.usage.includes('fuselage') || c.usage.includes('hull') || c.usage.includes('quarters'))
    );
    
    if (habitable.length === 0 && components.length > 0) {
        habitable.push(components.find(c => c.usage) || components[0]);
    }
    if (!habitable.length) return interior;

    // Normalize pos/dims on procedural components before sorting
    habitable.forEach((c, idx) => {
        if (!Array.isArray(c.pos)) c.pos = [0, 0, -idx * 2.5];
        if (!c.dims) c.dims = { width: 2.5, height: 2.0, depth: 2.5 };
    });

    // Sort by Z to create a spine-like connection sequence
    habitable.sort((a, b) => (b.pos?.[2] || 0) - (a.pos?.[2] || 0));

    // Create corridors connecting sorted components
    for (let i = 0; i < habitable.length - 1; i++) {
        const c1 = habitable[i];
        const c2 = habitable[i+1];
        
        const p1 = new THREE.Vector3(...c1.pos);
        const p2 = new THREE.Vector3(...c2.pos);
        const dist = p1.distanceTo(p2);
        
        // Only connect if reasonably close but not identical
        if (dist > 0.5 && dist < 50.0) {
            const mid = p1.clone().add(p2).multiplyScalar(0.5);
            const dir = p2.clone().sub(p1).normalize();
            const up = new THREE.Vector3(0, 1, 0);
            
            // Calculate rotation to align cylinder Y with direction
            const q = new THREE.Quaternion().setFromUnitVectors(up, dir);
            const e = new THREE.Euler().setFromQuaternion(q);
            
            interior.push({
                id: `interior_corridor_${i}`,
                usage: 'interior_corridor',
                type: 'cylinder',
                dims: { radiusTop: 0.8, radiusBottom: 0.8, height: dist },
                pos: [mid.x, mid.y, mid.z],
                rot: [e.x, e.y, e.z]
            });
        }

    }

    const roomCatalog = [
        { usage: 'interior_helm', name: 'Helm & Astrogation', roles: ['pilot', 'navigator'], aliases: ['cockpit', 'bridge', 'sensors'], deck: 0 },
        { usage: 'interior_engineering', name: 'Vortex Engineering', roles: ['engineer'], aliases: ['engine', 'generator', 'reactor', 'vortex-drive', 'wiring'], deck: -1 },
        { usage: 'interior_quarters', name: 'Crew Quarters', roles: [], aliases: ['quarters', 'life_support', 'fuselage'], deck: 0 },
        { usage: 'interior_tactical', name: 'Tactical & Gunnery', roles: ['gunner'], aliases: ['weapon', 'turret', 'shield'], deck: 1 },
        { usage: 'interior_security', name: 'Security & Airlock', roles: ['marine_security'], aliases: ['airlock', 'hull', 'cargo'], deck: -1 },
        { usage: 'interior_cargo', name: 'Cargo Hold', roles: [], aliases: ['cargo', 'fuselage'], deck: -1 }
    ];

    for (let index = 0; index < roomCatalog.length; index++) {
        const room = roomCatalog[index];
        const anchor = habitable.find(component =>
            room.aliases.some(alias => String(component.usage || '').includes(alias))
        ) || habitable[index % habitable.length];
        const base = anchor?.pos || [0, 0, 0];
        const direction = index % 2 ? -1 : 1;
        const position = [
            base[0] + direction * (index % 3) * 2.1,
            base[1] + room.deck * 2.3,
            base[2] - index * 0.75
        ];
        interior.push({
            id: room.usage,
            name: room.name,
            usage: room.usage,
            type: 'box',
            dims: { width: 4.2, height: 2.2, depth: 4.8 },
            pos: position,
            rot: [0, 0, 0],
            deck: room.deck,
            roles: [...room.roles],
            connectedTo: interior.filter(space => space.type === 'cylinder' && space.usage === 'interior_corridor').map(space => space.id),
            renderedIndependently: true
        });
    }
    
    // Add an airlock (Exterior Door) to the largest fuselage component
    const mainHull = habitable.find(c => c.usage.includes('fuselage'));
    if (mainHull) {
        let width = (mainHull.dims.width || mainHull.dims.radius || mainHull.dims.radiusTop || 2);
        if (mainHull.type === 'box') width /= 2;
        
        const airlockPos = new THREE.Vector3(...mainHull.pos);
        airlockPos.x += width;
        
        interior.push({
            usage: 'interior_airlock',
            type: 'box',
            dims: { width: 1.5, height: 2.0, depth: 1.5 },
            pos: [airlockPos.x, airlockPos.y, airlockPos.z],
            rot: [0, 0, 0]
        });
    }

    interior.summary = {
        roomCount: interior.filter(space => space.usage && space.usage !== 'interior_corridor' && space.usage !== 'interior_airlock').length,
        deckCount: new Set(interior.map(space => space.deck ?? 0)).size,
        fullyExplorable: true,
        externalHullFitRequired: false
    };

    return interior;
};