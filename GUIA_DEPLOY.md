# Guía: publicar el juego y activar el modo online

Necesitas unos **20 minutos**. Al final tendrás un link del tipo `https://TU-USUARIO.github.io/karting-ciudad-empresarial/` para mandarle a tus compañeros. Ellos solo lo abren en el navegador, sin instalar nada.

| Pieza | Para qué | Costo |
|---|---|---|
| **GitHub Pages** | Hospeda el juego (los archivos) y te da el link | Gratis (repositorio público) |
| **Supabase** | Guarda los récords de la oficina y conecta a los jugadores en el multijugador | Gratis (plan Free) |

> Sin Supabase el juego igual funciona: un jugador completo, con los récords guardados solo en cada navegador. Supabase es lo que permite el **multijugador** y los **récords compartidos**.

---

## Paso 1 — Probarlo en tu PC (2 min)

1. Haz doble clic en **`jugar_local.bat`**. Se abre el navegador solo en http://localhost:8765 (si ese puerto está ocupado usa el siguiente). Deja abierta la ventana negra mientras juegas.
2. Escribe tu nombre → **UN JUGADOR** → **¡A CORRER!**
3. Para cerrarlo, cierra la ventana negra del servidor.

Si no tienes Python, salta al paso 3 y pruébalo directo desde GitHub.

---

## Paso 2 — Supabase: récords y multijugador (5–10 min)

1. Entra a <https://supabase.com> → **Sign in**. Puedes entrar con tu cuenta de GitHub.
2. **New project**:
   - *Name*: `karting-oficina`
   - *Database password*: aprieta **Generate**. No la vas a necesitar para el juego, pero guárdala.
   - *Region*: **South America (São Paulo)**, la más cercana a Chile.
   - **Create new project** y espera ~2 minutos.
3. En el menú izquierdo abre **SQL Editor** → **New query**.
4. Abre el archivo `supabase/esquema.sql` de esta carpeta, copia todo y pégalo. Aprieta **Run**. Debe decir *Success. No rows returned*.
5. Busca las llaves en **Project Settings** (engranaje) → **API** o **API Keys** (según la versión del panel). Copia:
   - **Project URL**, algo como `https://abcdefghijk.supabase.co`
   - la **anon public** key (empieza con `eyJ...`) o la **publishable** key (empieza con `sb_publishable_...`). Cualquiera de las dos sirve.
   - ⚠️ **Nunca** uses la `service_role` / `secret` key: esa da acceso total.
6. Abre `js/config.js` con el Bloc de notas y pega las dos llaves entre las comillas:

   ```js
   SUPABASE_URL: 'https://abcdefghijk.supabase.co',
   SUPABASE_ANON_KEY: 'eyJhbGciOi....',
   ```

7. Guarda y vuelve a abrir el juego (paso 1). Abajo del menú debe decir **"Récords y multijugador online activos"**.

> **¿Es seguro poner la key en el código?** Sí: la anon/publishable key es pública por diseño. Lo que protege la base son las reglas del `esquema.sql`: con el link cualquiera puede **leer** los récords y **agregar** carreras, pero nadie puede **editar ni borrar**. Para borrar una carrera de prueba usa **Table Editor → carreras** en Supabase.

**Límites del plan gratis** (más que suficiente para una oficina):

- **Mensajes en tiempo real:** 2 millones al mes. Una carrera de 10 vueltas con 4 jugadores usa unos 55.000, o sea **~35 carreras de 4 al mes**. Con 2 jugadores son ~80 al mes.
- **Mensajes por segundo:** máximo 100. Con 5 o más jugadores el juego baja solo la frecuencia de envío, así que los rivales se verán algo menos fluidos.
- **Pausa por inactividad:** si nadie juega en 7 días, Supabase pausa el proyecto. Se reactiva con un clic en el panel (**Restore project**).
- **Si se acaba la cuota:** el plan Pro cuesta US$25 al mes y sube todos los límites.

---

## Paso 3 — GitHub Pages: el link para compartir (10 min)

No necesitas instalar Git; todo se hace desde la página web.

1. Entra a <https://github.com> → **Sign in** (o *Sign up* si no tienes cuenta).
2. Arriba a la derecha: **+** → **New repository**.
   - *Repository name*: `karting-ciudad-empresarial`
   - **Public**. GitHub Pages es gratis solo con repositorios públicos.
   - Deja todo lo demás como está → **Create repository**.
3. En la página del repositorio vacío, haz clic en el link **"uploading an existing file"**.
4. Abre la carpeta `03 Juego Carreras` en el Explorador de Windows, selecciona **todo su contenido** (Ctrl+A) y **arrástralo** a la página de GitHub. Esto incluye `index.html`, `css`, `js`, `assets`, `pista`, `referencias`, `supabase`, `README.md` y el resto.
   - Arrastra el *contenido*, no la carpeta misma: `index.html` tiene que quedar en la raíz del repositorio.
5. Abajo, en *Commit changes*, escribe "Primera versión" → **Commit changes**. Espera a que suban los archivos.
6. Ve a **Settings** (pestaña del repositorio) → **Pages** (menú izquierdo).
   - *Source*: **Deploy from a branch**
   - *Branch*: **main** y carpeta **/ (root)** → **Save**.
7. Espera 1–2 minutos y recarga esa página. Aparecerá **"Your site is live at https://TU-USUARIO.github.io/karting-ciudad-empresarial/"**.
8. **Ese es el link para tus compañeros.** 🏁

### Actualizar el juego después

Si cambias un archivo (por ejemplo `js/config.js` o un ajuste de física):

1. Entra al repositorio → **Add file** → **Upload files**.
2. Arrastra el archivo **a la misma carpeta**. Para `js/config.js`, entra primero a la carpeta `js` en GitHub y súbelo ahí.
3. **Commit changes**. En ~1 minuto el link ya tiene la versión nueva. Si no se ve, prueba con Ctrl+F5.

Si prefieres no usar la web, **GitHub Desktop** (<https://desktop.github.com>) hace lo mismo con botones: *Add local repository* → *Commit* → *Push*.

---

## Cómo jugar multijugador

1. Cada uno abre el link y escribe su nombre.
2. Uno aprieta **MULTIJUGADOR → CREAR SALA** y comparte el **código de 4 letras**.
3. Los demás: **MULTIJUGADOR** → escriben el código → **UNIRSE**.
4. Cuando estén todos, quien creó la sala (el anfitrión) aprieta **INICIAR CARRERA**.
5. Al terminar la carrera, la vuelta más rápida de cada uno queda en **RÉCORDS**. Antes de iniciar, el anfitrión elige las vueltas, cuántos bots (hasta completar 14 karts) y su dificultad.

**Probar el multijugador sin Supabase:** abre dos pestañas con `http://localhost:8765/?red=local`. Las pestañas del mismo navegador se conectan entre sí.

---

## Alternativa aún más simple (sin GitHub)

**Netlify Drop**: entra a <https://app.netlify.com/drop> y arrastra la carpeta completa del juego. Te da un link al instante. Para actualizar, vuelves a arrastrar la carpeta. Tiene un inconveniente: si no creas cuenta, el link expira en 1 hora; con cuenta gratis queda permanente.

## Si algo falla

| Síntoma | Solución |
|---|---|
| Se queda en "Cargando pista…" | Abriste `index.html` con doble clic. Usa `jugar_local.bat` o el link de GitHub. |
| "No se pudo conectar" en multijugador | Revisa la URL y la key en `js/config.js` (sin espacios, entre comillas). Mira si el proyecto quedó pausado en Supabase. |
| Los récords dicen "de este navegador" | Supabase no está configurado o falló la conexión: revisa el paso 2. |
| El juego va lento | La calidad gráfica es automática: parte en el máximo y, si el PC no alcanza, baja sola la resolución y las sombras. Si aun así va lento, cierra otras pestañas o programas pesados. |
| La red de la oficina bloquea | Supabase usa WebSockets (wss://…supabase.co); pídele a TI que lo permita. |
