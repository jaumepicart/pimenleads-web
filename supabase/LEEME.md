# Panel interno: puesta en marcha

El panel está en `/panel/` (por ejemplo, https://www.pimenleads.com/panel/). Guarda los leads en Supabase y
solo pueden entrar los correos que estén en la tabla `admins`.

## 1. Crear el proyecto en Supabase

En https://supabase.com/dashboard crea un proyecto nuevo:

- Nombre: `pimenleads`
- Región: una de la Unión Europea (por ejemplo *West EU (Paris)*), por el RGPD.

## 2. Crear las tablas

En **SQL Editor**, pega y ejecuta todo el contenido de [`schema.sql`](schema.sql).

## 3. Dar acceso a los socios

Se entra con **correo y contraseña** (no hay enlaces por correo). Para cada persona, en dos pasos:

1. En Supabase, **Authentication → Users → Add user → Create new user**: pon su correo y una contraseña, y marca
   **Auto Confirm User**. La contraseña se la dais en persona o por un canal privado; no la pongáis en este repositorio.
2. En **SQL Editor**, autorízala como administradora (con su correo en minúsculas). No guardéis los correos en este
   repositorio: es público.

```sql
insert into public.admins (email) values ('tu-correo@ejemplo.com'), ('correo-del-socio@ejemplo.com') on conflict do nothing;
```

Para cambiar una contraseña, en **Authentication → Users** abre el menú de la persona y elige la opción de
actualizar el usuario para escribir la nueva.

## 4. (Ya no hace falta)

Antes se configuraba aquí el enlace de acceso por correo. Con contraseña no se usa, ni hay límite de envíos.

## 5. Conectar la web

En **Project Settings → API Keys** (o con el botón **Connect**) copia:

- la **Project URL** (`https://xxxx.supabase.co`)
- la **publishable key** (`sb_publishable_…`) o, si no aparece, la clave `anon`

y pégalas en [`assets/config.js`](../assets/config.js). Esta clave es pública por diseño: con ella solo se pueden
enviar solicitudes; leer los leads exige entrar en el panel con un correo autorizado.
**Nunca** pongas ahí la clave `service_role` ni la `secret`.

## 6. Avisos por Telegram (opcional, recomendado)

Cada lead nuevo, y cada empresa que pide su primer lead desde el formulario, manda al momento un mensaje
a Telegram con el tipo de reforma, zona, plazo, nombre y el enlace al panel. Las empresas que dais de alta
vosotros desde el panel no avisan.

1. En Telegram, habla con **@BotFather**, escribe `/newbot` y sigue los pasos. Te dará un **token** (`123456789:AA…`).
2. Escribe cualquier cosa al bot (o crea un grupo con los socios, añade el bot y escribe en el grupo).
3. En **SQL Editor**, guarda el token en Vault. **Nunca** lo pongas en este repositorio: es público.

   ```sql
   select vault.create_secret('TOKEN_DEL_BOT', 'telegram_bot_token');
   ```

4. Averigua el `chat_id`: ejecuta la primera consulta, espera un par de segundos y ejecuta la segunda.

   ```sql
   select net.http_get('https://api.telegram.org/bot' || (select decrypted_secret from vault.decrypted_secrets
     where name = 'telegram_bot_token') || '/getUpdates');
   ```

   ```sql
   select distinct u -> 'message' -> 'chat' ->> 'id' as chat_id, u -> 'message' -> 'chat' ->> 'title' as grupo
   from net._http_response r, jsonb_array_elements(r.content::jsonb -> 'result') u
   where r.id = (select max(id) from net._http_response);
   ```

   Si sale vacío, escribe otra vez al bot y repite. En un grupo el `chat_id` empieza por `-`.

5. Guarda el `chat_id` y ejecuta todo el contenido de [`avisos.sql`](avisos.sql):

   ```sql
   select vault.create_secret('CHAT_ID', 'telegram_chat_id');
   ```

Para cambiar de chat más adelante: `select vault.update_secret((select id from vault.secrets where name = 'telegram_chat_id'), 'NUEVO_CHAT_ID');`

Si el aviso falla (Telegram caído, token mal puesto…), el lead se guarda igual. Las respuestas de Telegram
quedan unas horas en `net._http_response` por si hay que revisar qué ha pasado.

## 7. Seguimiento de prospección (llamadas, correos, reformistas y canal)

Las pestañas **Pendientes** y **Directorio** necesitan tablas nuevas. Se instalan de una vez con un único script,
`privado/crm-completo.sql` (no está en git: lleva los 112 correos de «Contactos ya escritos» y el repositorio es
público; pasároslo por otro medio). Pégalo entero en el **SQL Editor** y ejecútalo. Se puede repetir sin problema
(no duplica fichas ni historial) y, si algo falla, no se aplica nada.

El script junta, en este orden: [`prospeccion.sql`](prospeccion.sql), [`crm-ampliacion.sql`](crm-ampliacion.sql),
la carga de contactos, [`avisos.sql`](avisos.sql) y [`recordatorios.sql`](recordatorios.sql). Sin contactos, los
mismos archivos de esta carpeta sirven por separado. Qué añade:
asignación estricta (solo empresas activas o en prueba que hagan ese tipo de reforma, máximo 3), sincronía de estado
y tipos entre el reformista y su ficha en Empresas, estado «por verificar», historial también en los clientes, quién
registró cada llamada y el resumen diario de pendientes por Telegram (necesita los avisos del apartado 6).

Para añadir teléfonos, tandas de correo que falten o marcar quién ha respondido sin ir ficha a ficha, usa
**Directorio → Importar lista** (pegas columnas de Excel o los correos de las respuestas de Gmail).

Hasta que no ejecutes el paso 1, el resto del panel funciona igual y esas pestañas avisan de que faltan las tablas.

Reglas del modelo: las fichas son de **dos tipos** (reformista y canal; el canal exige tipo: administración,
inmobiliaria, gestora u otro) y los **clientes finales** son los leads de siempre. Cada correo, llamada o WhatsApp
queda en el historial de la ficha. En los datos importados la fecha de envío no estaba en el documento, así que
aparece «sin fecha anotada».

## 8. Asignar fichas (a quién le toca llamar)

Ejecuta [`asignacion.sql`](asignacion.sql) en el **SQL Editor** (después del apartado 7; se puede repetir). Añade el
campo *Responsable* a cada ficha y hace que el resumen diario de Telegram agrupe los pendientes por persona.

Los responsables son los correos de la tabla `admins`, así que antes hay que haber dado de alta a las dos personas
(apartado 3). Después, en **Directorio**, el botón **Repartir N sin asignar** divide las fichas a partes iguales
(alternando dentro de cada tipo). **Pendientes** enseña por defecto lo tuyo y lo que no tiene dueño; el selector
«Responsable» cambia la vista. Quién hizo cada llamada ya queda en el historial («por …»).

## 9. Hora de llamada, avisos por persona y fusionar fichas

Ejecuta [`mejoras-crm.sql`](mejoras-crm.sql) después de `asignacion.sql` (se puede repetir). Añade:

- **Hora de la próxima acción** al registrar una llamada (opcional). Sale también en el resumen de Telegram.
- **Reintentos**: si registras «No contesta», la próxima acción se propone sola para el siguiente día laborable
  (intento 2 de 3, luego 3 de 3). Al tercer intento sin respuesta propone probar por correo o WhatsApp, o dejarlo.
  «Devolver llamada» propone devolverla hoy. Todo se puede cambiar antes de guardar.
- **Telegram por persona**: cada uno puede recibir su resumen en su propio chat. Escribid cada uno al bot, mirad
  vuestro `chat_id` (abre `https://api.telegram.org/botTOKEN/getUpdates`, campo `chat.id`) y guardadlo en el SQL Editor:

  ```sql
  update public.admins set telegram_chat_id = 'EL_CHAT_ID' where email = 'correo@ejemplo.com';
  ```

  Quien no tenga chat propio sigue recibiendo lo suyo en el chat común, que además recibe lo general y lo sin asignar.
- **Fusionar fichas duplicadas**: en la ficha, «¿Ficha duplicada? Fusionar con otra». Solo entre fichas del mismo tipo.

En **Resumen** salen además las llamadas por persona y lo que se tarda en hacer la primera llamada a un cliente nuevo.

**Copias de seguridad**: borrar y fusionar fichas no se puede deshacer. Mira en Supabase (*Database → Backups*) si tu
plan hace copias diarias; si no, usa **Resumen → Copia completa (JSON)** de vez en cuando y guarda el archivo fuera
del repositorio (lleva datos personales).

## 10. Seguimiento de clientes con reformistas

Ejecuta [`seguimiento.sql`](seguimiento.sql) en el **SQL Editor** después de `mejoras-crm.sql` (se puede repetir; si
algo falla no se aplica nada). Hasta que no se ejecute, el panel sigue funcionando como antes. Después cambia esto:

- **Seguimiento** (pestaña nueva): cada cliente con los reformistas que se barajan para él. Fases: propuesto → le
  interesa → datos enviados → ha llamado → visita → presupuesto → elegido o descartado (quién lo descarta y por qué).
- **Proponer** no comparte los datos del cliente, no cuenta para el máximo de 3 ni se cobra. Desde «Datos enviados» se
  crea el envío de siempre, con el precio de la ficha, y hace falta que el cliente esté verificado.
- Al **elegir** uno se apunta el importe de la obra sin IVA, la comisión y el descuento al cliente; los demás
  candidatos se cierran solos y el cliente pasa a cerrado.
- **Reformistas** sustituye a Empresas: una sola ficha por reformista, con su situación (calculada a partir de sus
  trabajos), números, motivos de descarte, condiciones pactadas e historial. Una empresa que pide clientes desde el
  formulario web se enlaza a su ficha del directorio por el correo, o estrena una.
- **Telegram**: un aviso con cada cambio y, de lunes a viernes a las 07:05 UTC, un resumen de lo parado. Los límites,
  en horas laborables, están en `avisar_seguimiento()` y en `LIMITE_FASE` de `panel/panel.js`: cámbialos en los dos
  sitios. Los festivos cuentan como laborables.

También corrige «Fusionar fichas», que fallaba siempre. Si vuelves a ejecutar `mejoras-crm.sql`, ejecuta después este.

## Cómo funciona

- Los formularios de la web envían cada solicitud a la base de datos **y** a Formspree (correo). Basta con que llegue a uno de los dos.
- Particulares → tabla `leads`. Empresas que piden el primer lead → tabla `empresas`, con estado *Interesada*.
- En el panel: verificas el lead (llamada), lo asignas a hasta 3 empresas, se lo mandas por WhatsApp con un clic
  y vas marcando resultado, devoluciones y cobros.
- El primer lead de cada empresa se pone a 0 € solo; los siguientes, al precio que tenga la empresa para ese tipo de reforma.

## Límites a tener en cuenta

- El correo de acceso que manda Supabase sin configurar nada está limitado a unos pocos envíos por hora.
  Para dos personas basta; si se queda corto, configura vuestro correo en **Authentication → Emails → SMTP Settings**.
- El plan gratuito de Supabase pausa el proyecto tras una semana sin actividad. Con leads entrando a diario no pasa,
  pero si se pausa hay que reactivarlo desde el panel de Supabase.

## 9. Medición de la web sin cookies (embudo)

Google Analytics solo cuenta a quien acepta las cookies. Para ver dónde se van las visitas aunque las rechacen,
ejecuta [`visitas.sql`](visitas.sql) en el **SQL Editor** (después de `schema.sql`; se puede repetir). Crea la tabla
`visitas` y dos funciones: `registrar_visita()` (la única que puede llamar la web pública) y `embudo_web()` (solo para
los correos de `admins`).

Cada página manda, desde [`assets/visitas.js`](../assets/visitas.js), un identificador que se crea al cargar y no se
guarda, el tipo de dispositivo, la campaña (`utm_campaign`), si llegó con anuncio (sí/no, sin guardar el `gclid`) y los
eventos: scroll, secciones, formulario (inicio, pasos, errores por campo, envío), llamar/WhatsApp, tiempo en la página
y la respuesta al aviso de cookies. No se guarda IP, navegador ni nada escrito en el formulario. Las visitas de quien
tiene abierta la sesión del panel no cuentan.

El resultado está en **Resumen → Embudo de la web**, con filtros por origen (con anuncio / resto) y dispositivo.
Hasta que no ejecutes el script, ese bloque avisa de que falta. Para que no crezca sin límite, de vez en cuando:
`delete from public.visitas where created_at < now() - interval '13 months';`
