#!/usr/bin/env node
/**
 * Reduce las fotos de public/fotos para que carguen rápido en el celular
 * (máximo 1000 px por lado, calidad 82). Sobrescribe solo las que pesan mucho.
 *
 *   npm install --no-save sharp
 *   node scripts/optimizar-fotos.js
 */
const fs = require('fs');
const path = require('path');
let sharp;
try {
  sharp = require('sharp');
} catch (e) {
  console.error('Falta sharp. Ejecuta primero: npm install --no-save sharp');
  process.exit(1);
}

const dir = path.join(__dirname, '..', 'public', 'fotos');
const MAX = 1000;
const UMBRAL = 350 * 1024; // solo toca archivos de más de 350 KB

(async () => {
  const archivos = fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  let ahorro = 0;
  for (const f of archivos) {
    const ruta = path.join(dir, f);
    const antes = fs.statSync(ruta).size;
    if (antes < UMBRAL) continue;
    const ext = path.extname(f).toLowerCase();
    let img = sharp(ruta).rotate().resize({ width: MAX, height: MAX, fit: 'inside', withoutEnlargement: true });
    if (ext === '.png') img = img.png({ compressionLevel: 9, palette: true });
    else if (ext === '.webp') img = img.webp({ quality: 82 });
    else img = img.jpeg({ quality: 82, mozjpeg: true });
    const buf = await img.toBuffer();
    if (buf.length < antes) {
      fs.writeFileSync(ruta, buf);
      ahorro += antes - buf.length;
      console.log(`${f}: ${(antes / 1024) | 0} KB -> ${(buf.length / 1024) | 0} KB`);
    }
  }
  console.log(`Listo. Ahorro total: ${(ahorro / 1024 / 1024).toFixed(1)} MB`);
})();
