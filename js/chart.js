// Gráfico de velas con líneas de entrada, stop loss y take profit. Lo usan la decisión y la práctica.
const Chart = (() => {
  const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function create(el) {
    if (typeof LightweightCharts === 'undefined') { el.classList.add('hidden'); return null; }
    const chart = LightweightCharts.createChart(el, {
      autoSize: true,
      layout: { background: { color: cssVar('--card') }, textColor: cssVar('--muted') },
      grid: { vertLines: { color: cssVar('--grid') }, horzLines: { color: cssVar('--grid') } },
      rightPriceScale: { borderColor: cssVar('--border') },
      timeScale: { borderColor: cssVar('--border'), timeVisible: true, secondsVisible: false, rightOffset: 6 },
      handleScroll: { vertTouchDrag: false },
    });
    let lines = [], prices = [];
    const series = chart.addCandlestickSeries({
      upColor: '#16a34a', downColor: '#dc2626', borderVisible: false, lastValueVisible: false, priceLineVisible: false, wickUpColor: '#16a34a', wickDownColor: '#dc2626',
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
      visible: () => Math.max(35, Math.min(160, Math.round(el.clientWidth / 11))),
      setBars(data, digits) {
        series.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 1 / 10 ** digits } });
        series.setData(data);
      },
      setLevels(lv) {
        lines.forEach(l => series.removePriceLine(l));
        lines = [];
        prices = lv ? [lv.entry, lv.stop, lv.target] : [];
        if (!lv) return;
        for (const [price, color, title] of [[lv.entry, '#2563eb', 'Entrada'], [lv.stop, '#dc2626', 'Stop loss'], [lv.target, '#16a34a', 'Take profit']]) {
          lines.push(series.createPriceLine({ price, color, lineWidth: 2, axisLabelVisible: true, title }));
        }
      },
    };
  }

  return { create };
})();
