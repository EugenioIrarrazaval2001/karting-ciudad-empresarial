# Karting Ciudad Empresarial

Juego de karting en 3D sobre el **circuito de adultos de Speed Park (Huechuraba)**. El circuito se trazó sobre Google Earth: tiene 470 m por la línea central y 12 curvas, de las cuales 8 son horquillas. Se juega en el navegador, sin instalar nada. La idea es aprenderse la pista antes de ir a correr de verdad.

- **Un jugador:** contra el reloj o contra 1 a 13 bots. Eliges cuántas vueltas (de 1 a 50, por defecto 10).
- **Multijugador:** salas con código de 4 letras para correr contra los compañeros de la oficina. Hasta 8 personas por sala. El anfitrión puede sumar bots y elegir su dificultad.
- **Máximo 14 karts en pista,** partiendo de las 14 marcas blancas reales de la grilla.
- **Récords:** una tabla con la vuelta más rápida de cada persona y la fecha en que la hizo.
- Velocímetro, minimapa simple (tu posición en verde, los rivales en rojo y flechas con el sentido de la pista), sonido de motor y música sintetizados.

## Controles

| Tecla | Acción |
|---|---|
| ← → | Doblar |
| **A** (o ↑) | Acelerar |
| **Z** (o ↓) | Frenar, progresivo: un toque corto frena suave y mantener la tecla llega a fondo. Si mantienes Z con el kart detenido, retrocede. |
| C | Cámara del piloto / cámara detrás del kart |
| R | Reubicar el kart en la pista. Te deja detenido 2 s de penalización, con el reloj corriendo; se cambia en `js/config.js`. |
| M | Música on/off |
| Esc | Pausa |

Elegí A y Z para la mano izquierda porque quedan una sobre otra: pasas de acelerar a frenar sin mover la mano, mientras la derecha dobla con las flechas.

## Jugar en tu PC

Haz doble clic en `jugar_local.bat`; necesita Python. Otra forma es abrir una terminal en esta carpeta y correr:

```powershell
python servidor_local.py
```

y se abre solo http://localhost:8765. Abrir `index.html` con doble clic no funciona, porque el navegador bloquea la carga de la pista desde archivos locales.

Para publicarlo en internet y activar el multijugador, sigue **[GUIA_DEPLOY.md](GUIA_DEPLOY.md)**.

## Física (lo más realista posible con 4 teclas)

Kart de arriendo con motor Honda GX270, con todos los valores en `js/fisica.js` (v1.1):

- **Masa:** 165 kg, sumando kart y piloto. Batalla 1,05 m, trocha trasera 1,2 m, centro de gravedad a 0,24 m.
- **Motor:** curva de torque del GX270 según la ficha de Honda (19,1 N·m a 2.500 rpm, 8,4 hp a 3.600 rpm) y relación 3,17:1 para que el gobernador (3.600 rpm) coincida con **60 km/h**. Tiene embrague centrífugo (agarra a 2.000 rpm y acopla a 2.600) y **freno motor** al soltar. Empuja ~385 N en la rueda (0,22 g): **0–50 km/h en ~7,5 s**.
- **Neumáticos:** Pacejka simplificado con μ = 1,1, la misma superficie en toda la pista. Son sensibles a la carga: con el doble de peso no agarran el doble. El delantero es más blando, así que el kart **subvira**.
- **Eje trasero rígido:** sin diferencial, en curva la rueda exterior frena y la interior empuja. Eso arrastra y se opone al giro, sobre todo en horquillas cerradas. La rueda interior se descarga y, en curvas fuertes, se ve levantarse.
- **Círculo de fricción y transferencia de carga:** frenar o acelerar resta agarre lateral, y frenar carga el eje delantero.
- **Frenos:** 60 % atrás y 40 % adelante. El freno es **progresivo** con la tecla Z. Bloquear frena menos, porque la rueda deslizando agarra al 85 %, y en curva se va la cola.
  - En recta: hasta 0,73 g justo antes de bloquear; ~11 m para detenerse desde 45 km/h.
  - En plena curva al límite: frenar hasta un 60 % lo aguanta; a fondo, trompo.
- **Volante:** tarda ~0,25 s de centro a tope, como unas manos.
- **Ayuda de dirección** (siempre activa, porque se juega con teclado): mantener la flecha gira justo lo que el agarre permite a esa velocidad, no agrega giro de golpe al frenar y abre el volante si se va la cola. No acelera ni frena por ti.
- **Resistencias:** aerodinámica con CdA = 0,75 m² y rodadura con Crr = 0,018.
- **Choques:** por impulso contra los muros de neumáticos. Rebotan poco (restitución 0,18) y frenan por roce.

Con estos valores, un piloto automático que sigue la línea central da **vueltas de ~63 s** (antes 59 s). La punta en la pista ronda los 38 km/h. Los bots en dificultad normal hacen 60–63 s.

## Arquitectura

```
index.html              pantallas y HUD (HTML/CSS); carga Three.js desde CDN
css/estilo.css
js/config.js            ← AQUÍ van la URL y la key de Supabase
js/main.js              flujo del juego: menú → semáforo → carrera → resultados
js/pista.js             línea central, campo de distancias (choques) y progreso
js/fisica.js            física del kart
js/escena.js            mundo 3D, solo la pista: suelo satelital recortado, neumáticos, meta
js/kart_modelo.js       modelo 3D del kart y del piloto
js/bots.js              rivales de la CPU
js/carrera.js           cronometraje (vueltas, tiempos interpolados al ms)
js/fantasma.js          fantasma de la mejor vuelta (desactivado por ahora, no se usa)
js/hud.js               minimapa, velocímetro, tiempos
js/audio.js             motor, chirrido, choques y música (Web Audio, sin archivos)
js/red.js               multijugador (Supabase Realtime: presence + broadcast)
js/red_local.js         multijugador de prueba entre pestañas (?red=local)
js/records.js           récords (tabla Supabase + copia local)
js/supa.js              cliente Supabase
assets/                 pista_juego.json, sdf.png (distancias), suelo.jpg (foto)
pista/                  scripts Python que generan assets/ a partir del trazado
supabase/esquema.sql    tabla de récords + reglas de seguridad
```

- **Sin servidor propio.** GitHub Pages sirve los archivos y Supabase guarda los récords y retransmite las posiciones del multijugador.
- **Cada jugador simula su propio kart** a 240 Hz y envía su posición varias veces por segundo. Los karts de los demás se dibujan con predicción: avanzan en arco según su velocidad y su giro, y se corrigen suavemente en ~0,15 s.
- **Fluidez:**
  - **Movimiento parejo:** la pantalla muestra una posición interpolada entre los dos últimos pasos de física, así el movimiento se ve igual en monitores de 60, 75 o 144 Hz.
  - **Cámara sin temblor:** la cámara del piloto se suaviza con un filtro.
  - **Sombras quietas:** el mapa de sombras se ajusta a su grilla de píxeles, así los bordes no tiemblan al avanzar.
  - **Sin pausitas:** el bucle principal casi no crea objetos nuevos.
  - **Solo la pista:** no hay nada fuera del circuito, ni árboles, ni cerros, ni edificios. La foto del suelo está recortada a la pista (113 KB). Con 4 karts son ~42 dibujos por cuadro, antes ~420.
  - **Menos objetos que dibujar:** las piezas fijas de cada kart se juntan en pocas mallas.
  - **Calidad automática:** si el PC no alcanza ~48 cuadros por segundo, baja sola la resolución y las sombras.
- **Para cambiar el trazado:** edita `pista/trazado_px.py` y luego corre, desde la carpeta `pista`:

```powershell
python -I analizar_pista.py
```

```powershell
python -I exportar_juego.py
```

## Supuestos a revisar

- **Sentido de marcha:** la recta de meta va hacia el poniente (confirmado el 11/12/2026).
- **Kart:** no hay ficha técnica publicada de los karts de Speed Park. Los valores son típicos de un kart de arriendo 270cc y se ajustan en `js/fisica.js`.
- **Foto:** la imagen satelital es del 03/09/2022, así que el trazado actual podría haber cambiado.
- **Uso no comercial:** la textura del suelo viene de Google Earth (© Google) y el proyecto no tiene relación oficial con Speed Park.
