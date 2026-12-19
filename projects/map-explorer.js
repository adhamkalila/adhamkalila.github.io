// Reusable map explorer for project pages.
//
// The page defines window.PROJECT_MAP before loading this file:
//   cities:    [{ id, name, file, text }]       one data file per city (see tools/build_apc_data.py)
//   variables: [{ group, key, label, gain, fallback }]  options in the "Add a layer" list;
//              fallback is the key to use where a city lacks this one
//   steps:     { values: [...], start, unit }   e.g. travel time thresholds; column = key + '_' + step
//   defaults:  [{ key, step }]                  layers shown when the page opens
//   areaLabel: text for the optional outline layer (cells with m = 1)
//
// Each layer colours every zone in its own colour, with stronger colour for higher values,
// so several layers can be stacked and compared on the same map.
(function () {
  var C = window.PROJECT_MAP;
  var PALETTE = ['#1246B5', '#C0392B', '#0E8A6A', '#D97706', '#5B6B7F', '#6C001B'];
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };

  var map = L.map('map', { zoomControl: true, preferCanvas: true, scrollWheelZoom: false });
  map.on('focus', function () { map.scrollWheelZoom.enable(); });
  map.getContainer().addEventListener('mouseenter', function () { map.scrollWheelZoom.enable(); });
  map.getContainer().addEventListener('mouseleave', function () { map.scrollWheelZoom.disable(); });
  map.createPane('labels');
  map.getPane('labels').style.zIndex = 650;
  map.getPane('labels').style.pointerEvents = 'none';
  var attr = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';
  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png', { attribution: attr, subdomains: 'abcd', maxZoom: 19 }).addTo(map);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png', { pane: 'labels', subdomains: 'abcd', maxZoom: 19 }).addTo(map);
  var renderer = L.canvas({ padding: 0.3 });

  var cache = {}, city = null, cityId = C.cities[0].id, layers = [], nextId = 1, areaLayer = null, hitLayer = null;
  var varByKey = {};
  C.variables.forEach(function (v) { varByKey[v.key] = v; });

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
  // A variable can name a fallback to use in cities that lack it (for example docked only).
  function keyFor(l) { var k = l.key; while (k && !has(k, l.step)) k = (varByKey[k] || {}).fallback; return k || l.key; }
  var col = function (l) { return keyFor(l) + '_' + l.step; };
  var usable = function (l) { return has(keyFor(l), l.step); };
  var nameOf = function (l) { return (varByKey[keyFor(l)] || varByKey[l.key]).label; };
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
      return { stroke: false, fillColor: l.color, fillOpacity: Math.pow(t, 0.85) * 0.85 * l.opacity };
    };
  }
  function drawLayer(l) {
    if (l.leaf) { map.removeLayer(l.leaf); l.leaf = null; }
    if (!l.visible || !city || !usable(l)) return;
    l.stats = stats(l);
    l.leaf = L.geoJSON({ type: 'FeatureCollection', features: city.features }, { renderer: renderer, interactive: false, style: styleFor(l) }).addTo(map);
  }
  function drawAll() {
    layers.forEach(drawLayer);
    if (areaLayer) { map.removeLayer(areaLayer); areaLayer = null; }
    if (city && $('showArea') && $('showArea').checked) {
      areaLayer = L.geoJSON({ type: 'FeatureCollection', features: city.features.filter(function (f) { return city.cells[f.properties.i].m; }) },
        { renderer: renderer, interactive: false, style: { color: '#B8860B', weight: 1.2, fill: false, opacity: 0.9 } }).addTo(map);
    }
    if (hitLayer) hitLayer.bringToFront();
  }
  function tooltip(i) {
    var rows = layers.filter(function (l) { return l.visible && usable(l); }).map(function (l) {
      var v = city.cells[i].v[city.idx[col(l)]];
      return '<div class="tt-row"><i style="background:' + l.color + '"></i><span>' + esc(nameOf(l)) + ', ' + l.step + ' ' + C.steps.unit + '</span><span><b style="display:inline">' + (v == null ? 'n/a' : (l.gain ? '+' : '') + v + '%') + '</b></span></div>';
    });
    return '<div class="tt"><b>' + esc(C.valueLabel) + '</b>' + (rows.join('') || 'Turn on a layer to see values here.') + (city.cells[i].m ? '<div style="margin-top:4px;color:#8a6d00">' + esc(C.areaLabel) + '</div>' : '') + '</div>';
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

  // ---------- layer list ----------
  function renderList() {
    $('layers').innerHTML = layers.map(function (l) {
      var ok = usable(l);
      var avg = ok && l.stats ? (l.gain ? 'City average: +' : 'City average: ') + l.stats.mean.toFixed(1) + '%' : (ok ? '' : 'Not available for this city');
      var top = l.gain && l.stats ? '+' + l.stats.max + '%' : '100%';
      return '<li class="layer" data-id="' + l.id + '">' +
        '<div class="layer-top"><input type="checkbox" ' + (l.visible ? 'checked' : '') + (ok ? '' : ' disabled') + ' aria-label="Show layer">' +
        '<div class="layer-name">' + esc(nameOf(l)) + ', ' + l.step + ' ' + esc(C.steps.unit) + '<small>' + esc(l.group) + ' · ' + avg + '</small></div>' +
        '<button class="layer-x" type="button" aria-label="Remove layer">&times;</button></div>' +
        '<div class="ramp" style="background:linear-gradient(90deg,' + l.color + '00,' + l.color + 'd9)"></div>' +
        '<div class="ramp-ends"><span>' + (l.gain ? '+0%' : '0%') + '</span><span>' + top + '</span></div>' +
        '<input type="range" min="0.2" max="1" step="0.05" value="' + l.opacity + '" aria-label="Layer opacity"></li>';
    }).join('');
    $('emptyHint').hidden = layers.length > 0;
  }
  function find(el) { var li = el.closest('.layer'); return li && layers.filter(function (l) { return l.id === +li.dataset.id; })[0]; }
  $('layers').addEventListener('change', function (e) {
    var l = find(e.target); if (!l) return;
    if (e.target.type === 'checkbox') { l.visible = e.target.checked; drawLayer(l); if (hitLayer) hitLayer.bringToFront(); }
  });
  $('layers').addEventListener('input', function (e) {
    var l = find(e.target); if (!l || e.target.type !== 'range') return;
    l.opacity = +e.target.value; if (l.leaf) l.leaf.setStyle(styleFor(l));
  });
  $('layers').addEventListener('click', function (e) {
    if (!e.target.classList.contains('layer-x')) return;
    var l = find(e.target); if (l.leaf) map.removeLayer(l.leaf);
    layers = layers.filter(function (x) { return x !== l; });
    renderList();
  });

  function usedColors() { return layers.map(function (l) { return l.color; }); }
  function addLayer(key, step) {
    var v = varByKey[key];
    if (layers.some(function (l) { return l.key === key && l.step === step; })) return;
    var color = PALETTE.filter(function (c) { return usedColors().indexOf(c) < 0; })[0] || PALETTE[layers.length % PALETTE.length];
    var l = { id: nextId++, key: key, step: step, label: v.label, group: v.group, gain: !!v.gain, color: color, opacity: 1, visible: true };
    layers.push(l);
    drawLayer(l);
    if (hitLayer) hitLayer.bringToFront();
    renderList();
  }

  // ---------- controls ----------
  function fillVarSelect() {
    var groups = [];
    C.variables.forEach(function (v) { if (groups.indexOf(v.group) < 0) groups.push(v.group); });
    var step = +$('addStep').value;
    $('addVar').innerHTML = groups.map(function (g) {
      return '<optgroup label="' + esc(g) + '">' + C.variables.filter(function (v) { return v.group === g; }).map(function (v) {
        return '<option value="' + v.key + '"' + (has(v.key, step) ? '' : ' disabled') + '>' + esc(v.label) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }
  $('addStep').innerHTML = C.steps.values.map(function (s) { return '<option value="' + s + '"' + (s === C.steps.start ? ' selected' : '') + '>' + s + ' ' + esc(C.steps.unit) + '</option>'; }).join('');
  $('addStep').addEventListener('change', fillVarSelect);
  $('addBtn').addEventListener('click', function () { addLayer($('addVar').value, +$('addStep').value); });
  $('showArea').addEventListener('change', drawAll);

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
      map.fitBounds(d.bounds, { padding: [10, 10] });
      buildHit();
      fillVarSelect();
      drawAll();
      renderList();
    });
  }

  var start = location.hash.slice(1);
  if (!C.cities.some(function (c) { return c.id === start; })) start = C.cities[0].id;
  window.addEventListener('hashchange', function () {
    var h = location.hash.slice(1);
    if (h !== cityId && C.cities.some(function (c) { return c.id === h; })) selectCity(h);
  });
  C.defaults.forEach(function (d) {
    var v = varByKey[d.key];
    layers.push({ id: nextId++, key: d.key, step: d.step, label: v.label, group: v.group, gain: !!v.gain, color: PALETTE[layers.length], opacity: 1, visible: true });
  });
  selectCity(start);
})();
