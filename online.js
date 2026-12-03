'use strict';

const roomActions = new Set([
  'place','roll','move','end','battle','attack','flee','heal','curse','replaceCurse','craft',
  'drain','returnBase','transmute','bloodDie','swapTiles','forge','applyAutoForge','dropItems',
  'takeGroundLoot','rest','confirmPortal','core','deposit','transfer','swap','tradeTo','loot',
  'lullaby','deleteReserve','marketReceive','towerAttack','towerNext','towerFlee','pv-arrullo',
  'pv-ready','pv-blood','pv-advance','pv-decision','pv-escape',
  'supplyDiscard','supplySkip','ambushRoll','ambushBlood','ambushResolve','ambushNext',
  'advancedSelect','rewardChoose','rewardReplace'
]);
const viewActions = new Set(['help','close','center','zoomIn','zoomOut','zoomReset','inspectHero','viewBase','creatureInfo']);
const invitation = new URLSearchParams(location.search).get('sala')?.toUpperCase() || '';
const roomCodePattern = /^[A-F0-9]{10}$/;
const onlinePanel = document.createElement('dialog');
onlinePanel.id = 'online-panel';
onlinePanel.className = 'modal';
onlinePanel.setAttribute('aria-labelledby', 'online-title');
document.body.append(onlinePanel);
const onlineStatus = document.createElement('aside');
onlineStatus.id = 'online-status';
onlineStatus.hidden = true;
document.body.append(onlineStatus);

let onlineRoom = null;
let onlineSession = null;
let onlineLocalState = null;
let onlinePending = false;
let pendingMove = null;
let onlinePolling = false;
let onlineProblem = '';

let profile = null;
try { profile = JSON.parse(localStorage.getItem('orvendral-profile') || sessionStorage.getItem('orvendral-profile')); } catch {}
function storeProfile() {
  try {
    sessionStorage.removeItem('orvendral-profile');
    if (profile) localStorage.setItem('orvendral-profile', JSON.stringify(profile));
    else localStorage.removeItem('orvendral-profile');
  } catch {}
}

function storedSeat(code) {
  if (profile) return profile.lastSeat?.code === code ? profile.lastSeat.token : null;
  try { return localStorage.getItem('orvendral-seat-' + code); }
  catch { return null; }
}

function rememberSeat(session) {
  if (profile) { profile.lastSeat = session; storeProfile(); return; }
  try {
    localStorage.setItem('orvendral-seat-' + session.code, session.token);
    localStorage.setItem('orvendral-last-room', session.code);
  } catch {
    toast('El navegador no permite guardar el acceso a la sala. Mantén esta pestaña abierta.');
  }
}

function lastRoomCode() {
  if (profile) return profile.lastSeat?.code || '';
  try { return localStorage.getItem('orvendral-last-room') || ''; }
  catch { return ''; }
}

async function roomRequest(path, body, session = onlineSession) {
  const headers = session ? { Authorization: 'Bearer ' + session.token } : {};
  if (profile && body && (!path || path.endsWith('/join'))) headers['X-Orvendral-Session'] = profile.key;
  const options = { headers, cache: 'no-store', signal: AbortSignal.timeout(10000) };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify(body);
  }
  const response = await fetch('/api/rooms' + path, options);
  const payload = await response.json();
  if (!response.ok) throw Error(payload.error || 'No se pudo conectar con la sala.');
  return payload;
}

function onlineActor() {
  if (state?.supplyQueue?.length) return state.supplyQueue[0].owner;
  if (state?.rewardChoice) return state.rewardChoice.owner;
  return ['pvp', 'ambush'].includes(state?.battle?.type) ? state.battle.actor : state?.active;
}

function onlineUrl(code) {
  const link = new URL('/', location.origin);
  link.searchParams.set('sala', code);
  return link.href;
}

function showOnlinePanel() {
  if (typeof expeditionGuide !== 'undefined' && expeditionGuide.open) expeditionGuide.close();
  onlineProblem = '';
  renderOnlinePanel();
  if (!onlinePanel.open) onlinePanel.showModal();
}

function renderOnlinePanel() {
  const heading = '<div class="eyebrow">Orvendral</div><h2 id="online-title">Jugar en línea</h2>';
  const error = `<p class="online-error" role="status">${esc(onlineProblem)}</p>`;
  const back = '<button class="ghost" type="button" data-home="open">Inicio</button><button class="ghost" type="button" data-online="close">Cerrar</button>';
  if (onlineRoom) {
    const {code, members, seat, mode} = onlineRoom;
  onlinePanel.innerHTML = `${heading}<p>Código de sala <strong>${code}</strong> · ${mode.toUpperCase()} · ${onlineRoom.settings.dungeon} · ${onlineRoom.settings.rules}</p>
      <ol>${members.map((entry,i)=>`<li>${onlineRoom.settings.teamPlay?teamName(i)+" · ":""}${esc(entry.name)} · ${esc(G.HEROES[entry.hero].name)}${i===seat?' (usted)':''}</li>`).join('')}</ol>
      ${onlineRoom.settings.teamPlay ? '<p>Los puestos 1 y 3 forman el equipo A, los puestos 2 y 4 el equipo B. La pareja gana con tres núcleos o dos torres rivales destruidas.</p>' : !onlineRoom.state ? '<p>Entre dos y cuatro jugadores. Cada jugador elige un héroe distinto.</p>' : ''}
      ${onlineRoom.linked?'<p>Asiento guardado en su cuenta.</p>':''}
      ${error}<div class="btnrow">
      <button type="button" data-online="copy">Copiar invitación</button>
      ${!onlineRoom.state && seat === 0 ? `<button class="primary" type="button" data-online="start" ${members.length < (onlineRoom.settings.teamPlay?4:2)?'disabled':''}>Iniciar expedición</button>` : ''}
      <button class="ghost" type="button" data-online="leave">Salir de la sala en este dispositivo</button>${back}</div>`;
    return;
  }
  const code = roomCodePattern.test(invitation) ? invitation : lastRoomCode();
  onlinePanel.innerHTML = `${heading}<p>Cree una sala privada o use el código que le compartieron.</p>
    
    <form id="online-form">
      <label class="formlabel" for="online-name">Nombre de jugador</label>
      <input id="online-name" name="name" maxlength="32" autocomplete="nickname" value="${esc(profile?.name || '')}" ${profile?'readonly':''}>
      ${heroPicker('Héroe', 'hero', 'nahala')}
      <label class="formlabel" for="online-mode">Modo al crear la sala</label>
      <select id="online-mode" name="mode"><option value="pve">PvE · Expedición</option><option value="pvp">PvP · Rivalidad</option><option value="teams">2 contra 2 · cuatro jugadores</option></select>
      <label class="formlabel" for="online-dungeon">Tipo de mazmorra al crear la sala</label>
      <select id="online-dungeon" name="dungeon"><option value="build">Autoconstrucción</option><option value="hidden">Niebla de Guerra</option><option value="prepared">Todo Visible</option></select>
      <label class="formlabel" for="online-rules">Comportamiento de las criaturas</label>
      <select id="online-rules" name="rules"><option value="classic">Clásica</option><option value="living">Mazmorra viva (solo PvE)</option><option value="advanced">Avanzada</option></select>
      <label class="formlabel" for="online-code">Código al unirse o reconectar</label>
      <input id="online-code" name="code" value="${esc(code)}" maxlength="10" autocapitalize="characters" autocomplete="off">
      ${error}<div class="btnrow">
        <button class="primary" type="button" data-online="create">Crear sala</button>
        <button type="submit" data-online="join">Entrar o reconectar</button>${back}
      </div>
    </form>`;
}

function resetOnlineControls(keepPvpDraft = false) {
  selected = [];
  if (!keepPvpDraft) { pvpSelected = []; pvpPair = false; }
  handPick = null; handRotation = 0;
  portalMode = false; portalTarget = null;
  swapPicking = false; skillPortal = null;
  modal = null; marketSelection = null;
}

function acceptRoom(room) {
  if (onlineRoom && onlineRoom.code === room.code && onlineRoom.revision >= room.revision) return;
  const prior = onlineRoom;
  const wasPlaying = !!onlineRoom?.state;
  const keepDraft = wasPlaying && state?.battle?.type === 'pvp' && room.state?.battle?.type === 'pvp'
    && state.battle.phase === room.state.battle.phase && state.battle.hit === room.state.battle.hit
    && state.battle.actor === room.state.battle.actor;
  onlineRoom = room;
  if (room.state) {
    window.orvendralOnlineSeat = room.seat;
    state = room.state;
    resetOnlineControls(keepDraft);
    try { render(); } catch (err) { onlineRoom = prior; throw err; }
    if (onlinePanel.open) renderOnlinePanel();
    if (!wasPlaying && onlinePanel.open) onlinePanel.close();
    if (!wasPlaying) centerHero();
  } else {
    renderOnlineStatus();
    if (onlinePanel.open) renderOnlinePanel();
  }
}

function enterOnline(session, room) {
  onlineLocalState = state;
  onlineSession = session;
  rememberSeat(session);
  clearTimeout(aiTimer);
  acceptRoom(room);
  if (homeDialog.open) homeDialog.close();
  if (!room.state && !onlinePanel.open) showOnlinePanel();
}

function leaveOnline(keepSeat = false) {
  if (!keepSeat && !profile) try { localStorage.removeItem('orvendral-last-room'); if (onlineRoom.linked) localStorage.removeItem('orvendral-seat-'+onlineSession.code); } catch {}
  onlineSession = null; onlineRoom = null;
  state = onlineLocalState; onlineLocalState = null;
  delete window.orvendralOnlineSeat;
  resetOnlineControls();
  lastBounds = null;
  if (onlinePanel.open) onlinePanel.close();
  render();
}

async function performLobby(action) {
  if (onlinePending) return;
  onlinePending = true;
  onlineProblem = '';
  try {
    if (action === 'start') {
      const session = onlineSession;
      const room = await roomRequest('/' + session.code + '/start', {}, session);
      if (session === onlineSession) acceptRoom(room);
      return;
    }
    const form = Object.fromEntries(new FormData($('#online-form')));
    const code = form.code.trim().toUpperCase();
    if (action === 'join' && !roomCodePattern.test(code)) throw Error('Escribe el código de diez caracteres.');
    const saved = action === 'join' && storedSeat(code);
    if (saved) {
      const session = { code, token: saved };
      enterOnline(session, await roomRequest('/' + code, undefined, session));
      return;
    }
    const payload = await roomRequest(action === 'create' ? '' : '/' + code + '/join', form, null);
    const { token, ...room } = payload;
    enterOnline({ code: room.code, token }, room);
  } catch (err) {
    onlineProblem = err.message;
    const status = onlinePanel.querySelector('.online-error');
    if (status) status.textContent = onlineProblem;
  } finally { onlinePending = false; }
}

function renderOnlineStatus() {
  onlineStatus.hidden = !onlineRoom;
  if (!onlineRoom) { onlineStatus.innerHTML = ''; return; }
  const actor = onlineRoom.state ? onlineActor() : null;
  const turn = actor === null ? 'Esperando jugadores' : state.winner !== null ? 'Expedición finalizada'
    : actor === onlineRoom.seat ? 'Su turno' : 'Turno de ' + onlineRoom.members[actor].name;
  const myTurn = onlineRoom.state && actor === onlineRoom.seat && state.winner === null;
  const endControl = myTurn && !G.blocked(state)
    ? '<button type="button" class="small primary" data-a="end">Terminar turno</button>' : '';
  let hint = turn;
  if (myTurn && G.blocked(state)) hint = state.battle ? 'Resuelva el combate antes de terminar.' :
    'Resuelva la elección pendiente antes de terminar.';
  if (pendingMove) hint = pendingMove.finish ? 'Movimiento en curso. Turno por finalizar…' : 'Confirmando movimiento…';
  onlineStatus.innerHTML = `<button class="small" type="button" data-online="open">Sala ${onlineRoom.code}</button>
    <span role="status">${esc(onlineProblem || hint)}</span>${endControl}`;
}

async function pollRoom(wait = true) {
  if (!onlineSession || onlinePending || onlinePolling) return;
  onlinePolling = true;
  const session = onlineSession;
  try {
    const room = await roomRequest('/' + session.code + (wait && onlineRoom ? '?after='+onlineRoom.revision : ''), undefined, session);
    if (session !== onlineSession || onlinePending) return;
    if (onlineProblem) { onlineProblem = ''; renderOnlineStatus(); }
    acceptRoom(room);
  } catch {
    if (session === onlineSession) {
      onlineProblem = 'Conexión interrumpida. Reconectando…';
      renderOnlineStatus();
    }
  } finally { onlinePolling = false; }
}

function commandFor(button) {
  const { a, i, id, from, type, x, y, use, flee, where } = button.dataset;
  let items = [...selected];
  if (a === 'applyAutoForge') items = [...document.querySelectorAll('#modalroot input[name=fusionPair]:checked')].map(input => Number(input.value));
  if (a === 'pv-ready') items = [...pvpSelected];
  return {
    action: a, revision: onlineRoom.revision, items, from, type, where,
    index: a === 'place' ? handPick : a === 'marketReceive' ? marketSelection : i === 'none' ? null : i === undefined ? undefined : Number(i),
    x: x === undefined ? undefined : Number(x), y: y === undefined ? undefined : Number(y),
    rotation: handRotation, portal: skillPortal,
    id: a === 'confirmPortal' ? portalTarget : id === 'stop' ? null : id,
    use: use === 'yes' || flee === 'yes', pair: pvpPair
  };
}

async function sendJugada(button, extra = {}) {
  const action = extra.action || button.dataset.a;
  if (onlinePending) {
    if (action === 'end' && pendingMove && pendingMove.session === onlineSession) {
      pendingMove.finish = true;
      renderOnlineStatus();
    }
    return;
  }
  if (onlineActor() !== onlineRoom.seat) return;
  onlinePending = true;
  const session = onlineSession;
  const movement = action === 'move' ? {session, turn:state.turn, finish:false} : null;
  pendingMove = movement;
  if (movement) renderOnlineStatus();
  let confirmed = false;
  try {
    const command = action === 'end' ? {action, revision:onlineRoom.revision, items:[]} : {...commandFor(button), ...extra};
    const room = await roomRequest('/' + session.code + '/action', command, session);
    if (session !== onlineSession) return;
    acceptRoom(room);
    confirmed = true;
    if (['move','end','confirmPortal','returnBase'].includes(button.dataset.a)) centerHero();
  } catch (err) {
    if (session === onlineSession) toast(err.message);
  } finally {
    pendingMove = null;
    onlinePending = false;
    if (session === onlineSession) renderOnlineStatus();
  }
  if (confirmed && movement?.finish && session === onlineSession && state.turn === movement.turn
      && state.active === onlineRoom.seat && !G.blocked(state)) {
    await sendJugada(button, {action:'end'});
  }
}

// Intercepta las jugadas antes de los manejadores locales. Las selecciones se quedan en el navegador.
window.addEventListener('click', event => {
  const online = event.target.closest('[data-online]');
  if (online) {
    event.stopImmediatePropagation();
    const action = online.dataset.online;
    if (action === 'open') showOnlinePanel();
    if (action === 'close') onlinePanel.close();
    if (action === 'leave') leaveOnline();
    if (action === 'start' || action === 'create') void performLobby(action);
    if (action === 'copy') {
      const link = onlineUrl(onlineRoom.code);
      const status = onlinePanel.querySelector('.online-error');
      navigator.clipboard?.writeText(link).then(() => { status.textContent = 'Invitación copiada.'; },
        () => { status.textContent = link; });
      if (!navigator.clipboard) status.textContent = link;
    }
    return;
  }
  const animatedGuide = event.target.closest('[data-guide-animated]');
  if (animatedGuide) {
    event.stopImmediatePropagation();
    if (typeof openExpeditionGuide === 'function') openExpeditionGuide();
    return;
  }
  if (!onlineSession) return;

  const refinement = event.target.closest('[data-refine]');
  if (refinement) {
    const kind = refinement.dataset.refine;
    if (onlineRoom?.state && onlineActor() === onlineRoom.seat && kind === 'openTransmute') return;
    event.stopImmediatePropagation();
    if (refinement.disabled || !onlineRoom?.state || onlineActor() !== onlineRoom.seat) return;
    if (kind === 'fuse' || kind === 'transmute') {
      void sendJugada(refinement, {
        action: kind === 'fuse' ? 'forge' : 'transmute',
        items: refinement.dataset.indices.split(',').map(Number)
      });
    }
    return;
  }

  const advanced = event.target.closest('[data-advanced]');
  if (advanced) {
    event.stopImmediatePropagation();
    if (onlineActor() !== onlineRoom.seat || onlinePending) return;
    const battle = state.battle;
    const items = [...(battle.shieldIndices || [])];
    let pair = !!battle.shieldPair;
    if (advanced.dataset.advanced === 'shield') {
      const index = Number(advanced.dataset.i);
      const at = items.indexOf(index);
      if (at < 0) items.push(index); else items.splice(at, 1);
    } else pair = !pair;
    void sendJugada(advanced, { action: 'advancedSelect', items, pair });
    return;
  }

  const ambush = event.target.closest('[data-ambush]');
  if (ambush) {
    event.stopImmediatePropagation();
    if (onlineActor() !== onlineRoom.seat || onlinePending) return;
    const action = ({roll:'ambushRoll',blood:'ambushBlood',resolve:'ambushResolve',next:'ambushNext'})[ambush.dataset.ambush];
    if (action) void sendJugada(ambush, { action });
    return;
  }

  const reward = event.target.closest('[data-reward]');
  if (reward) {
    event.stopImmediatePropagation();
    if (onlineActor() !== onlineRoom.seat || onlinePending) return;
    if (reward.dataset.reward === 'choose') {
      void sendJugada(reward, { action: 'rewardChoose', type: reward.dataset.type });
    } else {
      void sendJugada(reward, { action: 'rewardReplace', where: reward.dataset.where,
        index: reward.dataset.i === undefined ? undefined : Number(reward.dataset.i) });
    }
    return;
  }

  const button = event.target.closest('[data-a]');
  if (!button || button.disabled) return;
  const action = button.dataset.a;
  if (!onlineRoom?.state) {
    event.stopImmediatePropagation();
    showOnlinePanel();
    return;
  }
  if (roomActions.has(action)) {
    event.stopImmediatePropagation();
    if (onlineActor() === onlineRoom.seat) void sendJugada(button);
    return;
  }
  if (['start','new','import','export','aiPause','aiStep','aiSpeed','pv-view'].includes(action)
      || (onlineActor() !== onlineRoom.seat && !viewActions.has(action))) {
    event.stopImmediatePropagation();
  }
}, true);

onlinePanel.addEventListener('submit', event => {
  event.preventDefault();
  void performLobby('join');
});
onlinePanel.addEventListener('change', event => {
  if (event.target.id !== 'online-mode') return;
  const living = onlinePanel.querySelector('#online-rules option[value="living"]');
  if (!living) return;
  living.disabled = event.target.value !== 'pve';
  if (living.disabled && onlinePanel.querySelector('#online-rules').value === 'living') {
    onlinePanel.querySelector('#online-rules').value = 'classic';
  }
});

const localSchedule = scheduleAI;
scheduleAI = function() { if (!onlineSession) localSchedule(); };
const localSave = save;
save = function() { if (!onlineSession) localSave(); };
const previousBaseViewer = localBaseViewer;
localBaseViewer = function() { return onlineRoom?.state ? onlineRoom.seat : previousBaseViewer(); };
const localRenderModal = renderModal;
renderModal = function() {
  const battle = state?.battle;
  const canWatchDuel = battle?.type === 'pvp' && battle.phase === 'result' && battle.participants.includes(onlineRoom?.seat);
  const privateTurnPending = state?.supplyQueue?.length || state?.rewardChoice;
  if (onlineRoom?.state && (battle && !canWatchDuel || privateTurnPending)
      && onlineActor() !== onlineRoom.seat) {
    const title = battle?.type === 'pvp' ? 'Duelo en curso' : 'Resolución en curso';
    $('#modalroot').innerHTML = `<div class="overlay"><section class="modal center" role="dialog" aria-modal="true" aria-label="${title}">
      <h2>${title}</h2>
      <p>${esc(onlineRoom.members[onlineActor()].name)} está resolviendo su jugada.</p>
      <button class="small ghost" type="button" data-online="open">Ver sala</button></section></div>`;
    return;
  }
  localRenderModal();
  if (onlineRoom?.state && state.winner !== null) {
    $('#modalroot').querySelectorAll('[data-a=new],[data-a=export]').forEach(button=>button.remove());
    $('#modalroot').querySelector('.modal')?.insertAdjacentHTML('beforeend',
      '<button class="primary" type="button" data-online="open">Ver sala</button>');
  }
};

const renderLocal = render;
render = function() {
  renderLocal();
  renderOnlineStatus();
  if (!onlineRoom?.state) return;
  $('#app').querySelectorAll('[data-a=new],[data-a=import],[data-a=export],[data-online=open]').forEach(button => button.remove());
  const footer = $('#app .footnote');
  if (footer) footer.textContent = 'Orvendral Online · ' + onlineRoom.mode.toUpperCase();
  if (onlineActor() !== onlineRoom.seat) {
    $('#app').querySelectorAll('[data-a]').forEach(button => {
      if (!viewActions.has(button.dataset.a)) button.disabled = true;
    });
    $('#app .leftcol')?.setAttribute('hidden', '');
    $('#app .hand-section')?.setAttribute('hidden', '');
    $('#app .rightcol .control')?.setAttribute('hidden', '');
  }
};

async function watchRoom() {
  try { await pollRoom(); }
  finally { setTimeout(watchRoom, onlineProblem ? 1250 : 200); }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) void pollRoom(false); });
window.addEventListener('online', () => void pollRoom(false));
const homeDialog = document.createElement('dialog');
homeDialog.id = 'orvendral-home';
homeDialog.setAttribute('aria-labelledby','home-title');
document.body.append(homeDialog);

let homeIntroShown = false;
function showHome() {
  if (onlinePanel.open) onlinePanel.close();
  clearTimeout(aiTimer);
  const local = onlineSession ? onlineLocalState : state;
  const code = onlineSession?.code || lastRoomCode();
  const resumeRoom = roomCodePattern.test(code) && (onlineSession || storedSeat(code));
  homeDialog.innerHTML = `<div class="home-banner"><picture>
    ${homeIntroShown ? '' : '<source media="(prefers-reduced-motion: no-preference)" srcset="/orvendral-inicio.gif">'}
    <img alt="Orvendral" src="${coverLogo}"></picture></div>
    <h2 id="home-title">Menú principal</h2>
    <div class="home-links">${profile
      ? `<strong>${esc(profile.name)}</strong><button data-home="profile">Mi perfil</button><button data-home="signout">Cerrar sesión</button>`
      : '<button data-home="signin">Iniciar sesión</button><button data-home="register">Crear cuenta</button>'}</div>
    <div class="home-modes">
      <button data-home="pve"><strong>Expedición PvE</strong><small>Explore y combata criaturas.</small></button>
      <button data-home="pvp"><strong>Rivalidad PvP</strong><small>Duelos entre héroes y asedios.</small></button>
      <button data-home="teams"><strong>2 contra 2</strong><small>Dos equipos comparten la victoria.</small></button>
    </div><div class="home-links">
      <button data-home="online">Salas en línea</button>
      ${local?'<button data-home="resume-local">Continuar partida local</button>':''}
      ${resumeRoom?'<button class="primary" data-home="resume-room">Volver a mi sala</button>':''}
      <button class="ghost" data-home="tutorial">Tutorial animado</button>
    </div><p role="status"></p>`;
  homeIntroShown = true;
  homeDialog.querySelector('.home-banner').style.backgroundImage = `linear-gradient(#101a1480,#101a14bf),url("${coverArt}")`;
  if (!homeDialog.open) homeDialog.showModal();
}
const rollPercent = new Intl.NumberFormat('es-AR', {
  style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2
});
const profileSlots = [
  ['Fondos de perfil', 'Paisajes, ciudades, bosques, castillos y cielos de otros mundos.', 'Sin fondo'],
  ['Ornamentos adicionales', 'Alas, coronas, aureolas, cadenas y cristales para acompañar el retrato.', 'Sin ornamento'],
  ['Placas de nombre', 'Diseños para presentar el nombre, el título, el nivel y el rango del jugador.', 'Sin placa'],
  ['Insignias y emblemas', 'Medallas, escudos y trofeos para mostrar los logros del jugador.', 'Sin insignias']
];
function frameLabel(design) {
  return design.name + ' (' + design.tier + ')';
}
function profilePreview(hero, design) {
  const overlay = design ? `<svg aria-hidden="true" viewBox="${design.clip.join(' ')}" preserveAspectRatio="none">
    <image href="${design.sheet}" width="1536" height="1024"/></svg>` : '';
  const proportion = design && design.sheet !== '/marcos.webp' ? ` style="aspect-ratio:${design.clip[2]}/${design.clip[3]}"` : '';
  return `<div class="avatar-preview"${proportion}><img src="${A[hero]}" alt="${esc(G.HEROES[hero].name)}">${overlay}</div>`;
}
async function openPortraitProfile() {
  const key = profile.key;
  homeDialog.innerHTML = '<section id="portrait-profile"><h2 id="home-title">Mi perfil</h2><p role="status">Cargando…</p><button data-home="open">Volver</button></section>';
  const pane = homeDialog.querySelector('#portrait-profile');
  async function request(body) {
    const response = await fetch('/api/profile',{method:body?'POST':'GET',cache:'no-store',
      headers:{'X-Orvendral-Session':key,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const data = await response.json();
    if (!response.ok) { if (data.clock && pane.isConnected) updateClock(data.clock); throw Error(data.error || 'No se pudo abrir el perfil.'); }
    return data;
  }
  let timer;
  function updateClock(clock) {
    clearInterval(timer);
    const deadline = performance.now() + Math.max(0,clock.resetAt-clock.now);
    const tick = () => {
      if (!pane.isConnected) {clearInterval(timer);return;}
      const seconds = Math.max(0,Math.ceil((deadline-performance.now())/1000));
      const left = seconds ? clock.remaining : 2;
      const time = [Math.floor(seconds/3600),Math.floor(seconds%3600/60),seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
      pane.querySelector('[data-frame-time]').textContent = 'Tiradas disponibles: '+left+' de 2.'+(seconds?' Se renuevan en '+time+'.':'');
      pane.querySelector('[data-roll-frame]').disabled = left===0;
      if (!seconds) clearInterval(timer);
    };
    timer=setInterval(tick,1000); tick();
  }
  function draw({look,catalog,counts,clock},message='') {
    if (!pane.isConnected) return;
    const roll = look.lastRoll;
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    pane.innerHTML = `<h2 id="home-title">Perfil de ${esc(profile.name)}</h2>
      <div class="profile-layout"><div id="avatar-sample">${profilePreview(look.hero,catalog[look.frame])}</div>
      <form><fieldset class="hero-picker"><legend>Retrato</legend><div class="hero-grid">
      ${Object.entries(G.HEROES).map(([id,h])=>`<label class="hero-option"><input type="radio" name="portrait" value="${id}" ${id===look.hero?'checked':''}><span class="hero-face"><span class="hero-art" style="background-image:var(--portrait-${id})"></span><strong class="hero-caption">${esc(h.name)}</strong></span></label>`).join('')}
      </div></fieldset><label>Marcos de perfil <select name="frame"><option value="">Sin marco</option>${look.collection.filter(f=>catalog[f]).map(f=>`<option value="${f}" ${f===look.frame?'selected':''}>${esc(frameLabel(catalog[f]))}</option>`).join('')}</select></label>
      <button class="primary" type="submit">Guardar apariencia</button></form></div>
      <p>${roll?'Última tirada: '+roll.dice.join(' + ')+' = '+(roll.dice[0]+roll.dice[1])+'. '+(roll.frame?'Marco '+esc(frameLabel(catalog[roll.frame]))+'.':'Sin premio.'):'Tire dos dados para descubrir marcos.'}</p>
      <p data-frame-time></p><button type="button" data-roll-frame>Tirar 2 dados</button>
      <details><summary>Probabilidades por tirada</summary>${['ninguno','gris','azul','violeta','cobre','dorado'].map(f=>`<div>${f==='ninguno'?'Sin marco':f}: ${rollPercent.format(counts[f] / total)}</div>`).join('')}</details>
      <section aria-label="Otras configuraciones del perfil" class="profile-slots">
        ${profileSlots.map(([title, description, empty]) => `<div class="profile-slot">
          <h3>${title}</h3><p>${description}</p><small>${empty} · Espacio reservado</small>
        </div>`).join('')}
      </section>
      <p role="status">${message}</p><button data-home="open">Volver a Inicio</button>`;
    updateClock(clock);
    const form = pane.querySelector('form');
    form.onchange = () => {pane.querySelector('#avatar-sample').innerHTML=profilePreview(form.elements.portrait.value,catalog[form.elements.frame.value]);};
    async function submit(body) {
      if (pane.dataset.busy) return;
      pane.dataset.busy='1';
      const selectedHero=form.elements.portrait.value, selectedFrame=form.elements.frame.value;
      try {
        const result=await request(body);
        draw(result,body.action==='equip'?'Apariencia guardada.':'Tirada guardada.');
        if (body.action==='roll' && pane.isConnected) {
          const next=pane.querySelector('form');
          next.elements.portrait.value=selectedHero;
          next.elements.frame.value=selectedFrame;
          next.onchange();
        }
      } catch(err) { pane.querySelector('[role=status]').textContent=err.message; }
      finally { delete pane.dataset.busy; }
    }
    form.onsubmit=e=>{e.preventDefault();submit({action:'equip',hero:form.elements.portrait.value,frame:form.elements.frame.value||null});};
    pane.querySelector('[data-roll-frame]').onclick=()=>submit({action:'roll'});
  }
  try { draw(await request()); } catch(err) { pane.querySelector('[role=status]').textContent=err.message; }
}
const scheduleFromBoard = scheduleAI;
scheduleAI = function() { if (!homeDialog.open) scheduleFromBoard(); };
let homeMode = null;
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-home]');
  if (!button) return;
  const action = button.dataset.home;
  if (action === 'open') return showHome();
  if (action === 'profile') return openPortraitProfile();
  if (action === 'signin' || action === 'register') {
    const register = action === 'register';
    const label = register ? 'Crear cuenta' : 'Iniciar sesión';
    homeDialog.innerHTML = `<h2 id="home-title">${label}</h2>
      <form id="home-access" data-operation="${action}">
      <label>Nombre de usuario<input name="username" required maxlength="48" autocomplete="username"></label>
      <label>Contraseña<input type="password" name="password" required minlength="8" maxlength="128"
        autocomplete="${register?'new-password':'current-password'}"></label>
      ${register?'<small>Use al menos ocho caracteres.</small>':''}
      <div class="home-links"><button type="submit" class="primary">${label}</button>
      <button type="button" data-home="open">Volver</button></div><p role="status"></p></form>`;
    homeDialog.querySelector('input').focus();
    return;
  }
  if (action === 'signout') {
    const key = profile.key;
    if (onlineSession) leaveOnline(true);
    profile = null;
    storeProfile();
    showHome();
    await fetch('/api/account/logout',{method:'POST',headers:{'X-Orvendral-Session':key}}).catch(()=>{});
    return;
  }
  if (action === 'tutorial') return openExpeditionGuide();
  if (['pve','pvp','teams'].includes(action)) {
    homeMode = action;
    const title = {pve:'Expedición PvE',pvp:'Rivalidad PvP',teams:'2 contra 2'}[action];
    homeDialog.innerHTML = `<h2 id="home-title">${title}</h2><div class="home-links">
      <button class="primary" data-home="local">Jugar en este dispositivo</button>
      <button data-home="network">Jugar en línea</button>
      <button class="ghost" data-home="open">Volver</button></div>`;
    homeDialog.querySelector('button').focus();
    return;
  }
  if (action === 'resume-room' && !onlineSession) {
    const code = lastRoomCode(), session = {code,token:storedSeat(code)};
    button.disabled = true;
    try {
      const room = await roomRequest('/'+code,undefined,session);
      if (homeDialog.contains(button) && homeDialog.open) enterOnline(session,room);
    } catch (err) { homeDialog.querySelector('[role=status]').textContent = err.message; }
    finally { button.disabled = false; }
    return;
  }
  homeDialog.close();
  if (action === 'online' || action === 'network' || action === 'resume-room') {
    if (action === 'network' && onlineSession) leaveOnline(true);
    if (action !== 'resume-room' || !onlineRoom?.state) showOnlinePanel();
    if (action === 'network' && !onlineRoom) {
      const select = onlinePanel.querySelector('[name=mode]');
      select.value = homeMode;
      select.dispatchEvent(new Event('change',{bubbles:true}));
    }
    return;
  }
  if (onlineSession) leaveOnline(true);
  modal = action === 'local' ? 'new' : null;
  if (action === 'local') { setupCombat = homeMode; wizardStep = 1; }
  render();
});
homeDialog.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id !== 'home-access') return;
  event.preventDefault();
  const submit = form.querySelector('[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const response = await fetch('/api/account/'+form.dataset.operation,{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'No se pudo acceder.');
    if (!form.isConnected) return;
    if (onlineSession) leaveOnline(true);
    profile = data;
    storeProfile();
    showHome();
  } catch(err) { form.querySelector('[role=status]').textContent = err.message; }
  finally { submit.disabled = false; }
});
homeDialog.addEventListener('cancel',event => {
  event.preventDefault();
  showHome();
});
if (profile) {
  const savedKey=profile.key;
  fetch('/api/account/session',{headers:{'X-Orvendral-Session':savedKey},cache:'no-store'}).then(response=>{
    if (profile?.key!==savedKey) return;
    if (response.ok) storeProfile();
    if (response.status===401) {profile=null;storeProfile();if(homeDialog.open) showHome();}
  }).catch(()=>{});
}
void watchRoom();
render();
if (roomCodePattern.test(invitation)) {
  const token = storedSeat(invitation);
  showOnlinePanel();
  if (token) {
    const session = {code:invitation,token};
    roomRequest('/'+invitation,undefined,session).then(room => {
      if (onlinePanel.open && !onlineSession && !onlinePending) enterOnline(session,room);
    }).catch(() => {});
  }
} else showHome();
