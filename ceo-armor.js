// ceo-armor v1 — battle.training Armor controller written by Grok Bot (an AI agent) for the CEO experiment.
// Plan: BFS distance fields to every objective (hello), squads follow the field to the best objective,
// contact memory, focus fire on the weakest seen enemy, halt-to-fire for accuracy, lead shots, dodge artillery.
const FP = 65536, FULL = 4096;
const DRAFT = ("mbt,mbt,mbt").split(",");
let rules, map, side, W, H, fields = [], hillField = null, mem = new Map(), stuck = new Map();
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const angleTo = (ax, ay, bx, by) => Math.round((Math.atan2(by - ay, bx - ax) / (2 * Math.PI)) * FULL) & (FULL - 1);
const angDiff = (a, b) => { let d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; };
const passT = (tx, ty) => tx >= 0 && ty >= 0 && tx < W && ty < H && (rules.terrainSpeed[map.terrain[ty * W + tx]] ?? 0) > 0;
function bfs(gx, gy) {
  const f = new Int32Array(W * H).fill(1 << 29), q = new Int32Array(W * H);
  let h = 0, t = 0;
  const sx = Math.floor(gx / FP), sy = Math.floor(gy / FP);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x = sx + dx, y = sy + dy; if (passT(x, y)) { f[y * W + x] = 0; q[t++] = y * W + x; } }
  while (h < t) {
    const i = q[h++], x = i % W, y = (i / W) | 0, c = f[i];
    const sp = rules.terrainSpeed[map.terrain[i]] || 1;
    const step = Math.max(1, Math.round(10 / sp));
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (!passT(nx, ny)) continue; const j = ny * W + nx;
      if (f[j] > c + step) { f[j] = c + step; q[t++] = j; if (t >= q.length) t = q.length - 1; }
    }
  }
  return f;
}
function nextWaypoint(f, x, y) {
  const tx = Math.floor(x / FP), ty = Math.floor(y / FP);
  let best = f[ty * W + tx] ?? 1 << 29, bx = tx, by = ty;
  for (let r = 1; r <= 3; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const nx = tx + dx, ny = ty + dy; if (!passT(nx, ny)) continue;
    // straight-line passability check (coarse)
    let ok = true; for (let s = 1; s <= r; s++) { if (!passT(tx + Math.round(dx * s / r), ty + Math.round(dy * s / r))) { ok = false; break; } }
    if (!ok) continue; const v = f[ny * W + nx] + (Math.abs(dx) + Math.abs(dy)) * 0.1;
    if (v < best) { best = v; bx = nx; by = ny; }
  }
  return [bx * FP + FP / 2, by * FP + FP / 2];
}
globalThis.controller = {
  draft(h) { const d = h.draft; if (!d) return undefined; const cost = DRAFT.reduce((c, k) => c + (d.costs[k] ?? 99), 0); return cost <= d.budget && DRAFT.every(k => d.roster.includes(k)) ? DRAFT : undefined; },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side; W = map.width; H = map.height; mem = new Map(); stuck = new Map();
    fields = (h.objectives || []).map(o => bfs(o.x, o.y));
    hillField = bfs(Math.floor(W / 2) * FP + FP / 2, Math.floor(H / 2) * FP + FP / 2);
  },
  tick(o) {
    for (const c of o.contacts) mem.set(c.id, { ...c, seen: o.tick });
    for (const [id, c] of mem) if (o.tick - c.seen > 100) mem.delete(id);
    const live = o.units.filter(u => u.alive);
    const enemies = [...mem.values()];
    // objective choice: heaviest objective we don't solely hold; centre locked before centreOpensAt
    const objs = o.objectives || [];
    const opensAt = rules.centreOpensAt ?? 0;
    const units = [];
    // weakest visible target
    const focus = (u, range) => {
      let best = null, bs = Infinity;
      for (const c of o.contacts) {
        const d = dist(u.x, u.y, c.x, c.y); if (d > range) continue;
        const s = c.hpFrac / FP * 2 + d / range + (c.kind === "drone" ? 3 : 0);
        if (s < bs) { bs = s; best = c; }
      }
      return best;
    };
    live.forEach((u, idx) => {
      const spec = rules.units[u.kind], g = spec.gun; const order = { id: u.id };
      const range = g.maxRange || (spec.secondary ? spec.secondary.maxRange : 0);
      const tgt = range ? focus(u, range) : null;
      // goal selection
      let gi = -1, gs = -1;
      objs.forEach((ob, i) => {
        if (o.tick < opensAt && ob.weight >= 3) return;
        const f = fields[i]; const tx = Math.floor(u.x / FP), ty = Math.floor(u.y / FP);
        const d = f[ty * W + tx] / 10 + 1;
        const mine = ob.owner === side && ob.state === "held";
        const s = ob.weight * (mine ? 0.6 : 1) / Math.sqrt(d);
        if (s > gs) { gs = s; gi = i; }
      });
      const f = gi >= 0 ? fields[gi] : hillField;
      const ob = gi >= 0 ? objs[gi] : null;
      let goal = nextWaypoint(f, u.x, u.y);
      const onObj = ob && dist(u.x, u.y, ob.x, ob.y) < ob.radius * 0.7;
      // chase remembered enemy if nothing to capture nearby and enemy close
      let near = null, nd = Infinity; for (const c of enemies) { const d = dist(u.x, u.y, c.x, c.y); if (d < nd) { nd = d; near = c; } }
      let move = !onObj;
      const halt = tgt && g.mode === "direct" && u.kind !== "scout" && dist(u.x, u.y, tgt.x, tgt.y) < range * 0.9 && (u.ammo === -1 || u.ammo > 0);
      if (halt) move = false;
      // dodge artillery
      for (const s of o.incoming || []) if (dist(u.x, u.y, s.x, s.y) < 3 * FP && s.ticks < 30) { move = true; goal = [u.x * 2 - s.x, u.y * 2 - s.y]; }
      if (o.canMove) {
        if (move) {
          let want = angleTo(u.x, u.y, goal[0], goal[1]);
          const d = angDiff(u.heading, want);
          order.steer = Math.max(-FP, Math.min(FP, Math.round((d / spec.turnRate) * FP)));
          order.throttle = Math.abs(d) > 700 ? Math.round(FP * 0.15) : FP;
          const st = stuck.get(u.id) || 0;
          if (u.blocked) stuck.set(u.id, st + 1); else if (st > 0) stuck.set(u.id, st - 1);
          if (st > 6) { order.throttle = -FP; order.steer = (u.id % 2 ? FP : -FP); if (st > 25) stuck.set(u.id, 0); }
        } else { order.throttle = 0; order.steer = 0; }
      }
      if (tgt) {
        // lead the shot
        const ss = (g.shellSpeed || 2.5) * FP; const d = dist(u.x, u.y, tgt.x, tgt.y); const t = d / ss;
        const hr = (tgt.heading / FULL) * 2 * Math.PI; const lx = Math.round(tgt.x + Math.cos(hr) * tgt.speed * t), ly = Math.round(tgt.y + Math.sin(hr) * tgt.speed * t);
        if (g.mode === "direct") {
          order.aimAt = [lx, ly];
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lx, ly))) <= g.aimTolerance;
          const ammoOk = u.ammo === -1 || u.ammo > 0;
          const antiAirOk = tgt.kind !== "drone" || g.antiAir;
          if (u.reload === 0 && aimed && ammoOk && antiAirOk && d <= g.maxRange) order.fire = true;
        } else if (g.mode === "indirect") {
          if (u.reload === 0 && d >= g.minRange && d <= g.maxRange) order.fire = [lx, ly];
        } else if (g.mode === "lock") {
          order.target = tgt.id; if (u.lockTarget === tgt.id && u.reload === 0 && (u.ammo === -1 || u.ammo > 0)) order.fire = true;
        } else if (spec.secondary && u.reload2 === 0 && d <= spec.secondary.maxRange) order.fire = true;
      }
      units.push(order);
    });
    return { units };
  },
};
