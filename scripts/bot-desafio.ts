// Equilibrio del Desafío: un bot que juega de verdad cada nivel con la simulación real (anda por la cocina,
// coge, cocina, monta, entrega, repone y friega) y cuenta cuántos niveles supera.
//   npx tsx scripts/bot-desafio.ts [partidas por nivel] [reflejos en segundos por acción]
// El «reflejo» es lo que tarda en decidir cada acción: ~0,25 s un jugador muy bueno, ~0,6 s uno normal.
import { KitchenSim, levelParams, orderLayers, sameLayers, speedOf, type Item, type Order, type Player, type Tile } from '../shared/src/index.ts';

type Plan = { tile: Tile; why: string } | null;

class Bot {
  private path: { x: number; y: number }[] = [];
  private target: Tile | null = null;
  private wait = 0;
  constructor(
    private sim: KitchenSim,
    private id: string,
    private think: number,
  ) {}

  private get p(): Player {
    return this.sim.players.get(this.id)!;
  }

  private tiles(kind: Tile['kind']): Tile[] {
    return this.sim.kitchen.tiles.flat().filter((t) => t.kind === kind);
  }

  private item(t: Tile): Item | null {
    return this.sim.station(t.x, t.y)?.item ?? null;
  }

  /** Pedidos que se pueden atender, del más urgente al menos. */
  private orders(): Order[] {
    return this.sim.orders.filter((o) => o.taken).sort((a, b) => a.patience - b.patience);
  }

  private get build(): Tile {
    return this.tiles('montaje')[0];
  }

  private stack(): string[] {
    const it = this.item(this.build);
    return it?.kind === 'food' ? it.layers : [];
  }

  /** El pedido para el que se monta: el más urgente cuya receta empieza como lo ya montado. */
  private buildOrder(): Order | undefined {
    const st = this.stack();
    return this.orders().find((o) => !o.done.burger && st.every((l, i) => orderLayers(o)[i] === l) && st.length < orderLayers(o).length);
  }

  private crate(content: string): Tile | undefined {
    return this.sim.kitchen.tiles.flat().find((t) => t.kind === 'crate' && t.crate === content);
  }

  private count(match: (it: Item) => boolean, kinds: Tile['kind'][]): number {
    let n = 0;
    for (const k of kinds) for (const t of this.tiles(k)) if (this.item(t) && match(this.item(t)!)) n++;
    for (const pl of this.sim.players.values()) if (pl.holding && match(pl.holding)) n++;
    return n;
  }

  private deliverTile(o: Order | undefined): Tile | undefined {
    if (!o) return undefined;
    return o.takeaway ? this.tiles('ventanilla')[0] : this.tiles('pase')[Math.min(2, this.tiles('pase').length - 1)];
  }

  private decide(): Plan {
    const held = this.p.holding;
    const orders = this.orders();
    const stock = this.sim.stock;
    if (held) {
      switch (held.kind) {
        case 'restock': {
          const low = Object.entries(stock ?? {}).filter(([k]) => k !== 'refresco').sort((a, b) => a[1] - b[1])[0];
          const drinksLow = (stock?.refresco ?? 99) < (low?.[1] ?? 99);
          const t = drinksLow ? this.tiles('drinks')[0] : this.crate(low?.[0] ?? 'pan');
          return t ? { tile: t, why: 'reponer' } : null;
        }
        case 'burnt':
          return { tile: this.tiles('trash')[0], why: 'tirar' };
        case 'raw': {
          const g = this.tiles('grill').find((t) => !this.item(t) && this.sim.incident?.station !== `${t.x},${t.y}`);
          return g ? { tile: g, why: 'plancha' } : null;
        }
        case 'potatoes': {
          const f = this.tiles('fryer').find((t) => !this.item(t) && this.sim.incident?.station !== `${t.x},${t.y}`);
          return f ? { tile: f, why: 'freír' } : null;
        }
        case 'fries': {
          const o = orders.find((x) => x.fries && !x.done.fries);
          return { tile: this.deliverTile(o) ?? this.tiles('trash')[0], why: 'patatas' };
        }
        case 'drink': {
          const o = orders.find((x) => x.drink === held.flavor && !x.done.drink);
          return { tile: this.deliverTile(o) ?? this.tiles('trash')[0], why: 'bebida' };
        }
        case 'food': {
          const done = orders.find((o) => !o.done.burger && sameLayers(orderLayers(o), held.layers));
          if (done) return { tile: this.deliverTile(done)!, why: 'servir' };
          // Una capa suelta (o media hamburguesa): a la mesa de montaje.
          return { tile: this.build, why: 'montar' };
        }
      }
    }
    // Manos libres. Lo quemado, fuera.
    const burnt = [...this.tiles('grill'), ...this.tiles('fryer')].find((t) => this.item(t)?.kind === 'burnt');
    if (burnt) return { tile: burnt, why: 'recoger quemado' };
    // Hamburguesa montada que ya es de algún pedido: a servir.
    const st = this.stack();
    if (st.length && orders.some((o) => !o.done.burger && sameLayers(orderLayers(o), st))) return { tile: this.build, why: 'coger hamburguesa' };
    // Lo montado no sirve para nadie: se tira.
    if (st.length && !this.buildOrder()) return { tile: this.build, why: 'deshacer' };
    // Patatas o bebidas listas que alguien espera.
    const fries = this.tiles('fryer').find((t) => this.item(t)?.kind === 'fries');
    if (fries && orders.some((o) => o.fries && !o.done.fries)) return { tile: fries, why: 'coger patatas' };
    for (const t of this.tiles('drinks')) {
      const it = this.item(t);
      if (it?.kind === 'drink' && it.fill >= 1 && orders.some((o) => o.drink === it.flavor && !o.done.drink)) return { tile: t, why: 'coger bebida' };
    }
    // Montaje: la siguiente capa del pedido más urgente. La carne se pone en cuanto se sabe que hará falta
    // (es lo que más tarda), pero solo la de esta hamburguesa: la de más se quema.
    const target = this.buildOrder() ?? orders.find((o) => !o.done.burger);
    const meatOnGrill = this.count((it) => it.kind === 'raw' || (it.kind === 'food' && it.layers.length === 1 && it.layers[0] === 'carne'), ['grill']);
    if (target) {
      const layers = orderLayers(target);
      const meatLeft = layers.slice(st.length).filter((l) => l === 'carne').length;
      const freeGrill = this.tiles('grill').some((t) => !this.item(t) && this.sim.incident?.station !== `${t.x},${t.y}`);
      if (meatLeft > meatOnGrill && freeGrill && this.sim.stock?.carne_cruda !== 0) return { tile: this.crate('carne_cruda')!, why: 'carne cruda' };
      const next = layers[st.length];
      if (next === 'carne') {
        const cooked = this.tiles('grill').find((t) => {
          const it = this.item(t);
          return it?.kind === 'food' && it.layers[0] === 'carne';
        });
        if (cooked) return { tile: cooked, why: 'coger carne' };
      } else if (next && (!stock || (stock[next] ?? 1) > 0)) return { tile: this.crate(next)!, why: next };
    }
    // Patatas: cuando la hamburguesa de su pedido está casi lista (si no, se queman esperando).
    const friesOrder = orders.find((o) => o.fries && !o.done.fries);
    const almost = !target || this.stack().length >= orderLayers(target).length - 2 || target !== friesOrder;
    if (friesOrder && almost && !this.count((it) => it.kind === 'potatoes' || it.kind === 'fries', ['fryer']) && this.tiles('fryer').some((t) => !this.item(t)))
      return { tile: this.crate('patatas')!, why: 'patatas crudas' };
    for (const t of this.tiles('drinks')) {
      const need = orders.filter((o) => o.drink === t.flavor && !o.done.drink).length;
      const have = this.count((it) => it.kind === 'drink' && it.flavor === t.flavor, ['drinks']);
      if (need > have && !this.item(t) && this.sim.incident?.kind !== 'apagon') return { tile: t, why: 'llenar vaso' };
    }
    // Reponer las cajas que se acaban, y fregar.
    if (stock && this.tiles('almacen').length && Object.entries(stock).some(([, n]) => n <= 1)) return { tile: this.tiles('almacen')[0], why: 'almacén' };
    const spill = Object.keys(this.sim.spills)[0];
    if (spill) {
      const [x, y] = spill.split(',').map(Number);
      return { tile: this.sim.tile(x, y)!, why: 'fregar' };
    }
    // Avería: arreglar la freidora.
    if (this.sim.incident?.station) {
      const [x, y] = this.sim.incident.station.split(',').map(Number);
      return { tile: this.sim.tile(x, y)!, why: 'arreglar' };
    }
    return null;
  }

  /** Camino por el suelo hasta una casilla desde la que se toca `t` (para las manchas, una de al lado). */
  private route(t: Tile): { x: number; y: number; fx: number; fy: number }[] | null {
    const sx = Math.floor(this.p.x);
    const sy = Math.floor(this.p.y);
    const floor = (x: number, y: number) => this.sim.tile(x, y)?.kind === 'floor';
    const goals = new Map<string, [number, number]>();
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) if (floor(t.x + dx, t.y + dy)) goals.set(`${t.x + dx},${t.y + dy}`, [-dx, -dy]);
    const prev = new Map<string, string | null>([[`${sx},${sy}`, null]]);
    const queue: [number, number][] = [[sx, sy]];
    while (queue.length) {
      const [x, y] = queue.shift()!;
      const k = `${x},${y}`;
      if (goals.has(k)) {
        const out: { x: number; y: number; fx: number; fy: number }[] = [];
        let cur: string | null = k;
        while (cur) {
          const [cx, cy] = cur.split(',').map(Number);
          out.unshift({ x: cx + 0.5, y: cy + 0.5, fx: 0, fy: 0 });
          cur = prev.get(cur) ?? null;
        }
        const [fx, fy] = goals.get(k)!;
        out[out.length - 1].fx = fx;
        out[out.length - 1].fy = fy;
        return out;
      }
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const nk = `${x + dx},${y + dy}`;
        if (!prev.has(nk) && floor(x + dx, y + dy)) {
          prev.set(nk, k);
          queue.push([x + dx, y + dy]);
        }
      }
    }
    return null;
  }

  update(dt: number): void {
    if (this.wait > 0) {
      this.wait -= dt;
      return;
    }
    const p = this.p;
    if (!this.path.length) {
      const plan = this.decide();
      if (!plan) {
        this.wait = 0.2;
        return;
      }
      const r = this.route(plan.tile);
      if (!r) {
        this.wait = 0.3;
        return;
      }
      this.path = r;
      this.target = plan.tile;
      if (process.env.TRAZA) console.log(this.sim.time.toFixed(1), plan.why, JSON.stringify(this.p.holding), 'montaje', this.stack().join('+'), 'pedidos', this.orders().map((o) => o.recipeId + (o.fries ? '+P' : '') + (o.drink ? '+B' : '')).join(' '));
    }
    // Andar hacia el siguiente punto.
    const step = this.path[0];
    const dx = step.x - p.x;
    const dy = step.y - p.y;
    const d = Math.hypot(dx, dy);
    const v = speedOf(p) * dt;
    if (d > v) {
      p.x += (dx / d) * v;
      p.y += (dy / d) * v;
      return;
    }
    p.x = step.x;
    p.y = step.y;
    this.path.shift();
    if (this.path.length) return;
    // Llegado: mirar al puesto y actuar.
    p.fx = step.fx;
    p.fy = step.fy;
    if (this.target) this.sim.interact(this.id);
    this.target = null;
    this.wait = this.think;
  }
}

/** Juega un nivel con un bot (o varios) y devuelve cómo ha ido. */
function play(level: number, think: number, bots = 1) {
  // Equipado como llegaría alguien a ese nivel: mejoras y empleados de la tienda, y alguna habilidad.
  const kit = process.env.EQUIPO && level >= 6 ? ['parrilla', 'freidora', 'dispensador', 'terraza', ...(level >= 10 ? ['emp_freidor', 'emp_barman', 'plancha3'] : [])] : [];
  const perks = process.env.EQUIPO ? Array.from({ length: Math.floor(level / 4) }, () => 'zapatillas') : [];
  const sim = new KitchenSim(levelParams(level, bots, bots > 1 ? 'libre' : 'rol'), Math.random, kit, 'barrio');
  sim.needsCaja = false;
  const list: Bot[] = [];
  for (let i = 0; i < bots; i++) {
    sim.addPlayer(`b${i}`, `Bot ${i}`, i, undefined, perks);
    list.push(new Bot(sim, `b${i}`, think));
  }
  const dt = 0.05;
  while (!sim.ended) {
    for (const b of list) b.update(dt);
    sim.tick(dt);
    sim.drainEvents();
  }
  const passed = sim.endReason !== 'reputation' && sim.stats.served >= sim.goal;
  return { passed, served: sim.stats.served, goal: sim.goal, lost: sim.stats.lost, burnt: sim.stats.burnt, rep: sim.reputation };
}

if (process.env.TRAZA) {
  console.log(play(Number(process.env.TRAZA), 0.3));
  process.exit(0);
}
const runs = Number(process.argv[2] ?? 6);
const thinks = process.argv[3] ? [Number(process.argv[3])] : [0.3, 0.6];
for (const think of thinks) {
  console.log(`\nReflejos ${think} s por acción (${runs} partidas por nivel)`);
  console.log('nivel  supera  servidos/objetivo  perdidos  quemados');
  for (let level = 1; level <= 20; level++) {
    const rs = Array.from({ length: runs }, () => play(level, think));
    const pass = rs.filter((r) => r.passed).length;
    const avg = (f: (r: (typeof rs)[number]) => number) => (rs.reduce((n, r) => n + f(r), 0) / rs.length).toFixed(1);
    console.log(`${String(level).padStart(5)}  ${String(Math.round((pass / runs) * 100)).padStart(5)} %  ${avg((r) => r.served).padStart(8)} / ${rs[0].goal}  ${avg((r) => r.lost).padStart(9)}  ${avg((r) => r.burnt).padStart(8)}`);
  }
}
