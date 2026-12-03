import { createServer } from 'node:http';
import { randomBytes, randomInt, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { applyAction, activeSeat } from './actions.mjs';

const files = new Map([
  ['/', [readFileSync(new URL('./index.html', import.meta.url)), 'text/html; charset=utf-8']],
  ['/orvendral-inicio.gif', [readFileSync(new URL('./orvendral-inicio.gif', import.meta.url)), 'image/gif']],
  ['/marcos.webp', [readFileSync(new URL('./marcos.webp', import.meta.url)), 'image/webp']],
  ['/online.js', [readFileSync(new URL('./online.js', import.meta.url)), 'text/javascript; charset=utf-8']]
]);
const catalog = JSON.parse(readFileSync(new URL('./marcos.json', import.meta.url), 'utf8'));
const designsByTier = {};
for (const [id, design] of Object.entries(catalog)) {
  (designsByTier[design.tier] ??= []).push(id);
  if (!files.has(design.sheet)) {
    files.set(design.sheet, [readFileSync(new URL('.' + design.sheet, import.meta.url)), 'image/webp']);
  }
}
const engineScripts = [...files.get('/')[0].toString().matchAll(/<script>([\s\S]*?)<\/script>/g)];
const context = createContext({ random: () => randomInt(0x1000000) / 0x1000000 });
runInContext('Math.random = random;', context);
for (const script of engineScripts.slice(1, 5)) runInContext(script[1], context);
const G = context.Nzaroth;
const AI = context.NzarothAI;
if (!G?.pvp || !G?.tower || !G?.fog || !G?.prepared || !G?.rules || !AI) throw Error('No se pudo cargar el motor de Orvendral.');

const roomDir = resolve(process.env.ORVENDRAL_DATA_DIR || './partidas');
mkdirSync(roomDir, { recursive: true, mode: 0o700 });
const framePolicy = "frame-ancestors 'self' https://thelastrain.jimdofree.com";
const codePattern = /^[A-F0-9]{10}$/;

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const changes = new EventEmitter();
changes.setMaxListeners(0);
const derive = promisify(scrypt);
const accounts = resolve(roomDir, 'cuentas');
mkdirSync(accounts, { recursive: true, mode: 0o700 });
const DAY = 86400000;
const sessionDir = resolve(roomDir, 'sesiones');
mkdirSync(sessionDir,{recursive:true,mode:0o700});
function sessionPath(key) {
  if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key)) throw new RequestError(401,'Vuelva a iniciar sesión.');
  return resolve(sessionDir,createHash('sha256').update(key).digest('hex')+'.json');
}
function profileSession(req) {
  const key = req.headers['x-orvendral-session'];
  if (!key) return null;
  const path = sessionPath(key);
  let session;
  try { session = JSON.parse(readFileSync(path,'utf8')); }
  catch(err) { if (err.code !== 'ENOENT') throw err; }
  if (session && session.until <= Date.now()) rmSync(path,{force:true});
  if (!session || session.until <= Date.now()) throw new RequestError(401,'Vuelva a iniciar sesión.');
  return session;
}
function rememberProfileRoom(session, room, seat) {
  if (!session) return;
  const path = resolve(accounts, session.id+'.json');
  const record = JSON.parse(readFileSync(path,'utf8'));
  writeFileSync(path+'.tmp',JSON.stringify({...record, code:room.code, seat}),{mode:0o600});
  renameSync(path+'.tmp',path);
}
// Las tres sumas centrales quedan vacías. Los dos extremos distinguen violeta y dorado.
const frameBySum = [null,null,'violeta','cobre','azul','gris',null,null,null,'gris','azul','violeta','dorado'];
const frameCounts = {};
for (let first=1; first<=6; first++) {
  for (let second=1; second<=6; second++) {
    const key = frameBySum[first+second] || 'ninguno';
    frameCounts[key] = (frameCounts[key] || 0) + 1;
  }
}

async function managePortrait(req,res) {
  const session = profileSession(req);
  if (!session) throw new RequestError(401,'Inicie sesión desde Inicio.');
  const body = req.method === 'POST' ? await readBody(req) : null;
  const path = resolve(accounts,session.id+'.json');
  const record = JSON.parse(readFileSync(path,'utf8'));
  const look = record.look || {hero:'nahala',frame:null,collection:[],lastRoll:null};
  const now = Date.now();
  const window = record.frameWindow?.resetAt > now ? record.frameWindow : {used:0,resetAt:0};
  const clock = () => ({remaining:2-window.used,resetAt:window.resetAt,now});
  if (body) {
    if (body.action === 'roll') {
      if (window.used >= 2) return send(res,429,{error:'Ya utilizó las dos tiradas.',clock:clock()});
      if (!window.used) window.resetAt = now + DAY;
      window.used++;
      const dice = [randomInt(1,7),randomInt(1,7)];
      const tier = frameBySum[dice[0]+dice[1]];
      const pool = designsByTier[tier];
      const frame = tier ? pool[randomInt(pool.length)] : null;
      look.lastRoll = {dice,frame};
      if (frame && !look.collection.includes(frame)) look.collection.push(frame);
    } else if (body.action === 'equip' && Object.hasOwn(G.HEROES,body.hero)
               && (body.frame === null || look.collection.includes(body.frame))) {
      look.hero = body.hero;
      look.frame = body.frame;
    } else throw new RequestError(400,'Seleccione un retrato y un marco obtenido.');
    writeFileSync(path+'.tmp',JSON.stringify({...record,look,frameWindow:window}),{mode:0o600});
    renameSync(path+'.tmp',path);
  }
  return send(res,200,{look,catalog,counts:frameCounts,clock:clock()});
}
const attempts = new Map();
setInterval(() => {
  for (const [key, bucket] of attempts) if (bucket.until <= Date.now()) attempts.delete(key);
}, 60000).unref();

async function accessAccount(req, res, operation) {
  const body = await readBody(req);
  const name = typeof body.username === 'string' ? body.username.trim().normalize('NFKC').toLowerCase() : '';
  if (!name || name.length > 48 || typeof body.password !== 'string' ||
      body.password.length < 8 || body.password.length > 128)
    throw new RequestError(400, 'Use un nombre y una contraseña de 8 a 128 caracteres.');
  const ip = req.socket.remoteAddress;
  let bucket = attempts.get(ip);
  if (!bucket || bucket.until <= Date.now()) {
    bucket = {count:0, until:Date.now()+60000};
    attempts.set(ip, bucket);
  }
  if (++bucket.count > 40) throw new RequestError(429, 'Espere un minuto antes de volver a intentar.');
  const path = resolve(accounts, createHash('sha256').update(name).digest('hex') + '.json');
  let record;
  try { record = JSON.parse(readFileSync(path, 'utf8')); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  const salt = record?.salt || randomBytes(16).toString('hex');
  const hash = await derive(body.password, salt, 64);
  if (record && !timingSafeEqual(Buffer.from(record.hash, 'hex'), hash))
    throw new RequestError(401, 'Nombre o contraseña incorrectos.');
  if (operation === 'register' || operation === 'signin') {
    if (operation === 'register') {
      if (record) throw new RequestError(409,'Nombre de usuario no disponible.');
      record = {salt,hash:hash.toString('hex')};
      try { writeFileSync(path,JSON.stringify(record),{mode:0o600,flag:'wx'}); }
      catch(err) { if (err.code === 'EEXIST') throw new RequestError(409,'Nombre de usuario no disponible.'); throw err; }
    } else if (!record) throw new RequestError(401,'Nombre o contraseña incorrectos.');
    const id = createHash('sha256').update(name).digest('hex');
    const key = randomBytes(32).toString('hex');
    let lastSeat = null;
    if (record.code) {
      try {
        const room = load(record.code), player = room.members[record.seat];
        if (player?.account === id) lastSeat = {code:room.code,token:player.token};
      } catch(err) { if (err.status !== 404) throw err; }
    }
    writeFileSync(sessionPath(key),JSON.stringify({id,name,until:Date.now()+30*DAY}),{mode:0o600,flag:'wx'});
    return send(res,200,{name,key,lastSeat});
  }
  if (operation === 'link') {
    const room = load(body.code);
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const seat = room.members.findIndex(entry => entry.token === token);
    if (seat < 0) throw new RequestError(403, 'Primero entre en la sala desde su asiento.');
    const accountId = createHash('sha256').update(name).digest('hex');
    if (room.members[seat].account && room.members[seat].account !== accountId)
      throw new RequestError(409, 'Este asiento ya pertenece a otra cuenta.');
    if (room.members.some((m,i) => i !== seat && m.account === accountId))
      throw new RequestError(409, 'Esta cuenta ya tiene otro asiento en esta sala.');
    const next = JSON.stringify({...record, salt, hash:hash.toString('hex'), code:room.code, seat});
    if (record) {
      writeFileSync(path+'.tmp', next, {mode:0o600});
      renameSync(path+'.tmp', path);
    } else {
      try { writeFileSync(path, next, {flag:'wx',mode:0o600}); }
      catch (err) { if (err.code==='EEXIST') throw new RequestError(409,'Vuelva a intentar con su cuenta.'); throw err; }
    }
    room.members[seat].account = accountId;
    room.revision++;
    save(room);
    return send(res,200,{ok:true});
  }
  if (!record) throw new RequestError(401,'Nombre o contraseña incorrectos.');
  if (!record.code) throw new RequestError(409,'Inicie sesión en el menú principal para elegir una sala.');
  const room = load(record.code);
  const member = room.members[record.seat];
  if (member?.account !== createHash('sha256').update(name).digest('hex'))
    throw new RequestError(409,'Vuelva a vincular su asiento desde la sala.');
  send(res,200,{...publicRoom(room,record.seat),token:member.token});
}

function waitForChange(code, res) {
  return new Promise(done => {
    function finish() {
      clearTimeout(timer);
      changes.off(code,finish);
      res.off('close',finish);
      done();
    }
    const timer = setTimeout(finish,5500);
    changes.once(code,finish);
    res.once('close',finish);
  });
}

function save(room) {
  const path = resolve(roomDir, room.code + '.json');
  writeFileSync(path + '.tmp', JSON.stringify(room), { mode: 0o600 });
  renameSync(path + '.tmp', path);
  changes.emit(room.code);
}

function load(code) {
  if (!codePattern.test(code)) throw new RequestError(404, 'Sala no encontrada.');
  try { return JSON.parse(readFileSync(resolve(roomDir, code + '.json'), 'utf8')); }
  catch (err) {
    if (err.code === 'ENOENT') throw new RequestError(404, 'Sala no encontrada.');
    throw err;
  }
}

function publicState(state, seat) {
  const source = state.dungeonType === 'hidden' ? G.fog.projection(state, seat) : state;
  const view = structuredClone(source);
  // Conserva el tamaño del mazo para la interfaz. El orden y las criaturas futuras quedan en el servidor.
  view.deck.fill(null);
  delete view.creatureBag;
  if (view.mode === 'pvp') {
    for (const [i, player] of view.players.entries()) {
      if (i !== seat) {
        player.inv = [];
        player.reserve = [];
        player.hand = [];
      }
    }
    // El diario original puede revelar qué objetos obtuvo otro jugador.
    view.log = [];
  }
  if (view.supplyQueue) {
    view.supplyQueue = view.supplyQueue.map(entry => entry.owner === seat
      ? entry : { ...entry, items: [] });
  }
  if (view.active !== seat) view.pending = [];
  if (view.battle?.type === 'pvp') {
    delete view.battle.commits;
    view.battle.viewer = seat;
    if (!view.battle.participants.includes(seat)) view.battle.rolls = {};
  } else if (view.battle && activeSeat(view) !== seat) {
    view.battle.roll = [];
    view.lastRoll = [];
  }
  return view;
}

function publicRoom(room, seat) {
  return {
    code: room.code, seat, linked: Boolean(room.members[seat].account), revision: room.revision, mode: room.mode,
    settings: room.settings || { dungeon: 'build', rules: 'classic' },
    members: room.members.map(({ name, hero }) => ({ name, hero })),
    state: room.state ? publicState(room.state, seat) : null
  };
}

function member(body) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 32) throw new RequestError(400, 'Escribe un nombre de hasta 32 caracteres.');
  if (!Object.hasOwn(G.HEROES, body.hero)) throw new RequestError(400, 'Selecciona un héroe.');
  return { name, hero: body.hero, token: randomBytes(32).toString('hex') };
}

async function readBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new RequestError(415, 'Se requiere JSON.');
  }
  let size = 0;
  let body = '';
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new RequestError(413, 'La solicitud es demasiado grande.');
    body += chunk;
  }
  try {
    const value = JSON.parse(body);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw new RequestError(400, 'Solicitud inválida.');
}

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer'
  }).end(JSON.stringify(data));
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && files.has(url.pathname)) {
      const [bytes, type] = files.get(url.pathname);
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Security-Policy': framePolicy,
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff'
      }).end(bytes);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true });
    if (req.method === 'POST' && url.pathname === '/api/account/logout') {
      if (req.headers['x-orvendral-session']) rmSync(sessionPath(req.headers['x-orvendral-session']),{force:true});
      return send(res,200,{ok:true});
    }
    if (url.pathname === '/api/profile' && ['GET','POST'].includes(req.method)) return await managePortrait(req,res);
    if (req.method==='GET' && url.pathname==='/api/account/session') {
      if (!profileSession(req)) throw new RequestError(401,'Vuelva a iniciar sesión.');
      return send(res,200,{ok:true});
    }
    const accountRoute = /^\/api\/account\/(link|login|signin|register)$/.exec(url.pathname);
    if (req.method === 'POST' && accountRoute) return await accessAccount(req,res,accountRoute[1]);
    const route = /^\/api\/rooms(?:\/([A-F0-9]{10})(?:\/(join|start|action))?)?$/.exec(url.pathname);
    if (!route) throw new RequestError(404, 'Ruta no encontrada.');
    const [, code, endpoint] = route;
    const post = req.method === 'POST';
    if (!(post && (!code || endpoint)) && !(code && !endpoint && req.method === 'GET')) {
      throw new RequestError(405, 'Método no permitido.');
    }
    // La lectura termina antes de cargar la sala, de modo que las mutaciones son secuenciales.
    const body = post ? await readBody(req) : {};
    const profile = profileSession(req);
    if (profile && post) body.name = profile.name.slice(0,32);
    if (!code) {
      if (!['pve', 'pvp', 'teams'].includes(body.mode)) throw new RequestError(400, 'Modo desconocido.');
      const dungeon = ['build', 'hidden', 'prepared'].includes(body.dungeon) ? body.dungeon : 'build';
      let rules = ['classic', 'living', 'advanced'].includes(body.rules) ? body.rules : 'classic';
      if (body.mode !== 'pve' && rules === 'living') rules = 'classic';
      const host = member(body);
      if (profile) host.account = profile.id;
      const room = { code: randomBytes(5).toString('hex').toUpperCase(), mode: body.mode === 'teams' ? 'pvp' : body.mode,
        settings: { dungeon, rules, teamPlay: body.mode === 'teams' },
        members: [host], revision: 1, state: null };
      save(room);
      rememberProfileRoom(profile,room,0);
      return send(res, 201, { ...publicRoom(room, 0), token: host.token });
    }
    const room = load(code);
    if (endpoint === 'join') {
      const existing = profile ? room.members.findIndex(m => m.account === profile.id) : -1;
      if (existing >= 0) {
        rememberProfileRoom(profile,room,existing);
        return send(res,200,{...publicRoom(room,existing), token:room.members[existing].token});
      }
      if (room.state || room.members.length >= 4) throw new RequestError(409, 'La sala está llena o ya comenzó.');
      const player = member(body);
      if (room.members.some(entry => entry.hero === player.hero)) throw new RequestError(409, 'Ese héroe ya está ocupado.');
      if (profile) player.account = profile.id;
      room.members.push(player);
      room.revision++;
      save(room);
      rememberProfileRoom(profile,room,room.members.length-1);
      return send(res, 200, { ...publicRoom(room, room.members.length - 1), token: player.token });
    }
    const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    const seat = room.members.findIndex(entry => entry.token === token);
    if (seat < 0) throw new RequestError(401, 'Este dispositivo no tiene acceso a ese asiento.');
    if (!endpoint) {
      if (url.searchParams.get('after') === String(room.revision)) {
        await waitForChange(code,res);
        if (res.destroyed) return;
        return send(res,200,publicRoom(load(code),seat));
      }
      return send(res,200,publicRoom(room,seat));
    }
    if (endpoint === 'start') {
      if (seat !== 0) throw new RequestError(403, 'Solo el anfitrión puede comenzar.');
      if (room.state || room.members.length < 2) throw new RequestError(409, 'Reúne al menos dos jugadores antes de comenzar.');
      room.settings ||= { dungeon: "build", rules: "classic" };
      if (room.settings.teamPlay && room.members.length !== 4) throw new RequestError(409, "El modo 2 contra 2 requiere cuatro jugadores.");
      const heroes = room.members.map(entry => entry.hero);
      room.state = room.settings.dungeon === 'hidden' ? G.fog.generate(heroes, undefined, room.mode)
        : room.settings.dungeon === 'prepared' ? G.prepared(heroes, undefined, room.mode)
        : G.create(heroes, undefined, room.mode);
      room.state.mode = room.mode;
      room.state.teamPlay = !!room.settings.teamPlay;
      room.state.dungeonType = room.settings.dungeon;
      room.state.pveLiving = room.mode === 'pve' && room.settings.rules !== 'classic';
      room.state.pveAdvanced = room.settings.rules === 'advanced';
      G.rules.initialize(room.state, room.state.pveAdvanced);
      room.state.players.forEach(player => { player.controller = 'human'; });
    } else {
      if (!room.state || room.state.winner !== null) throw new RequestError(409, 'La partida no está activa.');
      if (activeSeat(room.state) !== seat) throw new RequestError(403, 'Espera tu turno.');
      if (room.revision !== body.revision) throw new RequestError(409, 'El tablero cambió. Vuelve a intentar con la vista actualizada.');
      try {
        applyAction(G, room.state, body);
        advanceAutomaticCreatures(room.state);
      }
      catch (err) { throw new RequestError(400, err.message); }
    }
    room.revision++;
    save(room);
    return send(res, 200, publicRoom(room, seat));
  } catch (err) {
    if (!(err instanceof RequestError)) console.error(err);
    if (!res.destroyed && !res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Error del servidor.' });
  }
});

function advanceAutomaticCreatures(state) {
  for (let step = 0; state.battle?.type === 'patrol' && step < 500; step++) {
    const decision = AI.decide(state);
    AI.apply(state, decision);
  }
  if (state.battle?.type === 'patrol') throw new Error('La ronda automática de criaturas no terminó.');
}

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log(`Orvendral escucha en el puerto ${server.address().port}`));
