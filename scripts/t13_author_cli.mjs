#!/usr/bin/env node
/**
 * D7 Authoring CLI (`t13_author_cli.mjs`)
 * Scaffolds and validates T13 content packages, hitches, proficiencies, and locations.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateHitchPack } from './validate_hitch_pack.mjs';

export function scaffoldHitch({
    id = 'hitch_custom_1',
    name = 'Custom Hitch',
    facet = 'Awe',
    gnarl = 'Echo',
    trigger = 'OnRoll',
    effect = 'apply_strain:1'
} = {}) {
    return {
        id,
        name,
        facet,
        gnarl,
        trigger,
        knot: {
            id: `knot_${id}`,
            type: 'atomic',
            effect
        }
    };
}

export function scaffoldContentPackage({
    id = 'custom-pack',
    name = 'Custom T13 Content Pack',
    version = '1.0.0',
    includeSampleHitch = true
} = {}) {
    return {
        schema: 't13-content-package',
        id,
        name,
        version,
        proficiencies: [],
        hitches: includeSampleHitch ? [scaffoldHitch()] : [],
        locations: []
    };
}

export function runAuthorCli(argv = []) {
    const [command, ...rest] = argv;
    if (!command || command === 'help' || command === '--help') {
        return {
            exitCode: 0,
            output: 'Commands: init-pack [--id <id>] [--out <file>], validate-hitches <file>'
        };
    }

    if (command === 'init-pack') {
        let id = 'custom-pack';
        let out = null;
        for (let i = 0; i < rest.length; i++) {
            if (rest[i] === '--id' && rest[i + 1]) id = rest[++i];
            else if (rest[i] === '--out' && rest[i + 1]) out = rest[++i];
        }
        const pkg = scaffoldContentPackage({ id });
        const json = JSON.stringify(pkg, null, 2);
        if (out) {
            fs.writeFileSync(path.resolve(process.cwd(), out), json, 'utf8');
        }
        return { exitCode: 0, output: json, data: pkg };
    }

    if (command === 'validate-hitches') {
        const target = rest[0];
        if (!target) {
            return { exitCode: 2, output: 'Error: validate-hitches requires a file path.' };
        }
        const raw = fs.readFileSync(path.resolve(process.cwd(), target), 'utf8');
        const pack = JSON.parse(raw);
        const result = validateHitchPack(pack);
        return {
            exitCode: result.valid ? 0 : 1,
            output: JSON.stringify(result, null, 2),
            data: result
        };
    }

    return { exitCode: 2, output: `Unknown command: ${command}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const res = runAuthorCli(process.argv.slice(2));
    if (res.output) console.log(res.output);
    process.exit(res.exitCode);
}
