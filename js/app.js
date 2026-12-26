(() => {
  const $ = id => document.getElementById(id);
  const IV_NAME = { '1h': '1 hora', '4h': '4 horas', '1d': 'diario' };

  let bars = null, result = null, thr = 0.44;
  let iv = '1d';
  let source = null;     // { name, id?, iv? }: id solo en los mercados de la lista
  let summary = null;    // data/senales.json
  let marketIndex = null;
  const models = {};
  let job = 0;           // descarta cálculos antiguos si se cambia de mercado a mitad

  const pct = v => Number.isFinite(v) ? (v * 100).toFixed(1).replace('.', ',') + '%' : '–';
  const pct0 = v => Number.isFinite(v) ? Math.round(v * 100) + '%' : '–';
  const num = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : (v === Infinity ? '∞' : '–');
  const signed = (v, d = 2) => Number.isFinite(v) ? (v > 0 ? '+' : '') + num(v, d) : '–';
  const euros = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toLocaleString('es-ES', { maximumFractionDigits: 0 }) + ' €';
  const priceDigits = () => Signals.digits(bars[bars.length - 1].c);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ } },
  };

  function fmtDate(t) {
    if (!Number.isFinite(t)) return '–';
    const d = new Date(t), day = d.toISOString().slice(0, 10);
    return d.getUTCHours() || d.getUTCMinutes() ? `${day} ${d.toISOString().slice(11, 16)}` : day;
  }
  function longDate(t, withHour) {
    if (!Number.isFinite(t)) return 'sin fecha';
    const day = new Date(t).toLocaleDateString('es-ES', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
    return withHour ? `${day}, ${new Date(t).toISOString().slice(11, 16)} UTC` : day;
  }
  function info(id, msg, isError) {
    $(id).textContent = msg;
    $(id).classList.toggle('error', !!isError);
  }
  const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
  const getJSON = async url => {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`No se ha podido cargar ${url}`);
    return r.json();
  };
  // Deja que el navegador pinte antes de un cálculo largo
  const paint = () => new Promise(r => setTimeout(r, 30));

  // ---------- 1. Elegir mercado ----------
  function groupsFor(interval) {
    const s = (summary && summary[interval]) || {};
    const g = { now: [], wait: [], out: [] };
    for (const m of Signals.MARKETS) {
      const x = s[m.id];
      if (!x) continue;
      (x.dir ? g.now : x.edge ? g.wait : g.out).push({ ...m, ...x });
    }
    return g;
  }

  function renderMarkets() {
    document.querySelectorAll('#ivSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.iv === iv)));
    $('ivHint').textContent = {
      '1d': 'Cada vela es un día. Los datos se renuevan una vez al día.',
      '4h': 'Cada vela son 4 horas. Aquí no se enseñan señales, solo gráficos y práctica: en el examen perdieron un 34%.',
      '1h': 'Cada vela es una hora. Aquí no se enseñan señales, solo gráficos y práctica: no se han examinado y los datos llegan una vez al día.',
    }[iv];
    const g = groupsFor(iv);
    const btn = (m, tag, cls) => `<button class="mk ${cls}" data-id="${m.id}" aria-pressed="${!!source && source.id === m.id && source.iv === iv}">
      <strong>${m.name.replace('&', '&amp;')}</strong><span>${tag}</span></button>`;
    const block = (title, list, tag, cls) => list.length ? `<div class="group" style="--n:${list.length}"><h3>${title}</h3>
      <div class="mks">${list.map(m => btn(m, tag(m), cls(m))).join('')}</div></div>` : '';
    $('markets').innerHTML =
      iv !== '1d' ? '<div class="groups">' + block('Mercados para practicar', Signals.MARKETS.filter(m => summary && summary[iv] && summary[iv][m.id]), () => 'Ver y practicar', () => '') + '</div>'
      : '<div class="groups">' + block('El modelo se inclina por…', g.now, m => `${m.dir > 0 ? '▲ Compra' : '▼ Venta'} · ${pct0(m.p)}`, () => '')
      + block('No se inclina por nada', g.wait, () => 'Neutral', () => '') + '</div>'
      + (iv === '1d' && g.out.length ? `<details class="out" ${g.now.length + g.wait.length ? '' : 'open'}><summary>No pasan ni el primer filtro (${g.out.length})</summary>
          <div class="mks">${g.out.map(m => btn(m, 'Descartado', 'off')).join('')}</div></details>` : '');
    if (!summary) $('markets').innerHTML = '<p class="hint">No hay datos de mercado. Puedes usar los tuyos más abajo.</p>';
    if (source && g.out.some(m => m.id === source.id)) { const d = document.querySelector('.out'); if (d) d.open = true; }
  }

  $('markets').addEventListener('click', e => {
    const b = e.target.closest('button[data-id]');
    if (!b) return;
    loadMarket(b.dataset.id, true);
  });
  $('ivSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-iv]');
    if (!b || b.dataset.iv === iv) return;
    iv = b.dataset.iv;
    // Mantiene el mercado elegido y solo cambia la duración de las velas
    if (source && source.id) loadMarket(source.id); else renderMarkets();
  });

  async function loadMarket(id, scroll) {
    const my = ++job, interval = iv;
    const mk = Signals.MARKETS.find(m => m.id === id);
    source = { name: `${mk.name}, ${IV_NAME[interval]}`, id, iv: interval };
    renderMarkets();
    begin();
    try {
      const [set, text] = await Promise.all([
        models[interval] ||= getJSON(`data/modelos/${interval}.json`),
        fetch(`data/${id}_${interval}.csv?u=${encodeURIComponent(marketIndex ? marketIndex.updated : '')}`)
          .then(r => { if (!r.ok) throw new Error(`No hay datos de ${mk.name}.`); return r.text(); }),
      ]);
      if (my !== job) return false;
      bars = Data.parseCSV(text);
      const model = set.markets[id];
      const s = model && Signals.evaluate(bars, model);
      if (!s) throw new Error(`No hay velas suficientes de ${mk.name}.`);

      // La prueba usa la misma salida que la recomendación
      const edges = s.options.filter(o => o.edge);
      const tp = s.best ? s.best.tp : edges.length ? edges[0].tp : 1.5;
      $('pSl').value = Signals.SL; $('pTp').value = tp; $('pMax').value = Signals.MAX_BARS[interval]; $('pCost').value = mk.cost; $('pFin').value = Signals.financing(mk.group) * 100;
      $('pTrain').value = 50; $('pFolds').value = 5;
      info('dataInfo', ''); info('runStatus', '');

      renderDecision({
        kind: interval !== '1d' ? 'study' : s.best ? 'enter' : edges.length ? 'wait' : 'avoid',
        o: s.best || edges[0], t: s.t, maxBars: Signals.MAX_BARS[interval],
      });
      if (interval === '1d') renderOptions(s);
      const test = runTest(my);
      if (scroll) $('decision').scrollIntoView();   // con la respuesta ya pintada, sin esperar a la prueba
      await test;
      return true;
    } catch (err) {
      if (my === job) fail(err);
      return false;
    }
  }

  // Deja la página lista para un mercado nuevo
  function begin() {
    result = null;
    for (const id of ['trust', 'replay', 'numbers', 'optionsBox']) show(id, false);
    document.querySelectorAll('[data-which]').forEach(el => { el.textContent = source.name; });
    show('decision');
    show('decisionChart', false);
    $('decisionBody').innerHTML = '<p class="hint">Calculando…</p>';
  }
  function fail(err) {
    console.error(err);
    const p = document.createElement('p');
    p.className = 'info error';
    p.textContent = `No se ha podido calcular: ${err.message}`;
    $('decisionBody').replaceChildren(p);
  }

  // ---------- 2. Qué dice el modelo ----------
  let chart = null;
  function renderDecision({ kind, o, t, maxBars }) {
    const d = priceDigits(), side = o && (o.dir > 0 ? 'compra' : 'venta');
    const price = v => v.toFixed(d).replace('.', ',');
    let html;
    if (kind === 'enter') {
      const gain = Math.abs(o.target - o.entry) / Math.abs(o.entry - o.stop);
      html = `<div class="reco">
        <div class="title">${o.dir > 0 ? '▲ El modelo se inclina por comprar' : '▼ El modelo se inclina por vender'}</div>
        <p><strong>Es para practicar, no una recomendación de entrar.</strong> Calcula un ${pct0(o.p)} de probabilidad de ganar. El objetivo está a ${num(gain, 1).replace(',0', '')} veces la distancia del stop, pero muchas operaciones se cierran antes por tiempo y ganan menos.</p>
        <div class="levels">
          <div><span>Entrada teórica</span><strong>${price(o.entry)}</strong></div>
          <div class="l-bad"><span>Stop loss: corta la pérdida en</span><strong>${price(o.stop)}</strong></div>
          <div class="l-good"><span>Take profit: recoge la ganancia en</span><strong>${price(o.target)}</strong></div>
        </div>
        <p class="hint">Si pasan ${maxBars} velas sin tocar ninguno de los dos, cierra al precio que haya.</p></div>`;
    } else if (kind === 'wait') {
      html = `<div class="reco"><div class="title">El modelo no se inclina por nada</div>
        <p>Lo mejor que ve es una ${side} con un ${pct(o.p)} de probabilidad, por debajo del ${pct(o.minProb)} que se le pide.</p></div>`;
    } else if (kind === 'study') {
      html = `<div class="reco"><div class="title">Aquí no hay señal</div>
        <p>${source.iv === '4h' ? 'Las señales de 4 horas perdieron un 34% en el examen, en los 4 mercados que se pudieron probar.' : 'Las señales de 1 hora no se han examinado.'} Por eso no se enseñan. Puedes mirar el gráfico y practicar con el pasado más abajo.</p></div>`;
    } else {
      html = `<div class="reco avoid"><div class="title">Descartado</div>
        <p>Con datos pasados no superó ni el primer filtro, así que aquí no se enseña hacia dónde se inclina el modelo.</p></div>`;
    }
    const intraday = source.iv ? source.iv !== '1d' : new Date(t).getUTCHours() > 0;
    html += `<p class="hint">Calculado con la vela del ${longDate(t, intraday)}. ${kind === 'enter' || kind === 'wait' ? 'Es un cálculo estadístico que no ha demostrado ganar dinero.' : ''}</p>`;
    $('decisionBody').innerHTML = html;

    show('decisionChart');
    chart ||= Chart.create($('decisionChart'));
    if (chart) {
      const n = bars.length, from = Math.max(0, n - 400);
      chart.setLevels(kind === 'enter' ? o : null);
      chart.setBars(bars.slice(from).map((b, k) => ({ time: Number.isFinite(b.t) ? Math.floor(b.t / 1000) : (from + k) * 3600, open: b.o, high: b.h, low: b.l, close: b.c })), d);
      const len = n - from;
      chart.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, len - chart.visible()), to: len + 5 });
    }
  }

  function renderOptions(s) {
    const d = priceDigits();
    show('optionsBox');
    $('optionsTable').innerHTML = `<tr><th>Dirección</th><th>Take profit</th><th>Probabilidad</th><th>Se le pide</th><th>Stop loss</th><th>Objetivo</th><th>Pasa el filtro</th></tr>`
      + s.options.map(x => `<tr class="${x === s.best ? 'best' : ''}"><td>${x.dir > 0 ? 'Compra' : 'Venta'}</td><td>${num(x.tp, 1)} ATR</td>
        <td class="${x.p >= x.minProb ? 'good' : ''}">${pct(x.p)}</td><td>${pct(x.minProb)}</td>
        <td>${x.stop.toFixed(d)}</td><td>${x.target.toFixed(d)}</td><td class="wrap">${x.edge ? 'Sí' : `No: ${(x.stats.fails || []).join('; ')}`}</td></tr>`).join('');
  }

  // ---------- Prueba con el pasado ----------
  function params() {
    return {
      sl: +$('pSl').value, tp: +$('pTp').value, maxBars: Math.round(+$('pMax').value),
      cost: +$('pCost').value, fin: +$('pFin').value / 100, trainPct: +$('pTrain').value / 100, folds: Math.round(+$('pFolds').value),
    };
  }
  const breakEven = p => 1 / (1 + p.tp / p.sl);   // solo si todas las ganadoras llegaran al objetivo
  const netTrades = t => Backtest.withFinancing(result, bars, Backtest.selectTrades(result, t), result.params.fin);
  const minProb = p => (1 + Signals.MIN_EV) / (1 + p.tp / p.sl);   // igual que en el entrenamiento diario

  async function runTest(my) {
    show('trust');
    $('trustBody').innerHTML = '<p class="hint">Haciendo la prueba con el pasado…</p>';
    $('trust').classList.add('busy');
    await paint();
    if (my !== job) return;
    const p = params();
    const res = Backtest.run(bars, p);
    if (my !== job) return;
    result = res;
    thr = minProb(p);
    $('thr').value = thr;
    $('trust').classList.remove('busy');
    $('runBtn').disabled = false;
    show('numbers');
    renderResults();
    renderCalibration();
    renderWeights();
  }

  $('thr').addEventListener('input', () => { if (result) { thr = +$('thr').value; renderResults(); } });
  $('risk').value = store.get('risk') || 10;
  $('risk').addEventListener('input', () => { store.set('risk', $('risk').value); if (result) renderMoney(); });
  $('capital').value = store.get('capital') || 1000;
  $('capital').addEventListener('input', () => { store.set('capital', $('capital').value); if (result) renderSim(); });

  let last = null;   // última selección de operaciones: { m, trades }
  function renderResults() {
    const p = result.params;
    const chk = Backtest.edgeCheck(result, Backtest.selectTrades(result, thr)), { base } = chk;
    const trades = netTrades(thr), m = Backtest.metrics(trades);
    // Acierto necesario con lo que de verdad ganó y perdió cada operación, no con el objetivo teórico
    const real = m.avgLoss / (m.avgWin + m.avgLoss), be = Number.isFinite(real) ? real : breakEven(p);
    last = { m, trades };
    $('thrVal').textContent = pct(thr);

    // Veredicto en lenguaje llano
    const per100 = v => Math.round(v * 100);
    const WHY = [
      [/pocas operaciones/, `solo hizo ${chk.m.n} operaciones, muy pocas para sacar conclusiones`],
      [/gana lo suficiente/, chk.m.avgR > 0 ? 'ganó demasiado poco' : 'perdió dinero'],
      [/sin filtro/, 'acertó casi lo mismo que entrando sin elegir'],
      [/no ordenan bien/, 'no distingue las entradas buenas de las malas'],
      [/tramos positivos/, chk.positiveBlocks ? `solo ganó en ${chk.positiveBlocks} de los 4 periodos probados` : 'no ganó en ninguno de los 4 periodos probados'],
    ];
    const reasons = chk.fails.map(f => (WHY.find(([re]) => re.test(f)) || [0, f])[1]);
    const EXAM = {
      '1d': 'Con precios barajados, sin ningún patrón, un 15% de los casos también pasa este filtro. Al repetir el proceso eligiendo los mercados antes de saber el resultado, las señales diarias prometían ganar 15 € por cada 100 € arriesgados y dieron 4 €.',
      '4h': 'Al repetir el proceso eligiendo antes de saber el resultado, las señales de 4 horas prometían ganar 20 € por cada 100 € arriesgados y perdieron 8 €.',
    }[source.iv] || '';
    $('trustBody').innerHTML = m.n ? `<div class="reco ${chk.edge ? '' : 'avoid'}">
        <div class="title">${chk.edge ? 'Aquí salió bien, pero no basta para fiarse' : 'No, aquí ni siquiera salió bien'}</div>
        <p>${chk.edge
          ? `Se probaron muchas combinaciones y se destacan las que mejor salieron, así que parte de este resultado puede ser suerte. ${EXAM}`
          : `Motivo: ${reasons.join('; ')}.`}</p></div>
      <div class="bars">
        ${[['El modelo acertó', m.winRate, m.winRate > be ? 'good' : 'bad'], ['Entrando siempre, sin elegir', base.winRate, ''], ['Hace falta para no perder', be, 'need']]
          .map(([k, v, c]) => `<div class="bar"><span>${k}</span><div><i class="${c}" style="width:${(v * 100).toFixed(1)}%"></i></div><strong>${per100(v)} de cada 100</strong></div>`).join('')}
      </div>
      <p class="hint">Al acertar ganó de media ${num(m.avgWin, 1)} veces lo arriesgado, aunque el objetivo estaba a ${num(p.tp / p.sl, 1).replace(',0', '')}. Al fallar perdió ${num(m.avgLoss, 1)}.</p>` : '<div class="reco avoid"><div class="title">Sin operaciones</div><p>Con esta probabilidad mínima el modelo no habría entrado nunca.</p></div>';

    const cls = (v, ref) => !Number.isFinite(v) ? '' : v > ref ? 'good' : 'bad';
    $('stats').innerHTML = [
      ['Operaciones', m.n, ''],
      ['Aciertos', pct(m.winRate), cls(m.winRate, be)],
      ['Aciertos sin elegir', pct(base.winRate), ''],
      ['Mínimo para no perder', pct(be), ''],
      ['Ganancia media al acertar', num(m.avgWin) + ' R', ''],
      ['Pérdida media al fallar', num(m.avgLoss) + ' R', ''],
      ['Resultado medio', signed(m.avgR) + ' R', cls(m.avgR, 0)],
      ['Resultado total', signed(m.totalR, 1) + ' R', cls(m.totalR, 0)],
      ['Profit factor', num(m.pf), cls(m.pf, 1)],
      ['Caída máxima', num(m.maxDD, 1) + ' R', ''],
    ].map(([k, v, c]) => `<div class="stat"><div class="k">${k}</div><div class="v ${c}">${v}</div></div>`).join('');
    $('verdict').textContent = `Profit factor: lo ganado entre lo perdido; por encima de 1 se gana. AUC: ${num(chk.auc, 3)}; con 0,5 el modelo no distingue nada.${chk.fails.length ? ` No pasa el filtro: ${chk.fails.join('; ')}.` : ' Pasa el filtro inicial, que no demuestra que gane dinero.'}`;

    renderMoney();
    renderThresholdTable(base);
    renderTrades(trades);
    Replay.update(result, bars, thr, trades);
  }

  function renderMoney() {
    const risk = Math.max(0, +$('risk').value || 0), { m } = last;
    $('money').innerHTML = [
      ['Resultado final', euros(m.totalR * risk), m.totalR > 0 ? 'good' : m.totalR < 0 ? 'bad' : ''],
      ['Peor racha', euros(-m.maxDD * risk), ''],
      ['Operaciones', m.n, ''],
    ].map(([k, v, c]) => `<div class="stat"><div class="k">${k}</div><div class="v ${c}">${v}</div></div>`).join('');
    renderPeriod();
    drawEquity(risk);
    renderSim();
  }

  // ---------- Periodo y simulador ----------
  const DAY = 864e5;
  const plural = (n, one, many) => `${n.toLocaleString('es-ES')} ${n === 1 ? one : many}`;
  const money = v => Math.abs(v).toLocaleString('es-ES', Math.abs(v) < 100 && Math.abs(v - Math.round(v)) > 0.004 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 }) + ' €';
  const delta = v => (v > 0 ? '+' : v < 0 ? '−' : '') + money(v);
  const monthYear = t => new Date(t).toLocaleDateString('es-ES', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  const shortDate = t => new Date(t).toLocaleDateString('es-ES', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const lasted = ms => {
    const months = Math.max(1, Math.round(ms / DAY / 30.44)), y = Math.floor(months / 12), r = months % 12;
    return [y && plural(y, 'año', 'años'), r && plural(r, 'mes', 'meses')].filter(Boolean).join(' y ');
  };

  // Tramo que de verdad se probó: desde la primera vela con predicción. Sin fechas (algunos CSV) se usa el orden.
  function period() {
    const from = result.probL.findIndex(Number.isFinite), dated = Number.isFinite(bars[0].t);
    const at = i => dated ? bars[i].t : i;
    return { dated, at, t0: at(Math.max(0, from)), t1: at(bars.length - 1) };
  }

  function renderPeriod() {
    const { trades } = last, { dated, t0, t1 } = period();
    if (!dated || !trades.length) { $('period').textContent = ''; return; }
    const ms = t1 - t0, perYear = trades.length / (ms / DAY / 365.25);
    const hold = trades.reduce((s, t) => s + bars[t.exitIdx].t - bars[t.entryIdx].t, 0) / trades.length;
    const holdText = hold >= 1.5 * DAY ? `${Math.round(hold / DAY)} días` : plural(Math.max(1, Math.round(hold / 36e5)), 'hora', 'horas');
    $('period').innerHTML = `<strong>De ${monthYear(t0)} a ${monthYear(t1)}: ${lasted(ms)}.</strong> ${ms > 365 * DAY ? `Fueron unas ${Math.round(perYear)} operaciones al año` : `Fueron ${plural(trades.length, 'operación', 'operaciones')}`} y cada una duró de media ${holdText}.`;
  }

  let sim = null, simSel = -1;   // cuenta simulada y operación señalada
  function renderSim() {
    const cap = +$('capital').value, risk = +$('risk').value, { trades } = last, p = period();
    sim = null; simSel = -1;
    const problem = !(cap > 0) ? 'Escribe con cuánto dinero empezarías.' : !(risk > 0) ? 'Escribe arriba cuánto arriesgas en cada operación.'
      : risk > cap ? `Arriba pone que arriesgas ${money(risk)} en cada operación, más de lo que tienes. Baja esa cantidad o empieza con más.` : !trades.length ? 'No hay operaciones que simular.' : '';
    show('simBody', !problem);
    if (problem) { $('simText').textContent = problem; return; }

    // Los mismos euros en cada operación. Si el saldo ya no los cubre, se para.
    const rows = []; let bal = cap, low = { bal: cap, t: p.t0 }, stop = null;
    for (const t of trades) {
      if (bal < risk) { stop = t; break; }
      const before = bal, x = p.at(t.exitIdx);
      bal = Math.max(0, bal + t.r * risk);
      rows.push({ trade: t, x, gain: bal - before, bal });
      if (bal < low.bal) low = { bal, t: x };
    }
    sim = { rows, cap, ...p };
    const total = bal - cap, years = p.dated ? (p.t1 - p.t0) / DAY / 365.25 : 0;
    const yearly = years >= 1 && !stop && bal > 0 ? (bal / cap) ** (1 / years) - 1 : NaN;
    const part = 100 * risk / cap;
    $('simText').innerHTML = `Arriesgas ${money(risk)} en cada operación, un ${num(part, part < 10 ? 1 : 0).replace(',0', '')}% de lo que pones. Lo cambias en la casilla de arriba.`
      + (part > 2 && !stop ? ' <strong class="bad">Es mucho riesgo: aquí salió así, pero con otra racha podrías quedarte sin nada.</strong>' : '')
      + (stop ? ` <strong class="bad">El dinero se acaba${p.dated ? ` en ${monthYear(rows.at(-1).x)}` : ''}: quedan ${money(bal)} y ya no cubren otra operación.</strong>` : '');
    const pc = v => (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v) * 100, 1) + '%';
    $('simMoney').innerHTML = [
      ['Acabas con', money(bal), total > 0 ? 'good' : total < 0 ? 'bad' : ''],
      ['Ganas o pierdes', `${delta(total)} (${pc(total / cap)})`, total > 0 ? 'good' : total < 0 ? 'bad' : ''],
      ...(Number.isFinite(yearly) ? [['Equivale al año a', pc(yearly), '']] : []),
      ['Lo más bajo que estuvo', money(low.bal) + (p.dated && low.bal < cap ? `<small>${monthYear(low.t)}</small>` : ''), ''],
    ].map(([k, v, c]) => `<div class="stat"><div class="k">${k}</div><div class="v ${c}">${v}</div></div>`).join('');

    renderSimYears();
    readSim();
    drawSim();
  }

  function renderSimYears() {
    const el = $('simYears'), { rows, cap, dated } = sim;
    el.closest('details').classList.toggle('hidden', !dated);
    if (!dated) return;
    const by = new Map();
    for (let y = new Date(rows[0].x).getUTCFullYear(); y <= new Date(rows.at(-1).x).getUTCFullYear(); y++) by.set(y, { n: 0, won: 0, came: 0, went: 0 });
    for (const r of rows) { const y = by.get(new Date(r.x).getUTCFullYear()); y.n++; if (r.gain > 0) { y.won++; y.came += r.gain; } else y.went += r.gain; }
    // Sin céntimos salvo que las cantidades sean pequeñas
    const small = +$('risk').value < 5, signedEur = v => small ? delta(v) : euros(Math.round(v)), plain = v => signedEur(v).replace(/^[+−]/, '');
    let bal = cap;
    el.innerHTML = '<tr><th>Año</th><th>Operaciones</th><th>Ganadas</th><th>Entró</th><th>Se fue</th><th>Resultado</th><th>Saldo al cerrar</th></tr>'
      + [...by].map(([y, v]) => { const d = v.came + v.went; bal += d; return `<tr><td>${y}</td><td>${v.n}</td><td>${v.won}</td><td>${signedEur(v.came)}</td><td>${signedEur(v.went)}</td><td class="${d > 0 ? 'good' : d < 0 ? 'bad' : ''}">${signedEur(d)}</td><td>${plain(bal)}</td></tr>`; }).join('');
  }

  function readSim() {
    const r = sim.rows[simSel];
    $('simRead').innerHTML = r ? `<strong>Operación ${simSel + 1}</strong>${sim.dated ? `, ${shortDate(bars[r.trade.entryIdx].t)} a ${shortDate(r.x)}` : ''}: ${r.trade.dir > 0 ? 'compra' : 'venta'}, <strong class="${r.gain > 0 ? 'good' : 'bad'}">${delta(r.gain)}</strong>. Saldo: <strong>${money(r.bal)}</strong>`
      : 'Pasa el ratón o toca el gráfico para ver cada operación.';
  }
  function selectSim(i) {
    if (!sim) return;
    i = Math.max(-1, Math.min(sim.rows.length - 1, i));
    if (i === simSel) return;
    simSel = i; readSim(); drawSim();
  }
  const pickSim = e => {
    if (!sim || !sim.scale) return;
    const px = e.clientX - $('simChart').getBoundingClientRect().left;
    let best = 0;
    sim.rows.forEach((r, i) => { if (Math.abs(sim.scale(r.x) - px) < Math.abs(sim.scale(sim.rows[best].x) - px)) best = i; });
    selectSim(best);
  };
  $('simChart').addEventListener('pointermove', pickSim);
  $('simChart').addEventListener('pointerdown', pickSim);
  $('simChart').addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') selectSim(-1); });
  $('simChart').addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d) { e.preventDefault(); selectSim(Math.max(0, simSel + d)); }
  });

  function renderThresholdTable(base) {
    const rows = [], from = Math.max(0.2, Math.floor((breakEven(result.params) - 0.1) * 40) / 40);
    for (let t = from; t <= from + 0.351; t += 0.025) {
      const m = Backtest.metrics(netTrades(t));
      rows.push(`<tr class="${Math.abs(t - thr) < 0.0125 ? 'current' : ''}"><td>${pct(t)}</td><td>${m.n}</td>
        <td>${pct(m.winRate)}</td><td>${signed(m.avgR)}</td><td>${signed(m.totalR, 1)}</td><td>${num(m.pf)}</td></tr>`);
    }
    $('thrTable').innerHTML = `<tr><th>Probabilidad mínima</th><th>Operaciones</th><th>Aciertos</th><th>R medio</th><th>R total</th><th>Profit factor</th></tr>${rows.join('')}`
      + `<tr><td colspan="6" class="hint wrap">No elijas la fila que mejor salió: sería ajustarse al pasado y en real irá peor. Entrando siempre acertó un ${pct(base.winRate)} en ${base.n} entradas posibles.</td></tr>`;
  }

  function renderCalibration() {
    $('calTable').innerHTML = `<tr><th>El modelo dijo</th><th>Casos</th><th>Media que dijo</th><th>Acierto real</th></tr>`
      + Backtest.calibration(result).map(b => `<tr><td>${Math.round(b.lo * 100)}–${Math.min(100, Math.round(b.hi * 100))}%</td>
        <td>${b.n}</td><td>${pct(b.sumP / b.n)}</td><td>${pct(b.wins / b.n)}</td></tr>`).join('');
  }

  function renderWeights() {
    if (!result.weights) { $('weightsTable').innerHTML = ''; return; }
    const { long, short } = result.weights;
    $('weightsTable').innerHTML = `<tr><th>Patrón</th><th>Peso en compras</th><th>Peso en ventas</th></tr>`
      + Model.FEATURE_NAMES.map((name, j) => ({ name, l: long[j], s: short[j] }))
        .sort((a, b) => Math.max(Math.abs(b.l), Math.abs(b.s)) - Math.max(Math.abs(a.l), Math.abs(a.s)))
        .map(r => `<tr><td>${r.name}</td><td class="${r.l > 0 ? 'good' : 'bad'}">${signed(r.l)}</td><td class="${r.s > 0 ? 'good' : 'bad'}">${signed(r.s)}</td></tr>`).join('')
      + `<tr><td colspan="3" class="hint wrap">Positivo: cuanto mayor es ese valor, más probable el acierto según el modelo.</td></tr>`;
  }

  function renderTrades(trades) {
    const d = priceDigits(), WHY = { TP: 'Take profit', SL: 'Stop loss' };
    $('tradesTable').innerHTML = `<tr><th>Entrada</th><th>Dirección</th><th>Prob.</th><th>Precio entrada</th><th>Precio salida</th><th>Salida por</th><th>R</th></tr>`
      + (trades.slice(-30).reverse().map(t => `<tr><td>${fmtDate(bars[t.entryIdx].t)}</td>
        <td>${t.dir > 0 ? 'Compra' : 'Venta'}</td><td>${pct(t.prob)}</td><td>${t.entry.toFixed(d)}</td><td>${t.exit.toFixed(d)}</td>
        <td>${WHY[t.reason] || t.reason}</td><td class="${t.r > 0 ? 'good' : 'bad'}">${signed(t.r)}</td></tr>`).join('') || '<tr><td colspan="7">Sin operaciones.</td></tr>');
  }

  // Lienzo nítido y colores del tema
  function canvas(id) {
    const cv = $(id), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return null;
    cv.width = w * dpr; cv.height = h * dpr;
    const ctx = cv.getContext('2d'), css = getComputedStyle(document.documentElement);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '12px system-ui, sans-serif';
    return { ctx, w, h, col: n => css.getPropertyValue(n).trim() };
  }
  // Marcas en números redondos
  function ticks(min, max, count) {
    const raw = (max - min || 1) / count, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(k => k * mag >= raw) * mag;
    const out = [];
    for (let k = Math.ceil(min / step - 1e-9); k * step <= max + step * 1e-9; k++) out.push(k * step);
    return out;
  }
  function yAxis({ ctx, w, col }, pad, y, vals, label) {
    ctx.strokeStyle = col('--grid'); ctx.fillStyle = col('--muted'); ctx.lineWidth = 1; ctx.textAlign = 'right';
    for (const v of vals) {
      const yy = Math.round(y(v)) + 0.5;
      ctx.beginPath(); ctx.moveTo(pad.l, yy); ctx.lineTo(w - pad.r, yy); ctx.stroke();
      ctx.fillText(label(v), pad.l - 8, yy + 4);
    }
    ctx.textAlign = 'left';
  }
  // Años; en periodos cortos, meses
  function xAxis({ ctx, w, h, col }, pad, x, { dated, t0, t1 }) {
    ctx.fillStyle = col('--muted');
    if (!dated) { ctx.fillText('Primera operación', pad.l, h - 5); ctx.textAlign = 'right'; ctx.fillText('Última', w - pad.r, h - 5); ctx.textAlign = 'left'; return; }
    const short = t1 - t0 < 3 * 365 * DAY, d0 = new Date(t0), marks = [];
    for (let k = 1; ; k++) {
      const t = short ? Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + k, 1) : Date.UTC(d0.getUTCFullYear() + k, 0, 1);
      if (t > t1) break;
      marks.push(t);
    }
    const every = Math.max(1, Math.ceil((short ? 62 : 44) * marks.length / (w - pad.l - pad.r)));
    ctx.textAlign = 'center'; ctx.strokeStyle = col('--border');
    marks.forEach((t, i) => {
      if (i % every) return;
      const xx = Math.round(x(t)) + 0.5;
      ctx.beginPath(); ctx.moveTo(xx, h - pad.b); ctx.lineTo(xx, h - pad.b + 5); ctx.stroke();
      const s = short ? new Date(t).toLocaleDateString('es-ES', { timeZone: 'UTC', month: 'short', year: '2-digit' }) : String(new Date(t).getUTCFullYear());
      if (xx + ctx.measureText(s).width / 2 <= w) ctx.fillText(s, xx, h - 5);
    });
    ctx.textAlign = 'left';
  }
  function line({ ctx }, pts, color) {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    ctx.beginPath(); pts.forEach(([a, b], i) => i ? ctx.lineTo(a, b) : ctx.moveTo(a, b)); ctx.stroke();
  }

  function drawEquity(risk) {
    const c = canvas('equity');
    if (!c) return;
    const { ctx, w, h, col } = c, { trades, m } = last, p = period();
    if (!trades.length) { ctx.fillStyle = col('--muted'); ctx.fillText('Sin operaciones', 12, 20); return; }
    const eq = m.equity.map(v => v * risk), pad = { l: 66, r: 10, t: 12, b: 24 };
    const min = Math.min(0, ...eq), max = Math.max(0, ...eq), span = max - min || 1;
    const x = t => pad.l + (t - p.t0) / (p.t1 - p.t0 || 1) * (w - pad.l - pad.r);
    const y = v => pad.t + (1 - (v - min) / span) * (h - pad.t - pad.b);
    yAxis(c, pad, y, risk ? ticks(min, max, 4) : [0], delta);
    ctx.strokeStyle = col('--muted');
    ctx.beginPath(); ctx.moveTo(pad.l, y(0)); ctx.lineTo(w - pad.r, y(0)); ctx.stroke();
    xAxis(c, pad, x, p);
    line(c, eq.map((v, i) => [x(i ? p.at(trades[i - 1].exitIdx) : p.t0), y(v)]), eq[eq.length - 1] >= 0 ? col('--good') : col('--bad'));
  }

  // Dos gráficos con el mismo eje de fechas: el saldo y, debajo, lo que entra o se va en cada operación
  function drawSim() {
    const c = sim && canvas('simChart');
    if (!c) return;
    const { ctx, w, h, col } = c, { rows, cap } = sim, pad = { l: 72, r: 12, t: 24, b: 24 };
    const barsH = Math.round((h - pad.t - pad.b) * 0.3), gap = 34, topEnd = h - pad.b - barsH - gap, zero = Math.min(cap, ...rows.map(r => r.bal));
    const x = sim.scale = t => pad.l + 3 + (t - sim.t0) / (sim.t1 - sim.t0 || 1) * (w - pad.l - pad.r - 6);
    const max = Math.max(cap, ...rows.map(r => r.bal)), span = max - zero || 1, y = v => pad.t + (1 - (v - zero) / span) * (topEnd - pad.t);
    const gMin = Math.min(0, ...rows.map(r => r.gain)), gMax = Math.max(0, ...rows.map(r => r.gain)), b0 = topEnd + gap;
    const yb = v => b0 + (1 - (v - gMin) / (gMax - gMin || 1)) * barsH;

    ctx.fillStyle = col('--text'); ctx.fillText('Tu saldo', 0, 11); ctx.fillText('Entra o se va', 0, topEnd + 20);
    yAxis(c, pad, y, ticks(zero, max, 4), money);
    yAxis(c, pad, yb, [gMin, 0, gMax].filter((v, i, a) => a.indexOf(v) === i), delta);
    xAxis(c, pad, x, sim);
    // Lo que pusiste al empezar
    ctx.strokeStyle = col('--muted'); ctx.lineWidth = 1; ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.moveTo(pad.l, y(cap)); ctx.lineTo(w - pad.r, y(cap)); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(pad.l, yb(0)); ctx.lineTo(w - pad.r, yb(0)); ctx.stroke();

    const bw = Math.max(1.5, Math.min(8, 0.6 * (w - pad.l - pad.r) / rows.length));
    rows.forEach((r, i) => {
      ctx.globalAlpha = simSel < 0 || i === simSel ? 1 : 0.35;
      ctx.fillStyle = col(r.gain > 0 ? '--good' : '--bad');
      ctx.fillRect(x(r.x) - bw / 2, Math.min(yb(0), yb(r.gain)), bw, Math.max(1, Math.abs(yb(r.gain) - yb(0))));
    });
    ctx.globalAlpha = 1;
    line(c, [[x(sim.t0), y(cap)], ...rows.map(r => [x(r.x), y(r.bal)])], col('--accent'));
    const s = rows[simSel];
    if (s) {
      ctx.strokeStyle = col('--muted'); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x(s.x), pad.t); ctx.lineTo(x(s.x), h - pad.b); ctx.stroke();
      ctx.fillStyle = col('--accent'); ctx.strokeStyle = col('--card'); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x(s.x), y(s.bal), 5, 0, 7); ctx.fill(); ctx.stroke();
    }
  }
  window.addEventListener('resize', () => result && renderMoney());

  // ---------- Datos y ajustes propios ----------
  document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.pane').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== tab.dataset.tab));
  }));

  function setData(newBars, name) {
    if (newBars.length < 500) throw new Error(`Solo hay ${newBars.length} velas. Hacen falta al menos 500, mejor más de 2000.`);
    ++job;
    bars = newBars;
    result = null;
    source = { name };
    renderMarkets();
    for (const id of ['decision', 'trust', 'replay', 'numbers']) show(id, false);
    $('runBtn').disabled = false;
    info('runStatus', '');
    info('dataInfo', `${name}: ${bars.length} velas, del ${fmtDate(bars[0].t)} al ${fmtDate(bars[bars.length - 1].t)}. Revisa los ajustes y pulsa "Calcular con mis ajustes".`);
  }

  $('csvFile').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try { setData(Data.parseCSV(await file.text()), file.name); } catch (err) { info('dataInfo', err.message, true); }
  });
  $('apiKey').value = store.get('tdKey') || '';
  $('apiLoad').addEventListener('click', async () => {
    const key = $('apiKey').value.trim(), symbol = $('apiSymbol').value.trim();
    if (!key) return info('dataInfo', 'Escribe tu clave API de Twelve Data.', true);
    store.set('tdKey', key);
    info('dataInfo', 'Descargando…');
    try { setData(await Data.fetchTwelveData(symbol, $('apiInterval').value, key), `${symbol}, ${$('apiInterval').selectedOptions[0].text}`); }
    catch (err) { info('dataInfo', 'Error: ' + err.message, true); }
  });
  $('demoLoad').addEventListener('click', () => {
    $('pCost').value = 0.0001; $('pFin').value = 1; $('pMax').value = 24;   // precios parecidos al EUR/USD de 1 hora
    setData(Data.synthetic(), 'Ejemplo inventado');
  });

  $('runBtn').addEventListener('click', async () => {
    const p = params();
    if (!(p.sl > 0 && p.tp > 0 && p.cost >= 0 && p.fin >= 0 && p.maxBars >= 2 && p.trainPct >= 0.2 && p.trainPct <= 0.9 && p.folds >= 1)) {
      return info('runStatus', 'Revisa los ajustes: hay algún valor vacío o fuera de rango.', true);
    }
    const my = ++job;
    $('runBtn').disabled = true;
    info('runStatus', 'Calculando…');
    begin();
    try {
      await runTest(my);
      if (my !== job) return;
      const s = result.current;
      if (!s) throw new Error('no hay datos suficientes para la última vela.');
      const chk = Backtest.edgeCheck(result, Backtest.selectTrades(result, thr));
      const dir = s.pL >= s.pS ? 1 : -1, prob = Math.max(s.pL, s.pS), entry = bars[s.idx].c + dir * p.cost;
      const o = { dir, p: prob, minProb: minProb(p), entry, stop: entry - dir * p.sl * s.atr, target: entry + dir * p.tp * s.atr };
      renderDecision({ kind: !chk.edge ? 'avoid' : prob >= o.minProb ? 'enter' : 'wait', o, t: bars[s.idx].t, maxBars: p.maxBars });
      const sk = result.skipped.length ? ' Alguna parte de la prueba no tenía datos suficientes para aprender.' : '';
      info('runStatus', `Listo. El resultado está arriba, en "Qué dice el modelo".${sk}`);
      $('decision').scrollIntoView();
    } catch (err) {
      if (my === job) { fail(err); info('runStatus', 'Error: ' + err.message, true); }
    }
    $('runBtn').disabled = false;
  });

  // ---------- Arranque ----------
  Promise.all([getJSON('data/senales.json'), getJSON('data/index.json')])
    .then(([sig, idx]) => {
      summary = sig; marketIndex = idx;
      const g = groupsFor(iv), first = g.now[0] || g.wait[0] || g.out[0];
      renderMarkets();
      if (first) loadMarket(first.id);
    })
    .catch(err => { console.error(err); renderMarkets(); });
})();
