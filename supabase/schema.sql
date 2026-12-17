-- =========================================================
--  TERRA CAFÉ · Punto de venta — Base de datos (Supabase / PostgreSQL)
--  Cómo usarlo: Supabase → SQL Editor → New query → pega TODO
--  este archivo → Run.
--  ⚠️ ANTES de ejecutarlo, cambia el correo del dueño (línea marcada).
-- =========================================================

create extension if not exists pgcrypto;

-- ---------- Dueños: quien se registre con este correo entra como supervisor ----------
create table if not exists public.duenos (email text primary key);

-- ⚠️ CAMBIA ESTE CORREO POR EL TUYO (con ese correo te registrarás en la plataforma)
insert into public.duenos(email) values ('tu-correo@ejemplo.com') on conflict do nothing;

-- ---------- Empleados (uno por cuenta) ----------
create table if not exists public.perfiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  nombre text not null default '',
  num text unique,                         -- número de empleado
  rol text not null default 'pendiente' check (rol in ('pendiente','cajero','barista','supervisor')),
  activo boolean not null default true,
  creado timestamptz not null default now()
);

create or replace function public.mi_rol() returns text
language sql stable security definer set search_path = public as $$
  select rol from public.perfiles where id = auth.uid() and activo;
$$;
create or replace function public.es_sup() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() = 'supervisor', false);
$$;
create or replace function public.es_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.mi_rol() in ('cajero','barista','supervisor'), false);
$$;
create or replace function public.mi_emp() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('num', coalesce(num,''), 'nombre', nombre) from public.perfiles where id = auth.uid();
$$;

-- Crea el perfil automáticamente cuando alguien se registra
create or replace function public.al_registrarse() returns trigger
language plpgsql security definer set search_path = public as $$
declare dueno boolean;
begin
  dueno := exists (select 1 from public.duenos d where lower(d.email) = lower(new.email));
  insert into public.perfiles (id, email, nombre, rol, num)
  values (
    new.id, new.email,
    left(coalesce(new.raw_user_meta_data->>'nombre', ''), 60),
    case when dueno then 'supervisor' else 'pendiente' end,
    case when dueno and not exists (select 1 from public.perfiles where num = '1') then '1' else null end
  );
  return new;
end; $$;
drop trigger if exists al_registrarse on auth.users;
create trigger al_registrarse after insert on auth.users
  for each row execute function public.al_registrarse();

-- ---------- Configuración del negocio ----------
create table if not exists public.config (
  id int primary key default 1 check (id = 1),
  nombre text not null default 'Terra Café',
  moneda text not null default '$',
  pie text not null default '¡Gracias por tu visita!',
  bloqueo int not null default 10
);
insert into public.config(id) values (1) on conflict do nothing;

-- ---------- Menú ----------
create table if not exists public.productos (
  id text primary key,
  nombre text not null,
  cat text not null default 'Otros',
  precio numeric not null default 0,
  activo boolean not null default true,
  orden int not null default 0,
  tamanos jsonb not null default '[]',
  con_extras boolean not null default false,
  img text not null default ''
);
create table if not exists public.extras (
  id text primary key,
  nombre text not null,
  precio numeric not null default 0,
  activo boolean not null default true,
  orden int not null default 0
);

-- ---------- Turnos de caja ----------
create table if not exists public.turnos (
  id uuid primary key default gen_random_uuid(),
  emp_id uuid not null references public.perfiles(id),
  emp jsonb not null,                       -- {num, nombre} al abrir
  dia date not null,
  abierto bigint not null,                  -- milisegundos
  fondo numeric not null default 0,
  estado text not null default 'abierto' check (estado in ('abierto','cerrado','aprobado')),
  cierre bigint,
  contado numeric,
  nota_cierre text,
  cerro jsonb,
  aprobado jsonb
);
create unique index if not exists un_turno_abierto on public.turnos(emp_id) where estado = 'abierto';
create index if not exists turnos_dia on public.turnos(dia);

-- ---------- Retiros, ingresos y arqueos (solo supervisores) ----------
create table if not exists public.movimientos (
  id bigint generated always as identity primary key,
  turno_id uuid not null references public.turnos(id) on delete cascade,
  tipo text not null check (tipo in ('retiro','ingreso','arqueo')),
  monto numeric,
  nota text,
  ts bigint not null,
  por text,                                 -- quién lo pidió
  autorizo text,                            -- nombre del supervisor
  autorizo_id uuid not null default auth.uid(),
  contado numeric, esperado numeric, dif numeric
);

-- ---------- Ventas (con precios: solo supervisores las leen) ----------
create table if not exists public.ventas (
  id uuid primary key default gen_random_uuid(),
  folio int not null,
  dia date not null,
  hora text not null,
  ts bigint not null,
  items jsonb not null,
  subtotal numeric not null, desc_pct numeric not null default 0, descuento numeric not null default 0,
  total numeric not null,
  metodo text not null check (metodo in ('Efectivo','Tarjeta','Transferencia')),
  recibido numeric, cambio numeric,
  cliente text not null default '',
  ref text,                                 -- número de transacción (tarjeta)
  anulada boolean not null default false,
  emp_id uuid not null references public.perfiles(id),
  emp jsonb not null,
  turno_id uuid references public.turnos(id),
  impreso bigint, reimp bigint
);
create index if not exists ventas_dia on public.ventas(dia);
alter table public.ventas add column if not exists ref text;  -- para bases creadas antes

-- ---------- Órdenes para barra (sin precios: todo el equipo las ve) ----------
create table if not exists public.ordenes (
  id uuid primary key references public.ventas(id) on delete cascade,
  folio int not null,
  dia date not null,
  hora text not null,
  ts bigint not null,
  cliente text not null default '',
  items jsonb not null,
  estado text not null default 'pendiente' check (estado in ('pendiente','listo','entregado')),
  hechos jsonb not null default '[]',
  anulada boolean not null default false
);
create index if not exists ordenes_dia on public.ordenes(dia);

-- Si se anula una venta, también desaparece de la barra
create or replace function public.anular_orden() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.anulada is distinct from old.anulada then
    update public.ordenes set anulada = new.anulada where id = new.id;
  end if;
  return new;
end; $$;
drop trigger if exists anular_orden on public.ventas;
create trigger anular_orden after update on public.ventas for each row execute function public.anular_orden();

-- =========================================================
--  SEGURIDAD (Row Level Security)
-- =========================================================
alter table public.duenos enable row level security;
alter table public.perfiles enable row level security;
alter table public.config enable row level security;
alter table public.productos enable row level security;
alter table public.extras enable row level security;
alter table public.turnos enable row level security;
alter table public.movimientos enable row level security;
alter table public.ventas enable row level security;
alter table public.ordenes enable row level security;

-- Perfiles: cada quien ve el suyo; el supervisor ve y edita todos
drop policy if exists "perfiles: ver" on public.perfiles;
create policy "perfiles: ver" on public.perfiles for select using (id = auth.uid() or public.es_sup());
drop policy if exists "perfiles: supervisor" on public.perfiles;
create policy "perfiles: supervisor" on public.perfiles for update using (public.es_sup()) with check (public.es_sup());

-- Configuración y menú: todo el equipo los lee; solo el supervisor los cambia
drop policy if exists "config: ver" on public.config;
create policy "config: ver" on public.config for select using (public.es_staff());
drop policy if exists "config: supervisor" on public.config;
create policy "config: supervisor" on public.config for update using (public.es_sup()) with check (public.es_sup());

drop policy if exists "productos: ver" on public.productos;
create policy "productos: ver" on public.productos for select using (public.es_staff());
drop policy if exists "productos: supervisor" on public.productos;
create policy "productos: supervisor" on public.productos for all using (public.es_sup()) with check (public.es_sup());

drop policy if exists "extras: ver" on public.extras;
create policy "extras: ver" on public.extras for select using (public.es_staff());
drop policy if exists "extras: supervisor" on public.extras;
create policy "extras: supervisor" on public.extras for all using (public.es_sup()) with check (public.es_sup());

-- Turnos: el cajero ve solo los suyos (sin lo esperado: eso se calcula con las ventas, que no puede leer)
drop policy if exists "turnos: ver" on public.turnos;
create policy "turnos: ver" on public.turnos for select using (emp_id = auth.uid() or public.es_sup());
drop policy if exists "turnos: supervisor" on public.turnos;
create policy "turnos: supervisor" on public.turnos for update using (public.es_sup()) with check (public.es_sup());

-- Movimientos: solo supervisores (los registra el supervisor con su propia cuenta)
drop policy if exists "movimientos: ver" on public.movimientos;
create policy "movimientos: ver" on public.movimientos for select using (public.es_sup());
drop policy if exists "movimientos: registrar" on public.movimientos;
create policy "movimientos: registrar" on public.movimientos for insert with check (public.es_sup() and autorizo_id = auth.uid());

-- Ventas: solo supervisores las ven y las anulan. Los cajeros venden con registrar_venta()
drop policy if exists "ventas: ver" on public.ventas;
create policy "ventas: ver" on public.ventas for select using (public.es_sup());
drop policy if exists "ventas: supervisor" on public.ventas;
create policy "ventas: supervisor" on public.ventas for update using (public.es_sup()) with check (public.es_sup());

-- Órdenes de barra: todo el equipo las ve y marca su avance
drop policy if exists "ordenes: ver" on public.ordenes;
create policy "ordenes: ver" on public.ordenes for select using (public.es_staff());
drop policy if exists "ordenes: avance" on public.ordenes;
create policy "ordenes: avance" on public.ordenes for update using (public.es_staff()) with check (public.es_staff());

-- =========================================================
--  FUNCIONES QUE USA EL EQUIPO
-- =========================================================

-- Abrir turno (uno abierto por persona)
create or replace function public.abrir_turno(p_fondo numeric, p_dia date) returns uuid
language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  if coalesce(public.mi_rol() in ('cajero','supervisor'), false) is not true then raise exception 'Tu puesto no maneja caja.'; end if;
  if p_fondo < 0 then raise exception 'Fondo inválido.'; end if;
  insert into public.turnos(emp_id, emp, dia, abierto, fondo)
  values (auth.uid(), public.mi_emp(), p_dia, (extract(epoch from now()) * 1000)::bigint, p_fondo)
  returning id into t;
  return t;
exception when unique_violation then raise exception 'Ya tienes un turno abierto.';
end; $$;

-- Cerrar turno con corte ciego (el cajero el suyo; el supervisor cualquiera)
create or replace function public.cerrar_turno(p_turno uuid, p_contado numeric, p_nota text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.es_staff() then raise exception 'Sin permiso.'; end if;
  update public.turnos
     set estado = 'cerrado', cierre = (extract(epoch from now()) * 1000)::bigint, contado = p_contado,
         nota_cierre = left(coalesce(p_nota, ''), 120), cerro = public.mi_emp()
   where id = p_turno and estado = 'abierto' and (emp_id = auth.uid() or public.es_sup());
  if not found then raise exception 'Ese turno ya no está abierto.'; end if;
end; $$;

-- Registrar una venta: guarda la venta (privada) y la orden para barra, y asigna el folio del día
create or replace function public.registrar_venta(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t uuid; f int; v uuid; d date; e jsonb; its jsonb;
begin
  if coalesce(public.mi_rol() in ('cajero','supervisor'), false) is not true then raise exception 'Tu puesto no puede cobrar.'; end if;
  select id into t from public.turnos where emp_id = auth.uid() and estado = 'abierto';
  if t is null then raise exception 'Abre tu turno antes de cobrar.'; end if;
  d := (p->>'dia')::date;
  if abs(d - current_date) > 1 then raise exception 'Fecha inválida.'; end if;
  if p->>'metodo' = 'Tarjeta' and coalesce(trim(p->>'ref'), '') = '' then raise exception 'Falta el número de transacción de la tarjeta.'; end if;
  perform pg_advisory_xact_lock(hashtext('folio' || d::text));
  select coalesce(max(folio), 0) + 1 into f from public.ventas where dia = d;
  e := public.mi_emp();
  insert into public.ventas(folio, dia, hora, ts, items, subtotal, desc_pct, descuento, total, metodo, recibido, cambio, cliente, ref, emp_id, emp, turno_id)
  values (f, d, left(p->>'hora', 5), (p->>'ts')::bigint, p->'items', (p->>'subtotal')::numeric, coalesce((p->>'desc_pct')::numeric, 0),
          coalesce((p->>'descuento')::numeric, 0), (p->>'total')::numeric, p->>'metodo', (p->>'recibido')::numeric, (p->>'cambio')::numeric,
          left(coalesce(p->>'cliente', ''), 60), nullif(left(trim(coalesce(p->>'ref', '')), 30), ''), auth.uid(), e, t)
  returning id into v;
  select coalesce(jsonb_agg(i - 'precio'), '[]') into its from jsonb_array_elements(p->'items') i;
  insert into public.ordenes(id, folio, dia, hora, ts, cliente, items)
  values (v, f, d, left(p->>'hora', 5), (p->>'ts')::bigint, left(coalesce(p->>'cliente', ''), 60), its);
  return jsonb_build_object('id', v, 'folio', f, 'emp', e, 'turno_id', t);
end; $$;

-- Pedir que la estación de impresión vuelva a imprimir un ticket propio
create or replace function public.pedir_reimpresion(p_venta uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.ventas set reimp = (extract(epoch from now()) * 1000)::bigint
   where id = p_venta and (emp_id = auth.uid() or public.es_sup());
end; $$;

revoke all on function public.abrir_turno(numeric, date) from public, anon;
revoke all on function public.cerrar_turno(uuid, numeric, text) from public, anon;
revoke all on function public.registrar_venta(jsonb) from public, anon;
revoke all on function public.pedir_reimpresion(uuid) from public, anon;
grant execute on function public.abrir_turno(numeric, date) to authenticated;
grant execute on function public.cerrar_turno(uuid, numeric, text) to authenticated;
grant execute on function public.registrar_venta(jsonb) to authenticated;
grant execute on function public.pedir_reimpresion(uuid) to authenticated;

-- =========================================================
--  FOTOS DE PRODUCTOS (Storage): cualquiera las ve, solo el supervisor las sube
-- =========================================================
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', true) on conflict (id) do nothing;
drop policy if exists "fotos: supervisor sube" on storage.objects;
create policy "fotos: supervisor sube" on storage.objects for insert to authenticated with check (bucket_id = 'fotos' and public.es_sup());
drop policy if exists "fotos: supervisor borra" on storage.objects;
create policy "fotos: supervisor borra" on storage.objects for delete to authenticated using (bucket_id = 'fotos' and public.es_sup());

-- =========================================================
--  TIEMPO REAL (barra y estación de impresión se actualizan solas)
-- =========================================================
do $$ begin
  alter publication supabase_realtime add table public.ordenes, public.ventas, public.turnos, public.movimientos,
    public.productos, public.extras, public.config, public.perfiles;
exception when others then null; end $$;

-- =========================================================
--  PERMISOS DE ACCESO (las reglas RLS de arriba deciden qué ve cada quien)
-- =========================================================
grant usage on schema public to anon, authenticated;
grant select, update on public.perfiles, public.config, public.turnos, public.ventas, public.ordenes to authenticated;
grant select, insert, update, delete on public.productos, public.extras to authenticated;
grant select, insert on public.movimientos to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.mi_rol(), public.es_sup(), public.es_staff(), public.mi_emp() to authenticated;

-- =========================================================
--  MENÚ DE EJEMPLO (puedes cambiarlo después desde la pestaña Menú)
-- =========================================================
insert into public.productos(id, nombre, cat, precio, orden, tamanos, con_extras, img) values
 ('p1','Espresso','Café',30,0,'[]',false,'ilustraciones/p1.svg'),
 ('p2','Americano','Café',35,1,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p2.svg'),
 ('p3','Capuchino','Café',45,2,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p3.svg'),
 ('p4','Latte','Café',48,3,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p4.svg'),
 ('p5','Moka','Café',52,4,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p5.svg'),
 ('p6','Flat white','Café',50,5,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p6.svg'),
 ('p7','Frappé de café','Bebidas frías',60,6,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p7.svg'),
 ('p8','Cold brew','Bebidas frías',55,7,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p8.svg'),
 ('p9','Limonada','Bebidas frías',35,8,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p9.svg'),
 ('p10','Té chai latte','Té',50,9,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p10.svg'),
 ('p11','Té verde','Té',30,10,'[{"n":"Chico","p":0},{"n":"Mediano","p":8},{"n":"Grande","p":15}]',true,'ilustraciones/p11.svg'),
 ('p12','Croissant','Panadería',35,11,'[]',false,'ilustraciones/p12.svg'),
 ('p13','Pan de chocolate','Panadería',38,12,'[]',false,'ilustraciones/p13.svg'),
 ('p14','Muffin de arándano','Panadería',40,13,'[]',false,'ilustraciones/p14.svg'),
 ('p15','Galleta de avena','Panadería',22,14,'[]',false,'ilustraciones/p15.svg'),
 ('p16','Sándwich de jamón y queso','Comida',75,15,'[]',false,'ilustraciones/p16.svg'),
 ('p17','Bagel con queso crema','Comida',55,16,'[]',false,'ilustraciones/p17.svg')
on conflict do nothing;
insert into public.extras(id, nombre, precio, orden) values
 ('x1','Leche de almendra',10,0),('x2','Leche de avena',10,1),('x3','Leche deslactosada',0,2),('x4','Shot extra',12,3),
 ('x5','Jarabe de vainilla',8,4),('x6','Jarabe de caramelo',8,5),('x7','Crema batida',10,6)
on conflict do nothing;

-- =========================================================
--  SI YA TE REGISTRASTE ANTES de poner tu correo en "duenos",
--  ejecuta esta línea (con tu correo) para volverte supervisor:
-- update public.perfiles set rol = 'supervisor', num = coalesce(num, '1') where lower(email) = lower('tu-correo@ejemplo.com');
-- =========================================================
