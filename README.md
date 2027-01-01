# Ampliadora

Revelador de fotos RAW y editor de imagen para el móvil. Funciona en el navegador, se instala como una app y procesa las fotos dentro del teléfono: **no se suben a ningún sitio**.

## Qué hace

- **Abre RAW** de Canon (CR2, CR3), Nikon (NEF), Sony (ARW), Fujifilm (RAF), Olympus / OM System (ORF), Panasonic (RW2), Pentax (PEF), Leica, DJI y DNG de móvil. También JPG, PNG y WebP.
- **Luz y color:** exposición, contraste, luces, sombras, blancos, negros, textura, claridad, neblina, temperatura en kelvin, cuentagotas, viveza y saturación.
- **Curvas** por canal, **mezcla** de ocho colores y **virado** por sombras, medios y luces.
- **Zonas:** degradado, círculo, pincel que se ciñe a los bordes, selección por color y por luminosidad.
- **Retoque:** corregir y clonar.
- **Detalle:** enfoque, ruido y ruido de color, con vista al 100 %.
- **Encuadre:** recorte con proporciones, enderezado y perspectiva. **Lente:** distorsión, esquinas y halos.
- **Estilos** propios y de serie, copiar y pegar ajustes, y guardado de varias fotos a la vez.
- **Guarda** en JPG con los datos de la cámara, PNG o TIFF de 16 bits.
- **No destructivo:** el original nunca se toca y los ajustes se recuerdan.

## Publicarla con GitHub Pages

1. Crea un repositorio público, por ejemplo `ampliadora`.
2. *Add file → Upload files*, sube **todos** los archivos de esta carpeta (van sueltos, sin subcarpetas) y pulsa *Commit changes*.
3. *Settings → Pages → Deploy from a branch → main → / (root) → Save*.
4. En uno o dos minutos estará en `https://TU-USUARIO.github.io/ampliadora/`.

## Instalarla en Android

1. Abre esa dirección con Chrome.
2. Menú de tres puntos → *Añadir a pantalla de inicio* → *Instalar*.

Desde entonces se abre con su icono, funciona sin conexión y aparece en el menú *Compartir* de Android para recibir fotos.

## Al cambiar algo

Sube el número de versión en la segunda línea de código de `sw.js` (`ampliadora-1` → `ampliadora-2`). Así los móviles que ya la tienen descargan la versión nueva.

## Límites conocidos

- Los RAW muy grandes (más de 45 Mpx) necesitan mucha memoria. Si el móvil no llega, la app avisa y guarda la foto a la mitad de tamaño.
- No admite los NEF con compresión de *alta eficiencia* de las Nikon recientes: abre el JPG que llevan dentro.
- Las correcciones de lente son manuales: no incluye un catálogo de objetivos.
- Guarda en espacio de color sRGB.

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html`, `ui.js` | Pantalla y mandos |
| `engine.js`, `shaders.js` | Motor de revelado en la gráfica (WebGL 2) |
| `color.js`, `proc.js`, `proc.worker.js` | Color, mapas de luz, ruido y retoque |
| `load.js`, `save.js` | Abrir y guardar |
| `libraw.*` | Lectura de RAW |
| `sw.js`, `manifest.webmanifest` | Instalación y uso sin conexión |

## Licencias de terceros

- **LibRaw 0.22.1**, © LibRaw LLC. LGPL 2.1 o CDDL 1.0 (`LICENCIA-LibRaw.txt`). Código: https://github.com/LibRaw/LibRaw
- **libraw-wasm** (compilación sin hilos), ISC (`LICENCIA-libraw-wasm.txt`). Código: https://github.com/garbarok/libraw-wasm-nothread
- **Barlow Semi Condensed**, SIL Open Font License (`LICENCIA-Barlow.txt`).
- **Foto de ejemplo** `aurora-nasa.nef`: NASA, ISS030-E-122639, aurora desde la Estación Espacial Internacional.
