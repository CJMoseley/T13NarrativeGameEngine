/**
 * Zero-dependency ZIP archive packager for standalone distribution of `dist-games/wormhole-racers/`.
 * Builds a standard Deflate PKZIP file (`dist-games/wormhole-racers.zip`) runnable on any static host or PWA.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

async function collectFiles(dir, baseDir = dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const out = [];
    for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
            out.push(...await collectFiles(full, baseDir));
        } else if (ent.isFile()) {
            const rel = path.relative(baseDir, full).replace(/\\/g, '/');
            out.push({ full, rel });
        }
    }
    return out;
}

export async function packageDirectoryToZip(sourceDir, outZipPath) {
    const files = await collectFiles(sourceDir);
    if (files.length === 0) {
        throw new Error(`Cannot zip empty directory: ${sourceDir}`);
    }

    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const { full, rel } of files) {
        const raw = await fs.readFile(full);
        const compressed = deflateRawSync(raw);
        const useDeflate = compressed.length < raw.length;
        const data = useDeflate ? compressed : raw;
        const method = useDeflate ? 8 : 0;
        const crc = crc32(raw);
        const nameBuf = Buffer.from(rel, 'utf8');

        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0, 6);
        localHeader.writeUInt16LE(method, 8);
        localHeader.writeUInt16LE(0, 10);
        localHeader.writeUInt16LE(0, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(data.length, 18);
        localHeader.writeUInt32LE(raw.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);

        localChunks.push(localHeader, nameBuf, data);

        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE(20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0, 8);
        centralHeader.writeUInt16LE(method, 10);
        centralHeader.writeUInt16LE(0, 12);
        centralHeader.writeUInt16LE(0, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(data.length, 20);
        centralHeader.writeUInt32LE(raw.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(0, 38);
        centralHeader.writeUInt32LE(offset, 42);

        centralChunks.push(centralHeader, nameBuf);
        offset += localHeader.length + nameBuf.length + data.length;
    }

    const centralBuf = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    await fs.mkdir(path.dirname(outZipPath), { recursive: true });
    const finalBuf = Buffer.concat([...localChunks, centralBuf, eocd]);
    await fs.writeFile(outZipPath, finalBuf);
    return {
        outZipPath,
        fileCount: files.length,
        zipBytes: finalBuf.length
    };
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('package_game_zip.mjs')) {
    const src = path.resolve(process.cwd(), 'dist-games/wormhole-racers');
    const dst = path.resolve(process.cwd(), 'dist-games/wormhole-racers.zip');
    packageDirectoryToZip(src, dst)
        .then(res => console.log(`[package:wormhole-racers] Packed ${res.fileCount} files into ${res.outZipPath} (${(res.zipBytes / 1024).toFixed(1)} KB)`))
        .catch(err => {
            console.error('[package:wormhole-racers] Failed:', err.message);
            process.exit(1);
        });
}
