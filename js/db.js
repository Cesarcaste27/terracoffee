/* =========================================================
   CAPA DE DATOS
   - Con Supabase configurado: datos reales en la nube, y cada
     empleado entra con su propia cuenta. Las reglas de seguridad
     (supabase/schema.sql) deciden qué puede ver cada puesto.
   - Sin Supabase: MODO DEMO con localStorage (un solo equipo).
   ========================================================= */
(function (global) {
  'use strict';
  const CFG = global.APP_CONFIG;
  const nuevoId = () => (global.crypto && crypto.randomUUID) ? crypto.randomUUID()
    : 'id' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  function traduce(e) {
    const m = (e && (e.message || e.error_description || String(e))) || 'Error desconocido';
    if (/Invalid login credentials/i.test(m)) return 'Correo o contraseña incorrectos.';
    if (/already registered|already exists/i.test(m)) return 'Ese correo ya está registrado. Inicia sesión.';
    if (/Password should be at least/i.test(m)) return 'La contraseña debe tener al menos 6 caracteres.';
    if (/Email not confirmed/i.test(m)) return 'Debes confirmar tu correo antes de entrar (revisa tu bandeja).';
    if (/valid email|invalid format/i.test(m)) return 'Escribe un correo válido.';
    if (/row-level security|permission denied/i.test(m)) return 'Tu puesto no tiene permiso para esta acción.';
    if (/duplicate key.*num/i.test(m)) return 'Ese número de empleado ya lo tiene otra persona.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Sin conexión a internet. Intenta de nuevo.';
    return m;
  }

  /* =================== SUPABASE =================== */
  function SupabaseDB() {
    const crear = (o) => global.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, o);
    const sb = crear();
    let me = null;
    const ok = ({ data, error }) => { if (error) throw new Error(traduce(error)); return data; };

    return {
      mode: 'supabase',
      async init() { return this.loadUser(); },
      async loadUser() {
        const { data: { session } } = await sb.auth.getSession();
        if (!session) { me = null; return null; }
        const p = ok(await sb.from('perfiles').select('*').eq('id', session.user.id).maybeSingle());
        me = p ? { ...p, email: session.user.email } : { id: session.user.id, email: session.user.email, nombre: '', rol: 'pendiente', activo: true };
        return me;
      },
      async signUp({ nombre, email, password }) {
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { nombre } } });
        if (error) throw new Error(traduce(error));
        if (!data.session) return { needsConfirm: true };
        return { user: await this.loadUser() };
      },
      async signIn(email, password) {
        const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw new Error(traduce(error));
        return this.loadUser();
      },
      async signOut() { await sb.auth.signOut(); me = null; },
      async resetPassword(email) {
        const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.href.split('#')[0] });
        if (error) throw new Error(traduce(error));
      },
      async updatePassword(pw) { const { error } = await sb.auth.updateUser({ password: pw }); if (error) throw new Error(traduce(error)); },
      onAuth(cb) { sb.auth.onAuthStateChange((ev) => cb(ev)); },

      async getConfig() { return ok(await sb.from('config').select('*').eq('id', 1).maybeSingle()); },
      async saveConfig(c) { ok(await sb.from('config').update(c).eq('id', 1)); },
      async getProductos() { return ok(await sb.from('productos').select('*').order('orden')); },
      async saveProducto(p) { ok(await sb.from('productos').upsert(p)); },
      async delProducto(id) { ok(await sb.from('productos').delete().eq('id', id)); },
      async getExtras() { return ok(await sb.from('extras').select('*').order('orden')); },
      async saveExtra(x) { ok(await sb.from('extras').upsert(x)); },
      async delExtra(id) { ok(await sb.from('extras').delete().eq('id', id)); },
      async getPerfiles() { return ok(await sb.from('perfiles').select('*').order('creado')); },
      async updPerfil(id, f) { ok(await sb.from('perfiles').update(f).eq('id', id)); },

      async getOrdenes(dia) { return ok(await sb.from('ordenes').select('*').eq('dia', dia)); },
      async updOrden(id, f) { ok(await sb.from('ordenes').update(f).eq('id', id)); },
      async getVentas(dia) { return ok(await sb.from('ventas').select('*').eq('dia', dia)); },
      async updVenta(id, f) { ok(await sb.from('ventas').update(f).eq('id', id)); },
      async registrarVenta(v) { return ok(await sb.rpc('registrar_venta', { p: v })); },
      async pedirReimpresion(id) { ok(await sb.rpc('pedir_reimpresion', { p_venta: id })); },

      async getTurnos(dia) { return ok(await sb.from('turnos').select('*').eq('dia', dia)); },
      async getAbiertos() { return ok(await sb.from('turnos').select('*').eq('estado', 'abierto')); },
      async abrirTurno(fondo, dia) { return ok(await sb.rpc('abrir_turno', { p_fondo: fondo, p_dia: dia })); },
      async cerrarTurno(id, contado, nota) { ok(await sb.rpc('cerrar_turno', { p_turno: id, p_contado: contado, p_nota: nota })); },
      async updTurno(id, f) { ok(await sb.from('turnos').update(f).eq('id', id)); },
      async getMovs(ids) { if (!ids.length) return []; return ok(await sb.from('movimientos').select('*').in('turno_id', ids).order('ts')); },
      async addMov(m) { ok(await sb.from('movimientos').insert({ ...m, autorizo: me ? (me.num ? me.num + ' · ' : '') + me.nombre : '' })); },

      /* El supervisor autoriza en la tablet del cajero con SU correo y contraseña.
         Se usa una sesión aparte, que se cierra al terminar: la del cajero no cambia. */
      async movConSupervisor(email, password, m) {
        const tmp = crear({ auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'terra-autoriza' } });
        const { data, error } = await tmp.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw new Error(/Invalid login/i.test(error.message) ? 'Correo o contraseña de supervisor incorrectos.' : traduce(error));
        try {
          const { data: p } = await tmp.from('perfiles').select('*').eq('id', data.user.id).maybeSingle();
          if (!p || p.rol !== 'supervisor' || !p.activo) throw new Error('Esa cuenta no es de un supervisor activo.');
          const r = await tmp.from('movimientos').insert({ ...m, autorizo: (p.num ? p.num + ' · ' : '') + p.nombre });
          if (r.error) throw new Error(traduce(r.error));
          return p;
        } finally { tmp.auth.signOut().catch(() => {}); }
      },

      async subirFoto(blob) {
        const path = nuevoId() + '.jpg';
        ok(await sb.storage.from('fotos').upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
        return sb.storage.from('fotos').getPublicUrl(path).data.publicUrl;
      },
      async borrarFoto(url) {
        const k = '/storage/v1/object/public/fotos/';
        const i = String(url).indexOf(k);
        if (i >= 0) await sb.storage.from('fotos').remove([decodeURIComponent(String(url).slice(i + k.length))]);
      },

      onChange(cb) {
        const ch = sb.channel('cambios');
        ['ordenes', 'ventas', 'turnos', 'movimientos', 'productos', 'extras', 'config', 'perfiles'].forEach((t) =>
          ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => cb(t)));
        ch.subscribe();
      },
    };
  }

  /* =================== MODO DEMO (localStorage) =================== */
  function LocalDB() {
    const KEY = 'terra-demo-v1', SKEY = 'terra-demo-sesion';
    const tam = [{ n: 'Chico', p: 0 }, { n: 'Mediano', p: 8 }, { n: 'Grande', p: 15 }];
    const ejemplo = () => [
      ['Café', 'Espresso', 30], ['Café', 'Americano', 35], ['Café', 'Capuchino', 45], ['Café', 'Latte', 48], ['Café', 'Moka', 52], ['Café', 'Flat white', 50],
      ['Bebidas frías', 'Frappé de café', 60], ['Bebidas frías', 'Cold brew', 55], ['Bebidas frías', 'Limonada', 35],
      ['Té', 'Té chai latte', 50], ['Té', 'Té verde', 30],
      ['Panadería', 'Croissant', 35], ['Panadería', 'Pan de chocolate', 38], ['Panadería', 'Muffin de arándano', 40], ['Panadería', 'Galleta de avena', 22],
      ['Comida', 'Sándwich de jamón y queso', 75], ['Comida', 'Bagel con queso crema', 55],
    ].map(([cat, nombre, precio], i) => {
      const beb = ['Café', 'Bebidas frías', 'Té'].includes(cat) && nombre !== 'Espresso';
      return { id: 'p' + (i + 1), nombre, cat, precio, activo: true, orden: i, tamanos: beb ? tam : [], con_extras: beb, img: 'ilustraciones/p' + (i + 1) + '.svg' };
    });
    const ejX = () => [['Leche de almendra', 10], ['Leche de avena', 10], ['Leche deslactosada', 0], ['Shot extra', 12], ['Jarabe de vainilla', 8], ['Jarabe de caramelo', 8], ['Crema batida', 10]]
      .map(([nombre, precio], i) => ({ id: 'x' + (i + 1), nombre, precio, activo: true, orden: i }));
    function hash(s) { let h = 5381; for (const c of String(s)) h = ((h << 5) + h + c.charCodeAt(0)) | 0; return 'h' + (h >>> 0).toString(36); }
    const load = () => {
      let d; try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { d = null; }
      if (!d) {
        d = { users: CFG.demo.cuentas.map((c, i) => ({ id: 'u' + i, ...c, pw: hash(CFG.demo.password), activo: true, creado: new Date().toISOString() })),
          config: { id: 1, nombre: 'Terra Café', moneda: '$', pie: '¡Gracias por tu visita!', bloqueo: 10 },
          productos: ejemplo(), extras: ejX(), turnos: [], movs: [], ventas: [], ordenes: [] };
        localStorage.setItem(KEY, JSON.stringify(d));
      }
      return d;
    };
    const subs = [];
    const save = (d, t) => { localStorage.setItem(KEY, JSON.stringify(d)); subs.forEach((cb) => setTimeout(() => cb(t || '*'), 0)); };
    addEventListener('storage', (e) => { if (e.key === KEY) subs.forEach((cb) => cb('*')); });
    let me = null;
    const perfil = (u) => { if (!u) return null; const { pw, ...p } = u; return p; };
    const rol = () => (me && me.activo ? me.rol : null);
    const sup = () => rol() === 'supervisor';
    const staff = () => ['cajero', 'barista', 'supervisor'].includes(rol());
    const exige = (c) => { if (!c) throw new Error('Tu puesto no tiene permiso para esta acción.'); };
    const now = () => Date.now();
    const emp = () => ({ num: me.num || '', nombre: me.nombre });
    const up = (arr, id, f) => arr.map((x) => (x.id === id ? { ...x, ...f } : x));

    return {
      mode: 'demo',
      async init() { return this.loadUser(); },
      async loadUser() { const id = localStorage.getItem(SKEY); me = perfil(load().users.find((u) => u.id === id)); return me; },
      async signUp({ nombre, email, password }) {
        const d = load(); email = email.trim().toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('Escribe un correo válido.');
        if (password.length < 6) throw new Error('La contraseña debe tener al menos 6 caracteres.');
        if (d.users.find((u) => u.email === email)) throw new Error('Ese correo ya está registrado. Inicia sesión.');
        const u = { id: nuevoId(), nombre, email, pw: hash(password), num: null, rol: 'pendiente', activo: true, creado: new Date().toISOString() };
        d.users.push(u); save(d, 'perfiles'); localStorage.setItem(SKEY, u.id);
        return { user: await this.loadUser() };
      },
      async signIn(email, password) {
        const u = load().users.find((x) => x.email === email.trim().toLowerCase() && x.pw === hash(password));
        if (!u) throw new Error('Correo o contraseña incorrectos.');
        localStorage.setItem(SKEY, u.id);
        return this.loadUser();
      },
      async signOut() { localStorage.removeItem(SKEY); me = null; },
      async resetPassword() { throw new Error('En modo demo no se pueden recuperar contraseñas. Usa demo123.'); },
      async updatePassword() { throw new Error('En modo demo no se pueden cambiar contraseñas.'); },
      onAuth() {},

      async getConfig() { exige(staff()); return load().config; },
      async saveConfig(c) { exige(sup()); const d = load(); d.config = { ...d.config, ...c }; save(d, 'config'); },
      async getProductos() { exige(staff()); return load().productos; },
      async saveProducto(p) { exige(sup()); const d = load(); d.productos = d.productos.filter((x) => x.id !== p.id).concat(p); save(d, 'productos'); },
      async delProducto(id) { exige(sup()); const d = load(); d.productos = d.productos.filter((x) => x.id !== id); save(d, 'productos'); },
      async getExtras() { exige(staff()); return load().extras; },
      async saveExtra(x) { exige(sup()); const d = load(); d.extras = d.extras.filter((y) => y.id !== x.id).concat(x); save(d, 'extras'); },
      async delExtra(id) { exige(sup()); const d = load(); d.extras = d.extras.filter((y) => y.id !== id); save(d, 'extras'); },
      async getPerfiles() { const us = load().users.map(perfil); return sup() ? us : us.filter((u) => me && u.id === me.id); },
      async updPerfil(id, f) {
        exige(sup()); const d = load();
        if (f.num && d.users.some((u) => u.num === f.num && u.id !== id)) throw new Error('Ese número de empleado ya lo tiene otra persona.');
        d.users = up(d.users, id, f); save(d, 'perfiles');
      },

      async getOrdenes(dia) { exige(staff()); return load().ordenes.filter((o) => o.dia === dia); },
      async updOrden(id, f) { exige(staff()); const d = load(); d.ordenes = up(d.ordenes, id, f); save(d, 'ordenes'); },
      async getVentas(dia) { exige(sup()); return load().ventas.filter((v) => v.dia === dia); },
      async updVenta(id, f) {
        exige(sup()); const d = load(); d.ventas = up(d.ventas, id, f);
        if ('anulada' in f) d.ordenes = up(d.ordenes, id, { anulada: f.anulada });
        save(d, 'ventas');
      },
      async registrarVenta(p) {
        exige(['cajero', 'supervisor'].includes(rol()));
        const d = load(); const t = d.turnos.find((x) => x.emp_id === me.id && x.estado === 'abierto');
        if (!t) throw new Error('Abre tu turno antes de cobrar.');
        const folio = Math.max(0, ...d.ventas.filter((v) => v.dia === p.dia).map((v) => v.folio)) + 1;
        const v = { ...p, id: nuevoId(), folio, anulada: false, emp_id: me.id, emp: emp(), turno_id: t.id, impreso: null, reimp: null };
        d.ventas.push(v);
        d.ordenes.push({ id: v.id, folio, dia: v.dia, hora: v.hora, ts: v.ts, cliente: v.cliente || '', items: v.items.map(({ precio, ...i }) => i), estado: 'pendiente', hechos: [], anulada: false });
        save(d, 'ventas');
        return { id: v.id, folio, emp: v.emp, turno_id: t.id };
      },
      async pedirReimpresion(id) { const d = load(); d.ventas = d.ventas.map((v) => (v.id === id && (v.emp_id === me.id || sup()) ? { ...v, reimp: now() } : v)); save(d, 'ventas'); },

      async getTurnos(dia) { const ts = load().turnos.filter((t) => t.dia === dia); return sup() ? ts : ts.filter((t) => me && t.emp_id === me.id); },
      async getAbiertos() { const ts = load().turnos.filter((t) => t.estado === 'abierto'); return sup() ? ts : ts.filter((t) => me && t.emp_id === me.id); },
      async abrirTurno(fondo, dia) {
        exige(['cajero', 'supervisor'].includes(rol()));
        const d = load(); if (d.turnos.some((t) => t.emp_id === me.id && t.estado === 'abierto')) throw new Error('Ya tienes un turno abierto.');
        const t = { id: nuevoId(), emp_id: me.id, emp: emp(), dia, abierto: now(), fondo, estado: 'abierto', cierre: null, contado: null, nota_cierre: null, cerro: null, aprobado: null };
        d.turnos.push(t); save(d, 'turnos'); return t.id;
      },
      async cerrarTurno(id, contado, nota) {
        exige(staff()); const d = load(); const t = d.turnos.find((x) => x.id === id && x.estado === 'abierto' && (x.emp_id === me.id || sup()));
        if (!t) throw new Error('Ese turno ya no está abierto.');
        d.turnos = up(d.turnos, id, { estado: 'cerrado', cierre: now(), contado, nota_cierre: nota || '', cerro: emp() }); save(d, 'turnos');
      },
      async updTurno(id, f) { exige(sup()); const d = load(); d.turnos = up(d.turnos, id, f); save(d, 'turnos'); },
      async getMovs(ids) { exige(sup()); return load().movs.filter((m) => ids.includes(m.turno_id)); },
      async addMov(m) { exige(sup()); const d = load(); d.movs.push({ ...m, id: nuevoId(), autorizo_id: me.id, autorizo: (me.num ? me.num + ' · ' : '') + me.nombre }); save(d, 'movimientos'); },
      async movConSupervisor(email, password, m) {
        const d = load(); const u = d.users.find((x) => x.email === email.trim().toLowerCase() && x.pw === hash(password));
        if (!u) throw new Error('Correo o contraseña de supervisor incorrectos.');
        if (u.rol !== 'supervisor' || !u.activo) throw new Error('Esa cuenta no es de un supervisor activo.');
        d.movs.push({ ...m, id: nuevoId(), autorizo_id: u.id, autorizo: (u.num ? u.num + ' · ' : '') + u.nombre }); save(d, 'movimientos');
        return perfil(u);
      },

      async subirFoto(blob) {
        exige(sup());
        return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('No se pudo leer la foto.')); r.readAsDataURL(blob); });
      },
      async borrarFoto() {},
      onChange(cb) { subs.push(cb); },
    };
  }

  const useSupabase = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && global.supabase);
  global.DB = useSupabase ? SupabaseDB() : LocalDB();
})(window);
