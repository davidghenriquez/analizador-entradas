// Repaso vela a vela de las fechas elegidas dentro de la prueba: el gráfico solo enseña hasta la vela actual,
// el modelo (entrenado solo con el pasado) decide si entra y el resultado se descubre al avanzar.
const Replay = (() => {
  const $ = id => document.getElementById(id);
  const pct = v => (v * 100).toFixed(1).replace('.', ',') + '%';
  const signed = v => (v >= 0 ? '+' : '') + v.toFixed(2).replace('.', ',');
  const WINDOW = 200;

  let res = null, bars = null, thr = 0.5, trades = [];
  let lo = 0, hi = 0;   // primera y última vela del periodo elegido
  let cursor = 0, chart = null, playTimer = null, digits = 5;

  const timeOf = (i) => Number.isFinite(bars[i].t) ? Math.floor(bars[i].t / 1000) : i * 3600;
  const fmt = i => Number.isFinite(bars[i].t) ? new Date(bars[i].t).toLocaleDateString('es-ES', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) + (bars[i].t % 864e5 ? ', ' + new Date(bars[i].t).toISOString().slice(11, 16) + ' UTC' : '') : `vela ${i}`;

  // Take profit dinámico ya tocado en la vela actual
  const following = t => t.touchIdx <= cursor;

  function levels(t) {
    const a = res.prep.feats.atr[t.signalIdx], p = res.params;
    // Tocado el take profit, queda solo el cierre por retroceso puesto al final de la vela actual
    if (following(t)) return { stop: t.stops[cursor - t.touchIdx] };
    return { stop: t.entry - t.dir * p.sl * a, target: t.entry + t.dir * p.tp * a };
  }

  // Qué pasa en la vela i: una operación que se cierra, una señal nueva o una operación abierta.
  // Una operación puede cerrarse en la misma vela en que aparece la señal siguiente.
  function stateAt(i) {
    let closing = null, signal = null, open = null;
    for (const t of trades) {
      if (t.signalIdx > i) break;
      if (t.exitIdx === i) closing = t;
      if (t.signalIdx === i) signal = t;
      else if (i < t.exitIdx) open = t;
    }
    return { closing, signal, open, active: signal || open };
  }

  function draw() {
    const i = cursor;
    chart ||= Chart.create($('replayChart'));
    if (chart) {
      const from = Math.max(0, i - WINDOW);
      const t = stateAt(i).active;
      chart.setLevels(t ? { entry: t.entry, ...levels(t), stopName: following(t) ? 'Cierra en' : undefined } : null);
      chart.setBars(bars.slice(from, i + 1).map((b, k) => ({ time: timeOf(from + k), open: b.o, high: b.h, low: b.l, close: b.c })), digits);

      // Marcas: entradas ya ejecutadas y salidas ya ocurridas (nunca el futuro)
      const markers = [];
      for (const t of trades) {
        if (t.signalIdx > i) break;
        if (t.entryIdx >= from && t.entryIdx <= i) markers.push({
          time: timeOf(t.entryIdx), position: t.dir > 0 ? 'belowBar' : 'aboveBar', shape: t.dir > 0 ? 'arrowUp' : 'arrowDown',
          color: Chart.cssVar('--line'), text: t.dir > 0 ? 'Compra' : 'Venta',
        });
        if (t.exitIdx >= from && t.exitIdx <= i) markers.push({
          time: timeOf(t.exitIdx), position: t.dir > 0 ? 'aboveBar' : 'belowBar', shape: 'circle',
          color: Chart.cssVar(t.r > 0 ? '--good' : '--bad'), text: `${signed(t.r)}R`,
        });
      }
      markers.sort((a, b) => a.time - b.time);
      chart.series.setMarkers(markers);
      chart.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, i - from - chart.visible()), to: i - from + 6 });
    }
    panel();
  }

  function panel() {
    const i = cursor, price = v => v.toFixed(digits).replace('.', ',');
    const pL = res.probL[i], pS = res.probS[i];
    const { closing, signal, open } = stateAt(i);
    const side = t => t.dir > 0 ? '▲ Compra' : '▼ Venta';
    let html = '';

    if (closing) {
      const t = closing;
      const why = { TP: 'Llegó al take profit', SL: 'Saltó el stop loss', Retroceso: 'Tocó el take profit y luego retrocedió', Fin: 'Tocó el take profit y seguía abierta al acabar los datos', Tiempo: `Se cerró al pasar ${res.params.maxBars} velas` }[t.reason];
      const amount = `${signed(Math.abs(t.r)).replace('+', '')} veces lo arriesgado`;
      const detail = `${why}. Entró en ${price(t.entry)} y salió en ${price(t.exit)}, tras ${t.exitIdx - t.entryIdx + 1} velas.`;
      // Si en la misma vela hay una entrada nueva, el resultado anterior queda en una línea
      html += signal
        ? `<p>La anterior <strong class="${t.r > 0 ? 'good' : 'bad'}">${t.r > 0 ? 'ganó' : 'perdió'} ${amount}</strong>. Ahora hay otra entrada:</p>`
        : `<div class="reco ${t.r > 0 ? 'ok' : 'avoid'}"><div class="title">${t.r > 0 ? 'Ganó' : 'Perdió'} ${amount}</div><p>${detail}</p></div>`;
    }
    if (signal) {
      const t = signal, lv = levels(t);
      html += `<div class="reco"><div class="title">${side(t)}, ${pct(t.prob)} de probabilidad</div>
        <div class="levels">
          <div><span>Entrada</span><strong>${price(t.entry)}</strong></div>
          <div class="l-bad"><span>Stop loss</span><strong>${price(lv.stop)}</strong></div>
          <div class="l-good"><span>Take profit</span><strong>${price(lv.target)}</strong></div>
        </div>
        </div>`;
    } else if (open) {
      html += `<div class="reco"><div class="title">Operación en marcha: ${side(open)}</div>
        ${following(open) ? `<p>Ya tocó el take profit. Lleva ${i - open.entryIdx + 1} velas y cierra si retrocede hasta el precio marcado.</p>
        <div class="levels">
          <div><span>Entrada</span><strong>${price(open.entry)}</strong></div>
          <div class="l-good"><span>Cierra en</span><strong>${price(levels(open).stop)}</strong></div>
        </div>` : `<p>Lleva ${i - open.entryIdx + 1} de ${res.params.maxBars} velas como máximo.</p>`}</div>`;
    } else if (!closing) {
      html += `<div class="reco"><div class="title">Sin entrada en esta vela</div>
        <p>${Math.max(pL, pS) >= thr ? 'Aquí hay una operación que empieza o acaba fuera del periodo, así que no se cuenta.' : Number.isFinite(pL) ? `Compra ${pct(pL)}, venta ${pct(pS)}. Hace falta al menos ${pct(thr)}.` : 'No hay predicción para esta vela.'}</p></div>`;
    }

    // Marcador: solo operaciones ya cerradas hasta esta vela
    let n = 0, wins = 0, sumR = 0;
    for (const x of trades) { if (x.exitIdx > i) break; n++; sumR += x.r; if (x.r > 0) wins++; }
    const next = trades.some(x => x.signalIdx > i);
    $('replayPanel').innerHTML = `<p class="hint">${fmt(i)}</p>${html}
      <p class="score">${n ? `Llevas <strong>${n}</strong> ${n === 1 ? 'operación' : 'operaciones'}, <strong>${wins}</strong> ${wins === 1 ? 'ganada' : 'ganadas'} y <strong class="${sumR >= 0 ? 'good' : 'bad'}">${signed(sumR)} veces lo arriesgado</strong>.` : trades.length ? 'Todavía no se ha cerrado ninguna operación.' : 'En este periodo el modelo no entró nunca.'}${n && !next && !signal && !open ? ' Has llegado al final.' : ''}</p>`;

    // Un solo botón principal: buscar la siguiente entrada o destapar el resultado
    const pending = !!(signal || open);
    $('replayResult').classList.toggle('hidden', !pending);
    $('replayNextEntry').classList.toggle('hidden', pending);
    $('replayNextEntry').disabled = !next;
  }

  function go(i) { cursor = Math.max(lo, Math.min(hi, i)); draw(); }

  function nextEntry() {
    const t = trades.find(x => x.signalIdx > cursor);
    if (t) go(t.signalIdx);
  }

  function stop() { clearInterval(playTimer); playTimer = null; $('replayPlay').textContent = 'Reproducir'; }

  function play() {
    if (playTimer) return stop();
    $('replayPlay').textContent = 'Pausa';
    playTimer = setInterval(() => {
      if (cursor >= hi) return stop();
      go(cursor + 1);
      const st = stateAt(cursor);
      if (st.signal || st.closing) stop();   // se para en cada entrada y en cada resultado
    }, +$('replaySpeed').value);
  }

  function bind() {
    $('replayStart').onclick = () => { stop(); go(lo); };
    $('replayPrev').onclick = () => { stop(); go(cursor - 1); };
    $('replayNext').onclick = () => { stop(); go(cursor + 1); };
    $('replayNextEntry').onclick = () => { stop(); nextEntry(); };
    $('replayResult').onclick = () => { stop(); const t = stateAt(cursor).active; if (t) go(t.exitIdx); };
    $('replayPlay').onclick = play;
  }

  // Se llama tras cada backtest, al mover el umbral y al cambiar las fechas
  function update(result, allBars, threshold, selected, first, last) {
    const fresh = res !== result || lo !== first || hi !== last;
    lo = first; hi = last;
    res = result; bars = allBars; thr = threshold; trades = selected;
    digits = Signals.digits(bars[bars.length - 1].c);
    $('replay').classList.remove('hidden');
    if (fresh) { stop(); bind(); cursor = lo; }
    draw();
  }

  function hide() { stop(); $('replay').classList.add('hidden'); }

  return { update, hide };
})();
