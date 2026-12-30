# Panel de Mercado Libre

Una sola página con una contraseña y una conexión con Mercado Libre. El menú de arriba tiene dos grupos: **Panel principal** (al pasar el cursor, **Márgenes**) y **CASIO** (al pasar el cursor, **Ingreso Casio**). En pantallas táctiles el desplegable se abre con la flechita.

**Panel CASIO** (`/panel-casio.html`): en lugar de Pausadas con stock muestra **Sin publicar** (SKU del Excel de Ingreso Casio sin publicación activa ni pausada). Dos publicaciones del mismo SKU con la misma opción de pago, no sincronizadas, van en una línea (también en Ingreso Casio, donde al enviar stock se elige a cuál). En el resto, el mismo formato que el principal, pero solo con las publicaciones de los SKU del Excel de Ingreso Casio, y con el stock y el costo de ese Excel. Usa los mismos datos de Mercado Libre que el principal ("Actualizar todo" sirve para los dos) y tiene sus propios productos ignorados.



| Solapa | Dirección | Qué muestra | Archivo que usa |
|---|---|---|---|
| **Panel principal** | `/` | Todos los productos sin Casio: pausadas con stock (con stock editable), más vendidos, gráficos de ventas y ticket por día, los que más bajaron y margen bajo | Excel del sistema, guardado en el servidor |
| **Márgenes** | `/margenes.html` | Precio, comisiones, envío y margen por publicación | CSV del sistema, guardado en cada navegador |
| **Ingreso Casio** | `/casio.html` | Stock y precios de los relojes que entraron | Excel del sistema, guardado en el servidor |

- **Datos separados:** Ingreso Casio y la conexión usan el prefijo `casio:` en la base. Las otras dos solapas usan las claves del antiguo proyecto Panel-Margenes, así que si la base es la misma conservan sus datos.
- **Tipo de cambio:** Panel principal y Márgenes comparten uno, guardado en cada navegador. Ingreso Casio tiene el suyo, guardado en el servidor.
- **Permisos en Mercado Libre:** los de Ingreso Casio (más abajo) y lectura de ventas.
- **Funciones en Vercel:** el plan gratuito admite 12 y se usan 11.

## Panel principal

- **Actualización:** con la página abierta, cada 3 minutos revisa ventas de hoy, pausas y reactivaciones. Precios, comisiones y publicaciones nuevas se leen con "Actualizar todo", que también corre solo si pasaron más de 12 horas.
- **Casio:** se excluye por la Marca de la publicación (Casio, G-Shock, Baby-G, Edifice, Pro Trek) y por los SKU de esas publicaciones.
- **Ignorados:** vuelven a alertar cuando un Excel nuevo trae más stock que el anterior.
- **Margen:** (precio − IVA − ingresos brutos − comisiones sin IVA − envío) ÷ costo en pesos − 1.
- **Ticket promedio:** facturación ÷ cantidad de ventas (órdenes), sin Casio.
- **Desvío:** ventas de los últimos 7 días completos ÷ esperadas − 1. Esperadas = semana anterior × (1 + variación del total sin Casio).

Código: `public/index.html`, `panel.js`, `calc.js`, `lector.js`, `lib/panel.js` y `api/panel.js`. Márgenes: `public/margenes.html`, `lib/margenes.js` y `api/margenes.js`.

---

# Solapa Ingreso Casio: stock y precios en Mercado Libre

Panel web para cargar en Mercado Libre el stock y el precio de los relojes que entraron.

1. Subís el Excel tal como lo baja el sistema. El panel toma solo estas columnas: **CODIGO** (SKU), **STOCK** (stock total), **DFEC** (fecha del último ingreso), **DING** (lo que entró) y **COSTO2** (costo en USD). Si algún día cambian los títulos, el panel pregunta qué columna es cada dato.
2. Elegís la fecha de un ingreso y aparecen los modelos de ese ingreso.
3. **Actualizar desde Mercado Libre** trae, para esos modelos, el stock de cada publicación, el precio final (con la promoción vigente), la comisión por venta, la comisión por cuotas y el envío.
4. Desde la tabla se carga el **stock nuevo** de cada publicación y se **aplica un precio** entrando a una promoción permitida.

El archivo del sistema y el tipo de cambio quedan guardados en el servidor, así que todos los que entran con la contraseña ven lo mismo. Los precios de simulación y los stocks escritos sin enviar quedan solo en el navegador de cada uno.

Las instrucciones de instalación que siguen valen para las tres solapas.

## Publicarlo en Vercel (paso a paso)

### 1. Crear el proyecto en Vercel
1. En vercel.com: *Add New → Project*.
2. Elegí el repositorio `panel-ingresos-casio` y tocá **Deploy** sin cambiar nada (Framework: *Other*).
3. Copiá la dirección que te asigna, por ejemplo `https://panel-ingresos-casio.vercel.app`.

### 2. Conectar la base de datos
Usá la **misma base Upstash Redis del Panel de márgenes**. El plan gratuito de Upstash da una sola base por cuenta, y este panel guarda todo con el prefijo `casio:`, así que no pisa los datos del otro.
1. En el proyecto: pestaña **Storage**.
2. Elegí la base que ya existe y tocá **Connect** (o *Connect Project*) para sumarle este proyecto. Si ves la opción de prefijo para las variables, dejala vacía.
3. No hace falta poner tarjeta. Si en algún paso Vercel o Upstash la piden, frená: probablemente está intentando crear una base nueva.

### 3. Crear la aplicación en Mercado Libre
Conviene una aplicación **nueva**, distinta de la del Panel de márgenes. Si las dos comparten aplicación, conectar una puede desconectar la otra.

1. Entrá al DevCenter de Mercado Libre con la cuenta **titular** y elegí *Crear nueva aplicación*.
2. **URI de redirect:** `https://TU-DIRECCION.vercel.app/api/ml-callback`.
3. **PKCE:** activado.
4. **Permisos:** lectura **y escritura** en *Publicación y sincronización*. La escritura hace falta para cambiar stock y promociones. Si ofrece *Promociones* o *Marketing*, marcá lectura y escritura. Si ofrece el acceso *offline*, activalo.
5. Guardá y copiá el **App ID** y la **clave secreta**.

### 4. Cargar las variables en Vercel
En *Settings → Environment Variables*:

| Nombre | Valor |
|---|---|
| `ML_CLIENT_ID` | El App ID de la aplicación nueva |
| `ML_CLIENT_SECRET` | La clave secreta de la aplicación nueva |
| `ML_REDIRECT_URI` | `https://TU-DIRECCION.vercel.app/api/ml-callback` |
| `PANEL_PASSWORD` | La contraseña para entrar (6 caracteres o más). Es la que le pasás a tu jefe junto con el link. |
| `SESSION_SECRET` | Un texto largo y aleatorio, de 32 caracteres o más |

Opcionales: `ML_SITE` (por defecto `MLA`) y `ML_USE_PKCE` (poné `false` solo si desactivaste PKCE en la aplicación).

### 5. Volver a publicar
En *Deployments*, abrí el último y elegí **Redeploy**, para que tome las variables.

### 6. Primer uso
1. Entrá con la contraseña y tocá **Conectar con Mercado Libre**. Lo hace una vez el titular de la cuenta.
2. **Cargar archivo del sistema**. La primera vez elegís qué columna es cada dato. Después se acuerda solo, mientras las columnas no cambien.
3. Elegí la fecha y tocá **Actualizar N modelos desde Mercado Libre**.
4. Antes de confiar en todo, compará 2 o 3 modelos contra Mercado Libre: stock, precio final, comisiones y envío.

## Ver en ML (Planeta Zenok)

Debajo del precio de venta final, cada modelo tiene un link **Ver en ML**. Abre en Mercado Libre la búsqueda de ese SKU dentro de la tienda oficial de Planeta Zenok, para ver a cuánto lo vende. El panel no lee ese precio solo: Mercado Libre no deja que la aplicación consulte publicaciones ni catálogos de otros vendedores (responde 403). Para cambiar de tienda, editá `COMPETENCIA` en `public/casio.html` con el nombre que aparece en la dirección `mercadolibre.com.ar/tienda/...`.

## Subir o bajar el precio

En "Aplicar" aparecen las opciones posibles:
- **Campaña de Mercado Libre o del vendedor:** para bajar el precio se cambia directo. Para subirlo, la publicación sale de la campaña y vuelve a entrar con el precio nuevo, porque Mercado Libre solo deja bajarlo. Tiene que quedar dentro del rango que permite la campaña.
- **Descuento propio:** se reemplaza por uno nuevo con el precio pedido.
- **Sin promoción:** saca la publicación de sus promociones y la deja a ese precio, sin descuento. Sirve cuando el precio nuevo no entra en ninguna campaña. No se puede si está en una promoción que maneja Mercado Libre (por ejemplo, con aporte de ML), ni en publicaciones con variaciones.

**Si hay otras promociones vigentes** a un precio igual o menor al elegido, el panel las deja $ 1.000 por encima (`EXTRA` en `lib/promo.js`), para que la elegida defina el precio final. Primero cambia la elegida y después las otras. Las que maneja Mercado Libre no se tocan: se avisa que el precio va a seguir como está. Si una no admite ese precio, se puede tildar para sacar la publicación. Vale para Márgenes e Ingreso Casio.

Si algo falla en el medio, el panel intenta dejar las promociones como estaban y avisa.

## Publicaciones sincronizadas (catálogo)

Si un modelo tiene varias publicaciones con exactamente los mismos datos (precio, promoción, cuotas, stock y estado), el panel muestra una sola fila. Casi siempre son la publicación tradicional y la de catálogo, sincronizadas. Debajo del SKU se ve "sincronizada con MLA…". El stock nuevo se envía a las dos: si Mercado Libre ya la había actualizado, la segunda no cambia nada. Si después de una actualización los datos difieren (por ejemplo, otro precio), vuelven a aparecer por separado.

## Cómo se usa el stock nuevo

- Escribí el número en la columna **Stock nuevo**. El botón de arriba completa todas las filas visibles con el stock total del sistema.
- **Enviar** manda una fila. **Enviar N cambios de stock** manda todas. Siempre se muestra un resumen para confirmar antes.
- Antes de cada cambio, el panel verifica que el stock en Mercado Libre siga siendo el que se veía. Si hubo una venta en el medio, ese cambio no se hace y se avisa.
- Con stock 0, Mercado Libre pausa la publicación. Una publicación pausada puede no reactivarse sola al recibir stock.

## Si algo falla

| Mensaje o síntoma | Qué hacer |
|---|---|
| "Falta conectar la base de datos Redis" | Repetí el paso 2 y volvé a publicar. Si las variables de la base quedaron con un prefijo raro (por ejemplo `STORAGE_KV_REST_API_URL`), avisá: el panel busca `KV_REST_API_URL` o `UPSTASH_REDIS_REST_URL`. |
| "Faltan ML_CLIENT_ID…" o "Falta configurar PANEL_PASSWORD" | Revisá las variables del paso 4 y volvé a publicar. |
| Mercado Libre dice que la `redirect_uri` no coincide | La URI de la aplicación y `ML_REDIRECT_URI` tienen que ser idénticas, letra por letra. |
| "Mercado Libre no permitió modificar…" | Falta el permiso de escritura en la aplicación. Agregalo y tocá **Reconectar cuenta**. |
| Un modelo aparece "Sin publicar" pero está publicado | La publicación no tiene ese SKU cargado (campo SKU o código del vendedor), o está escrito distinto. |
| Fechas que quedan como "Sin fecha" | El panel lee fechas de Excel y textos como 15/12/2026, 15-12-26 o 2026-12-15 (día primero). |

## Probar en tu computadora (opcional)

```
npm install
npm test        # prueba completa contra un Mercado Libre simulado
npm run dev     # panel local en http://localhost:3000 (sin base de datos real)
```

## Estructura

- `public/casio.html`: esta solapa. `public/vendor/xlsx.full.min.js`: lector de Excel (SheetJS 0.18.5). Solo se carga cuando abrís un archivo Excel.
- `api/`: funciones del servidor: `session`, `ml-login`, `ml-callback`, `data`, `sync`, `system` (archivo del sistema), `settings` (tipo de cambio e impuestos), `update-stock`, `apply-price`.
- `lib/`: acceso a Mercado Libre, actualización por etapas, stock, promociones, sesión y almacenamiento.
- `dev/`: Mercado Libre simulado y pruebas.

## Ingreso Casio: precio de lista y Excel

- **Cambiar lista** (debajo del precio de venta): cambia el precio de lista (el tachado) sin tocar el precio final. Antes de aplicar, el panel revisa las promociones:
  - con una promoción vigente, el precio final sigue igual y el descuento se recalcula;
  - sin promoción, si la lista sube se crea un descuento propio (14 días) para que el precio final no cambie;
  - si el cambio elimina una promoción, achica el descuento de una campaña, deja un descuento propio fuera del 5%–80% o cambia el precio final, **avisa y ofrece "No cambiarlo"**; solo se aplica con "Cambiarlo igual".
  - Si Mercado Libre no deja cambiar el precio con un descuento propio vigente, se saca, se cambia la lista y se vuelve a crear al mismo precio final. Con una campaña vigente que lo impida, no se cambia nada.
- **Precios de lista con Excel**: columnas SKU, "Precio lista 1 pago" y "Precio lista cuotas" (celda vacía = no se toca). Se puede bajar una plantilla con los precios actuales. Antes de aplicar muestra una vista previa por publicación (incluye las duplicadas y las de catálogo del SKU); las que afectan promociones quedan sin tildar. Al final muestra el resultado y lo deja bajar en Excel.
- **Descargar Excel**: baja la planilla tal como se ve (filtro y búsqueda aplicados), una línea por publicación.

## Formato del Excel del sistema (desde 29/12/2026)

Panel principal, Panel CASIO, Márgenes (CSV) e Ingreso Casio leen el Excel por posición de columna, sin preguntar: **A** SKU, **J** stock, **M** último ingreso (fecha), **N** cantidad que entró en ese ingreso, **R** costo en dólares sin IVA. El nombre se toma de una columna "Descripción/Nombre" si la hay. Si el archivo no tiene ese formato, se sigue usando la elección de columnas de antes.

## Campaña propia del mes ("12 ene") y campañas de Mercado Libre

La campaña propia es la SELLER_CAMPAIGN que se llama "12" + las tres letras del mes en que termina. Al aplicar un precio eligiendo una campaña de Mercado Libre (DEAL, p. ej. "Verano") en Márgenes, Ingreso Casio o el Panel, Mercado Libre saca la publicación de la campaña propia; el panel la vuelve a sumar para que quede **programada**:
- si no estaba en la campaña propia: se suma al precio elegido + $1.000;
- si estaba a un precio menor o igual al elegido: sale y vuelve a entrar al precio elegido + $1.000;
- si estaba a un precio mayor: queda con el precio que tenía.
Si ese precio no deja el 10% de descuento que pide la campaña, se avisa antes de aplicar.

## Pedidos Casio (`/pedidos.html`, menú CASIO → Pedidos)

- Se carga el Excel de stock del proveedor (código en A y stock en B, o columnas tituladas "Código" y "Stock").
- La planilla alinea por modelo: a la izquierda el código y stock del proveedor y la columna **Pedido**; a la derecha, del Excel del sistema que se carga en Ingreso Casio, mi stock, la venta de cada mes (columnas C a H), la **semestral** (suma), el último ingreso, cuánto entró y el costo USD. Los modelos que solo tiene uno de los dos quedan con el otro lado vacío.
- El pedido se guarda solo en el servidor mientras se escribe. "Descargar pedido en Excel" baja Código + Cantidad para mandar al proveedor.
