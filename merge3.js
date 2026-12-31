// merge3.js — two tabs (or a form and a sync) changed the same saved thing: put both changes together.
// base = what this tab last knew was saved, mine = what it wants to save, theirs = what is saved right now.
// Only you changed it: yours. Only they did: theirs. Both, in different places: both. Both, in the same place: yours.
// Something one side removed and the other side edited stays. Pure functions, no DOM, no storage.

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const SETS = new Set(['liftIds', 'seasonsSeen', 'plates']);      // lists of plain values where each value stands on its own
const ROWS = new Set(['work', 'ramp', 'drop']);                  // sets of one lift: the position is the identity

export function equal(a, b) {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => equal(x, b[i]));
  const ks = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of ks) if (!equal(a[k], b[k])) return false;
  return true;
}
const idOf = (e, key) => (isObj(e) ? (e.id ?? e.liftId ?? undefined) : SETS.has(key) ? e : undefined);
const eventKey = (e) => (isObj(e) && e.id === undefined && e.ts !== undefined ? `${e.type}-${e.liftId}-${e.ts}` : undefined);
/** Map of id → element, or null when this list has no usable ids. */
function byId(list, key) {
  const m = new Map();
  for (const e of list || []) { const id = eventKey(e) ?? idOf(e, key); if (id === undefined || m.has(id)) return null; m.set(id, e); }
  return m;
}

export function merge3(base, mine, theirs, key) {
  if (equal(theirs, base) || equal(mine, theirs)) return mine;
  if (equal(mine, base)) return theirs;
  if (mine === undefined) return theirs;
  if (theirs === undefined) return mine;
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {}, out = {};
    new Set([...Object.keys(mine), ...Object.keys(theirs)]).forEach((k) => { const v = merge3(b[k], mine[k], theirs[k], k); if (v !== undefined) out[k] = v; });
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b = Array.isArray(base) ? base : [];
    if (ROWS.has(key)) {
      if (!b.length && mine.length !== theirs.length) return mine;
      // A set added at the end on one side: the other side's changes to the sets before it still count.
      let n = mine.length === b.length ? theirs.length : mine.length;
      const long = mine.length > theirs.length ? mine : theirs;
      for (let i = long.length - 1; i >= n; i--) if (!equal(long[i], b[i])) n = i + 1; // taken off on one side, changed on the other: it stays
      return Array.from({ length: n }, (_, i) => merge3(b[i], mine[i], theirs[i]) ?? mine[i] ?? theirs[i]);
    }
    const B = byId(b, key), M = byId(mine, key), T = byId(theirs, key);
    if (!B || !M || !T) return mine;
    const moved = !equal([...M.keys()], [...B.keys()]);
    const order = moved ? [...M.keys(), ...[...T.keys()].filter((k) => !M.has(k))] : [...T.keys(), ...[...M.keys()].filter((k) => !T.has(k))];
    return order.map((k) => merge3(B.get(k), M.get(k), T.get(k))).filter((x) => x !== undefined);
  }
  return mine;
}

export const draftDone = (d) => !!d && !!d.lifts && Object.values(d.lifts).some((l) => l && ['work', 'ramp', 'drop'].some((k) => (l[k] || []).some((s) => s && s.done)));
/** Did both sides change the same thing to something else? */
export const clash = (base, mine, theirs) => !equal(merge3(base, mine, theirs), merge3(base, theirs, mine));
/** The unfinished workout. A tab that has nothing ticked never replaces one that has. */
export function mergeDraft(base, mine, theirs) {
  base = base || null; mine = mine || null; theirs = theirs || null;
  if (equal(theirs, base) || equal(mine, theirs)) return mine;
  if (equal(mine, base)) return theirs;
  if (!mine) return base && theirs && theirs.id === base.id && !draftDone(theirs) ? null : theirs; // cleared here, ticked there since: it stays
  if (!theirs) return mine;
  if (mine.id === theirs.id) return merge3(base && base.id === mine.id ? base : null, mine, theirs);
  return draftDone(mine) ? mine : theirs;
}

/** Make `target` hold what `next` holds, keeping the same objects, so code that points at a lift or a set still does. */
export function patch(target, next) {
  if (target === next) return target;
  if (isObj(target) && isObj(next)) {
    Object.keys(target).forEach((k) => { if (next[k] === undefined) delete target[k]; });
    Object.keys(next).forEach((k) => { if (next[k] !== undefined) target[k] = patch(target[k], next[k]); });
    return target;
  }
  if (Array.isArray(target) && Array.isArray(next)) {
    const old = target.slice(), ids = byId(old), nids = byId(next);
    const list = next.map((x, i) => (isObj(x) ? patch(ids && nids ? ids.get(eventKey(x) ?? idOf(x)) : old[i], x) : x));
    target.length = 0; list.forEach((x) => target.push(x));
    return target;
  }
  return next;
}

/** After taking some of what is saved into memory: where the two agree now, that is the new common ground. */
export function rebase(base, mine, disk) {
  if (equal(mine, disk)) return disk;
  if (isObj(mine) && isObj(disk)) {
    const b = isObj(base) ? base : {}, out = {};
    new Set([...Object.keys(b), ...Object.keys(mine), ...Object.keys(disk)]).forEach((k) => { const v = rebase(b[k], mine[k], disk[k]); if (v !== undefined) out[k] = v; });
    return out;
  }
  return base;
}
