// Gráfico de velas con líneas de entrada, stop loss y take profit. Lo usan la decisión y la práctica.
const Chart = (() => {
  const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function create(el) {
    if (typeof LightweightCharts === 'undefined') { el.classList.add('hidden'); return null; }
    const chart = LightweightCharts.createChart(el, {
      autoSize: true,
      layout: { background: { color: cssVar('--card') }, textColor: cssVar('--muted'), fontFamily: '"IBM Plex Sans", system-ui, sans-serif' },
      grid: { vertLines: { color: cssVar('--grid') }, horzLines: { color: cssVar('--grid') } },
      rightPriceScale: { borderColor: cssVar('--border') },
      timeScale: { borderColor: cssVar('--border'), timeVisible: true, secondsVisible: false, rightOffset: 6 },
      handleScroll: { vertTouchDrag: false },
    });
    let lines = [], prices = [];
    const series = chart.addCandlestickSeries({
      upColor: cssVar('--good'), downColor: cssVar('--bad'), borderVisible: false, lastValueVisible: false, priceLineVisible: false, wickUpColor: cssVar('--good'), wickDownColor: cssVar('--bad'),
      // El eje siempre incluye las líneas, aunque el take profit quede lejos del precio
      autoscaleInfoProvider: original => {
        const r = original();
        if (r && r.priceRange && prices.length) {
          r.priceRange.minValue = Math.min(r.priceRange.minValue, ...prices);
          r.priceRange.maxValue = Math.max(r.priceRange.maxValue, ...prices);
        }
        return r;
      },
    });
    return {
      chart, series,
      // Cuántas velas caben a un tamaño cómodo según el ancho del gráfico
      visible: () => Math.max(35, Math.min(120, Math.round(el.clientWidth / 13))),
      setBars(data, digits) {
        series.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 1 / 10 ** digits } });
        series.setData(data);
      },
      setLevels(lv) {
        lines.forEach(l => series.removePriceLine(l));
        lines = [];
        prices = lv ? [lv.entry, lv.stop, lv.target].filter(Number.isFinite) : [];
        if (!lv) return;
        for (const [price, color, title] of [[lv.entry, cssVar('--line'), 'Entrada'], [lv.stop, cssVar(lv.stopName ? '--good' : '--bad'), lv.stopName || 'Stop loss'], [lv.target, cssVar('--good'), 'Take profit']]) {
          if (!Number.isFinite(price)) continue;
          lines.push(series.createPriceLine({ price, color, lineWidth: 1, axisLabelVisible: true, title }));
        }
      },
    };
  }

  return { create, cssVar };
})();
