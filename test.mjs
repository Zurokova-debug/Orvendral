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

  const trio = await http('', null, {name:'Primero', hero:'branka', mode:'pve'}, 201);
  const three = '/' + trio.code;
  const seats = [trio];
  for (const hero of ['eren','sira']) seats.push(await http(three + '/join', null, {name:hero, hero}));
  let current = await http(three + '/start', trio.token, {});
  for (const [index, player] of seats.entries()) {
    assert.equal(current.state.active, index);
    for (const action of ['roll','move','end']) {
      const pos = current.state.players[index].pos;
      const id = action === 'move' ? current.state.map.find(tile => tile.id === pos).doors[0] : undefined;
      current = await http(three + '/action', player.token, {action, id, revision:current.revision, items:[]});
      if (action === 'move') assert.equal(current.state.players[index].pos, id);
      for (const seat of seats) {
        const view = await http(three, seat.token);
        assert.equal(view.revision, current.revision);
        assert.equal(view.state.active, current.state.active);
      }
    }
  }
  assert.equal(current.state.active, 0);

  const credentials = {username:'JugadorTres', password:'Ejemplo-local-2026'};
  async function account(endpoint, fields, token) {
    return fetch(origin+'/api/account/'+endpoint, {
      method:'POST', headers:{'Content-Type':'application/json', ...(token?{Authorization:'Bearer '+token}:{})},
      body:JSON.stringify(fields)
    });
  }
  const accounts = [];
  for (const username of ['Aurora','Bosque']) {
    const response = await account('register',{username,password:'prueba-usuarios'});
    assert.equal(response.status,200);
    const profile = await response.json();
    assert.equal(profile.lastSeat,null);
    accounts.push(profile);
  }
  async function profileRequest(path,profile,body) {
    return fetch(origin+path,{method:'POST',headers:{'Content-Type':'application/json','X-Orvendral-Session':profile.key},body:JSON.stringify(body)});
  }
  const creation = await profileRequest('/api/rooms',accounts[0],{mode:'pve',hero:'sira'});
  assert.equal(creation.status,201);
  const privateRoom = await creation.json();
  const joining = await profileRequest('/api/rooms/'+privateRoom.code+'/join',accounts[1],{hero:'eren'});
  assert.equal(joining.status,200);
  const joined = await joining.json();
  assert.deepEqual(joined.members.map(m=>m.name),['aurora','bosque']);
  assert.notEqual(privateRoom.token,joined.token);
  for (const [i,profile] of accounts.entries()) {
    const resumed = await (await account('signin',{username:profile.name,password:'prueba-usuarios'})).json();
    assert.equal(resumed.lastSeat.token,[privateRoom,joined][i].token);
  }
  const draw = await (await profileRequest('/api/profile',accounts[0],{action:'roll'})).json();
  assert.deepEqual(draw.counts,{ninguno:16,gris:8,azul:6,violeta:3,cobre:2,dorado:1});
  assert.equal(draw.look.lastRoll.dice.length,2);
  assert.equal((await profileRequest('/api/profile',accounts[0],{action:'equip',hero:'eren',frame:draw.look.lastRoll.frame})).status,200);
  const getLook = async account => (await (await fetch(origin+'/api/profile',{headers:{'X-Orvendral-Session':account.key}})).json()).look;
  assert.equal((await getLook(accounts[0])).hero,'eren');
  assert.equal((await getLook(accounts[1])).hero,'nahala');
  assert.equal(draw.clock.remaining,1);
  const secondRoll = await (await profileRequest('/api/profile',accounts[0],{action:'roll'})).json();
  assert.equal(secondRoll.clock.remaining,0);
  assert.equal(secondRoll.clock.resetAt,draw.clock.resetAt);
  await stopServer(); await startServer();
  const blockedRoll = await profileRequest('/api/profile',accounts[0],{action:'roll'});
  assert.equal(blockedRoll.status,429);
  const newSession = await (await account('signin',{username:accounts[0].name,password:'prueba-usuarios'})).json();
  assert.equal((await profileRequest('/api/profile',newSession,{action:'roll'})).status,429);
  const {createHash} = await import('node:crypto');
  const savedPath = join(dir,'cuentas',createHash('sha256').update(accounts[0].name).digest('hex')+'.json');
  const savedAccount = JSON.parse(await readFile(savedPath,'utf8'));
  savedAccount.frameWindow.resetAt=Date.now()-1;
  await writeFile(savedPath,JSON.stringify(savedAccount));
  assert.equal((await (await profileRequest('/api/profile',accounts[0],{action:'roll'})).json()).clock.remaining,1);
  assert.equal((await profileRequest('/api/profile',accounts[1],{action:'equip',hero:'eren',frame:'dorado'})).status,400);
  assert.equal((await profileRequest('/api/account/logout',accounts[1],{})).status,200);
  assert.equal((await profileRequest('/api/rooms',accounts[1],{mode:'pve',hero:'sira'})).status,401);

  const revisionBefore = current.revision;
  const waiting = seats.map(seat => http(three+'?after='+revisionBefore,seat.token));
  current = await http(three+'/action',trio.token,{action:'end',items:[],revision:revisionBefore});
  for (const view of await Promise.all(waiting)) {
    assert.equal(view.revision,current.revision);
    assert.equal(view.state.active,1);
  }
  assert.equal((await account('link',{...credentials,code:trio.code},seats[2].token)).status,200);
  await stopServer(); await startServer();
  assert.equal((await account('login',{...credentials,password:'incorrecta'})).status,401);
  const recovered = await (await account('login',credentials)).json();
  assert.equal(recovered.seat,2);
  assert.equal(recovered.code,trio.code);
  assert.equal(recovered.token,seats[2].token);
  current = await http(three,trio.token);
  const trioFile = join(dir, trio.code + '.json');
  const forging = JSON.parse(await readFile(trioFile, 'utf8'));
  forging.state.active = 0;
  forging.state.supplyQueue = [];
  forging.state.players[0].pos = forging.state.players[0].base;
  forging.state.players[0].inv = [{type:'sword',v:1},{type:'sword',v:1}];
  await writeFile(trioFile, JSON.stringify(forging));
  current = await http(three + '/action', trio.token, {action:'forge', revision:current.revision, items:[0,1]});
  for (const seat of seats) {
    const view = await http(three, seat.token);
    assert.deepEqual(view.state.players[0].inv, [{type:'sword',v:2}]);
  }
  const ambush = JSON.parse(await readFile(trioFile, 'utf8'));
  ambush.state.battle = {type:'ambush', actor:2, phase:'defense', roll:[3]};
  await writeFile(trioFile, JSON.stringify(ambush));
  assert.deepEqual((await http(three, seats[2].token)).state.battle.roll, [3]);
  assert.deepEqual((await http(three, seats[1].token)).state.battle.roll, []);

  const teams = await http('', null, { name: 'A1', hero: 'sira', mode: 'teams' }, 201);
  const lobby = '/' + teams.code;
  await http(lobby + '/join', null, {name:'B1', hero:'branka'});
  await http(lobby + '/start', teams.token, {}, 409);
  await http(lobby + '/join', null, {name:'A2', hero:'nahala'});
  await http(lobby + '/join', null, {name:'B2', hero:'eren'});
  const match = await http(lobby + '/start', teams.token, {});
  assert.equal(match.state.mode, 'pvp');
  assert.equal(match.state.teamPlay, true);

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

test('2 contra 2: aliados, torres y victoria compartida', async () => {
  const {createContext, runInContext} = await import('node:vm');
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const context = createContext({});
  for (const script of scripts.slice(1, 5)) runInContext(script[1], context);
  const G = context.Nzaroth;
  const game = G.create(['nahala','branka','sira','eren'], undefined, 'pvp');
  game.mode = 'pvp';
  game.teamPlay = true;
  const [hero, rival, ally] = game.players;
  hero.pos = ally.base;
  assert.equal(G.tower.eligible(game), false);
  assert.throws(() => G.pvp.begin(game, 2), /Rival no disponible/);
  G.pvp.encounter(game);
  assert.equal(game.battle, null);
  hero.pos = rival.pos;
  G.pvp.encounter(game);
  assert.equal(game.battle.defender, 1);
  game.battle = null;
  hero.pos = hero.base;
  hero.carrying = true;
  ally.cores = 2;
  G.deposit(game);
  assert.equal(game.winner, 0);
});

test('ataque en sala avanzada: derrotar a una criatura y elegir botín', async () => {
  const {createContext, runInContext} = await import('node:vm');
  const {applyAction} = await import('./actions.mjs');
  const html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  const context = createContext({});
  for (const script of scripts.slice(1, 5)) runInContext(script[1], context);
  const engine = context.Nzaroth;
  const state = engine.create(['nahala','branka','sira'], undefined, 'pve');
  engine.rules.initialize(state, true);
  const cell = engine.cell(state, state.players[0].pos);
  cell.monster = {kind:'mini', name:'Minijefe', alive:true, hp:1};
  applyAction(engine, state, {action:'battle',items:[]});
  applyAction(engine, state, {action:'attack',items:[]});
  assert.equal(cell.monster.alive, false);
  assert.equal(state.rewardChoice.owner, 0);
  const remaining = state.rewardChoice.remaining;
  state.players[0].inv = [];
  applyAction(engine, state, {action:'rewardChoose',type:'sword',items:[]});
  assert.equal(state.rewardChoice.remaining, remaining-1);
});
