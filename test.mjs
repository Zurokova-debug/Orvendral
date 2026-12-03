import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('salas de Orvendral, turnos, privacidad PvP y reconexión tras reiniciar', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'orvendral-test-'));
  let child;
  let origin;
  async function startServer() {
    child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
      env: { ...process.env, PORT: '0', ORVENDRAL_DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit']
    });
    const startup = await Promise.race([
      once(child.stdout, 'data').then(([chunk]) => chunk.toString()),
      once(child, 'exit').then(([code]) => { throw Error('El servidor terminó con código ' + code); })
    ]);
    origin = 'http://127.0.0.1:' + startup.match(/puerto (\d+)/)[1];
  }
  async function stopServer() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'exit');
      child.kill();
      await closed;
    }
  }
  t.after(async () => { await stopServer(); await rm(dir, { recursive: true, force: true }); });
  await startServer();

  async function http(path, token, body, expected = 200) {
    const headers = token ? { Authorization: 'Bearer ' + token } : {};
    if (body) headers['Content-Type'] = 'application/json';
    const result = await fetch(origin + '/api/rooms' + path, {
      headers, method: body ? 'POST' : 'GET', body: body && JSON.stringify(body)
    });
    const payload = await result.json();
    assert.equal(result.status, expected, JSON.stringify(payload));
    return payload;
  }
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /https:\/\/thelastrain\.jimdofree\.com/);
  assert.match(await page.text(), /data-online="open"/);
  assert.equal((await fetch(origin + '/online.js')).status, 200);

  const host = await http('', null, { name: 'Anfitrión', hero: 'nahala', mode: 'pvp' }, 201);
  const path = '/' + host.code;
  await http(path, null, undefined, 401);
  await http(path + '/join', null, { name: 'Otro', hero: 'nahala' }, 409);
  const guest = await http(path + '/join', null, { name: 'Invitado', hero: 'branka' });
  await http(path + '/start', guest.token, {}, 403);
  let room = await http(path + '/start', host.token, {});
  const action = async (token, name, fields = {}, status = 200) => {
    const result = await http(path + '/action', token, {
      action: name, revision: room.revision, items: [], ...fields
    }, status);
    if (status === 200) room = result;
    return result;
  };
  assert.deepEqual(room.state.players[1].hand, []);
  assert.equal(room.state.players[0].hand.length, 6);
  assert.ok(room.state.deck.every(tile => tile === null));
  assert.equal(room.state.creatureBag, undefined);
  await action(guest.token, 'roll', {}, 403);
  const revision = room.revision;
  await action(host.token, 'roll');
  await action(host.token, 'move', { id: '2,0', revision }, 409);
  await action(host.token, 'move', { id: '99,99' }, 400);
  await action(host.token, 'move', { id: '2,0' });
  await action(host.token, 'move', { id: '3,0' });
  await action(host.token, 'end');
  assert.equal(room.state.active, 1);
  // Prepare un encuentro en el corredor ya explorado por el anfitrión.
  const savePath = join(dir, host.code + '.json');
  const fixture = JSON.parse(await readFile(savePath, 'utf8'));
  fixture.state.players[1].pos = '2,0';
  await writeFile(savePath, JSON.stringify(fixture));
  await action(guest.token, 'roll');
  await action(guest.token, 'move', { id: '3,0' });
  assert.equal(room.state.battle.phase, 'offense');
  await action(guest.token, 'pv-ready');
  assert.equal(room.state.battle.phase, 'defense');
  assert.equal(room.state.battle.commits, undefined);
  await action(guest.token, 'pv-ready', {}, 403);
  const defender = await http(path, host.token);
  assert.equal(defender.state.battle.actor, 0);
  assert.equal(defender.state.battle.commits, undefined);
  assert.deepEqual(defender.state.players[1].inv, []);
  await action(host.token, 'pv-ready');
  assert.equal(room.state.battle.phase, 'result');
  const defeated = room.state.battle.result.defeated;
  await action(guest.token, 'pv-advance');
  assert.equal(room.state.battle?.phase ?? null, defeated ? null : 'healing');

  const savedPhase = room.state.battle?.phase ?? null;
  const savedRevision = room.revision;
  await stopServer();
  await startServer();
  const resumed = await http(path, guest.token);
  assert.equal(resumed.revision, savedRevision);
  assert.equal(resumed.state.battle?.phase ?? null, savedPhase);

  const expedition = await http('', null, { name: 'Primero', hero: 'sira', mode: 'pve' }, 201);
  const pve = '/' + expedition.code;
  const second = await http(pve + '/join', null, { name: 'Segundo', hero: 'eren' });
  await http(pve + '/join', null, { name: 'Tercero', hero: 'liria' });
  await http(pve + '/join', null, { name: 'Cuarto', hero: 'darek' });
  await http(pve + '/join', null, { name: 'Quinto', hero: 'valerah' }, 409);
  const begun = await http(pve + '/start', expedition.token, {});
  assert.equal(begun.state.players.length, 4);
  const pveSave = join(dir, expedition.code + '.json');
  const craftingFixture = JSON.parse(await readFile(pveSave, 'utf8'));
  craftingFixture.state.players[0].inv = [];
  await writeFile(pveSave, JSON.stringify(craftingFixture));
  const crafted = await http(pve + '/action', expedition.token, { action: 'craft', revision: begun.revision, items: [] });
  const synced = await http(pve, second.token);
  assert.equal(synced.revision, crafted.revision);
  assert.equal(synced.state.players[0].inv[0].type, 'potion');
});
