// Reusable map explorer for project pages.
//
// The page defines window.PROJECT_MAP before loading this file:
//   cities:  [{ id, name, file, text, rename }]   one data file per city (see tools/build_apc_data.py);
//            rename is an optional { 'words': 'replacement' } map for layer names in that city
//   menu:    a tree of choices for adding a layer. A branch is { label, ask, children: [...] },
//            a leaf is { label, key, title, gain, fallback }. `ask` is the question shown for the
//            branch's children; `title` is the layer's name on the map; `fallback` is the key to
//            use in cities that lack this one.
//   steps:   { values: [...], unit, ask }   e.g. travel time thresholds; column = key + '_' + step
//   defaults: [{ key, step }]   layers shown when the page opens
//   valueLabel, areaLabel, legendNote: wording for tooltips and the legend
//
// Each layer colours every zone in its own colour, stronger where the value is higher,
// so several layers can be stacked and compared on the same map.
(function () {
  var C = window.PROJECT_MAP;
  var PALETTE = ['#1246B5', '#C0392B', '#0E8A6A', '#D97706', '#5B6B7F', '#6C001B'];
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var alphaFor = function (t) { return Math.sqrt(t) * 0.8; };   // value (0 to 1) to fill opacity

  // ---------- menu tree ----------
  var leafByKey = {};
  (function walk(node, path) {
    (node.children || []).forEach(function (ch) {
      var p = path.concat([ch.label]);
      if (ch.key) { ch.path = p; leafByKey[ch.key] = ch; } else walk(ch, p);
    });
  })(C.menu, []);

  // ---------- map ----------
  var map = L.map('map', { zoomControl: true, preferCanvas: true, scrollWheelZoom: false, zoomSnap: 0.25 });
  map.getContainer().addEventListener('mouseenter', function () { map.scrollWheelZoom.enable(); });
  map.getContainer().addEventListener('mouseleave', function () { map.scrollWheelZoom.disable(); });
  // OpenStreetMap streets, greyed out with CSS (see .leaflet-tile-pane in project.css) so data layers stand out.
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  var renderer = L.canvas({ padding: 0.3 });

  var cache = {}, city = null, cityConf = null, cityId = null, layers = [], nextId = 1, areaLayer = null, hitLayer = null;

  // ---------- data ----------
  function load(id) {
    if (cache[id]) return Promise.resolve(cache[id]);
    var c = C.cities.filter(function (x) { return x.id === id; })[0];
    $('mapStatus').textContent = 'Loading ' + c.name + '...';
    return fetch(c.file).then(function (r) { return r.json(); }).then(function (d) {
      d.idx = {};
      d.fields.forEach(function (f, i) { d.idx[f] = i; });
      d.features = d.cells.map(function (cell, i) {
        var rings = cell.g.map(function (r) { var out = []; for (var k = 0; k < r.length; k += 2) out.push([r[k], r[k + 1]]); return out; });
        return { type: 'Feature', properties: { i: i }, geometry: rings.length === 1 ? { type: 'Polygon', coordinates: rings } : { type: 'MultiPolygon', coordinates: rings.map(function (r) { return [r]; }) } };
      });
      d.bounds = L.geoJSON({ type: 'FeatureCollection', features: d.features }).getBounds();
      cache[id] = d;
      $('mapStatus').textContent = '';
      return d;
    });
  }
  var has = function (key, step) { return !!city && city.idx[key + '_' + step] !== undefined; };
  function keyFor(key, step) { var k = key; while (k && !has(k, step)) k = (leafByKey[k] || {}).fallback; return k || null; }
  var usable = function (l) { return !!keyFor(l.key, l.step); };
  var col = function (l) { return keyFor(l.key, l.step) + '_' + l.step; };
  // A city can reword layer names, e.g. where real-world speeds were not available.
  function cityWords(t) { var r = cityConf && cityConf.rename; if (r) Object.keys(r).forEach(function (a) { t = t.split(a).join(r[a]); }); return t; }
  var titleOf = function (l) { var k = keyFor(l.key, l.step) || l.key; return cityWords(leafByKey[k].title) + ', ' + l.step + ' ' + C.steps.unit; };
  function stats(l) {
    var i = city.idx[col(l)], sum = 0, n = 0, max = 0;
    city.cells.forEach(function (c) { var v = c.v[i]; if (v != null) { sum += v; n++; if (v > max) max = v; } });
    return { mean: n ? sum / n : 0, max: Math.max(max, 1) };
  }

  // ---------- drawing ----------
  function styleFor(l) {
    var i = city.idx[col(l)], top = l.gain ? l.stats.max : 100;
    return function (f) {
      var v = city.cells[f.properties.i].v[i];
      var t = v == null ? 0 : Math.min(1, v / top);
      return { stroke: false, fillColor: l.color, fillOpacity: alphaFor(t) * l.opacity };
    };
  }
  function drawLayer(l) {
    if (l.leaf) { map.removeLayer(l.leaf); l.leaf = null; }
    if (!city || !usable(l)) return;
    l.stats = stats(l);
    if (!l.visible) return;
    l.leaf = L.geoJSON({ type: 'FeatureCollection', features: city.features }, { renderer: renderer, interactive: false, style: styleFor(l) }).addTo(map);
  }
  function drawArea() {
    if (areaLayer) { map.removeLayer(areaLayer); areaLayer = null; }
    if (city && $('showArea').checked) {
      areaLayer = L.geoJSON({ type: 'FeatureCollection', features: city.features.filter(function (f) { return city.cells[f.properties.i].m; }) },
        { renderer: renderer, interactive: false, style: { color: '#B8860B', weight: 1.2, fill: false, opacity: 0.9 } }).addTo(map);
    }
  }
  function redraw() { layers.forEach(drawLayer); drawArea(); if (hitLayer) hitLayer.bringToFront(); renderList(); renderLegend(); }

  function tooltip(i) {
    var rows = layers.filter(function (l) { return l.visible && usable(l); }).map(function (l) {
      var v = city.cells[i].v[city.idx[col(l)]];
      return '<div class="tt-row"><i style="background:' + l.color + '"></i><span>' + esc(titleOf(l)) + '</span><b>' + (v == null ? 'n/a' : (l.gain ? '+' : '') + v + '%') + '</b></div>';
    });
    return '<div class="tt"><b>' + esc(C.valueLabel) + '</b>' + (rows.join('') || 'Turn on a layer to see values here.') +
      (city.cells[i].m ? '<div class="tt-note">' + esc(C.areaLabel) + '</div>' : '') + '</div>';
  }
  function buildHit() {
    if (hitLayer) map.removeLayer(hitLayer);
    hitLayer = L.geoJSON({ type: 'FeatureCollection', features: city.features }, {
      renderer: renderer,
      style: { stroke: true, weight: 0, color: '#111', fillOpacity: 0, fillColor: '#000' },
      onEachFeature: function (f, lyr) {
        lyr.bindTooltip(function () { return tooltip(f.properties.i); }, { sticky: true, direction: 'top', offset: [0, -8] });
        lyr.on('mouseover', function () { lyr.setStyle({ weight: 2 }); });
        lyr.on('mouseout', function () { lyr.setStyle({ weight: 0 }); });
      }
    }).addTo(map);
  }

  // ---------- legend (bottom right of the map, can be minimised) ----------
  var legendOpen = true;
  var Legend = L.Control.extend({
    options: { position: 'bottomright' },
    onAdd: function () {
      var div = L.DomUtil.create('div', 'legend');
      L.DomEvent.disableClickPropagation(div);
      L.DomEvent.disableScrollPropagation(div);
      div.id = 'legend';
      div.addEventListener('click', function (e) {
        if (e.target.closest('.legend-toggle')) { legendOpen = !legendOpen; renderLegend(); div.querySelector('.legend-toggle').focus(); }
      });
      return div;
    }
  });
  new Legend().addTo(map);
  function ramp(color) {
    return 'linear-gradient(90deg,' + [0, 0.25, 0.5, 0.75, 1].map(function (t) {
      return color + ('0' + Math.round(alphaFor(t) * 255).toString(16)).slice(-2) + ' ' + t * 100 + '%';
    }).join(',') + ')';
  }
  function renderLegend() {
    var vis = layers.filter(function (l) { return l.visible && usable(l); });
    var body = vis.map(function (l) {
      return '<div class="lg-item"><div class="lg-name">' + esc(titleOf(l)) + '</div>' +
        '<div class="lg-ramp" style="background:' + ramp(l.color) + '"></div>' +
        '<div class="lg-ends"><span>' + (l.gain ? '+0%' : '0%') + '</span><span>' + (l.gain && l.stats ? '+' + l.stats.max + '%' : '100%') + '</span></div></div>';
    }).join('');
    if ($('showArea').checked) body += '<div class="lg-item lg-area"><span class="lg-outline"></span>' + esc(C.areaLabel) + '</div>';
    $('legend').innerHTML = '<button type="button" class="legend-toggle" aria-expanded="' + legendOpen + '">Legend<span aria-hidden="true">' + (legendOpen ? '&minus;' : '+') + '</span></button>' +
      (legendOpen ? '<div class="lg-body"><p class="lg-note">' + esc(C.legendNote) + '</p>' + (body || '<p class="lg-note">No layers are turned on.</p>') + '</div>' : '');
  }

  // ---------- layer chips ----------
  function renderList() {
    $('layers').innerHTML = layers.map(function (l) {
      var ok = usable(l);
      var avg = !ok ? 'Not available for this city.' : l.stats ? 'City average: ' + (l.gain ? '+' : '') + l.stats.mean.toFixed(1) + '% of jobs.' : '';
      var leaf = leafByKey[keyFor(l.key, l.step) || l.key];
      return '<li class="chip-layer' + (l.open ? ' open' : '') + (ok ? '' : ' off') + '" data-id="' + l.id + '">' +
        '<div class="chip-head">' +
          '<input type="checkbox" ' + (l.visible ? 'checked' : '') + (ok ? '' : ' disabled') + ' aria-label="Show ' + esc(titleOf(l)) + '">' +
          '<i class="sw" style="background:' + l.color + '"></i>' +
          '<button type="button" class="chip-title" aria-expanded="' + !!l.open + '">' + esc(titleOf(l)) + '</button>' +
          '<button type="button" class="chip-x" aria-label="Remove layer">&times;</button>' +
        '</div>' +
        (l.open ? '<div class="chip-body">' +
          '<p>' + esc(cityWords(leaf.path.join(' › '))) + '</p><p>' + avg + '</p>' +
          '<label class="op"><span class="op-label">Layer opacity: how strongly this layer is drawn over the map</span>' +
          '<input type="range" min="0.2" max="1" step="0.05" value="' + l.opacity + '">' +
          '<span class="op-ends"><span>Faint</span><span class="op-val">' + Math.round(l.opacity * 100) + '%</span><span>Solid</span></span></label>' +
        '</div>' : '') +
      '</li>';
    }).join('');
    $('emptyHint').hidden = layers.length > 0;
  }
  function find(el) { var li = el.closest('.chip-layer'); return li && layers.filter(function (l) { return l.id === +li.dataset.id; })[0]; }
  $('layers').addEventListener('change', function (e) {
    var l = find(e.target); if (!l || e.target.type !== 'checkbox') return;
    l.visible = e.target.checked; drawLayer(l); if (hitLayer) hitLayer.bringToFront(); renderLegend();
  });
  $('layers').addEventListener('input', function (e) {
    var l = find(e.target); if (!l || e.target.type !== 'range') return;
    l.opacity = +e.target.value;
    if (l.leaf) l.leaf.setStyle(styleFor(l));
    e.target.closest('.op').querySelector('.op-val').textContent = Math.round(l.opacity * 100) + '%';
  });
  $('layers').addEventListener('click', function (e) {
    var l = find(e.target); if (!l) return;
    if (e.target.closest('.chip-x')) {
      if (l.leaf) map.removeLayer(l.leaf);
      layers = layers.filter(function (x) { return x !== l; });
      renderList(); renderLegend();
    } else if (e.target.closest('.chip-title')) {
      l.open = !l.open; renderList();
      var t = document.querySelector('.chip-layer[data-id="' + l.id + '"] .chip-title'); if (t) t.focus();
    }
  });

  function addLayer(key, step) {
    if (layers.some(function (l) { return l.key === key && l.step === step; })) return;
    var used = layers.map(function (l) { return l.color; });
    var color = PALETTE.filter(function (c) { return used.indexOf(c) < 0; })[0] || PALETTE[layers.length % PALETTE.length];
    var l = { id: nextId++, key: key, step: step, gain: !!leafByKey[key].gain, color: color, opacity: 1, visible: true, open: false };
    layers.push(l);
    drawLayer(l);
    if (hitLayer) hitLayer.bringToFront();
    renderList(); renderLegend();
  }

  // ---------- add-a-layer builder: one row of buttons per step ----------
  var trail = null;   // null = closed; otherwise the list of nodes picked so far
  function leaves(node) { return node.key ? [node] : [].concat.apply([], node.children.map(leaves)); }
  function nodeOk(node) { return leaves(node).some(function (lf) { return C.steps.values.some(function (s) { return !!keyFor(lf.key, s); }); }); }
  function renderBuilder(focus) {
    var b = $('builder');
    if (!trail) { b.innerHTML = '<button type="button" class="add-btn" data-act="open">+ Add a layer</button>'; return; }
    var node = trail.length ? trail[trail.length - 1] : C.menu, crumbs = trail.map(function (n) { return esc(cityWords(n.label)); }).join(' › ');
    var ask, opts;
    if (node.key) {
      ask = C.steps.ask;
      opts = C.steps.values.map(function (s) {
        var ok = !!keyFor(node.key, s), dup = layers.some(function (l) { return l.key === node.key && l.step === s; });
        return '<button type="button" class="opt" data-step="' + s + '"' + (ok && !dup ? '' : ' disabled') + '>' + s + ' ' + esc(C.steps.unit) + '</button>';
      });
    } else {
      ask = node.ask;
      opts = node.children.map(function (ch, i) { return '<button type="button" class="opt" data-i="' + i + '"' + (nodeOk(ch) ? '' : ' disabled') + '>' + esc(cityWords(ch.label)) + '</button>'; });
    }
    b.innerHTML = '<div class="builder">' +
      '<div class="crumbs">Add a layer' + (crumbs ? ' › ' + crumbs : '') + '</div>' +
      '<div class="ask">' + esc(ask) + '</div><div class="opts">' + opts.join('') + '</div>' +
      '<div class="builder-nav">' + (trail.length ? '<button type="button" class="link" data-act="back">‹ Back</button>' : '<span></span>') +
      '<button type="button" class="link" data-act="cancel">Cancel</button></div></div>';
    if (focus) { var first = b.querySelector('.opt:not([disabled])'); if (first) first.focus(); }
  }
  $('builder').addEventListener('click', function (e) {
    var t = e.target.closest('button'); if (!t) return;
    var act = t.dataset.act;
    if (act === 'open') trail = [];
    else if (act === 'cancel') trail = null;
    else if (act === 'back') trail.pop();
    else if (t.dataset.step) { addLayer(trail[trail.length - 1].key, +t.dataset.step); trail = null; }
    else if (t.dataset.i) { var node = trail.length ? trail[trail.length - 1] : C.menu; trail.push(node.children[+t.dataset.i]); }
    renderBuilder(true);
    if (!trail) $('builder').querySelector('.add-btn').focus();
  });
  $('showArea').addEventListener('change', function () { drawArea(); if (hitLayer) hitLayer.bringToFront(); renderLegend(); });

  // ---------- cities ----------
  $('cities').innerHTML = C.cities.map(function (c) { return '<button type="button" data-id="' + c.id + '">' + esc(c.name) + '</button>'; }).join('');
  $('cities').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) selectCity(b.dataset.id); });
  function selectCity(id) {
    cityId = id;
    var c = C.cities.filter(function (x) { return x.id === id; })[0];
    $('cities').querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.id === id)); });
    $('cityText').innerHTML = c.text; // written by the site author in the page config
    if (location.hash.slice(1) !== id) history.replaceState(null, '', '#' + id);
    load(id).then(function (d) {
      if (cityId !== id) return;
      city = d;
      cityConf = c;
      map.invalidateSize();
      map.fitBounds(d.bounds, { padding: [10, 10] });
      buildHit();
      redraw();
      renderBuilder(false);
    });
  }
  window.addEventListener('hashchange', function () {
    var h = location.hash.slice(1);
    if (h !== cityId && C.cities.some(function (c) { return c.id === h; })) selectCity(h);
  });

  C.defaults.forEach(function (d) {
    layers.push({ id: nextId++, key: d.key, step: d.step, gain: !!leafByKey[d.key].gain, color: PALETTE[layers.length], opacity: 1, visible: true, open: false });
  });
  renderList(); renderLegend(); renderBuilder(false);
  var start = location.hash.slice(1);
  selectCity(C.cities.some(function (c) { return c.id === start; }) ? start : C.cities[0].id);
})();
