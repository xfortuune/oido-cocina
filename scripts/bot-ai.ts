// Inteligencia del bot que juega al Desafío: decide qué hacer, busca el camino por la cocina y actúa.
// La usan scripts/bot-desafio.ts (equilibrio) y scripts/capturas.ts (capturas y vídeo para las tiendas).
import { orderLayers, sameLayers, speedOf, type Item, type KitchenSim, type Order, type Player, type Tile } from '../shared/src/index.ts';

type Plan = { tile: Tile; why: string } | null;

export class Bot {
  /** Con varios bots: qué pedido monta cada uno (para no montar todos el mismo). */
  static claims = new Map<number, string>();
  private path: { x: number; y: number }[] = [];
  private target: Tile | null = null;
  private wait = 0;
  constructor(
    private sim: KitchenSim,
    private id: string,
    private think: number,
    /** Qué hacer al pulsar acción (en red: mandarlo al servidor). Por defecto, en la simulación local. */
    private act: () => void = () => sim.interact(id),
    /** Con varios bots, cada uno monta en su mesa. */
    private index = 0,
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
    const m = this.tiles('montaje');
    return m[this.index % m.length];
  }

  private stack(): string[] {
    const it = this.item(this.build);
    return it?.kind === 'food' ? it.layers : [];
  }

  /** El pedido para el que se monta: el más urgente cuya receta empieza como lo ya montado. */
  /** Con más bots que mesas de montaje, los que sobran ayudan (carne, patatas, bebidas, reponer y fregar). */
  private get helper(): boolean {
    return this.index >= this.tiles('montaje').length;
  }

  private buildOrder(): Order | undefined {
    if (this.helper) return undefined;
    const st = this.stack();
    const live = new Set(this.sim.orders.map((o) => o.id));
    for (const [id] of Bot.claims) if (!live.has(id)) Bot.claims.delete(id);
    const fits = (o: Order) => !o.done.burger && st.every((l, i) => orderLayers(o)[i] === l) && st.length < orderLayers(o).length;
    // El que ya monto yo; si no, uno que no monte nadie.
    const mine = this.orders().find((o) => Bot.claims.get(o.id) === this.id && fits(o));
    const pick = mine ?? this.orders().find((o) => !Bot.claims.has(o.id) && fits(o));
    if (pick) Bot.claims.set(pick.id, this.id);
    return pick;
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
          // Una capa suelta (o media hamburguesa): a la mesa de montaje (el ayudante la deja en una encimera).
          if (this.helper) {
            const free = this.tiles('counter').find((t) => !this.item(t));
            return free ? { tile: free, why: 'dejar' } : { tile: this.tiles('trash')[0], why: 'tirar' };
          }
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
    const target = this.buildOrder();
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
    // Ayudante: carne a la plancha para los pedidos que la necesiten.
    if (this.helper) {
      const meatNeeded = orders.filter((o) => !o.done.burger).reduce((n, o) => n + orderLayers(o).filter((l) => l === 'carne').length, 0);
      const freeGrill = this.tiles('grill').some((t) => !this.item(t));
      if (meatNeeded > meatOnGrill && freeGrill && this.sim.stock?.carne_cruda !== 0) return { tile: this.crate('carne_cruda')!, why: 'carne (ayudante)' };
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
    if (this.target) this.act();
    this.target = null;
    this.wait = this.think;
  }
}

