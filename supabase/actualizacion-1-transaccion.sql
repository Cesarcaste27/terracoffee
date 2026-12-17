-- =========================================================
--  ACTUALIZACIÓN 1: número de transacción en pagos con tarjeta
--  Solo si tu base se creó antes de esta actualización.
--  Supabase → SQL Editor → New query → pega TODO → Run.
--  (Se puede correr más de una vez sin problema.)
-- =========================================================

alter table public.ventas add column if not exists ref text;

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

revoke all on function public.registrar_venta(jsonb) from public, anon;
grant execute on function public.registrar_venta(jsonb) to authenticated;
