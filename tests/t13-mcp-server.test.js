import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const INDEX_PATH = path.join(ROOT, 'mcp', 't13-knowledge-index.json');
const SERVER_PATH = path.join(ROOT, 'mcp', 't13-mcp-server.mjs');

test('T13 knowledge index has function-level graph and Int8 compressed vectors', () => {
    assert.ok(fs.existsSync(INDEX_PATH), 't13-knowledge-index.json should exist');
    const idx = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
    assert.ok(idx.graph?.modules?.length > 100, 'should index >100 engine modules');
    assert.ok(idx.graph?.edges?.length > 100, 'should index >100 import edges');
    assert.ok(idx.chunks?.length > 100, 'should index >100 rule/data chunks');
    const sampleChunk = idx.chunks[0];
    assert.equal(typeof sampleChunk.vecInt8B64, 'string');
    assert.ok(sampleChunk.vecInt8B64.length > 10);
});

test('t13-mcp-server.mjs responds to initialize, tools/list, search_t13_rules, query_engine_graph, and create_t13_character', async () => {
    const child = spawn(process.execPath, [SERVER_PATH], {
        cwd: ROOT,
        stdio: ['pipe', 'pipe', 'pipe']
    });

    const responses = new Map();
    let buffer = '';
    child.stdout.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
            if (!line.trim()) continue;
            const msg = JSON.parse(line);
            if (msg.id !== undefined) responses.set(msg.id, msg);
        }
    });

    const send = (obj) => child.stdin.write(JSON.stringify(obj) + '\n');
    const waitFor = async (id) => {
        const start = Date.now();
        while (!responses.has(id)) {
            if (Date.now() - start > 5000) throw new Error(`Timeout waiting for MCP response id=${id}`);
            await new Promise(r => setTimeout(r, 20));
        }
        return responses.get(id);
    };

    try {
        send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
        const initRes = await waitFor(1);
        assert.equal(initRes.result.serverInfo.name, 't13nge-mcp-server');

        send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
        const listRes = await waitFor(2);
        const toolNames = listRes.result.tools.map(t => t.name);
        assert.ok(toolNames.includes('search_t13_rules'));
        assert.ok(toolNames.includes('query_engine_graph'));
        assert.ok(toolNames.includes('create_t13_character'));

        send({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'search_t13_rules', arguments: { query: 'Monster Pool Banal Intrepid', topK: 3 } }
        });
        const searchRes = await waitFor(3);
        const searchData = JSON.parse(searchRes.result.content[0].text);
        const items = Array.isArray(searchData) ? searchData : (searchData.results || searchData.hits || searchData.matches || []);
        assert.ok(items.length > 0);

        send({
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'query_engine_graph', arguments: { query: 'generateRoleNPC', kind: 'function' } }
        });
        const graphRes = await waitFor(4);
        const graphData = JSON.parse(graphRes.result.content[0].text);
        assert.ok(JSON.stringify(graphData).includes('generateRoleNPC'));

        send({
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: {
                name: 'create_t13_character',
                arguments: { mode: 'procedural', seed: 'mcp-test-1', monster: true, monsterTier: 'Banal', isHuman: true }
            }
        });
        const charRes = await waitFor(5);
        const charData = JSON.parse(charRes.result.content[0].text);
        assert.equal(charData.isMonster, true);
        assert.equal(charData.monster.tier, 'Banal');
        assert.equal(charData.monster.isHuman, true);
    } finally {
        child.kill();
    }
});
