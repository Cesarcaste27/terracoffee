# Terra Coffee · Punto de venta

Punto de venta para cafetería hecho como una sola página web (`index.html`).
Se usa en tablets y se publica como artefacto de Claude, que le da base de datos
en la nube, fotos y la app de escritorio para imprimir.

## Imagen

Colores de Terra Café: verde salvia `#8E9A7E`, olivo `#5B6340`, madera `#A47A52`, arena `#D9CFC3`, negro `#232220` y fondo `#ECE8E2`. Títulos en Marcellus y texto en Jost. La carpeta `ilustraciones/` tiene los dibujos de los productos de ejemplo; se reemplazan desde la app con fotos reales (pestaña Menú → + Foto).

## Qué hace

- **Vender**: productos con foto, categorías, tamaños, extras y notas para barra; descuentos; cobro en efectivo (con cambio), tarjeta o transferencia.
- **Barra**: las órdenes cobradas llegan solas, con tiempos de espera; se marcan como hechas, listas y entregadas.
- **Empleados**: cada persona entra con su **número de empleado y PIN** en un teclado en pantalla. Hay tres puestos:
  - **Cajero**: vende y ve la barra.
  - **Barista**: solo la barra.
  - **Supervisor**: todo, incluidos ventas, turnos, cortes, movimientos, menú, empleados y ajustes.
- **Turnos y cortes**: cada cajero abre su turno con un fondo inicial. Los retiros e ingresos de efectivo necesitan el número y PIN de un supervisor. Al cerrar, el cajero cuenta el efectivo sin ver lo esperado (corte ciego). El supervisor ve lo esperado, la diferencia y los movimientos; puede hacer arqueos durante el turno, cerrar el turno por el cajero, aprobar el corte e imprimirlo.
- **Ventas del día**: totales, formas de pago, productos más vendidos y tickets, con filtro por empleado; corte del día.
- **Impresora térmica**: desde una computadora con la app de escritorio, que funciona como estación de impresión para las tablets (red o USB, con corte de papel y apertura de cajón).
- La pantalla se bloquea sola tras unos minutos sin uso (se ajusta en Ajustes; la pantalla de barra no se bloquea).

## Cómo dar de alta empleados

1. La primera vez que se abre la app pide crear al **primer supervisor** (número, nombre y PIN).
2. Entra como supervisor y ve a la pestaña **Empleados**.
3. Llena número, nombre, puesto y PIN, y toca **Dar de alta**.
4. Desde ahí también se cambia el puesto, se cambia el PIN o se desactiva a alguien. Siempre debe quedar al menos un supervisor activo.

Los empleados **no se guardan en este repositorio**: viven en la base de datos de la app. Este repositorio es público, así que aquí solo va el código. Los PIN se guardan cifrados (PBKDF2), nunca en texto.

## Seguridad: lo que hay que saber

El bloqueo por puesto funciona dentro de la app. Si todas las tablets usan la misma cuenta de Claude (la del dueño), alguien con conocimientos técnicos y acceso a esa cuenta podría leer la base de datos por otro lado. Para un bloqueo más fuerte, cada empleado puede usar su propia cuenta de la organización con permisos limitados.

## Cómo se actualiza

El código vive en `index.html`. Para publicar una versión nueva, se publica ese archivo en el artefacto de Claude del punto de venta. Los datos (menú, ventas, empleados, turnos) no se pierden al actualizar.

Para probarlo sin nube basta con abrir `index.html` en un navegador: guarda todo solo en ese navegador.
