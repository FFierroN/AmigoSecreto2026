#!/usr/bin/env node
/**
 * Lee public/fotos y escribe public/fotos.json con la lista de fotos.
 *   nombre-1.jpg, Nombre-2.png ...  -> fotos de cada participante
 *   grupo-1.jpg, grupo-2.jpg ...    -> fondos
 * Vercel lo ejecuta en cada deploy (ver vercel.json). Local: node scripts/generar-fotos.js
 */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'public', 'fotos');
const out = path.join(__dirname, '..', 'public', 'fotos.json');

const norm = (s) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const RE = /^(.+)-(\d+)\.(jpe?g|png|webp)$/i;

const personas = {};
const grupo = [];

if (fs.existsSync(dir)) {
  fs.readdirSync(dir).forEach((f) => {
    const m = f.match(RE);
    if (!m) return;
    const clave = norm(m[1]);
    const n = parseInt(m[2], 10);
    if (clave === 'grupo') grupo.push({ f, n });
    else (personas[clave] = personas[clave] || []).push({ f, n });
  });
}

const ordenar = (a) => a.sort((x, y) => x.n - y.n).map((x) => x.f);
const resultado = { personas: {}, grupo: ordenar(grupo) };
Object.keys(personas)
  .sort()
  .forEach((k) => (resultado.personas[k] = ordenar(personas[k])));

fs.writeFileSync(out, JSON.stringify(resultado, null, 2) + '\n');

const resumen = Object.entries(resultado.personas).map(([k, v]) => `${k}: ${v.length}`).join(', ');
console.log(`fotos.json listo -> ${resumen || 'sin fotos de participantes'} | fondos: ${resultado.grupo.length}`);
