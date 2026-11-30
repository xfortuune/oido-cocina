// Equilibrio del Desafío: un bot que juega de verdad cada nivel con la simulación real (anda por la cocina,
// coge, cocina, monta, entrega, repone y friega) y cuenta cuántos niveles supera.
//   npx tsx scripts/bot-desafio.ts [partidas por nivel] [reflejos en segundos por acción]
// El «reflejo» es lo que tarda en decidir cada acción: ~0,25 s un jugador muy bueno, ~0,6 s uno normal.
import { KitchenSim, levelParams } from '../shared/src/index.ts';
import { Bot } from './bot-ai.ts';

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
    list.push(new Bot(sim, `b${i}`, think, undefined, i));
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
