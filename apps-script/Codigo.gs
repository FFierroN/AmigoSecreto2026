/**
 * Amigo Secreto 2026 - API en Google Apps Script
 *
 * Hojas que usa (el menú "🎅 Amigo Secreto" > "Preparar hojas" las crea solas):
 *   Participantes: nombre | pin | ya_sorteo (la llena el script)
 *   Exclusiones:   quien | no_puede_tocar
 *   Sorteo:        quien | le_toca (la llena el script, ¡contiene los spoilers!)
 */

const HOJA_PARTICIPANTES = 'Participantes';
const HOJA_EXCLUSIONES = 'Exclusiones';
const HOJA_SORTEO = 'Sorteo';
const MAX_INTENTOS_PIN = 5;
const BLOQUEO_SEGUNDOS = 600; // 10 minutos

/* ========================= API WEB ========================= */

function doGet(e) {
  const p = (e && e.parameter) || {};
  let res;
  try {
    switch (p.action) {
      case 'estado':
        res = estado_();
        break;
      case 'sortear':
        res = sortear_(p.nombre);
        break;
      case 'ver':
        res = ver_(p.nombre, p.pin);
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

/** Lista de participantes y si ya sortearon (no revela resultados). */
function estado_() {
  const participantes = leerParticipantes_();
  if (participantes.length < 2) throw new Error('faltan_participantes');
  return {
    ok: true,
    participantes: participantes.map(function (x) {
      return { nombre: x.nombre, sorteado: x.sorteado };
    }),
  };
}

/** Hace el sorteo de una persona (solo una vez). */
function sortear_(nombre) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const participantes = leerParticipantes_();
    const yo = buscar_(participantes, nombre);
    if (!yo) return { ok: false, error: 'nombre_invalido' };
    if (yo.sorteado) return { ok: false, error: 'ya_sorteo' };

    const asignacion = obtenerAsignacion_(participantes);
    const resultado = asignacion[norm_(yo.nombre)];
    if (!resultado) throw new Error('sorteo_inconsistente');

    // Marcar como sorteado
    const hoja = hoja_(HOJA_PARTICIPANTES);
    hoja.getRange(yo.fila, 3).setValue(true);
    SpreadsheetApp.flush();

    return { ok: true, resultado: resultado };
  } finally {
    lock.releaseLock();
  }
}

/** Ver el resultado de alguien que ya sorteó, con su PIN. */
function ver_(nombre, pin) {
  const participantes = leerParticipantes_();
  const yo = buscar_(participantes, nombre);
  if (!yo) return { ok: false, error: 'nombre_invalido' };
  if (!yo.sorteado) return { ok: false, error: 'aun_no_sortea' };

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

  const asignacion = leerAsignacionGuardada_();
  const resultado = asignacion[norm_(yo.nombre)];
  if (!resultado) return { ok: false, error: 'sorteo_inconsistente' };
  return { ok: true, resultado: resultado };
}

/* ========================= SORTEO ========================= */

/** Devuelve el mapa {giver_norm: nombre_receptor}. Lo genera si no existe. */
function obtenerAsignacion_(participantes) {
  const guardada = leerAsignacionGuardada_();
  const nombresNorm = participantes.map(function (x) {
    return norm_(x.nombre);
  });
  const hayGuardada = Object.keys(guardada).length > 0;

  if (hayGuardada) {
    const completa = nombresNorm.every(function (n) {
      return !!guardada[n];
    });
    if (!completa) throw new Error('sorteo_inconsistente_reinicia_desde_el_menu');
    return guardada;
  }

  const nombres = participantes.map(function (x) {
    return x.nombre;
  });
  const receptores = generarAsignacion_(nombres, leerExclusiones_());

  const hoja = hoja_(HOJA_SORTEO);
  hoja.getRange(2, 1, Math.max(hoja.getLastRow(), 2), 2).clearContent();
  const filas = nombres.map(function (n, i) {
    return [n, receptores[i]];
  });
  hoja.getRange(2, 1, filas.length, 2).setValues(filas);
  SpreadsheetApp.flush();
  return leerAsignacionGuardada_();
}

/**
 * Genera una asignación válida: nadie se saca a sí mismo ni a alguien excluido.
 * Enumera TODAS las asignaciones válidas (7 personas = máx. 5.040) y elige una al azar,
 * así nadie puede quedar sin opciones al final.
 */
function generarAsignacion_(nombres, exclusiones) {
  const n = nombres.length;
  const validas = [];
  const usado = new Array(n).fill(false);
  const actual = new Array(n);

  function permitido(i, j) {
    if (i === j) return false;
    const ex = exclusiones[norm_(nombres[i])];
    return !(ex && ex[norm_(nombres[j])]);
  }

  function dfs(i) {
    if (i === n) {
      validas.push(actual.slice());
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

  if (validas.length === 0) throw new Error('exclusiones_imposibles');
  const elegida = validas[Math.floor(Math.random() * validas.length)];
  return elegida.map(function (j) {
    return nombres[j];
  });
}

/* ========================= LECTURA DE HOJAS ========================= */

function hoja_(nombre) {
  const h = SpreadsheetApp.getActive().getSheetByName(nombre);
  if (!h) throw new Error('falta_hoja_' + nombre);
  return h;
}

function leerParticipantes_() {
  const hoja = hoja_(HOJA_PARTICIPANTES);
  const ultima = hoja.getLastRow();
  if (ultima < 2) return [];
  const datos = hoja.getRange(2, 1, ultima - 1, 3).getValues();
  const lista = [];
  datos.forEach(function (fila, i) {
    const nombre = String(fila[0] || '').trim();
    if (!nombre) return;
    lista.push({
      fila: i + 2,
      nombre: nombre,
      pin: String(fila[1] === undefined ? '' : fila[1]).trim(),
      sorteado: fila[2] === true || String(fila[2]).toUpperCase() === 'TRUE',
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

function leerAsignacionGuardada_() {
  const hoja = SpreadsheetApp.getActive().getSheetByName(HOJA_SORTEO);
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
    .addItem('2) Generar sorteo ahora (opcional)', 'generarSorteoAhora')
    .addSeparator()
    .addItem('Reiniciar sorteo (borra todo)', 'reiniciarSorteo')
    .addToUi();
}

function prepararHojas() {
  const ss = SpreadsheetApp.getActive();

  let p = ss.getSheetByName(HOJA_PARTICIPANTES);
  if (!p) p = ss.insertSheet(HOJA_PARTICIPANTES);
  p.getRange(1, 1, 1, 3).setValues([['nombre', 'pin', 'ya_sorteo']]).setFontWeight('bold');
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

  SpreadsheetApp.getUi().alert(
    'Hojas listas. Completa los PIN en "Participantes" (columna B) y las exclusiones en "Exclusiones".'
  );
}

function generarSorteoAhora() {
  const ui = SpreadsheetApp.getUi();
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (Object.keys(leerAsignacionGuardada_()).length > 0) {
      ui.alert('Ya existe un sorteo. Usa "Reiniciar sorteo" si quieres hacerlo de nuevo.');
      return;
    }
    obtenerAsignacion_(leerParticipantes_());
    ui.alert('Sorteo generado. Ojo: la hoja "Sorteo" tiene los spoilers.');
  } catch (err) {
    ui.alert('No se pudo generar: ' + err.message);
  } finally {
    lock.releaseLock();
  }
}

function reiniciarSorteo() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.alert(
    'Esto borra el sorteo y marca a todos como "no sorteó". ¿Seguro?',
    ui.ButtonSet.YES_NO
  );
  if (r !== ui.Button.YES) return;
  const s = hoja_(HOJA_SORTEO);
  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, 2).clearContent();
  const p = hoja_(HOJA_PARTICIPANTES);
  if (p.getLastRow() > 1) p.getRange(2, 3, p.getLastRow() - 1, 1).clearContent();
  ui.alert('Sorteo reiniciado.');
}
