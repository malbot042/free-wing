# A-10 Thunderbolt II / AH-64 Apache

Simulador arcade para navegador de un **A-10 Thunderbolt II** y un **AH-64 Apache** (evolución de *Alas Libres*), con vista 3D en three.js. Vuelas en tres escenarios infinitos y cumples misiones de ataque a tierra con cañón GAU-8, misiles Maverick, bombas Mk-82 y cohetes Hydra, mientras las defensas antiaéreas te disparan. Elige el vehículo en la pantalla de selección de misión.

Es HTML y JavaScript puro, sin dependencias ni paso de compilación: Canvas 2D para el dibujo y Web Audio para el sonido, que se genera por código.

## Cómo jugar

**Juega en el navegador:** https://malbot042.github.io/free-wing/

O abre `index.html` en el navegador. También puedes servirlo en local:

```bash
python3 -m http.server 8000
# y abre http://localhost:8000
```

En la pantalla de título eliges el escenario con **1**, **2** o **3** (o con las flechas) y pulsas **Espacio**. Empiezas en el aire sobre la pista. El sonido arranca con la primera tecla que pulses, porque los navegadores no permiten reproducir audio antes.

| Tecla | Acción |
|---|---|
| Flecha abajo / arriba | Subir / bajar el morro (como un joystick; se puede invertir en Opciones) |
| Flecha izquierda / derecha | Girar: el avión se ladera y vira |
| A / D | Girar el avión sobre su eje (sin virar); al soltar vuelve a nivel si «Estabilizar al soltar» está activo |
| Q / E | Tonel de esquiva de 360° con deriva lateral, más suave y amplio |
| W / S | Más / menos motor (en tierra, S frena) |
| Espacio | Disparar el arma seleccionada (cañón: mantener) |
| M | Disparar el arma seleccionada (alternativa) |
| X | Rotar armamento: Cañón GAU-8, Maverick, bombas Mk-82, cohetes Hydra |
| Tab | Cambiar de blanco fijado |
| F | Soltar bengalas |
| H | HUD del casco: cicla apagado, verde, rojo, amarillo, blanco (velocidad, altitud, horizonte) |
| C / V | Cambiar vista: persecución, objetivo del radar y frontal (ambas teclas hacen lo mismo) |
| Z | Zoom del mapa: acerca, aleja, vuelve al estado inicial |
| I | Mostrar u ocultar instrumentos, radar y minimapa |
| N | Activar o silenciar el sonido |
| O | Opciones (en el título y en pausa) |
| P o Esc | Pausa (Q en pausa: volver al menú) |
| R | Salir con el siguiente avión tras estrellarte |

La página ocupa toda la ventana y la vista se adapta al tamaño.

### AH-64 Apache

En el menú de selección puedes elegir **AH-64 Apache**. Controles: `W/S` colectivo (subir/bajar), flechas cíclico (pitch/roll), `A/D` pedales de yaw, `Q/E` yaw rápido. El resto de armas, HUD y misiones se comparten con el A-10.

## Misiones, aviones y récords

- Cada misión tiene **10 objetivos** a entre 1,5 y 4,5 km de la pista, incluidas sus defensas antiaéreas, que siempre están a más de 3 km de ella.
- Al destruir el último, la misión da **1.000 puntos** más un extra por rapidez. A los pocos segundos empieza la siguiente, con objetivos en otros sitios y más defensas.
- Tienes **4 aviones** por partida (5 en fácil, 3 en difícil). Estrellarte o ser derribado gasta uno; sin aviones, se acaba la partida.
- Cada escenario y dificultad guarda su **récord** (puntos, misión más alta y misión más rápida) en el `localStorage` del navegador. Se ve en las tarjetas del título.

## Escenarios

1. **Valle verde:** campos, bosques, lagos y casas. Objetivos: convoyes, depósitos de combustible y una torre de radio.
2. **Desierto:** dunas suaves y algún oasis con palmeras. Objetivos: una refinería y torres de petróleo.
3. **Cañón:** una meseta surcada por cañones sinuosos con un río en el fondo. Chocar con una pared es estrellarse, pero también te cubren del fuego enemigo.

## Armas

- **Cañón:** 1.150 proyectiles. El círculo verde marca dónde estarán las balas a unos 700 m.
- **Misiles Maverick (6):** el blanco más centrado delante del avión (cono de 15°, menos de 2,5 km) se fija solo, con un rombo amarillo. Tab cambia a otro.
- **Bombas Mk-82 (6):** caída libre. El círculo **CCIP** marca dónde caería una bomba soltada en ese momento.
- **Cohetes Hydra (38):** sin guía, en ráfagas de 4. Apunta con la retícula naranja.

## Defensas enemigas

- **Antiaéreos (AAA):** ráfagas de flak que estallan cerca del avión. Alcance de unos 2 km.
- **Lanzadores SAM:** misiles que te persiguen desde 4,5 km; suena una alarma y aparece **¡MISIL!**. Suelta **bengalas (F)** y vira fuerte.
- **La pista es zona segura:** a menos de 2,5 km de ella no te disparan y los misiles pierden el blanco.
- **Daños:** la barra INTEG marca la integridad. Por debajo de la mitad el motor echa humo y pierde empuje.

## Pista, combustible y reparación

Aterriza en la pista y frena hasta pararte: se llenan el depósito, las armas y las bengalas, y se repara el avión. Con el avión alineado, por debajo de 340 km/h y a menos de 8 km aparece una guía de aproximación tipo ILS, y junto a cada cabecera hay luces PAPI.

## Opciones

Dificultad, volumen general, volumen del motor, sensibilidad del teclado, estabilizar al soltar, eje de cabeceo, distancia de visión, momento del día (día, atardecer, noche), clima (despejado, niebla, lluvia), pantalla completa, instrumentos y **efecto monitor CRT**. Se guardan en el `localStorage` del navegador.

## Código

Cada archivo de `js/` corresponde a un módulo del original en Python:

| Archivo | Contenido |
|---|---|
| `config.js` | Constantes: avión, cámara, armas, defensas, misiones y dificultad |
| `util.js` | Ruido determinista, números aleatorios con semilla, color y dibujo en canvas |
| `camera.js` | Cámara y proyección 3D |
| `atmosphere.js` | Momento del día y clima |
| `objects.js`, `scenarios.js`, `world.js` | Objetos, los tres escenarios y el mundo procedural por casillas |
| `render.js` | Cielo, terreno, objetos, pista y sombra, en orden de profundidad |
| `plane.js` | Modelo de vuelo y dibujo del A-10 |
| `weapons.js`, `enemies.js` | Armas, efectos y defensas antiaéreas |
| `hud.js`, `instruments.js`, `radar.js`, `menu.js` | Interfaz |
| `crt.js`, `sound.js`, `storage.js` | Efecto CRT, sonido sintetizado y guardado |
| `game.js` | Estados, bucle principal y entrada |

El efecto CRT es lo más costoso de dibujar: con aceleración por GPU el juego va a 60 fps, pero en un navegador sin ella conviene desactivarlo en Opciones.
