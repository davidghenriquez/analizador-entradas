// Resume la señal de la última vela cerrada de cada mercado en data/senales.json, para que la web
// enseñe de un vistazo dónde hay entrada sin descargar todas las velas.
// Se ejecuta después de entrenar-modelos.mjs. En local: node scripts/senales.mjs
import { readFile, writeFile } from 'node:fs/promises';
import '../js/indicators.js';
import '../js/model.js';
import '../js/data.js';
import '../js/signals.js';

const out = { updated: new Date().toISOString() };
for (const iv of Signals.INTERVALS) {
  const models = JSON.parse(await readFile(`data/modelos/${iv}.json`, 'utf8'));
  out[iv] = {};
  for (const mk of Signals.MARKETS) {
    const model = models.markets[mk.id];
    if (!model) continue;
    const s = Signals.evaluate(Data.parseCSV(await readFile(`data/${mk.id}_${iv}.csv`, 'utf8')), model);
    if (!s) continue;
    const edges = s.options.filter(o => o.edge);
    out[iv][mk.id] = {
      t: s.t, edge: edges.length > 0,
      ...(s.best && { dir: s.best.dir, p: Number(s.best.p.toFixed(4)), tp: s.best.tp }),
    };
  }
}
await writeFile('data/senales.json', JSON.stringify(out) + '\n');
for (const iv of Signals.INTERVALS) {
  const l = Object.entries(out[iv]);
  console.log(`${iv}: ${l.filter(([, x]) => x.dir).map(([id, x]) => `${id} ${x.dir > 0 ? 'compra' : 'venta'}`).join(', ') || 'ninguna entrada'} · con ventaja ${l.filter(([, x]) => x.edge).length} de ${l.length}`);
}
