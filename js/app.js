/* =========================================================
   TERRA CAFÉ · Punto de venta
   Cada empleado entra con su propia cuenta (correo y contraseña).
   Lo que ve cada puesto lo decide la base de datos (supabase/schema.sql),
   no solo esta página.
   ========================================================= */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hoy = () => ymd(new Date());
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const hhmm = ts => { const d = new Date(+ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const COLS = ['#a47a52', '#5b6340', '#8e9a7e', '#b0866a', '#6f7d6a', '#8a7f6c', '#b89a5e', '#4a4843'];
const DB = window.DB;

const S = { me: null, perfiles: [], turnos: [], abiertos: [], movs: [], vEmp: '', prods: [], extras: [], cfg: { nombre: 'Terra Café', moneda: '$', pie: '¡Gracias por tu visita!', bloqueo: 10 },
  ventas: [], hoyVentas: [], ordenes: [], cart: [], cat: 'Todo', q: '', view: 'vender', dia: hoy(), metodo: 'Efectivo', listo: false };
const money = n => (S.cfg.moneda || '$') + (Number(n) || 0).toLocaleString('es', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n2 = x => Math.round((Number(x) || 0) * 100) / 100;

// Tablas en móvil: etiqueta cada celda con el nombre de su columna
new MutationObserver(() => { for (const c of document.querySelectorAll('.stack td:not([data-l])')) { let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan; c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || ''; } }).observe(document.body, { childList: true, subtree: true });

// ---------- vistas y permisos ----------
const VISTAS = ['vender', 'barra', 'ventas', 'turnos', 'menu', 'empleados', 'ajustes'];
const PERM = { cajero: ['vender', 'barra'], barista: ['barra'], supervisor: VISTAS };
const ROL = { cajero: 'Cajero', barista: 'Barista', supervisor: 'Supervisor' };
const activo = () => !!S.me && S.me.activo !== false && !!PERM[S.me.rol];
const esSup = () => activo() && S.me.rol === 'supervisor';
const puede = v => activo() && PERM[S.me.rol].includes(v);
document.querySelectorAll('nav button').forEach(b => b.onclick = () => go(b.dataset.v));
function go(v) {
  if (activo() && !puede(v)) v = PERM[S.me.rol][0];
  S.view = v;
  document.querySelectorAll('main>section').forEach(s => s.hidden = s.id !== v);
  document.querySelectorAll('nav button').forEach(b => b.setAttribute('aria-current', b.dataset.v === v));
  if (location.hash.slice(1) !== v) history.replaceState(null, '', '#' + v);
  render();
}
addEventListener('hashchange', () => { const v = location.hash.slice(1); if (VISTAS.includes(v)) go(v); });

// ---------- carga de datos ----------
const pendientes = new Set(); let tCarga = 0;
function recargar(...ts) { ts.forEach(t => pendientes.add(t)); clearTimeout(tCarga); tCarga = setTimeout(cargarPendientes, 250); }
async function cargarPendientes() {
  if (!activo()) { pendientes.clear(); return; }
  const ts = pendientes.has('*') ? ['config', 'productos', 'extras', 'perfiles', 'ordenes', 'ventas', 'turnos', 'movimientos'] : [...pendientes];
  pendientes.clear();
  try { await Promise.all(ts.map(cargar)); status(''); }
  catch (e) { status('No se pudieron cargar los datos: ' + e.message); }
  render();
}
async function cargar(t) {
  const sup = esSup();
  if (t === 'config') { const c = await DB.getConfig(); if (c) S.cfg = { ...S.cfg, ...c }; }
  else if (t === 'productos') S.prods = await DB.getProductos();
  else if (t === 'extras') S.extras = await DB.getExtras();
  else if (t === 'perfiles') {
    S.perfiles = await DB.getPerfiles();
    const yo = S.perfiles.find(p => p.id === S.me.id);
    if (yo) { const antes = S.me.rol + S.me.activo; S.me = { ...S.me, ...yo }; if (antes !== S.me.rol + S.me.activo) { if (!activo()) return; go(S.view); recargar('*'); } }
  }
  else if (t === 'ordenes') { S.ordenes = await DB.getOrdenes(hoy()); avisoNuevas(); }
  else if (t === 'ventas') {
    if (!sup) { S.ventas = []; S.hoyVentas = []; return; }
    S.ventas = await DB.getVentas(S.dia);
    S.hoyVentas = S.dia === hoy() ? S.ventas : await DB.getVentas(hoy());
    revisarEstacion();
  }
  else if (t === 'turnos') {
    [S.turnos, S.abiertos] = await Promise.all([DB.getTurnos(S.dia), DB.getAbiertos()]);
    if (sup) await cargar('movimientos');
  }
  else if (t === 'movimientos') { if (sup) S.movs = await DB.getMovs([...new Set([...S.turnos, ...S.abiertos].map(x => x.id))]); }
}
DB.onChange(t => { if (t === 'movimientos') recargar('movimientos'); else recargar(t); });
setInterval(() => { if (activo() && !document.hidden) recargar('ordenes', 'turnos', 'ventas'); }, 20000);
let DIAH = hoy();
setInterval(() => { if (DIAH !== hoy()) { const viejo = DIAH; DIAH = hoy(); if (S.dia === viejo) { S.dia = DIAH; $('dia').value = $('tdia').value = S.dia; } recargar('ordenes', 'ventas', 'turnos'); } }, 60000);

// ---------- vender ----------
const sortP = a => [...a].sort((x, y) => (x.orden ?? 0) - (y.orden ?? 0) || String(x.nombre).localeCompare(y.nombre));
const cats = () => { const c = []; for (const p of sortP(S.prods)) if (p.activo !== false && !c.includes(p.cat || 'Otros')) c.push(p.cat || 'Otros'); return c; };
const colorOf = cat => { const all = [...new Set(sortP(S.prods).map(p => p.cat || 'Otros'))]; return COLS[Math.max(0, all.indexOf(cat)) % COLS.length]; };
const imgSrc = v => { v = String(v || ''); return /^(data:image\/|https:\/\/|ilustraciones\/[\w.-]+$)/.test(v) ? v : ''; };
const folioSig = () => Math.max(0, ...S.ordenes.map(o => +o.folio || 0)) + 1;

function renderVender() {
  const cs = cats(); if (S.cat !== 'Todo' && !cs.includes(S.cat)) S.cat = 'Todo';
  $('cats').innerHTML = ['Todo', ...cs].map(c => `<button data-c="${esc(c)}" aria-pressed="${c === S.cat}">${esc(c)}</button>`).join('');
  const q = S.q.trim().toLowerCase();
  const list = sortP(S.prods).filter(p => p.activo !== false && (S.cat === 'Todo' || (p.cat || 'Otros') === S.cat) && (!q || String(p.nombre).toLowerCase().includes(q)));
  const inCart = id => S.cart.reduce((a, l) => a + (l.id === id ? l.cant : 0), 0);
  $('grid').innerHTML = list.length ? list.map(p => {
    const n = inCart(p.id), src = imgSrc(p.img);
    return `<button class="prod" data-id="${esc(p.id)}" style="--c:${colorOf(p.cat || 'Otros')}">${n ? `<span class="n">${n}</span>` : ''}${src ? `<img class="pimg" src="${esc(src)}" alt="" loading="lazy">` : ''}<b>${esc(p.nombre)}</b><span>${esc(p.cat || 'Otros')}</span>${p.tamanos?.length || p.con_extras ? `<span class="op">${[p.tamanos?.length ? p.tamanos.length + ' tamaños' : '', p.con_extras ? 'extras' : ''].filter(Boolean).join(' · ')}</span>` : ''}<em>${money(p.precio)}</em></button>`;
  }).join('') : `<div class="empty" style="grid-column:1/-1">${S.prods.length ? 'No hay productos que coincidan.' : 'El menú está vacío.' + (esSup() ? ' <button class="btn sec sm" data-goto="menu">Agregar productos</button>' : '')}</div>`;
  const { sub, dsc, tot, arts } = totales();
  $('lines').innerHTML = S.cart.length ? S.cart.map((l, i) => `<div class="line"><span class="nm">${esc(l.nombre)}${l.tam ? ' · ' + esc(l.tam) : ''}</span><span class="pr">${money(l.precio * l.cant)}</span>${(l.extras?.length || l.nota) ? `<span class="det">${esc([...(l.extras || []).map(x => '+ ' + x.n), l.nota ? '“' + l.nota + '”' : ''].filter(Boolean).join(', '))}</span>` : ''}<div class="qty" style="grid-column:1/-1"><button data-i="${i}" data-d="-1" aria-label="Quitar uno">−</button><b>${l.cant}</b><button data-i="${i}" data-d="1" aria-label="Agregar uno">+</button><span>× ${money(l.precio)}</span><button class="x" data-i="${i}" data-d="x">Quitar</button></div></div>`).join('')
    : '<p class="note" style="text-align:center;padding:30px 0">Toca un producto para agregarlo a la orden.</p>';
  $('sub').textContent = money(sub); $('descv').textContent = '−' + money(dsc); $('rowdesc').hidden = !dsc; $('tot').textContent = money(tot);
  $('cobrar').disabled = !S.cart.length; $('vaciar').disabled = !S.cart.length;
  $('folio').textContent = 'Folio #' + folioSig();
  $('verOrden').hidden = !S.cart.length; $('verOrden').innerHTML = `<span>${arts} artículo${arts === 1 ? '' : 's'}</span><span>Ver orden · ${esc(money(tot))}</span>`;
}
function totales() { const sub = n2(S.cart.reduce((a, l) => a + l.precio * l.cant, 0)); const pct = Math.min(100, Math.max(0, Number($('desc').value) || 0)); const dsc = Math.round(sub * pct) / 100; return { sub, pct, dsc, tot: n2(sub - dsc), arts: S.cart.reduce((a, l) => a + l.cant, 0) }; }
$('cats').onclick = e => { const b = e.target.closest('button'); if (b) { S.cat = b.dataset.c; render(); } };
$('buscar').oninput = e => { S.q = e.target.value; render(); };
$('grid').onclick = e => {
  if (e.target.dataset.goto) { go(e.target.dataset.goto); return; }
  const b = e.target.closest('.prod'); if (!b) return; const p = S.prods.find(x => x.id === b.dataset.id); if (!p) return;
  if (p.tamanos?.length || (p.con_extras && S.extras.some(x => x.activo !== false))) abrirOpc(p);
  else addLine({ id: p.id, nombre: p.nombre, tam: '', extras: [], nota: '', precio: Number(p.precio) || 0, cant: 1 });
};
const keyOf = l => [l.id, l.tam || '', (l.extras || []).map(x => x.n).sort().join('+'), l.nota || ''].join('|');
function addLine(n) { const k = keyOf(n), l = S.cart.find(x => keyOf(x) === k); if (l) l.cant += n.cant; else S.cart.push(n); render(); guardaCarrito(); }
const fmtDelta = p => p ? (p > 0 ? '+' : '−') + money(Math.abs(p)) : '';
const O = { p: null, tam: 0, ex: new Set(), cant: 1 };
function abrirOpc(p) {
  O.p = p; O.tam = 0; O.ex = new Set(); O.cant = 1; $('oNota').value = ''; $('oTit').textContent = p.nombre;
  const src = imgSrc(p.img); $('oImg').hidden = !src; if (src) $('oImg').src = src;
  const ts = p.tamanos || []; $('oTamW').hidden = !ts.length;
  const xs = p.con_extras ? sortP(S.extras).filter(x => x.activo !== false) : []; $('oExW').hidden = !xs.length;
  $('oTam').innerHTML = ts.map((t, i) => `<button type="button" data-i="${i}"><span>${esc(t.n)}</span><small>${esc(money((Number(p.precio) || 0) + (Number(t.p) || 0)))}</small></button>`).join('');
  $('oEx').innerHTML = xs.map(x => `<button type="button" data-x="${esc(x.id)}"><span>${esc(x.nombre)}</span><small>${esc(fmtDelta(Number(x.precio) || 0) || 'sin costo')}</small></button>`).join('');
  pintaOpc(); $('dOpc').showModal();
}
function opcLinea() {
  const p = O.p, t = (p.tamanos || [])[O.tam], xs = S.extras.filter(x => O.ex.has(x.id));
  return { id: p.id, nombre: p.nombre, tam: t ? t.n : '', extras: xs.map(x => ({ n: x.nombre, p: Number(x.precio) || 0 })), nota: $('oNota').value.trim(), precio: n2((Number(p.precio) || 0) + (t ? Number(t.p) || 0 : 0) + xs.reduce((a, x) => a + (Number(x.precio) || 0), 0)), cant: O.cant };
}
function pintaOpc() {
  document.querySelectorAll('#oTam button').forEach(b => b.setAttribute('aria-pressed', +b.dataset.i === O.tam));
  document.querySelectorAll('#oEx button').forEach(b => b.setAttribute('aria-pressed', O.ex.has(b.dataset.x)));
  $('oCant').textContent = O.cant; const l = opcLinea(); $('oOk').textContent = 'Agregar · ' + money(l.precio * l.cant);
}
$('oTam').onclick = e => { const b = e.target.closest('button'); if (b) { O.tam = +b.dataset.i; pintaOpc(); } };
$('oEx').onclick = e => { const b = e.target.closest('button'); if (!b) return; const id = b.dataset.x; O.ex.has(id) ? O.ex.delete(id) : O.ex.add(id); pintaOpc(); };
$('oMenos').onclick = () => { if (O.cant > 1) O.cant--; pintaOpc(); }; $('oMas').onclick = () => { O.cant++; pintaOpc(); };
$('oCancel').onclick = () => $('dOpc').close();
$('fOpc').onsubmit = e => { e.preventDefault(); const l = opcLinea(); $('dOpc').close(); addLine(l); };
$('lines').onclick = e => { const b = e.target.closest('button[data-i]'); if (!b) return; const i = +b.dataset.i, d = b.dataset.d; if (d === 'x') S.cart.splice(i, 1); else { S.cart[i].cant += +d; if (S.cart[i].cant < 1) S.cart.splice(i, 1); } render(); guardaCarrito(); };
$('desc').oninput = () => { render(); guardaCarrito(); };
$('cliente').oninput = guardaCarrito;
$('vaciar').onclick = () => confirmar('¿Vaciar la orden?', 'Se quitarán todos los productos de la orden actual.', () => { S.cart = []; $('desc').value = ''; $('cliente').value = ''; render(); guardaCarrito(); });
$('verOrden').onclick = () => $('ticket').scrollIntoView({ behavior: 'smooth' });
// la orden en curso sobrevive a una recarga de la página
const CK = 'terra-carrito';
function guardaCarrito() { try { sessionStorage.setItem(CK, JSON.stringify({ cart: S.cart, desc: $('desc').value, cliente: $('cliente').value })); } catch (e) { /* sin espacio */ } }
try { const c = JSON.parse(sessionStorage.getItem(CK)); if (c && Array.isArray(c.cart)) { S.cart = c.cart; $('desc').value = c.desc || ''; $('cliente').value = c.cliente || ''; } } catch (e) { /* nada */ }

// ---------- cobro ----------
$('cobrar').onclick = () => {
  if (!miTurno()) { formAbrirTurno('Para cobrar, primero abre tu turno.'); return; }
  const { tot } = totales(); $('pTot').textContent = money(tot); $('recibido').value = ''; $('ref').value = ''; setMetodo('Efectivo');
  const sug = [...new Set([tot, Math.ceil(tot / 10) * 10, Math.ceil(tot / 50) * 50, Math.ceil(tot / 100) * 100, Math.ceil(tot / 200) * 200, Math.ceil(tot / 500) * 500])].filter(x => x >= tot).slice(0, 5);
  $('quick').innerHTML = sug.map(x => `<button type="button" data-v="${x}">${x === tot ? 'Exacto' : esc(money(x))}</button>`).join('');
  calcCambio(); $('dPago').showModal(); setTimeout(() => $('recibido').focus(), 50);
};
$('metodos').onclick = e => { const b = e.target.closest('button'); if (b) setMetodo(b.dataset.m); };
function setMetodo(m) { S.metodo = m; document.querySelectorAll('#metodos button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m)); $('efe').hidden = m !== 'Efectivo'; $('tarj').hidden = m !== 'Tarjeta'; calcCambio(); }
$('quick').onclick = e => { const b = e.target.closest('button'); if (b) { $('recibido').value = b.dataset.v; calcCambio(); } };
$('recibido').oninput = calcCambio;
$('ref').oninput = calcCambio;
function calcCambio() {
  const { tot } = totales(); const r = Number($('recibido').value); const c = $('cambio');
  if (S.metodo === 'Tarjeta') { $('pOk').disabled = !$('ref').value.trim(); return; }
  if (S.metodo !== 'Efectivo') { $('pOk').disabled = false; return; }
  if (!$('recibido').value) { c.textContent = 'Captura lo recibido o confirma si es exacto.'; c.className = 'cambio'; $('pOk').disabled = false; return; }
  const d = n2(r - tot); c.textContent = d >= 0 ? 'Cambio: ' + money(d) : 'Faltan ' + money(-d); c.className = 'cambio' + (d < 0 ? ' neg' : ''); $('pOk').disabled = d < 0;
}
$('pCancel').onclick = () => $('dPago').close();
$('fPago').onsubmit = async e => {
  e.preventDefault(); const { sub, pct, dsc, tot } = totales(); const now = new Date();
  const rec = S.metodo === 'Efectivo' ? (Number($('recibido').value) || tot) : tot;
  const v = { dia: ymd(now), hora: pad(now.getHours()) + ':' + pad(now.getMinutes()), ts: now.getTime(),
    items: S.cart.map(l => ({ id: l.id, nombre: l.nombre, tam: l.tam || '', extras: l.extras || [], nota: l.nota || '', precio: l.precio, cant: l.cant })),
    subtotal: sub, desc_pct: pct, descuento: dsc, total: tot, metodo: S.metodo, recibido: rec, cambio: n2(rec - tot), cliente: $('cliente').value.trim(), ref: S.metodo === 'Tarjeta' ? $('ref').value.trim() : '' };
  if (S.metodo === 'Tarjeta' && !v.ref) { $('ref').focus(); return; }
  $('pOk').disabled = true;
  let r; try { r = await DB.registrarVenta(v); } catch (err) { status('No se pudo guardar la venta: ' + err.message); aviso('No se pudo guardar la venta: ' + err.message, 8000); $('pOk').disabled = false; return; }
  const venta = { ...v, ...r, anulada: false };
  $('dPago').close(); $('pOk').disabled = false;
  S.cart = []; $('desc').value = ''; $('cliente').value = ''; guardaCarrito(); recargar('ordenes', 'ventas');
  $('rTit').textContent = venta.metodo === 'Efectivo' && venta.cambio > 0 ? 'Cambio: ' + money(venta.cambio) : 'Venta registrada';
  mostrar([docTicket(venta)], { venta }); $('rOk').textContent = 'Nueva orden';
  if (estacionActiva()) return;
  if (PR.auto && PR.modo !== 'ninguna') { const docs = [docTicket(venta)]; if (PR.comanda) docs.push(docComanda(venta)); imprimirUI(docs, { cajon: PR.cajon && venta.metodo === 'Efectivo' }); }
  else if (PR.cajon && venta.metodo === 'Efectivo' && PR.modo === 'rawbt') imprimirUI([], { cajon: true, soloCajon: true });
  render();
};

// ---------- documentos para ticket ----------
const W = () => PR.ancho == 80 ? 48 : 32;
const lnw = (a, b, w) => { a = String(a); b = String(b); const sp = w - a.length - b.length; return sp >= 1 ? a + ' '.repeat(sp) + b : a.slice(0, Math.max(0, w - b.length - 1)) + ' ' + b; };
const nombreNeg = () => S.cfg.nombre || 'Terra Café';
function docTicket(v) {
  const w = W(), ln = (a, b) => lnw(a, b, w), hr = '-'.repeat(w);
  const d = [{ s: nombreNeg(), c: 1, g: 1 }, { s: `Folio #${v.folio}  ${v.dia} ${v.hora}`, c: 1 }];
  if (v.emp) d.push({ s: 'Atendió: ' + v.emp.nombre, c: 1 });
  if (v.cliente) d.push({ s: 'Cliente: ' + v.cliente, c: 1 });
  d.push(hr);
  v.items.forEach(i => { d.push(ln(`${i.cant} x ${i.nombre}${i.tam ? ' ' + i.tam : ''}`, money(i.precio * i.cant))); (i.extras || []).forEach(x => d.push('    + ' + x.n)); if (i.nota) d.push('    "' + i.nota + '"'); });
  d.push(hr, ln('Subtotal', money(v.subtotal)));
  if (+v.descuento) d.push(ln(`Descuento ${v.desc_pct}%`, '-' + money(v.descuento)));
  d.push({ s: lnw('TOTAL', money(v.total), w / 2), t: ln('TOTAL', money(v.total)), g: 1 }, ln('Pago', v.metodo));
  if (v.ref) d.push(ln('No. transacción', v.ref));
  if (v.metodo === 'Efectivo') d.push(ln('Recibido', money(v.recibido)), ln('Cambio', money(v.cambio)));
  if (v.anulada) d.push({ s: '*** ANULADO ***', c: 1, b: 1 });
  if (S.cfg.pie) d.push('', { s: S.cfg.pie, c: 1 });
  return d;
}
function docComanda(v) {
  const w = W(), hr = '-'.repeat(w);
  const d = [{ s: 'COMANDA', c: 1, b: 1 }, { s: '#' + v.folio + (v.cliente ? ' ' + v.cliente : ''), c: 1, g: 1 }, { s: v.hora, c: 1 }, hr];
  v.items.forEach(i => { d.push({ s: `${i.cant} x ${i.nombre}${i.tam ? ' ' + i.tam : ''}`, b: 1 }); (i.extras || []).forEach(x => d.push('    + ' + x.n)); if (i.nota) d.push('    "' + i.nota + '"'); });
  d.push(hr); return d;
}
function docCorte() {
  const w = W(), ln = (a, b) => lnw(a, b, w), hr = '-'.repeat(w); const vs = S.ventas.filter(v => !v.anulada); const pm = {};
  vs.forEach(v => { pm[v.metodo] = (pm[v.metodo] || 0) + (+v.total || 0); }); const tot = vs.reduce((a, v) => a + (+v.total || 0), 0);
  return [{ s: nombreNeg(), c: 1, g: 1 }, { s: 'Corte de caja ' + S.dia, c: 1 }, hr, ln('Tickets', vs.length), ...['Efectivo', 'Tarjeta', 'Transferencia'].map(m => ln(m, money(pm[m] || 0))), hr, { s: lnw('TOTAL', money(tot), w / 2), t: ln('TOTAL', money(tot)), g: 1 }, ln('Efectivo en caja', money(pm.Efectivo || 0)), ln('Tickets anulados', S.ventas.length - vs.length)];
}
const nrm = e => typeof e === 'string' ? { s: e } : e;
function toText(docs) { const w = W(); return docs.map(doc => doc.map(e => { const x = nrm(e), t = x.t ?? x.s; return x.c ? ' '.repeat(Math.max(0, Math.floor((w - t.length) / 2))) + t : t; }).join('\n')).join('\n\n' + '='.repeat(w) + '\n\n'); }
let RCUR = { docs: [], venta: null };
function mostrar(docs, o = {}) {
  RCUR = { docs, venta: o.venta || null }; $('rTxt').textContent = toText(docs); $('rImp').textContent = ''; $('rImp').className = 'note';
  const remoto = PR.modo === 'ninguna' && !!o.venta;
  $('rPrint').hidden = PR.modo === 'ninguna' && !remoto; $('rPrint').textContent = remoto ? 'Imprimir en caja' : 'Imprimir';
  if (!$('dRec').open) $('dRec').showModal();
}
$('rPrint').onclick = async () => {
  if (PR.modo !== 'ninguna') { imprimirUI(RCUR.docs, {}); return; }
  const v = RCUR.venta; if (!v) return; $('rImp').className = 'note'; $('rImp').textContent = 'Enviando a la estación de impresión…';
  try { await DB.pedirReimpresion(v.id); $('rImp').textContent = 'Enviado. El equipo de la caja lo imprimirá en unos segundos (si está encendido con la estación activa).'; }
  catch (e) { $('rImp').className = 'note err'; $('rImp').textContent = 'No se pudo enviar: ' + e.message; }
};
$('rOk').onclick = () => $('dRec').close();
$('rCopy').onclick = async () => { try { await navigator.clipboard.writeText($('rTxt').textContent); $('rCopy').textContent = 'Copiado'; } catch (e) { $('rCopy').textContent = 'No se pudo copiar'; } setTimeout(() => $('rCopy').textContent = 'Copiar ticket', 1500); };

// ---------- confirmación ----------
let onSi = null;
function confirmar(t, x, fn) { $('cTit').textContent = t; $('cTxt').textContent = x; onSi = fn; $('dConf').showModal(); }
$('cNo').onclick = () => $('dConf').close(); $('cSi').onclick = () => { $('dConf').close(); onSi?.(); };

// ---------- ventas (solo supervisores) ----------
$('dia').value = S.dia;
$('dia').onchange = () => { S.dia = $('dia').value || hoy(); $('tdia').value = S.dia; recargar('ventas', 'turnos'); };
$('vEmp').onchange = () => { S.vEmp = $('vEmp').value; render(); };
function renderVentas() {
  const nums = [...new Map(S.ventas.filter(v => v.emp).map(v => [v.emp_id, v.emp])).entries()];
  if (S.vEmp && !nums.some(([n]) => n === S.vEmp)) S.vEmp = '';
  $('vEmp').innerHTML = '<option value="">Todos los empleados</option>' + nums.map(([n, e]) => `<option value="${esc(n)}" ${n === S.vEmp ? 'selected' : ''}>${esc(e.num)} · ${esc(e.nombre)}</option>`).join('');
  const base = S.vEmp ? S.ventas.filter(v => v.emp_id === S.vEmp) : S.ventas;
  const vs = base.filter(v => !v.anulada), tot = vs.reduce((a, v) => a + (+v.total || 0), 0), arts = vs.reduce((a, v) => a + v.items.reduce((b, i) => b + i.cant, 0), 0);
  $('vtit').textContent = S.dia === hoy() ? 'Ventas de hoy' : 'Ventas del ' + new Date(S.dia + 'T12:00').toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });
  const an = base.length - vs.length;
  $('kpis').innerHTML = [['Total vendido', money(tot), 'main'], ['Tickets', vs.length], ['Ticket promedio', money(vs.length ? tot / vs.length : 0)], ['Artículos', arts], ['Descuentos', money(vs.reduce((a, v) => a + (+v.descuento || 0), 0))]].map(([a, b, c]) => `<div class="kpi ${c || ''}"><span>${a}</span><b>${esc(b)}</b></div>`).join('') + (an ? `<div class="kpi"><span>Anulados</span><b>${an}</b></div>` : '');
  const bars = rows => { const m = Math.max(1, ...rows.map(r => r[1])); return rows.length ? rows.map(([n, v, lbl]) => `<div class="hb"><span class="t">${esc(n)}</span><i style="width:${v / m * 100}%"></i><b>${esc(lbl)}</b></div>`).join('') : '<p class="note">Sin ventas.</p>'; };
  const pm = {}; vs.forEach(v => { pm[v.metodo] = (pm[v.metodo] || 0) + (+v.total || 0); });
  $('pmet').innerHTML = bars(Object.entries(pm).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, money(v)]));
  const pt = {}; vs.forEach(v => v.items.forEach(i => { pt[i.nombre] = (pt[i.nombre] || 0) + i.cant; }));
  $('ptop').innerHTML = bars(Object.entries(pt).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, v, v + ' u.']));
  const rows = [...base].sort((a, b) => b.ts - a.ts);
  $('tickets').innerHTML = rows.length ? rows.map(v => `<tr class="${v.anulada ? 'anul' : ''}"><td>#${esc(v.folio)}</td><td>${esc(v.hora)}</td><td>${esc(v.emp ? v.emp.num + ' · ' + v.emp.nombre : '')}</td><td>${esc(v.cliente)}</td><td>${esc(v.items.map(i => i.cant + '× ' + i.nombre + (i.tam ? ' ' + i.tam : '') + (i.extras?.length ? ' (' + i.extras.map(x => x.n).join(', ') + ')' : '')).join(', '))}</td><td>${esc(v.metodo)}${v.ref ? '<br><small class="note">Trans. ' + esc(v.ref) + '</small>' : ''}</td><td class="num">${esc(money(v.total))}</td><td><button class="lnk" data-ver="${esc(v.id)}">Ver</button>${v.anulada ? '' : `<button class="lnk" data-anu="${esc(v.id)}">Anular</button>`}</td></tr>`).join('') : '<tr><td colspan="8" class="note">No hay tickets este día.</td></tr>';
}
$('tickets').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const v = S.ventas.find(x => x.id === (b.dataset.ver || b.dataset.anu)); if (!v) return;
  if (b.dataset.ver) { $('rTit').textContent = 'Ticket #' + v.folio + (v.anulada ? ' (anulado)' : ''); mostrar([docTicket(v)], { venta: v }); $('rOk').textContent = 'Cerrar'; }
  else confirmar('¿Anular ticket #' + v.folio + '?', 'La venta dejará de contar en los totales y saldrá de la barra, pero quedará en el historial.', () => DB.updVenta(v.id, { anulada: true }).then(() => recargar('ventas', 'ordenes')).catch(err => status('Error: ' + err.message)));
};
$('corte').onclick = () => { $('rTit').textContent = 'Corte de caja'; mostrar([docCorte()]); $('rOk').textContent = 'Cerrar'; };

// ---------- menú (solo supervisores) ----------
const parseTam = str => String(str || '').split(',').map(x => x.trim()).filter(Boolean).map(x => { const m = x.match(/^(.*?)\s*([+-]\s*\d+(?:[.,]\d+)?)?$/); return { n: m[1].trim(), p: m[2] ? Number(m[2].replace(/\s/g, '').replace(',', '.')) : 0 }; }).filter(t => t.n);
const fmtTam = t => (t || []).map(x => x.n + (x.p ? ' ' + (x.p > 0 ? '+' : '') + x.p : '')).join(', ');
const guardaP = p => { S.prods = S.prods.filter(x => x.id !== p.id).concat(p); return DB.saveProducto(p).catch(err => { status('Error: ' + err.message); recargar('productos'); }); };
const guardaX = x => { S.extras = S.extras.filter(y => y.id !== x.id).concat(x); return DB.saveExtra(x).catch(err => { status('Error: ' + err.message); recargar('extras'); }); };
function renderMenu() {
  renderExtras();
  const f = document.activeElement; if (f && $('mlist').contains(f) && f.tagName === 'INPUT') return;
  const ps = sortP(S.prods);
  $('mlist').innerHTML = ps.length ? ps.map(p => { const src = imgSrc(p.img); return `<div class="mrow" data-id="${esc(p.id)}"><button class="fotob ${src ? 'si' : ''}" data-foto="1" aria-label="${src ? 'Foto de ' + esc(p.nombre) : 'Agregar foto a ' + esc(p.nombre)}">${src ? `<img src="${esc(src)}" alt="">` : '+ Foto'}</button><input class="nmf" data-f="nombre" value="${esc(p.nombre)}" aria-label="Nombre"><input class="ctf" data-f="cat" value="${esc(p.cat)}" aria-label="Categoría" list="catlist"><input class="prf" data-f="precio" type="number" step="0.5" min="0" value="${esc(p.precio)}" aria-label="Precio base"><input class="tmf" data-f="tamanos" value="${esc(fmtTam(p.tamanos))}" placeholder="Tamaños (opcional)" aria-label="Tamaños"><label class="sw"><input type="checkbox" data-f="con_extras" ${p.con_extras ? 'checked' : ''}>Extras</label><label class="sw"><input type="checkbox" data-f="activo" ${p.activo !== false ? 'checked' : ''}>Disponible</label><button class="lnk" data-del="1" style="color:var(--bad)">Borrar</button></div>`; }).join('') + `<datalist id="catlist">${[...new Set(ps.map(p => p.cat))].map(c => `<option value="${esc(c)}">`).join('')}</datalist>`
    : '<div class="empty">Aún no hay productos. Toca “Agregar producto”.</div>';
}
$('mlist').addEventListener('change', e => {
  const r = e.target.closest('.mrow'); if (!r) return; const p = S.prods.find(x => x.id === r.dataset.id); if (!p) return; const f = e.target.dataset.f;
  if (f === 'tamanos') { const t = parseTam(e.target.value); e.target.value = fmtTam(t); guardaP({ ...p, tamanos: t }); return; }
  const v = f === 'activo' || f === 'con_extras' ? e.target.checked : f === 'precio' ? Math.max(0, Number(e.target.value) || 0) : e.target.value.trim();
  if (f === 'nombre' && !v) { e.target.value = p.nombre; return; }
  guardaP({ ...p, [f]: f === 'cat' ? (v || 'Otros') : v });
});
$('mlist').addEventListener('focusout', () => setTimeout(() => { if (!$('mlist').contains(document.activeElement)) renderMenu(); }, 0));
$('mlist').onclick = e => {
  const fb = e.target.closest('[data-foto]'); if (fb) { const p = S.prods.find(x => x.id === fb.closest('.mrow').dataset.id); if (p) fotoDe(p); return; }
  if (!e.target.dataset.del) return; const p = S.prods.find(x => x.id === e.target.closest('.mrow').dataset.id);
  if (p) confirmar('¿Borrar ' + p.nombre + '?', 'Se quitará del menú. Las ventas anteriores no cambian.', () => { S.prods = S.prods.filter(x => x.id !== p.id); render(); DB.delProducto(p.id).catch(err => { status('Error: ' + err.message); recargar('productos'); }); });
};
$('nuevo').onclick = async () => {
  const mx = Math.max(0, ...S.prods.map(p => p.orden ?? 0));
  const p = { id: 'p' + uid(), nombre: 'Nuevo producto', cat: S.cat !== 'Todo' ? S.cat : (cats()[0] || 'Café'), precio: 0, activo: true, orden: mx + 1, tamanos: [], con_extras: false, img: '' };
  await guardaP(p); render();
  const i = document.querySelector(`.mrow[data-id="${p.id}"] input`); if (i) { i.focus(); i.select(); }
};
function renderExtras() {
  const f = document.activeElement; if (f && $('xlist').contains(f) && f.tagName === 'INPUT') return;
  const xs = sortP(S.extras);
  $('xlist').innerHTML = xs.length ? xs.map(x => `<div class="xrow" data-id="${esc(x.id)}"><input data-f="nombre" value="${esc(x.nombre)}" aria-label="Nombre del extra"><input data-f="precio" type="number" step="0.5" min="0" value="${esc(x.precio)}" aria-label="Precio del extra"><label class="sw"><input type="checkbox" data-f="activo" ${x.activo !== false ? 'checked' : ''}>Disponible</label><button class="lnk" data-del="1" style="color:var(--bad)">Borrar</button></div>`).join('') : '<p class="note">Aún no hay extras.</p>';
}
$('xlist').addEventListener('change', e => {
  const r = e.target.closest('.xrow'); if (!r) return; const x = S.extras.find(y => y.id === r.dataset.id); if (!x) return; const f = e.target.dataset.f;
  const v = f === 'activo' ? e.target.checked : f === 'precio' ? Math.max(0, Number(e.target.value) || 0) : e.target.value.trim(); if (f === 'nombre' && !v) { e.target.value = x.nombre; return; }
  guardaX({ ...x, [f]: v });
});
$('xlist').addEventListener('focusout', () => setTimeout(() => { if (!$('xlist').contains(document.activeElement)) renderExtras(); }, 0));
$('xlist').onclick = e => {
  if (!e.target.dataset.del) return; const x = S.extras.find(y => y.id === e.target.closest('.xrow').dataset.id);
  if (x) confirmar('¿Borrar ' + x.nombre + '?', 'Se quitará de la lista de extras.', () => { S.extras = S.extras.filter(y => y.id !== x.id); render(); DB.delExtra(x.id).catch(err => { status('Error: ' + err.message); recargar('extras'); }); });
};
$('nuevoX').onclick = async () => {
  const x = { id: 'x' + uid(), nombre: 'Nuevo extra', precio: 0, activo: true, orden: Math.max(0, ...S.extras.map(y => y.orden ?? 0)) + 1 };
  await guardaX(x); render();
  const i = document.querySelector(`.xrow[data-id="${x.id}"] input`); if (i) { i.focus(); i.select(); }
};

// ---------- fotos ----------
let FP = null;
function fotoDe(p) { FP = p; const src = imgSrc(p.img); if (!src) { elegirFoto(); return; } $('fTit').textContent = p.nombre; $('fImg').src = src; $('fRes').textContent = ''; $('dFoto').showModal(); }
function elegirFoto() { $('fFile').value = ''; $('fFile').click(); }
$('fCambiar').onclick = () => elegirFoto(); $('fCerrar').onclick = () => $('dFoto').close();
$('fQuitar').onclick = async () => {
  const p = S.prods.find(x => x.id === FP?.id); if (!p) return; const viejo = p.img; $('fRes').textContent = 'Quitando…';
  try { await DB.saveProducto({ ...p, img: '' }); S.prods = S.prods.map(x => x.id === p.id ? { ...p, img: '' } : x); render(); $('dFoto').close(); DB.borrarFoto(viejo).catch(() => {}); }
  catch (e) { $('fRes').textContent = 'No se pudo quitar: ' + e.message; }
};
function recortar(file, W = 480, H = 360) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
      const r = Math.max(W / im.naturalWidth, H / im.naturalHeight), w = im.naturalWidth * r, h = im.naturalHeight * r;
      x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.drawImage(im, (W - w) / 2, (H - h) / 2, w, h); URL.revokeObjectURL(u);
      c.toBlob(b => b ? res(b) : rej(new Error('No se pudo procesar la imagen')), 'image/jpeg', 0.82);
    };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('Ese archivo no es una imagen que el navegador pueda abrir. Prueba con JPG o PNG.')); };
    im.src = u;
  });
}
$('fFile').onchange = async e => {
  const file = e.target.files?.[0], p0 = FP; if (!file || !p0) return;
  const msg = (t, ms) => { if ($('dFoto').open) $('fRes').textContent = t; aviso(t, ms); }; msg('Subiendo foto…', 0);
  try {
    const blob = DB.mode === 'demo' ? await recortar(file, 240, 180) : await recortar(file);
    const img = await DB.subirFoto(blob);
    const p = S.prods.find(x => x.id === p0.id) || p0, viejo = p.img;
    await DB.saveProducto({ ...p, img }); S.prods = S.prods.map(x => x.id === p.id ? { ...p, img } : x); render();
    if (viejo && viejo !== img) DB.borrarFoto(viejo).catch(() => {});
    msg('Foto guardada.', 3000); if ($('dFoto').open) $('dFoto').close();
  } catch (err) { msg('No se pudo subir la foto: ' + (err.message || err), 10000); }
};

// ---------- ajustes ----------
function renderAjustes() {
  renderImp(); if ($('ajustes').contains(document.activeElement)) return;
  $('cfgNombre').value = S.cfg.nombre || ''; $('cfgMon').value = S.cfg.moneda || ''; $('cfgPie').value = S.cfg.pie || ''; $('cfgBloq').value = S.cfg.bloqueo ?? 10;
  $('modo').textContent = DB.mode === 'supabase' ? 'Los datos se guardan en la nube (Supabase) y se comparten entre todos los equipos.' : 'MODO DEMO: los datos se guardan solo en este navegador. Para usarlo en la cafetería, conecta Supabase (ver README).';
}
$('cfgSave').onclick = () => {
  const c = { nombre: $('cfgNombre').value.trim() || 'Terra Café', moneda: $('cfgMon').value.trim() || '$', pie: $('cfgPie').value.trim(), bloqueo: Math.max(0, Math.min(240, parseInt($('cfgBloq').value) || 0)) };
  DB.saveConfig(c).then(() => { S.cfg = { ...S.cfg, ...c }; render(); $('cfgSave').textContent = 'Guardado'; setTimeout(() => $('cfgSave').textContent = 'Guardar ajustes', 1500); }).catch(err => status('Error: ' + err.message));
};

// ---------- impresora ----------
const PK = 'terra-impresora';
const PR = Object.assign({ modo: 'ninguna', ancho: 58, auto: false, comanda: false, cajon: false, corte: true, estacion: false, desde: 0 }, (() => { try { return JSON.parse(localStorage.getItem(PK)) || {}; } catch (e) { return {}; } })());
const guardaPR = () => { try { localStorage.setItem(PK, JSON.stringify(PR)); } catch (e) { /* nada */ } };
const CP = { 'á': 0xA0, 'é': 0x82, 'í': 0xA1, 'ó': 0xA2, 'ú': 0xA3, 'ñ': 0xA4, 'Ñ': 0xA5, 'ü': 0x81, 'Ü': 0x9A, '¡': 0xAD, '¿': 0xA8, 'Á': 0xB5, 'É': 0x90, 'Í': 0xD6, 'Ó': 0xE0, 'Ú': 0xE9, '°': 0xF8 };
function enc(s) { const o = []; for (const ch of String(s).replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[·•]/g, '-').replace(/[−–—]/g, '-')) { const c = ch.charCodeAt(0); if (c >= 32 && c < 127) o.push(c); else if (CP[ch]) o.push(CP[ch]); else { const b = ch.normalize('NFD').charCodeAt(0); o.push(b >= 32 && b < 127 ? b : 63); } } return o; }
function escpos(docs, o) {
  const b = [0x1B, 0x40, 0x1B, 0x74, 0x02];
  if (o.cajon) b.push(0x1B, 0x70, 0x00, 0x19, 0xFA);
  for (const doc of docs) {
    for (const e of doc) { const x = nrm(e); b.push(0x1B, 0x61, x.c ? 1 : 0, 0x1B, 0x45, x.b || x.g ? 1 : 0, 0x1D, 0x21, x.g ? 0x11 : 0, ...enc(x.s), 0x0A); }
    b.push(0x1B, 0x45, 0, 0x1D, 0x21, 0, 0x1B, 0x61, 0, 0x1B, 0x64, 0x04); if (PR.corte) b.push(0x1D, 0x56, 0x01);
  }
  b.push(0x1B, 0x40); return new Uint8Array(b);
}
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
async function imprimir(docs, o = {}) {
  if (PR.modo === 'ninguna') throw new Error('No hay impresora configurada en este equipo. Elige una en Ajustes.');
  if (PR.modo === 'rawbt') { location.href = 'rawbt:base64,' + b64(escpos(docs, o)); return; }
  if (o.soloCajon || !docs.length) return;
  const pa = $('printArea'); pa.style.setProperty('--pw', PR.ancho == 80 ? '72mm' : '48mm');
  pa.innerHTML = docs.map(doc => '<div class="pdoc">' + doc.map(e => { const x = nrm(e); return `<div class="${x.c ? 'c ' : ''}${x.b ? 'b ' : ''}${x.g ? 'g' : ''}">${esc(x.s) || '&nbsp;'}</div>`; }).join('') + '</div>').join('');
  await new Promise(r => setTimeout(r, 30));
  // se limpia hasta después de imprimir: en iPad y Safari window.print() no espera
  window.print();
}
async function imprimirUI(docs, o) {
  const m = $('dRec').open ? $('rImp') : $('pRes'); m.className = 'note'; m.textContent = o.soloCajon ? 'Abriendo cajón…' : 'Imprimiendo…';
  try { await imprimir(docs, o); m.textContent = o.soloCajon ? 'Cajón abierto.' : (PR.modo === 'rawbt' ? 'Enviado a RawBT.' : 'Listo.'); }
  catch (e) { m.className = 'note err'; m.textContent = 'No se pudo imprimir: ' + (e.message || e); }
}
const pIds = { pModo: 'modo', pAncho: 'ancho', pAuto: 'auto', pComanda: 'comanda', pCorte: 'corte', pCajon: 'cajon', pEst: 'estacion' };
function renderImp() {
  for (const [id, k] of Object.entries(pIds)) { const e = $(id); if (document.activeElement === e) continue; if (e.type === 'checkbox') e.checked = !!PR[k]; else e.value = PR[k] ?? ''; }
  $('pEscpos').hidden = PR.modo !== 'rawbt'; $('pAbrir').hidden = PR.modo !== 'rawbt';
  $('pEstW').hidden = PR.modo === 'ninguna'; $('pAutoW').hidden = estacionActiva();
  $('pEstRes').textContent = PR.estacion && PR.modo !== 'ninguna' ? (esSup() ? `Activa. Tickets impresos en esta sesión: ${EST.n}.` + (EST.err ? ' Último error: ' + EST.err : '') : 'La estación solo funciona con la cuenta de un supervisor abierta en este equipo.') : '';
  $('pPrueba').disabled = PR.modo === 'ninguna';
}
for (const [id, k] of Object.entries(pIds)) $(id).addEventListener('change', e => {
  const el = e.target; PR[k] = el.type === 'checkbox' ? el.checked : k === 'ancho' ? Number(el.value) || 58 : el.value;
  if (k === 'estacion' && PR.estacion) PR.desde = Date.now();
  guardaPR(); renderImp(); revisarEstacion();
});
// ---------- estación de impresión (equipo con supervisor) ----------
const EST = { n: 0, err: '', ocupado: false, hechos: new Set() };
const estacionActiva = () => !!PR.estacion && PR.modo !== 'ninguna' && esSup();
async function revisarEstacion() {
  if (!estacionActiva() || EST.ocupado) return;
  const pend = S.hoyVentas.filter(v => !v.anulada && ((!v.impreso && v.ts >= (PR.desde || 0)) || (v.reimp && v.reimp > (v.impreso || 0))) && !EST.hechos.has(v.id + ':' + (v.reimp || 0))).sort((a, b) => a.ts - b.ts);
  if (!pend.length) return; EST.ocupado = true;
  try {
    for (const v of pend) {
      const re = !!v.reimp && !!v.impreso; const docs = [docTicket(v)]; if (PR.comanda && !re) docs.push(docComanda(v));
      try {
        await imprimir(docs, { cajon: !re && PR.cajon && v.metodo === 'Efectivo' }); EST.n++; EST.err = ''; EST.hechos.add(v.id + ':' + (v.reimp || 0));
        const t = Date.now(); v.impreso = t; await DB.updVenta(v.id, { impreso: t }).catch(() => {});
        if (PR.modo === 'rawbt') await new Promise(r => setTimeout(r, 1500));
      } catch (e) { EST.err = e.message; status('Estación de impresión: ' + e.message); break; }
    }
  } finally { EST.ocupado = false; if (S.view === 'ajustes') renderImp(); }
}
$('pPrueba').onclick = () => { const w = W(), now = new Date(); imprimirUI([[{ s: nombreNeg(), c: 1, g: 1 }, { s: 'Prueba de impresión', c: 1 }, '-'.repeat(w), 'Acentos: á é í ó ú ñ ¡ ¿', lnw('Capuchino Grande', money(60), w), { s: lnw('TOTAL', money(60), w / 2), g: 1 }, '-'.repeat(w), { s: now.toLocaleString('es'), c: 1 }]], { cajon: false }); };
$('pAbrir').onclick = () => imprimirUI([], { cajon: true, soloCajon: true });

// ---------- barra ----------
const K = { tab: 'pendiente', son: false, vistos: null, ac: null };
const enBarra = () => S.ordenes.filter(o => !o.anulada);
function renderBadge() { const n = enBarra().filter(o => o.estado === 'pendiente').length; $('nBarra').textContent = n || ''; }
function renderBarra() {
  const vs = enBarra(); const c = e => vs.filter(v => v.estado === e).length;
  $('ktabs').innerHTML = [['pendiente', 'Por preparar'], ['listo', 'Listas'], ['entregado', 'Entregadas']].map(([k, t]) => `<button class="btn sm ${K.tab === k ? '' : 'sec'}" data-k="${k}">${t} · ${c(k)}</button>`).join('');
  const list = vs.filter(v => v.estado === K.tab).sort((a, b) => K.tab === 'entregado' ? b.ts - a.ts : a.ts - b.ts).slice(0, K.tab === 'entregado' ? 30 : 999);
  const now = Date.now();
  $('kds').innerHTML = list.length ? list.map(v => {
    const min = Math.floor((now - v.ts) / 60000), h = v.hechos || [];
    const cls = v.estado !== 'pendiente' ? 'ok' : min >= 10 ? 'l' : min >= 5 ? 'w' : '';
    return `<div class="ord"><div class="oh ${cls}"><div><b>#${esc(v.folio)}${v.cliente ? ' · ' + esc(v.cliente) : ''}</b><small>Cobrada ${esc(v.hora)}</small></div><span class="tm">${min < 1 ? 'ahora' : esc(min) + ' min'}</span></div>
  <div class="its">${v.items.map((i, ix) => `<button class="it ${h.includes(ix) ? 'ok' : ''}" data-v="${esc(v.id)}" data-ix="${ix}" ${v.estado !== 'pendiente' ? 'disabled' : ''}><i>${h.includes(ix) ? '✓' : ''}</i><b>${esc(i.cant)}× ${esc(i.nombre)}${i.tam ? ' · ' + esc(i.tam) : ''}</b>${(i.extras || []).length ? `<span>${esc(i.extras.map(x => '+ ' + x.n).join(', '))}</span>` : ''}${i.nota ? `<span class="nt">“${esc(i.nota)}”</span>` : ''}</button>`).join('')}</div>
  <div class="of">${v.estado === 'pendiente' ? `<button class="btn" data-set="listo" data-v="${esc(v.id)}">Lista</button>` : v.estado === 'listo' ? `<button class="btn sec" data-set="pendiente" data-v="${esc(v.id)}">Regresar</button><button class="btn" data-set="entregado" data-v="${esc(v.id)}">Entregada</button>` : `<button class="btn sec" data-set="listo" data-v="${esc(v.id)}">Regresar a listas</button>`}</div></div>`;
  }).join('') : `<div class="empty" style="grid-column:1/-1">${K.tab === 'pendiente' ? 'No hay órdenes por preparar. Las nuevas aparecen aquí en cuanto se cobran.' : K.tab === 'listo' ? 'No hay órdenes esperando entrega.' : 'Aún no hay órdenes entregadas hoy.'}</div>`;
}
async function setOrden(v, campos) {
  S.ordenes = S.ordenes.map(x => x.id === v.id ? { ...x, ...campos } : x); render();
  try { await DB.updOrden(v.id, campos); } catch (err) { status('No se pudo actualizar la orden: ' + err.message); recargar('ordenes'); }
}
$('ktabs').onclick = e => { const b = e.target.closest('button'); if (b) { K.tab = b.dataset.k; render(); } };
$('kds').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const v = S.ordenes.find(x => x.id === b.dataset.v); if (!v) return;
  if (b.dataset.set) setOrden(v, { estado: b.dataset.set });
  else if (b.dataset.ix != null) { const ix = +b.dataset.ix, h = new Set(v.hechos || []); h.has(ix) ? h.delete(ix) : h.add(ix); setOrden(v, { hechos: [...h].sort((a, b) => a - b) }); }
};
$('kSon').onclick = () => { K.son = !K.son; $('kSon').textContent = 'Sonido: ' + (K.son ? 'encendido' : 'apagado'); if (K.son) { try { K.ac = K.ac || new AudioContext(); K.ac.resume(); beep(); } catch (e) { /* sin audio */ } } };
function beep() { if (!K.ac) return; try { const t = K.ac.currentTime; [0, 0.18].forEach((d, i) => { const o = K.ac.createOscillator(), g = K.ac.createGain(); o.frequency.value = i ? 1175 : 880; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.3, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.16); o.connect(g).connect(K.ac.destination); o.start(t + d); o.stop(t + d + 0.17); }); } catch (e) { /* sin audio */ } }
function avisoNuevas() { const ids = enBarra().filter(v => v.estado === 'pendiente').map(v => v.id); if (K.vistos && K.son && ids.some(id => !K.vistos.has(id))) beep(); K.vistos = new Set([...(K.vistos || []), ...ids]); }
$('kFs').onclick = async () => { const on = document.body.classList.toggle('fs'); $('kFs').textContent = on ? 'Salir de pantalla completa' : 'Pantalla completa'; try { if (on) await document.documentElement.requestFullscreen?.(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch (e) { /* nada */ } };
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('fs')) { document.body.classList.remove('fs'); $('kFs').textContent = 'Pantalla completa'; } });
setInterval(() => { if (S.view === 'barra') render(); }, 30000);

// ---------- entrada con cuenta ----------
const LEAFH = '<svg class="leaf" viewBox="0 0 60 80" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M14 76 C22 54 34 32 52 6"/><path d="M22 58c-8-2-14-8-14-16 8 1 13 7 14 16z"/><path d="M27 48c8-1 15-6 17-14-9 0-15 6-17 14z"/><path d="M31 40c-7-3-11-10-10-18 7 3 11 10 10 18z"/><path d="M37 31c8-2 13-8 14-16-8 1-13 7-14 16z"/><path d="M42 22c-5-4-7-11-5-17 6 4 8 10 5 17z"/></svg>';
const L = { modo: 'entrar', err: '', ok: '' };
function renderLock() {
  const lock = $('lock'); if (!S.listo) { lock.hidden = false; $('lk').innerHTML = LEAFH + '<h2>' + esc(nombreNeg()) + '</h2><p>Cargando…</p>'; return; }
  if (activo() && L.modo !== 'nueva') { lock.hidden = true; return; }
  lock.hidden = false; const k = $('lk');
  if (k.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && k.dataset.modo === L.modo + (S.me ? 1 : 0)) return;
  k.dataset.modo = L.modo + (S.me ? 1 : 0);
  const pie = `<p class="err">${esc(L.err)}</p>${L.ok ? `<p class="ok">${esc(L.ok)}</p>` : ''}`;
  if (L.modo === 'nueva') {
    k.innerHTML = `${LEAFH}<h2>${esc(nombreNeg())}</h2><p>Escribe tu nueva contraseña.</p><form id="fL"><label>Contraseña nueva<input id="lPw" type="password" minlength="6" required autocomplete="new-password"></label><button class="btn big">Guardar contraseña</button></form>${pie}`;
  } else if (S.me) {
    const desact = S.me.activo === false;
    k.innerHTML = `${LEAFH}<h2>${esc(nombreNeg())}</h2><p>Hola${S.me.nombre ? ', ' + esc(S.me.nombre) : ''}.</p><p>${desact ? 'Tu cuenta está desactivada. Habla con un supervisor.' : 'Tu cuenta (<b>' + esc(S.me.email || '') + '</b>) ya está creada. Falta que un supervisor te dé de alta con tu número de empleado y tu puesto.'}</p>
      <div class="lnks"><button class="btn" data-l="revisar">Ya me dieron de alta</button><button class="lnk" data-l="salir">Salir</button></div>${pie}`;
  } else if (L.modo === 'crear') {
    k.innerHTML = `${LEAFH}<h2>${esc(nombreNeg())}</h2><p>Crea tu cuenta de empleado</p><form id="fL"><label>Tu nombre<input id="lNom" maxlength="60" required autocomplete="name"></label><label>Correo<input id="lMail" type="email" required autocomplete="email"></label><label>Contraseña (mínimo 6)<input id="lPw" type="password" minlength="6" required autocomplete="new-password"></label><button class="btn big">Crear mi cuenta</button></form>${pie}<div class="lnks"><button class="lnk" data-l="entrar">Ya tengo cuenta</button></div>`;
  } else if (L.modo === 'olvide') {
    k.innerHTML = `${LEAFH}<h2>${esc(nombreNeg())}</h2><p>Te enviaremos un correo para crear una contraseña nueva.</p><form id="fL"><label>Correo<input id="lMail" type="email" required autocomplete="email"></label><button class="btn big">Enviar correo</button></form>${pie}<div class="lnks"><button class="lnk" data-l="entrar">Regresar</button></div>`;
  } else {
    const demo = DB.mode === 'demo' ? `<div class="demo"><b>Modo demo.</b> Cuentas de prueba (contraseña <b>${esc(APP_CONFIG.demo.password)}</b>):<br>${APP_CONFIG.demo.cuentas.map(c => `<button type="button" data-demo="${esc(c.email)}">${esc(ROL[c.rol])}</button>`).join('')}</div>` : '';
    k.innerHTML = `${LEAFH}<h2>${esc(nombreNeg())}</h2><p>Entra con tu cuenta</p><form id="fL"><label>Correo<input id="lMail" type="email" required autocomplete="username"></label><label>Contraseña<input id="lPw" type="password" required autocomplete="current-password"></label><button class="btn big">Entrar</button></form>${pie}<div class="lnks"><button class="lnk" data-l="crear">Crear mi cuenta</button><button class="lnk" data-l="olvide">Olvidé mi contraseña</button></div>${demo}`;
  }
}
$('lk').addEventListener('click', async e => {
  const d = e.target.closest('[data-demo]'); if (d) { $('lMail').value = d.dataset.demo; $('lPw').value = APP_CONFIG.demo.password; $('fL').requestSubmit(); return; }
  const b = e.target.closest('[data-l]'); if (!b) return; const a = b.dataset.l; L.err = ''; L.ok = '';
  if (a === 'salir') { await salir(); return; }
  if (a === 'revisar') { try { S.me = await DB.loadUser(); } catch (x) { L.err = x.message; } if (activo()) { await entrar(); return; } L.err = activo() ? '' : 'Todavía no. Pídele a un supervisor que te dé de alta en la pestaña Empleados.'; renderLock(); return; }
  L.modo = a; renderLock();
});
$('lk').addEventListener('submit', async e => {
  e.preventDefault(); const btn = e.target.querySelector('button.btn'); btn.disabled = true; L.err = ''; L.ok = '';
  try {
    if (L.modo === 'nueva') { await DB.updatePassword($('lPw').value); L.modo = 'entrar'; aviso('Contraseña guardada.'); S.me = await DB.loadUser(); await entrar(); return; }
    if (L.modo === 'olvide') { await DB.resetPassword($('lMail').value); L.ok = 'Listo. Revisa tu correo y abre el enlace para crear tu contraseña nueva.'; }
    else if (L.modo === 'crear') {
      const r = await DB.signUp({ nombre: $('lNom').value.trim(), email: $('lMail').value, password: $('lPw').value });
      if (r.needsConfirm) { L.modo = 'entrar'; L.ok = 'Te enviamos un correo para confirmar tu cuenta. Ábrelo y después entra aquí.'; }
      else { S.me = r.user; await entrar(); return; }
    } else { S.me = await DB.signIn($('lMail').value, $('lPw').value); await entrar(); return; }
  } catch (x) { L.err = x.message; }
  btn.disabled = false; renderLock();
});
async function entrar() {
  L.modo = 'entrar'; L.err = ''; ultimo = Date.now();
  if (!activo()) { render(); return; }
  status('Cargando…'); pendientes.add('*'); await cargarPendientes();
  const h = location.hash.slice(1); go(puede(h) ? h : puede(S.view) ? S.view : PERM[S.me.rol][0]);
}
async function salir() { try { await DB.signOut(); } catch (e) { /* nada */ } S.me = null; S.ventas = []; S.hoyVentas = []; S.movs = []; S.perfiles = []; S.turnos = []; S.abiertos = []; S.ordenes = []; L.modo = 'entrar'; L.err = ''; render(); }
let ultimo = Date.now(); for (const x of ['pointerdown', 'keydown']) addEventListener(x, () => ultimo = Date.now(), true);
setInterval(() => { const m = S.cfg.bloqueo ?? 10; if (activo() && m > 0 && S.view !== 'barra' && !estacionActiva() && Date.now() - ultimo > m * 60000) { salir(); aviso('Se cerró la sesión por inactividad.', 6000); } }, 20000);
function renderWho() {
  const w = $('who'); if (!activo()) { w.innerHTML = ''; document.querySelectorAll('nav button').forEach(b => b.hidden = true); return; }
  const t = miTurno(), caja = S.me.rol !== 'barista';
  w.innerHTML = `<span><b>${esc(S.me.nombre)}</b>${S.me.num ? ' · ' + esc(S.me.num) : ''} · ${ROL[S.me.rol] || ''}</span>${caja ? `<button id="wTurno" class="${t ? 't-on' : 't-off'}">${t ? 'Turno abierto' : 'Abrir turno'}</button>` : ''}<button id="wSalir">Salir</button>`;
  document.querySelectorAll('nav button').forEach(b => b.hidden = !puede(b.dataset.v));
}
$('who').addEventListener('click', e => { if (e.target.id === 'wSalir') salir(); else if (e.target.id === 'wTurno') miTurno() ? formMiTurno() : formAbrirTurno(); });

// ---------- formularios genéricos ----------
let gOnOk = null;
function abrirForm(titulo, html, okTxt, onOk) { $('gTit').textContent = titulo; $('gBody').innerHTML = html; $('gErr').textContent = ''; $('gOk').textContent = okTxt || 'Aceptar'; $('gOk').hidden = !onOk; $('gCancel').textContent = onOk ? 'Cancelar' : 'Cerrar'; gOnOk = onOk; if (!$('dGen').open) $('dGen').showModal(); setTimeout(() => $('gBody').querySelector('input')?.focus(), 50); }
$('gCancel').onclick = () => $('dGen').close();
$('fGen').onsubmit = async e => {
  e.preventDefault(); if (!gOnOk) return; $('gOk').disabled = true; $('gErr').textContent = '';
  const fn = gOnOk; try { const r = await fn(); if (r !== false && gOnOk === fn && $('dGen').open) $('dGen').close(); } catch (err) { $('gErr').textContent = err.message || String(err); } finally { $('gOk').disabled = false; }
};
const numero = id => { const n = Number(String($(id).value).replace(',', '.')); if (!isFinite(n) || n < 0) throw new Error('Escribe una cantidad válida.'); return n2(n); };
const quien = () => (S.me.num ? S.me.num + ' · ' : '') + S.me.nombre;

// ---------- turnos ----------
const miTurno = () => S.me ? S.abiertos.find(t => t.emp_id === S.me.id) || null : null;
const movsDe = t => S.movs.filter(m => m.turno_id === t.id).sort((a, b) => a.ts - b.ts);
function formAbrirTurno(msg) {
  if (!activo()) return;
  abrirForm('Abrir turno', `${msg ? `<p style="margin:0">${esc(msg)}</p>` : ''}<p class="note" style="margin:0">${esc(S.me.nombre)}, cuenta el efectivo con el que empiezas en la caja.</p><label>Fondo de caja inicial<input id="tFondo" type="number" min="0" step="0.5" inputmode="decimal" required></label>`, 'Abrir turno', async () => {
    const fondo = numero('tFondo'); if (miTurno()) return;
    await DB.abrirTurno(fondo, hoy()); await cargar('turnos'); render(); status('');
  });
}
function formMiTurno() {
  const t = miTurno(); if (!t) return formAbrirTurno();
  abrirForm('Mi turno', `<p style="margin:0">Abierto a las ${esc(hhmm(t.abierto))} con fondo de ${esc(money(t.fondo))}.</p>
  <div class="acts2"><button type="button" class="btn sec" data-a="retiro">Retiro de efectivo</button><button type="button" class="btn sec" data-a="ingreso">Ingreso de efectivo</button><button type="button" class="btn" data-a="cerrar">Cerrar turno y hacer corte</button></div>`, null, null);
  $('gBody').querySelector('.acts2').onclick = e => { const a = e.target.dataset.a; if (a === 'cerrar') formCerrar(t); else if (a) formMov(t, a); };
}
function formMov(t, tipo) {
  const sup = esSup();
  const campos = sup ? '<p class="note" style="margin:0">Lo registras tú como supervisor.</p>' : '<p class="note" style="margin:0">Un supervisor lo autoriza aquí mismo con su correo y contraseña.</p><label>Correo del supervisor<input id="aMail" type="email" required autocomplete="off"></label><label>Contraseña del supervisor<input id="aPw" type="password" required autocomplete="off"></label>';
  abrirForm(tipo === 'retiro' ? 'Retiro de efectivo' : 'Ingreso de efectivo', `<label>Cantidad<input id="mMonto" type="number" min="0.01" step="0.01" inputmode="decimal" required></label><label>Motivo<input id="mNota" maxlength="80" placeholder="${tipo === 'retiro' ? 'Ej. pago a proveedor de leche' : 'Ej. cambio adicional'}" required></label>${campos}`, 'Registrar', async () => {
    const monto = numero('mMonto'); if (!monto) throw new Error('Escribe la cantidad.'); const nota = $('mNota').value.trim(); if (!nota) throw new Error('Escribe el motivo.');
    const m = { turno_id: t.id, tipo, monto, nota, ts: Date.now(), por: quien() };
    if (sup) await DB.addMov(m); else await DB.movConSupervisor($('aMail').value, $('aPw').value, m);
    recargar('movimientos'); aviso(tipo === 'retiro' ? 'Retiro registrado.' : 'Ingreso registrado.');
  });
}
function formCerrar(t, porSup) {
  abrirForm(porSup ? 'Cerrar turno de ' + t.emp.nombre : 'Cerrar mi turno', `<p class="note" style="margin:0">Cuenta todo el efectivo de la caja, incluido el fondo inicial.</p><label>Efectivo contado<input id="cCont" type="number" min="0" step="0.5" inputmode="decimal" required></label><label>Comentario (opcional)<input id="cNota" maxlength="120"></label>`, 'Cerrar turno', async () => {
    const contado = numero('cCont'); await DB.cerrarTurno(t.id, contado, $('cNota').value.trim()); await cargar('turnos'); render();
    if (porSup) return;
    abrirForm('Turno cerrado', `<p style="margin:0">Listo, ${esc(S.me.nombre)}. Entrega el efectivo al supervisor para que revise y apruebe tu corte.</p>`, null, null); return false;
  });
}
function calcTurno(t) {
  const vs = S.ventas.filter(v => v.turno_id === t.id && !v.anulada), por = m => vs.filter(v => v.metodo === m).reduce((a, v) => a + (+v.total || 0), 0);
  const mv = movsDe(t), ing = mv.filter(m => m.tipo === 'ingreso').reduce((a, m) => a + (+m.monto), 0), ret = mv.filter(m => m.tipo === 'retiro').reduce((a, m) => a + (+m.monto), 0);
  const ef = por('Efectivo'), esperado = n2((+t.fondo || 0) + ef + ing - ret);
  return { tickets: vs.length, total: vs.reduce((a, v) => a + (+v.total || 0), 0), ef, tar: por('Tarjeta'), trf: por('Transferencia'), ing, ret, esperado, dif: t.contado != null ? n2(t.contado - esperado) : null, anul: S.ventas.filter(v => v.turno_id === t.id && v.anulada).length, mv };
}
const difTxt = d => d == null ? '—' : d === 0 ? 'Cuadra' : (d < 0 ? 'Faltan ' : 'Sobran ') + money(Math.abs(d));
const difCls = d => d == null ? '' : d === 0 ? 'dif0' : d < 0 ? 'difn' : 'difp';
const tipoTxt = m => m.tipo === 'arqueo' ? 'Arqueo' : m.tipo === 'retiro' ? 'Retiro' : 'Ingreso';
function renderTurnos() {
  $('tdia').value = S.dia; $('ttit').textContent = S.dia === hoy() ? 'Turnos de hoy' : 'Turnos del ' + new Date(S.dia + 'T12:00').toLocaleDateString('es', { day: 'numeric', month: 'long' });
  const ts = [...S.turnos].sort((a, b) => b.abierto - a.abierto), cs = ts.map(t => [t, calcTurno(t)]);
  const difs = cs.filter(([, c]) => c.dif != null).reduce((a, [, c]) => a + c.dif, 0);
  $('tkpis').innerHTML = [['Turnos', ts.length, 'main'], ['Abiertos', ts.filter(t => t.estado === 'abierto').length], ['Por aprobar', ts.filter(t => t.estado === 'cerrado').length], ['Diferencias del día', difTxt(cs.some(([, c]) => c.dif != null) ? n2(difs) : null)]].map(([a, b, c]) => `<div class="kpi ${c || ''}"><span>${a}</span><b>${esc(b)}</b></div>`).join('');
  $('tlist').innerHTML = cs.length ? cs.map(([t, c]) => `<div class="tc"><div class="th"><div><b>${esc(t.emp.num)} · ${esc(t.emp.nombre)}</b><small>${esc(hhmm(t.abierto))}${t.cierre ? ' a ' + esc(hhmm(t.cierre)) : ' · en curso'}</small></div><span class="tag ${esc(t.estado)}">${t.estado === 'abierto' ? 'Abierto' : t.estado === 'cerrado' ? 'Por aprobar' : 'Aprobado'}</span></div>
  <div class="tb"><div class="tr"><span>Tickets</span><b>${c.tickets}${c.anul ? ` (+${c.anul} anulados)` : ''}</b></div><div class="tr"><span>Ventas totales</span><b>${esc(money(c.total))}</b></div>
  <div class="tr"><span>Tarjeta · Transferencia</span><b>${esc(money(c.tar))} · ${esc(money(c.trf))}</b></div>
  <div class="tr"><span>Fondo inicial</span><b>${esc(money(t.fondo))}</b></div><div class="tr"><span>Ventas en efectivo</span><b>${esc(money(c.ef))}</b></div>
  ${c.ing ? `<div class="tr"><span>Ingresos</span><b>+${esc(money(c.ing))}</b></div>` : ''}${c.ret ? `<div class="tr"><span>Retiros</span><b>−${esc(money(c.ret))}</b></div>` : ''}
  <div class="tr big"><span>Esperado en caja</span><b>${esc(money(c.esperado))}</b></div>
  ${t.contado != null ? `<div class="tr"><span>Contado al cierre</span><b>${esc(money(t.contado))}</b></div><div class="tr big"><span>Diferencia</span><b class="${difCls(c.dif)}">${esc(difTxt(c.dif))}</b></div>` : ''}
  ${t.nota_cierre ? `<p class="note" style="margin:4px 0 0">“${esc(t.nota_cierre)}”</p>` : ''}${t.aprobado ? `<p class="note" style="margin:4px 0 0">Aprobó ${esc(t.aprobado.nombre)} a las ${esc(hhmm(t.aprobado.ts))}</p>` : ''}</div>
  ${c.mv.length ? `<details><summary>Movimientos (${c.mv.length})</summary>${c.mv.map(m => `<div class="tr"><span>${esc(hhmm(m.ts))} · ${tipoTxt(m)}${m.nota ? ' · ' + esc(m.nota) : ''}${m.tipo !== 'arqueo' && m.autorizo ? ' · autorizó ' + esc(m.autorizo) : ''}</span><b class="${m.tipo === 'arqueo' ? difCls(+m.dif) : ''}">${m.tipo === 'arqueo' ? esc(money(m.contado)) + ' (' + esc(difTxt(+m.dif)) + ')' : (m.tipo === 'retiro' ? '−' : '+') + esc(money(m.monto))}</b></div>`).join('')}</details>` : ''}
  <div class="ta">${t.estado === 'abierto' ? `<button class="btn sec sm" data-ta="arqueo" data-t="${esc(t.id)}">Arqueo</button><button class="btn sec sm" data-ta="cerrar" data-t="${esc(t.id)}">Cerrar turno</button>` : ''}${t.estado === 'cerrado' ? `<button class="btn sm" data-ta="aprobar" data-t="${esc(t.id)}">Aprobar corte</button>` : ''}<button class="btn sec sm" data-ta="ver" data-t="${esc(t.id)}">Ver e imprimir corte</button></div></div>`).join('')
    : '<div class="empty" style="grid-column:1/-1">No hay turnos este día. Cada cajero abre el suyo con el botón “Abrir turno” de arriba.</div>';
}
$('tdia').onchange = () => { S.dia = $('tdia').value || hoy(); $('dia').value = S.dia; recargar('ventas', 'turnos'); };
$('tlist').onclick = e => {
  const b = e.target.closest('[data-ta]'); if (!b) return; const t = S.turnos.find(x => x.id === b.dataset.t); if (!t) return; const a = b.dataset.ta;
  if (a === 'arqueo') abrirForm('Arqueo de ' + t.emp.nombre, '<p class="note" style="margin:0">Cuenta el efectivo que hay ahora en la caja.</p><label>Efectivo contado<input id="qCont" type="number" min="0" step="0.5" inputmode="decimal" required></label>', 'Registrar arqueo', async () => {
    const contado = numero('qCont'), c = calcTurno(t), dif = n2(contado - c.esperado);
    await DB.addMov({ turno_id: t.id, tipo: 'arqueo', contado, esperado: c.esperado, dif, ts: Date.now(), por: quien() }); recargar('movimientos');
    abrirForm('Arqueo registrado', `<p style="margin:0">Esperado ${esc(money(c.esperado))}, contado ${esc(money(contado))}: <b class="${difCls(dif)}">${esc(difTxt(dif))}</b>.</p>`, null, null); return false;
  });
  else if (a === 'cerrar') formCerrar(t, true);
  else if (a === 'aprobar') confirmar('¿Aprobar el corte de ' + t.emp.nombre + '?', 'Quedará marcado como revisado por ti.', () => DB.updTurno(t.id, { estado: 'aprobado', aprobado: { num: S.me.num || '', nombre: S.me.nombre, ts: Date.now() } }).then(() => recargar('turnos')).catch(err => status('Error: ' + err.message)));
  else if (a === 'ver') { $('rTit').textContent = 'Corte de turno'; mostrar([docCorteTurno(t)]); $('rOk').textContent = 'Cerrar'; }
};
function docCorteTurno(t) {
  const w = W(), ln = (a, b) => lnw(a, b, w), hr = '-'.repeat(w), c = calcTurno(t);
  const d = [{ s: nombreNeg(), c: 1, g: 1 }, { s: 'Corte de turno', c: 1, b: 1 }, { s: t.emp.num + ' · ' + t.emp.nombre, c: 1 }, { s: t.dia + '  ' + hhmm(t.abierto) + (t.cierre ? ' a ' + hhmm(t.cierre) : ' (abierto)'), c: 1 }, hr,
    ln('Tickets', c.tickets), ln('Ventas totales', money(c.total)), ln('Tarjeta', money(c.tar)), ln('Transferencia', money(c.trf)), hr, ln('Fondo inicial', money(t.fondo)), ln('Efectivo ventas', money(c.ef))];
  if (c.ing) d.push(ln('Ingresos', '+' + money(c.ing))); if (c.ret) d.push(ln('Retiros', '-' + money(c.ret)));
  d.push({ s: lnw('ESPERADO', money(c.esperado), w / 2), t: ln('ESPERADO', money(c.esperado)), g: 1 });
  if (t.contado != null) d.push(ln('Contado', money(t.contado)), { s: ln('Diferencia', difTxt(c.dif)), b: 1 });
  c.mv.forEach(m => d.push(ln(hhmm(m.ts) + ' ' + tipoTxt(m), m.tipo === 'arqueo' ? money(m.contado) : (m.tipo === 'retiro' ? '-' : '+') + money(m.monto))));
  if (t.aprobado) d.push('', { s: 'Aprobó: ' + t.aprobado.nombre, c: 1 }); else d.push('', '', 'Firma cajero: ______________', '', 'Firma supervisor: ___________');
  return d;
}

// ---------- empleados (solo supervisores) ----------
const supsActivos = () => S.perfiles.filter(e => e.rol === 'supervisor' && e.activo !== false);
const enlace = () => location.href.split('#')[0];
function renderEmpleados() {
  $('eLink').textContent = enlace();
  if ($('elist').contains(document.activeElement) && ['SELECT', 'INPUT'].includes(document.activeElement.tagName)) return;
  const es = [...S.perfiles].sort((a, b) => (a.rol !== 'pendiente') - (b.rol !== 'pendiente') || (a.activo === false) - (b.activo === false) || (parseInt(a.num) || 1e9) - (parseInt(b.num) || 1e9));
  $('elist').innerHTML = es.length ? es.map(e => e.rol === 'pendiente'
    ? `<div class="erow pend" data-id="${esc(e.id)}"><span class="num">—</span><span class="who2">${esc(e.nombre || 'Sin nombre')}<span class="pill">Por dar de alta</span><small>${esc(e.email || '')}</small></span><button class="btn sm" data-alta="1">Dar de alta</button><button class="lnk" data-baja="1" style="color:var(--bad)">${e.activo === false ? 'Rechazada' : 'Rechazar'}</button></div>`
    : `<div class="erow ${e.activo === false ? 'inact' : ''}" data-id="${esc(e.id)}"><input class="numi" data-f="num" value="${esc(e.num || '')}" inputmode="numeric" maxlength="6" aria-label="Número de empleado de ${esc(e.nombre)}"><span class="who2">${esc(e.nombre)}${S.me?.id === e.id ? ' (tú)' : ''}<small>${esc(e.email || '')}</small></span><select data-f="rol" aria-label="Puesto de ${esc(e.nombre)}">${Object.entries(ROL).map(([k, v]) => `<option value="${k}" ${e.rol === k ? 'selected' : ''}>${v}</option>`).join('')}</select><label class="sw"><input type="checkbox" data-f="activo" ${e.activo !== false ? 'checked' : ''}>Activo</label></div>`).join('')
    : '<p class="note">Aún no hay empleados.</p>';
}
async function updEmp(emp, f) {
  try { await DB.updPerfil(emp.id, f); S.perfiles = S.perfiles.map(x => x.id === emp.id ? { ...x, ...f } : x); status(''); }
  catch (x) { status('Error: ' + x.message); aviso(x.message, 6000); }
  render();
}
$('elist').addEventListener('change', e => {
  const row = e.target.closest('.erow'); if (!row) return; const emp = S.perfiles.find(x => x.id === row.dataset.id); if (!emp) return; const f = e.target.dataset.f; if (!f) return;
  let nuevo = f === 'activo' ? e.target.checked : e.target.value.trim();
  if (f === 'num') { if (!/^\d{1,6}$/.test(nuevo)) { aviso('El número debe tener solo dígitos (hasta 6).'); e.target.value = emp.num || ''; return; } if (S.perfiles.some(x => x.num === nuevo && x.id !== emp.id)) { aviso('Ese número ya lo tiene ' + S.perfiles.find(x => x.num === nuevo).nombre + '.'); e.target.value = emp.num || ''; return; } }
  if (emp.rol === 'supervisor' && emp.activo !== false && ((f === 'rol' && nuevo !== 'supervisor') || (f === 'activo' && !nuevo)) && supsActivos().length <= 1) { aviso('Debe quedar al menos un supervisor activo.'); render(); return; }
  updEmp(emp, { [f]: nuevo });
});
$('elist').addEventListener('focusout', () => setTimeout(() => { if (!$('elist').contains(document.activeElement)) render(); }, 0));
$('elist').onclick = e => {
  const row = e.target.closest('.erow'); if (!row) return; const emp = S.perfiles.find(x => x.id === row.dataset.id); if (!emp) return;
  if (e.target.dataset.baja) { if (emp.activo !== false) confirmar('¿Rechazar la cuenta de ' + (emp.nombre || emp.email) + '?', 'No podrá entrar. Puedes darla de alta después si te equivocas.', () => updEmp(emp, { activo: false })); return; }
  if (!e.target.dataset.alta) return;
  const sig = String(Math.max(100, ...S.perfiles.map(x => parseInt(x.num) || 0)) + 1);
  abrirForm('Dar de alta a ' + (emp.nombre || emp.email), `<p class="note" style="margin:0">${esc(emp.email || '')}</p><label>Número de empleado<input id="aNum" inputmode="numeric" maxlength="6" value="${esc(sig)}" required></label><label>Nombre<input id="aNom" maxlength="60" value="${esc(emp.nombre || '')}" required></label><label>Puesto<select id="aRol"><option value="cajero">Cajero (vende y ve la barra)</option><option value="barista">Barista (solo barra)</option><option value="supervisor">Supervisor (todo, incluidos cortes y movimientos)</option></select></label>`, 'Dar de alta', async () => {
    const num = $('aNum').value.trim(), nombre = $('aNom').value.trim();
    if (!/^\d{1,6}$/.test(num)) throw new Error('El número debe tener solo dígitos (hasta 6).');
    if (S.perfiles.some(x => x.num === num && x.id !== emp.id)) throw new Error('Ese número ya lo tiene ' + S.perfiles.find(x => x.num === num).nombre + '.');
    if (!nombre) throw new Error('Escribe el nombre.');
    await DB.updPerfil(emp.id, { num, nombre, rol: $('aRol').value, activo: true }); await cargar('perfiles'); render();
    aviso(nombre + ' ya puede entrar con su correo como ' + ROL[$('aRol').value].toLowerCase() + '.', 6000);
  });
};
$('eCopy').onclick = async () => { try { await navigator.clipboard.writeText(enlace()); $('eCopy').textContent = 'Copiado'; } catch (e) { $('eCopy').textContent = 'No se pudo'; } setTimeout(() => $('eCopy').textContent = 'Copiar', 1500); };

// ---------- render ----------
function render() {
  $('titulo').firstChild.textContent = nombreNeg();
  $('fecha').textContent = new Date().toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  document.title = nombreNeg() + ' · Punto de venta';
  if (activo()) {
    renderBadge();
    if (S.view === 'vender') renderVender(); else if (S.view === 'barra') renderBarra(); else if (S.view === 'ventas') renderVentas(); else if (S.view === 'turnos') renderTurnos(); else if (S.view === 'empleados') renderEmpleados(); else if (S.view === 'menu') renderMenu(); else renderAjustes();
  }
  renderWho(); renderLock();
}
addEventListener('afterprint', () => { $('printArea').innerHTML = ''; });
function status(t) { $('status').textContent = t || ''; }
let toastT = 0; function aviso(t, ms = 5000) { const e = $('toast'); e.textContent = t; e.hidden = !t; clearTimeout(toastT); if (t && ms) toastT = setTimeout(() => e.hidden = true, ms); }

// ---------- arranque ----------
(async function start() {
  status(DB.mode === 'demo' ? 'Modo demo: los datos se guardan solo en este navegador.' : '');
  const recuperar = /type=recovery/.test(location.hash);
  DB.onAuth(ev => { if (ev === 'PASSWORD_RECOVERY') { L.modo = 'nueva'; render(); } });
  try { S.me = await DB.init(); } catch (e) { status('No se pudo conectar: ' + e.message); }
  S.listo = true;
  if (recuperar && S.me) { L.modo = 'nueva'; history.replaceState(null, '', location.pathname); render(); return; }
  const h = location.hash.slice(1); S.view = VISTAS.includes(h) ? h : 'vender';
  if (S.me) await entrar(); else render();
})();
})();
