# 🎄 Amigo Secreto 2026

PWA con tómbola de fotos. Frontend estático en Vercel, backend en Google Apps Script + Google Sheets.

```
public/            <- lo que publica Vercel
  fotos/           <- fotos: fierro-1.jpg … fierro-7.png, grupo-1.jpg … (fondos)
  config.js        <- aquí se pega la URL del Apps Script
apps-script/Codigo.gs   <- se pega en el Sheet
scripts/                <- genera fotos.json y optimiza fotos
```

## 1. Fotos
- Súbelas a `public/fotos/` como `nombre-1.jpg`, `nombre-2.png`… (jpg, png o webp; mayúsculas/minúsculas da igual).
- Los nombres deben coincidir con la hoja Participantes (sin tildes): `fierro`, `nacho`, `benja`, `pelao`, `pollo`, `vitoko`, `skandar`.
- Fondos navideños: `grupo-1.jpg`, `grupo-2.jpg`…
- `fotos.json` se genera solo en cada deploy de Vercel.
- Para que carguen rápido en celular: `npm install --no-save sharp && node scripts/optimizar-fotos.js` (reduce a máx. 1000 px).

## 2. Google Sheet
1. Crea un Google Sheet nuevo → **Extensiones → Apps Script**.
2. Pega todo `apps-script/Codigo.gs`, guarda y recarga el Sheet.
3. Menú **🎅 Amigo Secreto → 1) Preparar hojas** (autoriza los permisos la primera vez).
4. Llena las hojas:

| Hoja | A | B | C |
|---|---|---|---|
| **Participantes** | `nombre` | `pin` | `ya_sorteo` (no tocar, lo llena el script) |
| **Exclusiones** | `quien` | `no_puede_tocar` | |
| **Sorteo** | `quien` | `le_toca` | (no tocar; tiene los spoilers) |

   - Participantes: un nombre por fila, y un PIN distinto por persona.
   - Exclusiones: una fila por cada exclusión **en cada sentido**. Ej.: `Benja | Pelao` y `Pelao | Benja` si ninguno puede tocarle al otro.
5. **Implementar → Nueva implementación → Aplicación web** · Ejecutar como: *yo* · Acceso: *cualquier persona* → copia la URL que termina en `/exec`.
https://script.google.com/macros/s/AKfycbwj8HV11gJ5YWctPs07_rixjE4xZ_LXx-f7QI5A-PKwDPo9KvNzcWXBp_JEKKCv-zIS/exec
## 3. Conectar y publicar
1. Pega esa URL en `public/config.js` (`API_URL`).
2. En Vercel: importa este repo. Ya trae `vercel.json` (carpeta `public`, sin framework).
3. Sin `API_URL` la web corre en **modo demo** (datos locales, PIN 1234) para probar el diseño.

## Cómo funciona
- El sorteo completo se genera una sola vez, cuando sortea la primera persona: se enumeran todas las asignaciones válidas (nadie se saca a sí mismo ni a un excluido) y se elige una al azar. Nadie puede quedar sin opciones.
- La tómbola es solo animación (10 s): el resultado ya está definido en el servidor.
- Quien ya sorteó solo puede volver a ver su resultado con su PIN (5 intentos fallidos = bloqueo de 10 min).
- **Reiniciar:** menú 🎅 → "Reiniciar sorteo".
- Si cambias el código del Apps Script: Implementar → Administrar implementaciones → editar → *Nueva versión*.
