export const activeSeat = state => state.supplyQueue?.length ? state.supplyQueue[0].owner
  : state.rewardChoice ? state.rewardChoice.owner
  : ['pvp', 'ambush'].includes(state.battle?.type) ? state.battle.actor : state.active;

const normal = {
  place: (G, s, a) => G.place(s, a.index, a.rotation, a.x, a.y),
  roll: (G, s) => G.rollMove(s),
  move: (G, s, a) => G.move(s, a.id),
  end: (G, s) => G.end(s),
  battle: (G, s) => G.begin(s),
  heal: (G, s, a) => G.heal(s, a.items),
  curse: (G, s) => G.curse(s),
  replaceCurse: (G, s, a) => G.curse(s, a.id),
  craft: (G, s) => G.craft(s),
  drain: (G, s) => G.drain(s),
  returnBase: (G, s) => G.returnBase(s),
  transmute: (G, s, a) => G.transmute(s, a.items, a.type),
  swapTiles: (G, s, a) => G.swapTiles(s, a.portal, a.id),
  forge: (G, s, a) => G.forge(s, a.items),
  applyAutoForge: (G, s, a) => G.autoForge(s, a.items),
  dropItems: (G, s, a) => G.dropItems(s, a.items),
  takeGroundLoot: (G, s, a) => G.takeGroundLoot(s, a.index),
  rest: (G, s) => G.rest(s),
  confirmPortal: (G, s, a) => G.portal(s, a.id),
  core: (G, s, a) => G.pickCore(s, a.items),
  deposit: (G, s) => G.deposit(s),
  transfer: (G, s, a) => G.transfer(s, a.index, a.from),
  swap: (G, s, a) => G.swapReserve(s, a.items[0], a.index),
  tradeTo: (G, s, a) => G.trade(s, a.items, a.type),
  marketReceive: (G, s, a) => G.trade(s, [a.index], a.type),
  deleteReserve: (G, s, a) => G.discardReserve(s, a.index),
  supplyDiscard: (G, s, a) => G.supply.resolve(s, a.from, a.index),
  supplySkip: (G, s) => G.supply.resolve(s, 'skip')
};

const monsters = {
  attack: (G, s, a) => G.attack(s, a.items),
  flee: (G, s) => G.flee(s),
  lullaby: (G, s) => G.lullaby(s),
  bloodDie: (G, s, a) => G.bloodDie(s, a.index)
};

const tower = {
  towerAttack: (G, s, a) => G.tower.attack(s, a.items),
  towerNext: (G, s) => G.tower.next(s),
  towerFlee: (G, s) => G.tower.flee(s),
  bloodDie: monsters.bloodDie
};

const pvp = {
  'pv-arrullo': (G, s, a) => G.pvp.opening(s, a.use),
  'pv-ready': (G, s, a) => {
    if (s.battle.phase === 'offense') return G.pvp.offense(s, a.items);
    if (s.battle.phase === 'defense') return G.pvp.defend(s, a.items, a.pair);
    return G.pvp.healBetween(s, a.items);
  },
  'pv-blood': (G, s, a) => G.pvp.blood(s, a.index),
  'pv-advance': (G, s) => G.pvp.advance(s),
  'pv-decision': (G, s, a) => G.pvp.decision(s, a.use),
  'pv-escape': (G, s, a) => G.pvp.escape(s, a.id)
};

const ambush = {
  ambushRoll: (G, s) => G.ambush.roll(s),
  ambushBlood: (G, s, a) => G.ambush.blood(s, a.index),
  ambushResolve: (G, s) => G.ambush.result(s),
  ambushNext: (G, s) => G.ambush.advance(s),
  advancedSelect: (G, s, a) => G.advanced.select(s, a.items, a.pair)
};

const rewards = {
  rewardChoose: (G, s, a) => G.rewards.choose(s, a.type),
  rewardReplace: (G, s, a) => G.rewards.replace(s, a.where, a.index)
};

function validate(a) {
  const index = n => Number.isInteger(n) && n >= 0 && n < 100;
  const coord = value => typeof value === 'string' && /^-?\d{1,3},-?\d{1,3}$/.test(value);
  if (!Array.isArray(a.items) || a.items.length > 10 || !a.items.every(index)
      || new Set(a.items).size !== a.items.length
      || (a.index !== undefined && a.index !== null && !index(a.index))
      || (a.id !== undefined && a.id !== null && !coord(a.id))
      || (a.portal !== undefined && a.portal !== null && !coord(a.portal))
      || (a.from !== undefined && !['reserve', 'inventory', 'inv', 'skip'].includes(a.from))
      || (a.where !== undefined && !['hero', 'base', 'discard'].includes(a.where))
      || (a.type !== undefined && !['sword', 'book', 'shield', 'potion'].includes(a.type))
      || (a.use !== undefined && typeof a.use !== 'boolean')
      || (a.pair !== undefined && typeof a.pair !== 'boolean')) throw Error('Jugada inválida.');
  if (a.action === 'place' && (!index(a.index) || ![0,90,180,270].includes(a.rotation)
      || ![a.x,a.y].every(n => Number.isInteger(n) && Math.abs(n) <= 160))) throw Error('Loseta inválida.');
  if (['transfer','swap','marketReceive','takeGroundLoot','deleteReserve','bloodDie','pv-blood'].includes(a.action)
      && !index(a.index)) throw Error('Selecciona un objeto o dado válido.');
  if (a.action === 'transfer' && !['reserve','inventory'].includes(a.from)) throw Error('Origen inválido.');
}

export function applyAction(G, state, command) {
  validate(command);
  const b = state.battle;
  const table = state.supplyQueue?.length ? normal
    : state.rewardChoice ? rewards
    : b?.type === 'pvp' ? pvp
    : b?.type === 'ambush' ? ambush
    : b?.type === 'patrol' ? {}
    : b?.type === 'tower' ? tower
    : b ? monsters
    : state.pending.length ? { loot: (engine, s, a) => engine.resolveLoot(s, a.index) } : normal;
  if (!Object.hasOwn(table, command.action)) throw Error('Esa acción no está disponible en esta fase.');
  table[command.action](G, state, command);
}
