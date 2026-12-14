-- Pimen Leads · seguimiento de clientes con reformistas.
--
-- · propuestas            un reformista barajado para un cliente: en qué fase está, última novedad, importes y descarte
-- · propuesta_eventos     historial de cada propuesta (lo escriben las funciones de abajo)
-- · proponer_reformista() añade un candidato a un cliente. No comparte datos del cliente ni cuenta para el máximo de 3
-- · mover_propuesta()     cambia de fase y anota la novedad. Desde «enviado» crea el envío (aquí sí, máximo 3 empresas)
-- · quitar_propuesta()    borra una propuesta hecha por error, con su envío
-- · avisar_seguimiento()  resumen diario por Telegram de lo que está parado
--
-- Los envíos (tabla envios) siguen siendo lo que se factura por lead; su resultado se actualiza solo desde aquí.
-- Requiere mejoras-crm.sql. Se puede ejecutar más de una vez.

begin;

-- ── Tablas ──────────────────────────────────────────────────────────────

alter table public.empresas add column if not exists comision_pct numeric(5, 2) check (comision_pct between 0 and 100);

create table if not exists public.propuestas (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  movido_at timestamptz not null default now(),          -- última novedad: de aquí sale «parado desde»
  lead_id bigint not null references public.leads (id) on delete cascade,
  contacto_id bigint not null references public.contactos (id) on delete restrict,
  envio_id bigint unique references public.envios (id) on delete set null,
  fase text not null default 'propuesto'
    check (fase in ('propuesto', 'interesado', 'enviado', 'contactado', 'visita', 'presupuesto', 'elegido', 'descartado')),
  novedad text,
  visita_at timestamptz,
  presupuesto numeric(10, 2) check (presupuesto >= 0),
  importe_obra numeric(10, 2) check (importe_obra >= 0), -- sin IVA
  comision_pct numeric(5, 2) check (comision_pct between 0 and 100),
  comision numeric(10, 2) generated always as (round(importe_obra * comision_pct / 100, 2)) stored,
  bonificacion numeric(10, 2) not null default 0 check (bonificacion >= 0),  -- descuento al cliente, sale de la comisión
  comision_cobrada boolean not null default false,
  terminada_at timestamptz,                              -- obra acabada
  descartado_por text check (descartado_por in ('cliente', 'reformista', 'nosotros')),
  motivo text check (motivo in ('precio', 'sin_hueco', 'zona', 'tipo_obra', 'no_contesta', 'otro_elegido', 'no_hace_obra', 'cliente_invalido', 'cliente_cerrado', 'otro')),
  unique (lead_id, contacto_id),
  check ((fase = 'descartado') = (descartado_por is not null and motivo is not null))
);
-- Un cliente solo puede tener un reformista elegido.
create unique index if not exists propuestas_un_elegido on public.propuestas (lead_id) where fase = 'elegido';
create index if not exists propuestas_contacto on public.propuestas (contacto_id);

create table if not exists public.propuesta_eventos (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  propuesta_id bigint not null references public.propuestas (id) on delete cascade,
  fase text not null,
  texto text,
  autor text
);
create index if not exists propuesta_eventos_propuesta on public.propuesta_eventos (propuesta_id, created_at desc);

alter table public.propuestas enable row level security;
alter table public.propuesta_eventos enable row level security;
revoke all on public.propuestas, public.propuesta_eventos from anon;
grant select, insert, update, delete on public.propuestas, public.propuesta_eventos to authenticated;
drop policy if exists "admins gestionan propuestas" on public.propuestas;
create policy "admins gestionan propuestas" on public.propuestas
  for all to authenticated using (public.es_admin()) with check (public.es_admin());
drop policy if exists "admins gestionan eventos de propuestas" on public.propuesta_eventos;
create policy "admins gestionan eventos de propuestas" on public.propuesta_eventos
  for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- ── Una sola ficha por reformista ───────────────────────────────────────
-- Las empresas que llegan por el formulario web se enlazan a su ficha del directorio (por correo) o estrenan una.

create or replace function public.enlazar_empresa(p_empresa bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  e public.empresas;
  v_contacto bigint;
begin
  select * into e from public.empresas where id = p_empresa;
  if exists (select 1 from public.contactos where empresa_id = e.id) then
    return;
  end if;
  select id into v_contacto from public.contactos
  where tipo = 'proveedor' and empresa_id is null and lower(email) = lower(e.email) order by id limit 1;
  if v_contacto is null then
    insert into public.contactos (tipo, nombre, contacto, email, telefono, reformas, estado, proxima_accion, notas, empresa_id)
    values ('proveedor', e.nombre, e.contacto, e.email, e.telefono, e.tipos,
      case e.estado when 'activa' then 'activo' when 'prueba' then 'acuerdo_cerrado' when 'interesada' then 'respondio' else 'pausado' end,
      case e.estado when 'interesada' then 'Llamar (pidió clientes desde la web)' end, e.mensaje, e.id);
  else
    update public.contactos set empresa_id = e.id,
      telefono = coalesce(telefono, e.telefono), contacto = coalesce(contacto, e.contacto),
      reformas = case when cardinality(reformas) = 0 then e.tipos else reformas end,
      estado = case when e.estado = 'interesada' and estado in ('nuevo', 'email_enviado', 'no_interesa') then 'respondio' else estado end,
      proxima_accion = case when e.estado = 'interesada' and estado in ('nuevo', 'email_enviado', 'no_interesa')
        then 'Llamar (pidió clientes desde la web)' else proxima_accion end
    where id = v_contacto;
  end if;
end $$;
revoke all on function public.enlazar_empresa(bigint) from public, anon, authenticated;

create or replace function public.enlazar_empresa_web() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Las altas hechas desde el panel ya se enlazan allí. Si algo falla aquí, la solicitud de la web se guarda igual.
  begin
    if not public.es_admin() then
      perform public.enlazar_empresa(new.id);
    end if;
  exception when others then
    raise warning 'Empresa % sin enlazar: %', new.id, sqlerrm;
  end;
  return null;
end $$;
revoke all on function public.enlazar_empresa_web() from public, anon, authenticated;
drop trigger if exists empresas_enlazar on public.empresas;
create trigger empresas_enlazar after insert on public.empresas
for each row execute function public.enlazar_empresa_web();

-- Lo que ya hubiera en Empresas y Envíos pasa al modelo nuevo (no repite lo ya pasado).
select public.enlazar_empresa(e.id) from public.empresas e
where not exists (select 1 from public.contactos c where c.empresa_id = e.id);

insert into public.propuestas (created_at, movido_at, lead_id, contacto_id, envio_id, fase, descartado_por, motivo)
select distinct on (v.lead_id, c.id) v.created_at, v.created_at, v.lead_id, c.id, v.id,
  case v.resultado when 'pendiente' then 'enviado' when 'presupuestado' then 'presupuesto' when 'ganado' then 'elegido'
    when 'perdido' then 'descartado' else v.resultado end,
  case v.resultado when 'perdido' then 'cliente' end, case v.resultado when 'perdido' then 'otro' end
from public.envios v
join public.contactos c on c.empresa_id = v.empresa_id and c.tipo = 'proveedor'
where not exists (select 1 from public.propuestas p where p.envio_id = v.id)
order by v.lead_id, c.id, v.id
on conflict do nothing;

-- ── Historial y avisos ──────────────────────────────────────────────────

create or replace function public.fase_texto(p public.propuestas) returns text
language sql stable set search_path = ''
as $$
  select case p.fase
    when 'propuesto' then 'Propuesto'
    when 'interesado' then 'Le interesa'
    when 'enviado' then 'Datos enviados'
    when 'contactado' then 'Ha llamado al cliente'
    when 'visita' then 'Visita' || coalesce(' el ' || to_char(p.visita_at at time zone 'Europe/Madrid', 'DD/MM HH24:MI'), '')
    when 'presupuesto' then 'Presupuesto' || coalesce(': ' || trim_scale(p.presupuesto) || ' €', ' entregado')
    when 'elegido' then case when p.terminada_at is not null then 'Obra terminada' else 'Elegido' || coalesce(', obra de ' || trim_scale(p.importe_obra) || ' €', '') end
    else case when p.motivo = 'otro_elegido' then 'Descartado: el cliente eligió a otro' else 'Descartado por ' || case p.descartado_por when 'cliente' then 'el cliente' when 'reformista' then 'el reformista' else 'nosotros' end
      || ': ' || case p.motivo when 'precio' then 'precio' when 'sin_hueco' then 'sin hueco' when 'zona' then 'zona'
        when 'tipo_obra' then 'tipo de obra' when 'no_contesta' then 'no contesta'
        when 'no_hace_obra' then 'el cliente no hará la obra' when 'cliente_invalido' then 'cliente no válido'
        when 'cliente_cerrado' then 'cliente cerrado' else 'otro motivo' end end
  end;
$$;

-- Anota el evento y, si avisar, lo manda por Telegram. Un fallo del aviso nunca impide guardar.
create or replace function public.anotar_propuesta(p_id bigint, p_nota text, avisar boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.propuestas;
  l public.leads;
  v_autor text := lower(auth.jwt() ->> 'email');
  v_nombre text;
begin
  select * into p from public.propuestas where id = p_id;
  insert into public.propuesta_eventos (propuesta_id, fase, texto, autor)
  values (p.id, p.fase, concat_ws(' · ', public.fase_texto(p), p_nota), v_autor);
  if not avisar then
    return;
  end if;
  begin
    select * into l from public.leads where id = p.lead_id;
    select nombre into v_nombre from public.contactos where id = p.contacto_id;
    perform public.avisar_telegram(concat_ws(e'\n',
      '🔄 ' || v_nombre || ' · ' || l.nombre || ' #' || l.id || ' (' || case l.tipo when 'bano' then 'baño' else l.tipo end || coalesce(', ' || nullif(l.zona, ''), '') || ')',
      public.fase_texto(p),
      '«' || p_nota || '»',
      'Anotado por ' || initcap(split_part(v_autor, '@', 1)),
      'https://www.pimenleads.com/panel/#seguimiento'));
  exception when others then
    raise warning 'Aviso de seguimiento no enviado: %', sqlerrm;
  end;
end $$;
revoke all on function public.fase_texto(public.propuestas), public.anotar_propuesta(bigint, text, boolean) from public, anon, authenticated;

-- Cierra los candidatos que siguen en juego para un cliente.
create or replace function public.cerrar_candidatos(p_lead bigint, p_por text, p_motivo text, p_menos bigint default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  for r in select id, envio_id from public.propuestas
    where lead_id = p_lead and fase not in ('elegido', 'descartado') and id is distinct from p_menos
  loop
    update public.propuestas set fase = 'descartado', descartado_por = p_por, motivo = p_motivo, novedad = null, movido_at = now() where id = r.id;
    update public.envios set resultado = 'perdido' where id = r.envio_id;
    perform public.anotar_propuesta(r.id, null, false);
  end loop;
end $$;
revoke all on function public.cerrar_candidatos(bigint, text, text, bigint) from public, anon, authenticated;

-- ── Lo que usa el panel ─────────────────────────────────────────────────

create or replace function public.proponer_reformista(p_lead bigint, p_contacto bigint, p_nota text default null) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_estado text;
  c public.contactos;
  v_id bigint;
begin
  if not public.es_admin() then
    raise exception 'Solo los administradores pueden proponer reformistas';
  end if;
  select estado into v_estado from public.leads where id = p_lead for update;
  if v_estado is null or v_estado in ('descartado', 'cerrado') then
    raise exception 'Este cliente está cerrado o descartado. Reábrelo antes de proponerle reformistas.';
  end if;
  select * into c from public.contactos where id = p_contacto;
  if c.id is null or c.tipo <> 'proveedor' then
    raise exception 'Elige un reformista';
  end if;
  if c.estado = 'pausado' then
    raise exception '% está en pausa. Cámbialo en su ficha antes de proponerle trabajos.', c.nombre;
  end if;
  if exists (select 1 from public.propuestas where lead_id = p_lead and contacto_id = p_contacto) then
    raise exception '% ya está entre los candidatos de este cliente', c.nombre;
  end if;
  p_nota := nullif(trim(p_nota), '');
  insert into public.propuestas (lead_id, contacto_id, novedad) values (p_lead, p_contacto, p_nota) returning id into v_id;
  perform public.anotar_propuesta(v_id, p_nota, true);
  return v_id;
end $$;

-- p_datos (todo opcional): visita_at, presupuesto, importe_obra, comision_pct, bonificacion, descartado_por, motivo, terminada.
-- Solo se cambian las claves que vengan.
create or replace function public.mover_propuesta(p_id bigint, p_fase text, p_datos jsonb default '{}', p_nota text default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.propuestas;
  l public.leads;
  c public.contactos;
  v_empresa bigint;
  v_envio bigint;
begin
  if not public.es_admin() then
    raise exception 'Solo los administradores pueden actualizar el seguimiento';
  end if;
  -- Se bloquea siempre primero el cliente, para que dos cambios a la vez no elijan a dos reformistas.
  select le.* into l from public.leads le join public.propuestas pr on pr.lead_id = le.id where pr.id = p_id for update of le;
  select * into p from public.propuestas where id = p_id for update;
  if p.id is null then
    raise exception 'Esa propuesta ya no existe. Actualiza la página.';
  end if;
  select * into c from public.contactos where id = p.contacto_id;
  v_envio := p.envio_id;

  if p_fase <> 'descartado' and l.estado = 'descartado' then
    raise exception 'Este cliente está descartado. Reábrelo antes de seguir.';
  end if;
  if p_fase in ('propuesto', 'interesado') and v_envio is not null then
    raise exception 'A % ya se le enviaron los datos del cliente: elige una fase posterior', c.nombre;
  end if;

  -- A partir de «enviado» el reformista tiene los datos del cliente: hace falta su empresa y el envío.
  if p_fase in ('enviado', 'contactado', 'visita', 'presupuesto', 'elegido') and v_envio is null then
    if l.estado not in ('verificado', 'enviado', 'cerrado') then
      raise exception 'Antes de enviar sus datos, marca el cliente como verificado';
    end if;
    if c.estado = 'pausado' then
      raise exception '% está en pausa. Cámbialo en su ficha.', c.nombre;
    end if;
    v_empresa := c.empresa_id;
    if v_empresa is null then
      insert into public.empresas (nombre, contacto, email, telefono, tipos, estado)
      values (c.nombre, c.contacto, c.email, c.telefono,
        case when cardinality(c.reformas) > 0 then c.reformas when l.tipo = 'otro' then '{}' else array[l.tipo] end, 'prueba')
      returning id into v_empresa;
    else
      update public.empresas set estado = 'prueba' where id = v_empresa and estado = 'interesada';
    end if;
    -- Ya trabaja con nosotros: la ficha pasa a activa (y su empresa con ella) y se quita el «toca» del primer lead.
    update public.contactos set empresa_id = v_empresa, estado = 'activo',
      reformas = case when cardinality(reformas) = 0 and l.tipo <> 'otro' then array[l.tipo] else reformas end,
      proxima_accion = case when estado = 'activo' then proxima_accion end,
      proxima_fecha = case when estado = 'activo' then proxima_fecha end,
      proxima_hora = case when estado = 'activo' then proxima_hora end
    where id = c.id;
    insert into public.envios (lead_id, empresa_id) values (l.id, v_empresa) returning id into v_envio;
  end if;

  if p_fase = 'elegido' and exists (select 1 from public.propuestas where lead_id = l.id and fase = 'elegido' and id <> p.id) then
    raise exception 'Este cliente ya tiene un reformista elegido';
  end if;

  p_nota := nullif(trim(p_nota), '');
  update public.propuestas set
    fase = p_fase, envio_id = v_envio, movido_at = now(),
    novedad = case when p_fase = p.fase then coalesce(p_nota, novedad) else p_nota end,
    visita_at = case when p_datos ? 'visita_at' then (p_datos ->> 'visita_at')::timestamptz else visita_at end,
    presupuesto = case when p_datos ? 'presupuesto' then (p_datos ->> 'presupuesto')::numeric else presupuesto end,
    importe_obra = case when p_datos ? 'importe_obra' then (p_datos ->> 'importe_obra')::numeric else importe_obra end,
    comision_pct = case when p_datos ? 'comision_pct' then (p_datos ->> 'comision_pct')::numeric else comision_pct end,
    bonificacion = case when p_datos ? 'bonificacion' then coalesce((p_datos ->> 'bonificacion')::numeric, 0) else bonificacion end,
    terminada_at = case when p_fase <> 'elegido' then null
      when p_datos ? 'terminada' then case when (p_datos ->> 'terminada')::boolean then now() end else terminada_at end,
    descartado_por = case when p_fase = 'descartado' then coalesce(p_datos ->> 'descartado_por', descartado_por) end,
    motivo = case when p_fase = 'descartado' then coalesce(p_datos ->> 'motivo', motivo) end
  where id = p.id;

  update public.envios set resultado = case p_fase when 'enviado' then 'pendiente' when 'contactado' then 'contactado' when 'visita' then 'contactado'
    when 'presupuesto' then 'presupuestado' when 'elegido' then 'ganado' else 'perdido' end
  where id = v_envio;

  perform public.anotar_propuesta(p.id, p_nota, true);

  if p_fase = 'elegido' and p.fase <> 'elegido' then
    perform public.cerrar_candidatos(l.id, 'cliente', 'otro_elegido', p.id);
    update public.leads set estado = 'cerrado' where id = l.id;
  elsif p_fase <> 'elegido' and (p.fase = 'elegido' or (l.estado = 'cerrado' and p_fase <> 'descartado')) then
    -- Se deshace la elección o se retoma un cliente cerrado: vuelve a estar en marcha.
    update public.leads set estado = case when exists (select 1 from public.envios where lead_id = l.id) then 'enviado' else 'verificado' end
    where id = l.id;
  end if;
end $$;

create or replace function public.quitar_propuesta(p_id bigint) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.propuestas;
begin
  if not public.es_admin() then
    raise exception 'Solo los administradores pueden quitar candidatos';
  end if;
  select * into p from public.propuestas where id = p_id;
  if p.fase = 'elegido' then
    raise exception 'Es el reformista elegido. Cambia antes la fase.';
  end if;
  if exists (select 1 from public.envios where id = p.envio_id and cobrado) then
    raise exception 'Este envío ya está cobrado: no se puede quitar';
  end if;
  delete from public.propuestas where id = p_id;
  delete from public.envios where id = p.envio_id;
end $$;

revoke all on function public.proponer_reformista(bigint, bigint, text), public.mover_propuesta(bigint, text, jsonb, text),
  public.quitar_propuesta(bigint) from public, anon;
grant execute on function public.proponer_reformista(bigint, bigint, text), public.mover_propuesta(bigint, text, jsonb, text),
  public.quitar_propuesta(bigint) to authenticated;

-- Si el cliente se descarta o se cierra sin elegir a nadie, sus candidatos dejan de estar en marcha.
create or replace function public.cerrar_seguimiento_lead() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.estado = 'descartado' then
    perform public.cerrar_candidatos(new.id, 'nosotros', 'cliente_invalido');
  else
    perform public.cerrar_candidatos(new.id, 'nosotros', 'cliente_cerrado');
  end if;
  return null;
end $$;
revoke all on function public.cerrar_seguimiento_lead() from public, anon, authenticated;
drop trigger if exists leads_cerrar_seguimiento on public.leads;
create trigger leads_cerrar_seguimiento after update of estado on public.leads
for each row when (new.estado in ('descartado', 'cerrado') and old.estado is distinct from new.estado)
execute function public.cerrar_seguimiento_lead();

-- ── Resumen diario de lo parado ─────────────────────────────────────────

-- Horas transcurridas sin contar sábados ni domingos (los festivos sí cuentan).
create or replace function public.horas_laborables(desde timestamptz) returns numeric
language sql stable set search_path = ''
as $$
  with t as (select desde at time zone 'Europe/Madrid' as a, now() at time zone 'Europe/Madrid' as b)
  select coalesce(sum(extract(epoch from least(t.b, d + interval '1 day') - greatest(t.a, d)) / 3600), 0)
  from t, generate_series(date_trunc('day', t.a), t.b, interval '1 day') as d
  where extract(isodow from d) < 6;
$$;

-- Mismos límites que LIMITE_FASE en panel/panel.js (horas laborables; 24 = un día entero).
create or replace function public.avisar_seguimiento() returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_texto text;
begin
  select string_agg('• ' || nombre || ' · ' || cliente || ': ' || fase || ' (' || dias || case when dias = 1 then ' día' else ' días' end || ')', e'\n' order by dias desc, nombre)
  into v_texto
  from (
    select c.nombre, l.nombre || ' #' || l.id as cliente, lower(public.fase_texto(p)) as fase,
      floor(public.horas_laborables(greatest(p.movido_at, p.visita_at)) / 24) as dias,
      public.horas_laborables(greatest(p.movido_at, p.visita_at)) as horas, p.fase as f
    from public.propuestas p
    join public.contactos c on c.id = p.contacto_id
    join public.leads l on l.id = p.lead_id
    where p.fase not in ('elegido', 'descartado')
  ) t
  where horas >= case f when 'propuesto' then 48 when 'interesado' then 24 when 'enviado' then 24 when 'visita' then 120 else 96 end;
  if v_texto is not null then
    perform public.avisar_telegram(e'⏳ Parado con reformistas\n' || v_texto || e'\nhttps://www.pimenleads.com/panel/#seguimiento');
  end if;
exception when others then
  raise warning 'Resumen de seguimiento no enviado: %', sqlerrm;
end $$;
revoke all on function public.horas_laborables(timestamptz), public.avisar_seguimiento() from public, anon, authenticated;

select cron.schedule('seguimiento-diario', '5 7 * * 1-5', 'select public.avisar_seguimiento()');

-- ── Fusionar fichas: ahora también pasan los trabajos ───────────────────
-- Sustituye a la versión de mejoras-crm.sql (si se vuelve a ejecutar aquel, hay que ejecutar este después).

create or replace function public.fusionar_contactos(origen bigint, destino bigint) returns bigint
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_variable  -- leads tiene una columna «origen»
declare
  o public.contactos;
  d public.contactos;
  v_notas text;
begin
  if not public.es_admin() then
    raise exception 'Solo los administradores pueden fusionar fichas';
  end if;
  if origen = destino then
    raise exception 'Elige dos fichas distintas';
  end if;
  select * into o from public.contactos where id = origen;
  select * into d from public.contactos where id = destino;
  if o.id is null or d.id is null then
    raise exception 'Alguna de las fichas ya no existe';
  end if;
  if o.tipo <> d.tipo then
    raise exception 'Solo se pueden fusionar fichas del mismo tipo';
  end if;

  if exists (select 1 from public.propuestas a join public.propuestas b on a.lead_id = b.lead_id
             where a.contacto_id = origen and b.contacto_id = destino) then
    raise exception 'Las dos fichas son candidatas del mismo cliente: quita antes una de las dos';
  end if;
  if d.empresa_id is not null and o.empresa_id <> d.empresa_id
     and exists (select 1 from public.envios where empresa_id = o.empresa_id) then
    raise exception 'La ficha que se elimina ya tiene clientes enviados: fusiona al revés o conserva las dos';
  end if;

  v_notas := concat_ws(e'\n', nullif(d.notas, ''), nullif(o.notas, ''),
    case when o.email is not null and d.email is not null and lower(o.email) <> lower(d.email) then 'Otro correo: ' || o.email end,
    case when o.telefono is not null and d.telefono is not null and o.telefono <> d.telefono then 'Otro teléfono: ' || o.telefono end);

  update public.interacciones set contacto_id = destino where contacto_id = origen;
  update public.propuestas set contacto_id = destino where contacto_id = origen;
  update public.leads set canal_id = destino where canal_id = origen;
  delete from public.contactos where id = origen;

  update public.contactos set
    contacto = coalesce(d.contacto, o.contacto),
    email = coalesce(d.email, o.email),
    telefono = coalesce(d.telefono, o.telefono),
    notas = nullif(v_notas, ''),
    empresa_id = coalesce(d.empresa_id, o.empresa_id),
    responsable = coalesce(d.responsable, o.responsable),
    reformas = (select coalesce(array_agg(distinct x order by x), '{}') from unnest(d.reformas || o.reformas) as x),
    proxima_accion = coalesce(d.proxima_accion, o.proxima_accion),
    proxima_fecha = case when d.proxima_accion is null then coalesce(d.proxima_fecha, o.proxima_fecha) else d.proxima_fecha end,
    proxima_hora = case when d.proxima_accion is null then coalesce(d.proxima_hora, o.proxima_hora) else d.proxima_hora end,
    nombre_derivado = d.nombre_derivado and o.nombre_derivado
  where id = destino;
  return destino;
end $$;

revoke all on function public.fusionar_contactos(bigint, bigint) from public, anon;
grant execute on function public.fusionar_contactos(bigint, bigint) to authenticated;

commit;
