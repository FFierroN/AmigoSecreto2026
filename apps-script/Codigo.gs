/**
 * Amigo Secreto 2026 - API en Google Apps Script
 *
 * Hay DOS sorteos: "serio" y "weviao". Hojas que usa (el menú "🎅 Amigo Secreto" >
 * "Preparar hojas" las crea solas, y también se crean solas al primer sorteo):
 *   Participantes: nombre | pin | ya_sorteo | ya_sorteo_weviao   (las dos últimas las llena el script)
 *   Exclusiones:   quien | no_puede_tocar                        (solo para el sorteo serio)
 *   Sorteo:        quien | le_toca                               (serio, ¡contiene spoilers!)
 *   SorteoWeviao:  quien | le_toca                               (weviao, ¡contiene spoilers!)
 *
 * Reglas:
 *   - Serio:   nadie se saca a sí mismo ni a un excluido.
 *   - Weviao:  sin exclusiones, pero nadie se saca a sí mismo ni a quien le tocó en el serio.
 *   - Ambos sorteos se generan JUNTOS la primera vez que alguien sortea, así siempre existe solución.
 */

const HOJA_PARTICIPANTES = 'Participantes';
const HOJA_EXCLUSIONES = 'Exclusiones';
const HOJA_SORTEO = 'Sorteo';
const HOJA_SORTEO_WEVIAO = 'SorteoWeviao';
const MAX_INTENTOS_PIN = 5;
const BLOQUEO_SEGUNDOS = 600; // 10 minutos

/* ========================= API WEB ========================= */

function doGet(e) {
  const p = (e && e.parameter) || {};
  const modo = modo_(p.modo);
  let res;
  try {
    switch (p.action) {
      case 'estado':
        res = estado_();
        break;
      case 'sortear':
        res = sortear_(p.nombre, modo);
        break;
      case 'ver':
        res = ver_(p.nombre, p.pin, modo);
        break;
      default:
        res = { ok: false, error: 'accion_invalida' };
    }
  } catch (err) {
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function modo_(m) {
  return String(m || '').toLowerCase() === 'weviao' ? 'weviao' : 'serio';
}

function yaSorteo_(persona, modo) {
  return modo === 'weviao' ? persona.sorteadoWeviao : persona.sorteado;
}

/** Lista de participantes y si ya sortearon cada modo (no revela resultados). */
function estado_() {
  const participantes = leerParticipantes_();
  if (participantes.length < 2) throw new Error('faltan_participantes');
  return {
    ok: true,
    participantes: participantes.map(function (x) {
      return { nombre: x.nombre, sorteado: x.sorteado, sorteadoWeviao: x.sorteadoWeviao };
    }),
  };
}

/** Hace el sorteo de una persona en un modo (solo una vez por modo). */
function sortear_(nombre, modo) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    asegurarEstructura_();
    const participantes = leerParticipantes_();
    const yo = buscar_(participantes, nombre);
    if (!yo) return { ok: false, error: 'nombre_invalido' };
    if (yaSorteo_(yo, modo)) return { ok: false, error: 'ya_sorteo' };

    const asignacion = obtenerAsignacion_(participantes, modo);
    const resultado = asignacion[norm_(yo.nombre)];
    // Protección: el resultado debe ser un participante real (nunca un número ni vacío)
    if (!resultado || !buscar_(participantes, resultado)) throw new Error('sorteo_corrupto_reinicia_desde_el_menu');

    hoja_(HOJA_PARTICIPANTES).getRange(yo.fila, modo === 'weviao' ? 4 : 3).setValue(true);
    SpreadsheetApp.flush();

    return { ok: true, resultado: resultado };
  } finally {
    lock.releaseLock();
  }
}

/** Ver el resultado de alguien que ya sorteó, con su PIN. */
function ver_(nombre, pin, modo) {
  const participantes = leerParticipantes_();
  const yo = buscar_(participantes, nombre);
  if (!yo) return { ok: false, error: 'nombre_invalido' };
  if (!yaSorteo_(yo, modo)) return { ok: false, error: 'aun_no_sortea' };

  const cache = CacheService.getScriptCache();
  const claveFallos = 'fallos_' + norm_(yo.nombre);
  const fallos = Number(cache.get(claveFallos) || 0);
  if (fallos >= MAX_INTENTOS_PIN) return { ok: false, error: 'bloqueado' };

  const pinReal = String(yo.pin || '').trim();
  if (!pinReal) return { ok: false, error: 'sin_pin' };

  if (String(pin || '').trim() !== pinReal) {
    cache.put(claveFallos, String(fallos + 1), BLOQUEO_SEGUNDOS);
    return { ok: false, error: 'pin_incorrecto' };
  }
  cache.remove(claveFallos);

  const asignacion = leerAsignacionGuardada_(modo === 'weviao' ? HOJA_SORTEO_WEVIAO : HOJA_SORTEO);
  const resultado = asignacion[norm_(yo.nombre)];
  if (!resultado || !buscar_(participantes, resultado)) return { ok: false, error: 'sorteo_inconsistente' };
  return { ok: true, resultado: resultado };
}

/* ========================= GENERACIÓN ========================= */

/**
 * Devuelve el mapa {quien_norm: nombre_receptor} del modo pedido.
 * Si todavía no existe ningún sorteo, genera serio + weviao juntos.
 */
function obtenerAsignacion_(participantes, modo) {
  const nombres = participantes.map(function (x) {
    return x.nombre;
  });
  const nombresNorm = nombres.map(norm_);
  let serio = leerAsignacionGuardada_(HOJA_SORTEO);
  let wev = leerAsignacionGuardada_(HOJA_SORTEO_WEVIAO);
  const hay = function (m) {
    return Object.keys(m).length > 0;
  };
  const completa = function (m) {
    return nombresNorm.every(function (n) {
      return !!m[n];
    });
  };

  // Todos los receptores guardados deben ser participantes reales (no números ni vacíos)
  const valida = function (m) {
    return Object.keys(m).every(function (k) {
      return nombresNorm.indexOf(norm_(m[k])) >= 0;
    });
  };

  // El serio JAMÁS se toca: si está dañado, se avisa y se detiene.
  if (hay(serio) && (!completa(serio) || !valida(serio))) {
    throw new Error('sorteo_inconsistente_reinicia_desde_el_menu');
  }
  // El weviao dañado (por ejemplo, restos de una versión anterior) se descarta y se genera de nuevo.
  if (hay(wev) && (!completa(wev) || !valida(wev))) {
    const hojaW = hoja_(HOJA_SORTEO_WEVIAO);
    if (hojaW.getLastRow() > 1) hojaW.getRange(2, 1, hojaW.getLastRow() - 1, 2).clearContent();
    wev = {};
  }

  // índices (por posición en "nombres") de los sorteos que ya existan
  const aIdx = function (m) {
    return nombresNorm.map(function (n) {
      return nombresNorm.indexOf(norm_(m[n]));
    });
  };

  if (!hay(serio) && !hay(wev)) {
    const par = generarAmbos_(nombres, leerExclusiones_());
    escribirAsignacion_(HOJA_SORTEO, nombres, par.serio);
    escribirAsignacion_(HOJA_SORTEO_WEVIAO, nombres, par.weviao);
  } else if (hay(serio) && !hay(wev)) {
    // Se agregó el weviao después: debe ser distinto del serio ya existente
    const w = generarWeviao_(nombres.length, aIdx(serio));
    if (!w) throw new Error('sorteo_imposible');
    escribirAsignacion_(HOJA_SORTEO_WEVIAO, nombres, indicesANombres_(nombres, w));
  } else if (!hay(serio) && hay(wev)) {
    // Caso raro (alguien borró el serio a mano): se genera uno compatible con el weviao
    const s = generarSerioCompatible_(nombres, leerExclusiones_(), aIdx(wev));
    if (!s) throw new Error('sorteo_imposible');
    escribirAsignacion_(HOJA_SORTEO, nombres, indicesANombres_(nombres, s));
  }

  return leerAsignacionGuardada_(modo === 'weviao' ? HOJA_SORTEO_WEVIAO : HOJA_SORTEO);
}

/**
 * Enumera todas las permutaciones p (p[i] = receptor de i) donde permitido(i, j) es verdadero.
 * Con 7 personas son como máximo 5.040.
 */
function enumerar_(n, permitido) {
  const res = [];
  const usado = new Array(n).fill(false);
  const actual = new Array(n);
  function dfs(i) {
    if (i === n) {
      res.push(actual.slice());
      return;
    }
    for (let j = 0; j < n; j++) {
      if (!usado[j] && permitido(i, j)) {
        usado[j] = true;
        actual[i] = j;
        dfs(i + 1);
        usado[j] = false;
      }
    }
  }
  dfs(0);
  return res;
}

/** [3, 0, 1] + nombres -> [nombres[3], nombres[0], nombres[1]] */
function indicesANombres_(nombres, indices) {
  return indices.map(function (j) {
    return nombres[j];
  });
}

function aleatorio_(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function mezclar_(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

function permitidoSerio_(nombres, exclusiones) {
  return function (i, j) {
    if (i === j) return false;
    const ex = exclusiones[norm_(nombres[i])];
    return !(ex && ex[norm_(nombres[j])]);
  };
}

/** Weviao: no a sí mismo ni a quien le tocó en el serio. Devuelve un array de índices o null. */
function generarWeviao_(n, serioIdx) {
  const posibles = enumerar_(n, function (i, j) {
    return i !== j && serioIdx[i] !== j;
  });
  return posibles.length ? aleatorio_(posibles) : null;
}

/** Serio compatible con un weviao ya existente. Devuelve un array de índices o null. */
function generarSerioCompatible_(nombres, exclusiones, wevIdx) {
  const ok = permitidoSerio_(nombres, exclusiones);
  const posibles = enumerar_(nombres.length, function (i, j) {
    return ok(i, j) && wevIdx[i] !== j;
  });
  return posibles.length ? aleatorio_(posibles) : null;
}

/**
 * Genera los dos sorteos a la vez. Elige un serio válido al azar y, para él, un weviao válido.
 * Devuelve {serio: [nombres], weviao: [nombres]} (receptores en el mismo orden que "nombres").
 */
function generarAmbos_(nombres, exclusiones) {
  const n = nombres.length;
  const serios = enumerar_(n, permitidoSerio_(nombres, exclusiones));
  if (serios.length === 0) throw new Error('exclusiones_imposibles');

  const candidatos = mezclar_(serios);
  for (let k = 0; k < candidatos.length; k++) {
    const w = generarWeviao_(n, candidatos[k]);
    if (w) {
      return {
        serio: candidatos[k].map(function (j) {
          return nombres[j];
        }),
        weviao: w.map(function (j) {
          return nombres[j];
        }),
      };
    }
  }
  throw new Error('sorteo_imposible');
}

/* ========================= HOJAS ========================= */

function hoja_(nombre) {
  const h = SpreadsheetApp.getActive().getSheetByName(nombre);
  if (!h) throw new Error('falta_hoja_' + nombre);
  return h;
}

/** Crea la hoja SorteoWeviao y la columna ya_sorteo_weviao si todavía no existen. */
function asegurarEstructura_() {
  const ss = SpreadsheetApp.getActive();
  let w = ss.getSheetByName(HOJA_SORTEO_WEVIAO);
  if (!w) w = ss.insertSheet(HOJA_SORTEO_WEVIAO);
  // Los encabezados se fijan siempre (aunque la hoja se haya creado a mano con otros títulos)
  w.getRange(1, 1, 1, 2).setValues([['quien', 'le_toca']]).setFontWeight('bold');
  const p = ss.getSheetByName(HOJA_PARTICIPANTES);
  if (p) p.getRange(1, 4).setValue('ya_sorteo_weviao').setFontWeight('bold');
}

function leerParticipantes_() {
  const hoja = hoja_(HOJA_PARTICIPANTES);
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  const datos = hoja.getRange(2, 1, ultima - 1, 4).getValues();
  const esVerdadero = function (v) {
    return v === true || String(v).toUpperCase() === 'TRUE';
  };
  const lista = [];
  datos.forEach(function (fila, i) {
    const nombre = String(fila[0] || '').trim();
    if (!nombre) return;
    lista.push({
      fila: i + 2,
      nombre: nombre,
      pin: String(fila[1] === undefined ? '' : fila[1]).trim(),
      sorteado: esVerdadero(fila[2]),
      sorteadoWeviao: esVerdadero(fila[3]),
    });
  });
  return lista;
}

function leerExclusiones_() {
  const hoja = SpreadsheetApp.getActive().getSheetByName(HOJA_EXCLUSIONES);
  const mapa = {};
  if (!hoja || hoja.getLastRow() < 2) return mapa;
  const datos = hoja.getRange(2, 1, hoja.getLastRow() - 1, 2).getValues();
  datos.forEach(function (fila) {
    const quien = norm_(fila[0]);
    const no = norm_(fila[1]);
    if (!quien || !no) return;
    if (!mapa[quien]) mapa[quien] = {};
    mapa[quien][no] = true;
  });
  return mapa;
}

function leerAsignacionGuardada_(nombreHoja) {
  const hoja = SpreadsheetApp.getActive().getSheetByName(nombreHoja);
  const mapa = {};
  if (!hoja || hoja.getLastRow() < 2) return mapa;
  const datos = hoja.getRange(2, 1, hoja.getLastRow() - 1, 2).getValues();
  datos.forEach(function (fila) {
    const quien = norm_(fila[0]);
    const toca = String(fila[1] || '').trim();
    if (quien && toca) mapa[quien] = toca;
  });
  return mapa;
}

function escribirAsignacion_(nombreHoja, nombres, receptores) {
  const hoja = hoja_(nombreHoja);
  if (hoja.getLastRow() > 1) hoja.getRange(2, 1, hoja.getLastRow() - 1, 2).clearContent();
  const filas = nombres.map(function (n, i) {
    return [n, receptores[i]];
  });
  hoja.getRange(2, 1, filas.length, 2).setValues(filas);
  SpreadsheetApp.flush();
}

function buscar_(participantes, nombre) {
  const n = norm_(nombre);
  if (!n) return null;
  for (let i = 0; i < participantes.length; i++) {
    if (norm_(participantes[i].nombre) === n) return participantes[i];
  }
  return null;
}

/** Minúsculas, sin tildes ni espacios sobrantes. */
function norm_(s) {
  return String(s === undefined || s === null ? '' : s)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/* ========================= MENÚ DEL SHEET ========================= */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🎅 Amigo Secreto')
    .addItem('1) Preparar hojas', 'prepararHojas')
    .addItem('2) Generar sorteos ahora (opcional)', 'generarSorteoAhora')
    .addSeparator()
    .addItem('Reiniciar SOLO el weviao', 'reiniciarWeviao')
    .addItem('Reiniciar TODO (serio + weviao)', 'reiniciarSorteo')
    .addToUi();
}

function prepararHojas() {
  const ss = SpreadsheetApp.getActive();

  let p = ss.getSheetByName(HOJA_PARTICIPANTES);
  if (!p) p = ss.insertSheet(HOJA_PARTICIPANTES);
  p.getRange(1, 1, 1, 4)
    .setValues([['nombre', 'pin', 'ya_sorteo', 'ya_sorteo_weviao']])
    .setFontWeight('bold');
  p.getRange('B2:B100').setNumberFormat('@'); // PIN como texto (respeta ceros a la izquierda)
  if (p.getLastRow() < 2) {
    p.getRange(2, 1, 7, 1).setValues([
      ['Fierro'], ['Nacho'], ['Benja'], ['Pelao'], ['Pollo'], ['Vitoko'], ['Skandar'],
    ]);
  }

  let e = ss.getSheetByName(HOJA_EXCLUSIONES);
  if (!e) e = ss.insertSheet(HOJA_EXCLUSIONES);
  e.getRange(1, 1, 1, 2).setValues([['quien', 'no_puede_tocar']]).setFontWeight('bold');

  let s = ss.getSheetByName(HOJA_SORTEO);
  if (!s) s = ss.insertSheet(HOJA_SORTEO);
  s.getRange(1, 1, 1, 2).setValues([['quien', 'le_toca']]).setFontWeight('bold');

  let w = ss.getSheetByName(HOJA_SORTEO_WEVIAO);
  if (!w) w = ss.insertSheet(HOJA_SORTEO_WEVIAO);
  w.getRange(1, 1, 1, 2).setValues([['quien', 'le_toca']]).setFontWeight('bold');

  SpreadsheetApp.getUi().alert(
    'Hojas listas. Completa los PIN en "Participantes" (columna B) y las exclusiones del sorteo serio en "Exclusiones". El weviao no usa exclusiones.'
  );
}

function generarSorteoAhora() {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    asegurarEstructura_();
    if (
      Object.keys(leerAsignacionGuardada_(HOJA_SORTEO)).length > 0 ||
      Object.keys(leerAsignacionGuardada_(HOJA_SORTEO_WEVIAO)).length > 0
    ) {
      ui.alert('Ya existe un sorteo. Usa "Reiniciar" si quieres hacerlo de nuevo.');
      return;
    }
    obtenerAsignacion_(leerParticipantes_(), 'serio');
    ui.alert('Sorteos generados (serio y weviao). Ojo: las hojas "Sorteo" y "SorteoWeviao" tienen los spoilers.');
  } catch (err) {
    ui.alert('No se pudo generar: ' + err.message);
  } finally {
    lock.releaseLock();
  }
}

/** Borra solo el weviao. Cuando alguien vuelva a sortear, se genera uno nuevo distinto del serio. */
function reiniciarWeviao() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.alert(
    'Esto borra SOLO el sorteo weviao y marca a todos como "no sorteó weviao". El serio no se toca. ¿Seguro?',
    ui.ButtonSet.YES_NO
  );
  if (r !== ui.Button.YES) return;
  asegurarEstructura_();
  const w = hoja_(HOJA_SORTEO_WEVIAO);
  if (w.getLastRow() > 1) w.getRange(2, 1, w.getLastRow() - 1, 2).clearContent();
  const p = hoja_(HOJA_PARTICIPANTES);
  if (p.getLastRow() > 1) p.getRange(2, 4, p.getLastRow() - 1, 1).clearContent();
  ui.alert('Weviao reiniciado.');
}

function reiniciarSorteo() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.alert(
    'Esto borra el sorteo serio Y el weviao, y marca a todos como "no sorteó". ¿Seguro?',
    ui.ButtonSet.YES_NO
  );
  if (r !== ui.Button.YES) return;
  asegurarEstructura_();
  [HOJA_SORTEO, HOJA_SORTEO_WEVIAO].forEach(function (nombre) {
    const s = hoja_(nombre);
    if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, 2).clearContent();
  });
  const p = hoja_(HOJA_PARTICIPANTES);
  if (p.getLastRow() > 1) p.getRange(2, 3, p.getLastRow() - 1, 2).clearContent();
  ui.alert('Todo reiniciado.');
}
