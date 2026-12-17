# ☕ Terra Café · Punto de venta

Punto de venta para la cafetería, hecho para usarse en **tablets**. Cada empleado entra con **su propia cuenta** (correo y contraseña) y ve solo lo que le toca a su puesto.

🌐 **Página:** https://cesarcaste27.github.io/terracoffee/

| Puesto | Qué puede hacer |
|---|---|
| **Cajero** | Vender, abrir y cerrar su turno (corte ciego), ver la barra. **No** ve ventas, totales ni movimientos. |
| **Barista** | Solo la pantalla de barra. |
| **Supervisor** | Todo: ventas, turnos, cortes, arqueos, retiros, menú, empleados y ajustes. |

Esto no es solo una pantalla escondida: lo hace cumplir la **base de datos** (reglas RLS en `supabase/schema.sql`). Aunque un cajero sepa de computación, su cuenta no puede leer ventas, turnos de otros ni movimientos.

## Qué hace

- **Vender**: productos con foto, categorías, tamaños, extras y notas para barra; descuentos; cobro en efectivo (con cambio), tarjeta (con su **número de transacción**, obligatorio) o transferencia.
- **Barra**: las órdenes cobradas llegan solas (sin precios), con tiempos de espera; se marcan como hechas, listas y entregadas.
- **Turnos y cortes**: cada cajero abre su turno con un fondo inicial. Los **retiros e ingresos** de efectivo los autoriza un supervisor escribiendo **su** correo y contraseña en la tablet del cajero (la sesión del cajero no cambia). Al cerrar, el cajero cuenta el efectivo sin ver lo esperado. El supervisor ve lo esperado, la diferencia y los movimientos; hace arqueos, aprueba el corte y lo imprime.
- **Ventas del día**: totales, formas de pago, productos más vendidos y tickets, con filtro por empleado; anular tickets; corte del día.
- **Empleados**: cada quien crea su cuenta y el supervisor le asigna número de empleado y puesto.
- **Impresión de tickets**: con la app **RawBT** en tablets Android (impresora térmica Bluetooth, USB o de red, con corte y cajón) o con la ventana de impresión del navegador. Un equipo con cuenta de supervisor puede ser **estación de impresión** para todas las tablets.
- La sesión se cierra sola tras unos minutos sin uso (se ajusta en Ajustes; la pantalla de barra no se cierra).

---

## 🚀 Puesta en marcha (unos 15 minutos, todo gratis)

### Paso 1: Crea la base de datos en Supabase

1. Entra a <https://supabase.com> y crea un **New project** para la cafetería (uno aparte del de Matemáticas). Anota la contraseña.
2. En el proyecto, abre **SQL Editor → New query**.
3. Abre el archivo [`supabase/schema.sql`](supabase/schema.sql). **Cambia `tu-correo@ejemplo.com` por tu correo** (con ese correo serás supervisor). Pega todo el archivo y pulsa **Run**. Ya trae el menú de ejemplo.
4. Ve a **Authentication → Sign In / Providers → Email** y **desactiva "Confirm email"**, para que los empleados entren sin tener que confirmar su correo.
5. Ve a **Authentication → URL Configuration** y en **Site URL** pon `https://cesarcaste27.github.io/terracoffee/` (para que el correo de “Olvidé mi contraseña” regrese a la página).
6. Ve a **Project Settings → API** y copia la **Project URL** y la **anon public key** (es pública y puede ir en la página; la seguridad la dan las reglas del paso 3).

### Paso 2: Conecta la página

Edita [`js/config.js`](js/config.js) y pega los dos valores:

```js
supabaseUrl: 'https://abcd1234.supabase.co',
supabaseAnonKey: 'eyJhbGciOi...',
```

### Paso 3: Publica en GitHub Pages

En GitHub, abre el repositorio → **Settings → Pages** → **Source: Deploy from a branch**, rama `main`, carpeta `/ (root)`. Cada vez que se actualice `main`, la página se publica sola.

### Paso 4: Entra como supervisor

Abre la página, toca **Crear mi cuenta** y regístrate con **el mismo correo** que pusiste en `schema.sql`. Entras como supervisor con el número 1.

> Si te registraste antes de ejecutar el SQL, corre la última línea del `schema.sql` (`update public.perfiles set rol = 'supervisor' ...`).

## 👥 Cómo dar de alta a un empleado

1. Pídele que abra la página en su celular o en la tablet y toque **Crear mi cuenta** con su nombre, correo y una contraseña.
2. Entra como supervisor a la pestaña **Empleados**: su cuenta aparece como **Por dar de alta**.
3. Toca **Dar de alta**, ponle su **número de empleado** y su **puesto**. Listo: ya puede entrar.

Desde ahí también cambias el puesto o el número, o desactivas a quien ya no trabaje contigo (sus ventas y turnos se conservan). Siempre queda al menos un supervisor activo.

Los empleados **no se guardan en este repositorio**: viven en Supabase. Este repositorio es público, así que aquí solo va el código.

## 🖨️ Impresora de tickets

Se configura en cada equipo, en **Ajustes → Impresora de tickets**:

- **Tablet Android**: instala la app gratuita **RawBT** (Play Store), conecta ahí la impresora térmica y elige “RawBT”. Imprime directo, corta el papel y abre el cajón.
- **Computadora o iPad**: “Impresora del sistema” abre la ventana de impresión con el ticket al ancho del papel (58 u 80 mm). En Chrome de escritorio se puede imprimir sin ventana abriéndolo con `--kiosk-printing`.
- **Estación de impresión**: deja un equipo con la impresora y una cuenta de supervisor abierta, y activa la casilla. Imprime solo cada venta que se cobre en cualquier tablet; el botón “Imprimir en caja” del ticket le manda reimpresiones.

---

## 🧪 Modo demo

Si `supabaseUrl` está vacío, la plataforma funciona en **modo demo**: los datos se guardan solo en el navegador. Cuentas de prueba (contraseña `demo123`): `supervisor@demo.mx`, `cajero@demo.mx`, `barista@demo.mx`.

Para probarla en tu computadora:

```bash
python3 -m http.server 8000
```

Luego abre <http://localhost:8000>.

## 🎨 Imagen

Colores de Terra Café: verde salvia `#8E9A7E`, olivo `#5B6340`, madera `#A47A52`, arena `#D9CFC3`, negro `#232220` y fondo `#ECE8E2`. Títulos en Marcellus y texto en Jost. La carpeta `ilustraciones/` tiene los dibujos de los productos de ejemplo; se reemplazan con fotos reales en **Menú → + Foto**.

## 🗂️ Estructura

```
index.html            Página principal
css/styles.css        Diseño
js/config.js          ⚙️ Configuración (Supabase y cuentas demo)
js/db.js              Conexión a Supabase / modo demo
js/app.js             La app: vender, barra, ventas, turnos, menú, empleados, ajustes, impresión
supabase/schema.sql   Base de datos, reglas de seguridad y menú de ejemplo
supabase/actualizacion-*.sql  Cambios para bases creadas antes (se corren una vez)
ilustraciones/        Dibujos de los productos de ejemplo
```
