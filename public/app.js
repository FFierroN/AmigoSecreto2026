/* Amigo Secreto 2026 - lógica de la web */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const norm = (s) =>
    String(s == null ? '' : s).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const API_URL = String((window.CONFIG && window.CONFIG.API_URL) || '').trim();
  const DEMO = !API_URL;
  const TOMBOLA_MS = 10000;
  const REDUCE = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const state = {
    participantes: [], // [{nombre, sorteado}]
    fotos: { personas: {}, grupo: [] },
    yo: null,
    modo: 'serio', // 'serio' | 'weviao'
    precarga: null, // Promise
    girando: false,
  };
  const esWeviao = () => state.modo === 'weviao';
  const yaSorteo = (p, modo) => !!(modo === 'weviao' ? p.sorteadoWeviao : p.sorteado);
  const personaActual = () => state.participantes.find((x) => norm(x.nombre) === norm(state.yo));

  /* ---------------------------------------------------------- utilidades */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (n) => Math.floor(Math.random() * n);
  const shuffle = (a) => {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const src = (file) => 'fotos/' + encodeURIComponent(file);
  const fotosDe = (nombre) => (state.fotos.personas[norm(nombre)] || []).map(src);

  function toast(msg, ms = 3600) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), ms);
  }

  function show(id) {
    document.querySelectorAll('.screen').forEach((s) => (s.hidden = s.id !== id));
    if (id !== 'screen-resultado') detenerSlide();
    $('btn-mis-sorteos').hidden = id !== 'screen-resultado';
    window.scrollTo(0, 0);
  }

  /* Pase de fotos del resultado weviao: mismo cruce suave que el fondo, pero sin opacidad */
  const SLIDE_MS = 4000;
  const slide = { timer: null };
  function detenerSlide() {
    clearInterval(slide.timer);
    slide.timer = null;
  }
  function iniciarSlide(actual, fotos) {
    detenerSlide();
    const a = $('res-main'), b = $('res-main-b');
    if (fotos.length < 2) return;
    // empieza por la foto que salió y sigue con las demás, en orden y en bucle
    const i0 = Math.max(0, fotos.indexOf(actual));
    const lista = fotos.slice(i0).concat(fotos.slice(0, i0));
    let k = 0, frente = a, fondo = b;
    slide.timer = setInterval(async () => {
      k = (k + 1) % lista.length;
      const url = lista[k];
      await cargarImg(url);
      if (!slide.timer) return;
      fondo.src = url;
      fondo.style.opacity = 1;
      frente.style.opacity = 0;
      [frente, fondo] = [fondo, frente];
    }, SLIDE_MS);
  }

  const ERRORES = {
    nombre_invalido: 'Ese nombre no está en la lista.',
    ya_sorteo: 'Esa persona ya sorteó.',
    aun_no_sortea: 'Esa persona aún no sortea.',
    pin_incorrecto: 'PIN incorrecto.',
    bloqueado: 'Demasiados intentos. Espera 10 minutos.',
    sin_pin: 'Aún no tienes PIN. Pídeselo al admin.',
    faltan_participantes: 'Faltan participantes en el Sheet.',
    exclusiones_imposibles: 'Las exclusiones hacen imposible el sorteo. Avisa al admin.',
    sorteo_imposible: 'No se pudo armar el sorteo con esas reglas. Avisa al admin.',
  };
  const textoError = (e) => ERRORES[e] || 'Algo falló (' + e + '). Intenta de nuevo.';

  /* ----------------------------------------------------------------- API */
  async function api(action, params = {}) {
    if (DEMO) return Demo.call(action, params);
    const url = new URL(API_URL);
    url.searchParams.set('action', action);
    Object.keys(params).forEach((k) => url.searchParams.set(k, params[k]));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const r = await fetch(url.toString(), { signal: ctrl.signal });
      if (!r.ok) throw new Error('http_' + r.status);
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /* Backend de mentira para probar sin Google Sheets (cuando API_URL está vacía). PIN: 1234 */
  const Demo = {
    key: 'as26_demo',
    load() {
      try {
        const s = JSON.parse(localStorage.getItem(this.key));
        if (s) return s;
      } catch (e) {}
      const nombres = Object.keys(state.fotos.personas).map((k) => k.charAt(0).toUpperCase() + k.slice(1));
      let asign, asignW;
      do {
        asign = shuffle(nombres);
      } while (asign.some((n, i) => n === nombres[i]));
      do {
        asignW = shuffle(nombres);
      } while (asignW.some((n, i) => n === nombres[i] || n === asign[i]));
      return { nombres, asign, asignW, hechos: [], hechosW: [] };
    },
    save(s) {
      try {
        localStorage.setItem(this.key, JSON.stringify(s));
      } catch (e) {}
    },
    async call(action, p) {
      await sleep(250);
      const s = this.load();
      const idx = s.nombres.findIndex((n) => norm(n) === norm(p.nombre));
      if (action === 'estado')
        return {
          ok: true,
          participantes: s.nombres.map((n) => ({
            nombre: n,
            sorteado: s.hechos.includes(n),
            sorteadoWeviao: (s.hechosW || []).includes(n),
          })),
        };
      if (idx < 0) return { ok: false, error: 'nombre_invalido' };
      const n = s.nombres[idx];
      const w = p.modo === 'weviao';
      const hechos = w ? (s.hechosW = s.hechosW || []) : s.hechos;
      const asign = w ? s.asignW : s.asign;
      if (action === 'sortear') {
        if (hechos.includes(n)) return { ok: false, error: 'ya_sorteo' };
        hechos.push(n);
        this.save(s);
        return { ok: true, resultado: asign[idx] };
      }
      if (action === 'ver') {
        if (!hechos.includes(n)) return { ok: false, error: 'aun_no_sortea' };
        if (String(p.pin) !== '1234') return { ok: false, error: 'pin_incorrecto' };
        return { ok: true, resultado: asign[idx] };
      }
      return { ok: false, error: 'accion_invalida' };
    },
  };

  /* --------------------------------------------------------------- modal */
  function modal({ titulo, texto, okTxt = 'OK', cancelTxt = null, input = false, validar = null }) {
    return new Promise((resolve) => {
      const m = $('modal'), inp = $('modal-input'), err = $('modal-error');
      const ok = $('modal-ok'), cancel = $('modal-cancel');
      $('modal-titulo').textContent = titulo;
      $('modal-texto').textContent = texto;
      ok.textContent = okTxt;
      cancel.textContent = cancelTxt || '';
      cancel.hidden = !cancelTxt;
      inp.hidden = !input;
      inp.value = '';
      err.hidden = true;
      m.hidden = false;
      if (input) setTimeout(() => inp.focus(), 50);

      const cerrar = (v) => {
        m.hidden = true;
        ok.onclick = cancel.onclick = null;
        document.removeEventListener('keydown', onKey);
        resolve(v);
      };
      const aceptar = async () => {
        if (!validar) return cerrar(true);
        ok.disabled = true;
        let r;
        try {
          r = await validar(inp.value);
        } catch (e) {
          r = { error: 'No hay conexión. Intenta de nuevo.' };
        }
        ok.disabled = false;
        if (r && r.error) {
          err.textContent = r.error;
          err.hidden = false;
          inp.select();
          return;
        }
        cerrar(r && 'valor' in r ? r.valor : true);
      };
      const onKey = (e) => {
        if (e.key === 'Enter') aceptar();
        else if (e.key === 'Escape' && cancelTxt) cerrar(false);
      };
      ok.onclick = aceptar;
      cancel.onclick = () => cerrar(false);
      document.addEventListener('keydown', onKey);
    });
  }

  /* ----------------------------------------------------------- precargas */
  const cache = new Map();
  function cargarImg(url) {
    if (cache.has(url)) return cache.get(url);
    const p = new Promise((res) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = url;
    });
    cache.set(url, p);
    return p;
  }
  async function precargar(urls, concurrencia = 6) {
    const cola = urls.slice();
    const worker = async () => {
      while (cola.length) await cargarImg(cola.shift());
    };
    await Promise.all(Array.from({ length: concurrencia }, worker));
  }

  /* ------------------------------------------------------ fondo navideño */
  function iniciarFondo() {
    const grupo = shuffle((state.fotos.grupo || []).map(src));
    if (!grupo.length) return;
    const capas = [$('bg-a'), $('bg-b')];
    let i = 0, actual = 0;
    const siguiente = async () => {
      const url = grupo[i++ % grupo.length];
      const im = await cargarImg(url);
      if (im) {
        const nueva = capas[1 - actual];
        nueva.style.backgroundImage = 'url("' + url + '")';
        nueva.classList.add('on');
        capas[actual].classList.remove('on');
        actual = 1 - actual;
      }
    };
    siguiente();
    if (grupo.length > 1) setInterval(siguiente, 7000);
  }

  /* --------------------------------------------------------------- nieve */
  function iniciarNieve() {
    if (REDUCE) return;
    const c = $('nieve'), ctx = c.getContext('2d');
    let w, h, dpr;
    const copos = [];
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = c.width = innerWidth * dpr;
      h = c.height = innerHeight * dpr;
    };
    resize();
    addEventListener('resize', resize);
    const n = innerWidth < 600 ? 45 : 90;
    for (let i = 0; i < n; i++)
      copos.push({ x: Math.random(), y: Math.random(), r: 1 + Math.random() * 2.6, v: 0.04 + Math.random() * 0.1, f: Math.random() * 6 });
    let t = 0;
    (function dibujar() {
      t += 0.01;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      copos.forEach((p) => {
        p.y += (p.v * 0.01) * 1.6;
        if (p.y > 1.02) { p.y = -0.02; p.x = Math.random(); }
        const x = (p.x + Math.sin(t * 2 + p.f) * 0.012) * w;
        ctx.beginPath();
        ctx.arc(x, p.y * h, p.r * dpr, 0, 7);
        ctx.fill();
      });
      requestAnimationFrame(dibujar);
    })();
  }

  /* -------------------------------------------------------------- confeti */
  const Confeti = {
    piezas: [], activo: false,
    lanzar(duracion = 4500) {
      const c = $('confeti');
      const ctx = c.getContext('2d');
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = innerWidth * dpr;
      c.height = innerHeight * dpr;
      const colores = ['#c8102e', '#f4c95d', '#2fbf71', '#fff6e5', '#4fb3ff', '#ff7ab8'];
      const crear = (x, y, vx, vy) => ({
        x, y, vx, vy,
        w: (6 + Math.random() * 8) * dpr, h: (4 + Math.random() * 6) * dpr,
        a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4,
        c: colores[rand(colores.length)],
      });
      const W = c.width, H = c.height;
      const cant = REDUCE ? 40 : innerWidth < 600 ? 130 : 220;
      for (let i = 0; i < cant; i++) {
        const lado = i % 2 ? 1 : 0;
        this.piezas.push(
          crear(lado ? W : 0, H * 0.35, (lado ? -1 : 1) * (4 + Math.random() * 9) * dpr, (-6 - Math.random() * 12) * dpr)
        );
      }
      const fin = performance.now() + duracion;
      if (this.activo) return;
      this.activo = true;
      const loop = (ahora) => {
        ctx.clearRect(0, 0, W, H);
        if (ahora < fin && Math.random() < 0.5)
          this.piezas.push(crear(Math.random() * W, -10, (Math.random() - 0.5) * 3 * dpr, (2 + Math.random() * 3) * dpr));
        this.piezas = this.piezas.filter((p) => p.y < H + 30);
        this.piezas.forEach((p) => {
          p.vy += 0.28 * dpr;
          p.vx *= 0.992;
          p.x += p.vx;
          p.y += p.vy * 0.6;
          p.a += p.va;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.a);
          ctx.fillStyle = p.c;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        });
        if (this.piezas.length || ahora < fin) requestAnimationFrame(loop);
        else {
          ctx.clearRect(0, 0, W, H);
          this.activo = false;
        }
      };
      requestAnimationFrame(loop);
    },
  };

  /* -------------------------------------------------------- pantalla inicio */
  function renderLista() {
    const cont = $('lista');
    cont.textContent = '';
    state.participantes.forEach((p) => {
      const b = document.createElement('button');
      b.className = 'persona' + (p.sorteado && p.sorteadoWeviao ? ' listo' : '');
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      const f = fotosDe(p.nombre)[0];
      if (f) img.src = f;
      else img.style.visibility = 'hidden';
      const nom = document.createElement('span');
      nom.className = 'nom';
      nom.textContent = p.nombre;
      const est = document.createElement('span');
      est.className = 'estado';
      est.textContent = 'Serio ' + (p.sorteado ? '✔' : '·') + '  Weviao ' + (p.sorteadoWeviao ? '✔' : '·');
      b.append(img, nom, est);
      b.onclick = () => elegir(p);
      cont.appendChild(b);
    });

    // Cajita extra: galería libre
    const g = document.createElement('button');
    g.className = 'persona galeria';
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.textContent = '📸';
    const gn = document.createElement('span');
    gn.className = 'nom';
    gn.textContent = 'Ver las fotos';
    const ge = document.createElement('span');
    ge.className = 'estado';
    ge.textContent = 'Entra libremente';
    g.append(ico, gn, ge);
    g.onclick = abrirGaleria;
    cont.appendChild(g);
  }

  /* ------------------------------------------------------------- galería */
  // Orden aleatorio pero FIJO: ordena los nombres de archivo y los baraja con una
  // semilla constante, así todos ven el mismo orden y no cambia entre visitas.
  function prng(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function fotosGaleria() {
    const archivos = [];
    Object.keys(state.fotos.personas).forEach((k) =>
      state.fotos.personas[k].forEach((f) => archivos.push(f))
    );
    archivos.sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0));
    const r = prng(2026);
    for (let i = archivos.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [archivos[i], archivos[j]] = [archivos[j], archivos[i]];
    }
    return archivos.map(src);
  }

  const Gal = { lista: [], i: 0 };

  function abrirGaleria() {
    Gal.lista = fotosGaleria();
    $('gal-cuenta').textContent = Gal.lista.length + ' fotos · toca una para verla grande';
    const grid = $('gal-grid');
    grid.textContent = '';
    Gal.lista.forEach((u, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', 'Abrir foto ' + (idx + 1));
      const im = document.createElement('img');
      im.alt = '';
      im.loading = 'lazy';
      im.decoding = 'async';
      im.src = u;
      b.appendChild(im);
      b.onclick = () => abrirVisor(idx);
      grid.appendChild(b);
    });
    show('screen-galeria');
  }

  function pintarVisor() {
    const n = Gal.lista.length;
    $('visor-img').src = Gal.lista[Gal.i];
    $('visor-cuenta').textContent = Gal.i + 1 + ' / ' + n;
    // precargar vecinas
    [1, -1].forEach((d) => cargarImg(Gal.lista[(Gal.i + d + n) % n]));
  }
  function abrirVisor(i) {
    Gal.i = i;
    pintarVisor();
    $('visor').hidden = false;
    document.addEventListener('keydown', teclasVisor);
  }
  function cerrarVisor() {
    $('visor').hidden = true;
    document.removeEventListener('keydown', teclasVisor);
  }
  function moverVisor(d) {
    const n = Gal.lista.length;
    Gal.i = (Gal.i + d + n) % n;
    pintarVisor();
  }
  function teclasVisor(e) {
    if (e.key === 'Escape') cerrarVisor();
    else if (e.key === 'ArrowRight') moverVisor(1);
    else if (e.key === 'ArrowLeft') moverVisor(-1);
  }

  async function cargarInicio() {
    $('msg-inicio').textContent = 'Cargando…';
    $('btn-reintentar').hidden = true;
    try {
      const r = await api('estado');
      if (!r.ok) throw new Error(r.error);
      state.participantes = r.participantes;
      renderLista();
      $('msg-inicio').textContent = DEMO ? 'Modo demo (sin Google Sheets). PIN de prueba: 1234' : '';
    } catch (e) {
      $('msg-inicio').textContent = e && ERRORES[e.message] ? textoError(e.message) : 'No pude conectar con el sorteo. Revisa tu internet.';
      $('btn-reintentar').hidden = false;
    }
  }

  async function elegir(p) {
    const ok = await modal({
      titulo: '¡Ojo!',
      texto: '¿Estay seguro que eri el ' + p.nombre + '? Si te equivocai dejai la cagá',
      okTxt: 'Sí, soy yo',
      cancelTxt: 'No, volver',
    });
    if (!ok) return;
    state.yo = p.nombre;
    irAModos();
  }

  /* ------------------------------------------------- pantalla Serio / Weviao */
  function pintarBotonModo(id, modo) {
    const p = personaActual();
    const hecho = !!p && yaSorteo(p, modo);
    const b = $(id);
    b.classList.toggle('hecho', hecho);
    b.querySelector('.s').textContent = hecho ? 'Ya sorteaste ✔' : 'Toca para sortear';
  }

  function irAModos() {
    $('modo-titulo').textContent = 'Hola, ' + state.yo + ' 🎅';
    pintarBotonModo('btn-modo-serio', 'serio');
    pintarBotonModo('btn-modo-weviao', 'weviao');
    show('screen-modo');
  }

  async function entrarModo(modo) {
    const p = personaActual();
    if (!p) return;
    state.modo = modo;
    if (!yaSorteo(p, modo)) return irATombola(p);

    // Ya sorteó este modo. Si es la misma pestaña que acaba de sortear, se recupera sin PIN.
    const pend = leerPendiente(modo);
    if (pend && norm(pend.nombre) === norm(p.nombre)) {
      return mostrarResultado(pend.resultado, false);
    }
    const resultado = await modal({
      titulo: 'Ya sorteaste',
      texto: 'Para entrar pídele el PIN al admin',
      okTxt: 'Entrar',
      cancelTxt: 'Volver',
      input: true,
      validar: async (pin) => {
        if (!String(pin).trim()) return { error: 'Escribe tu PIN.' };
        const r = await api('ver', { nombre: p.nombre, pin: String(pin).trim(), modo });
        if (!r.ok) return { error: textoError(r.error) };
        return { valor: r.resultado };
      },
    });
    if (resultado) mostrarResultado(resultado, false);
  }

  /* resultado guardado sólo en esta pestaña, por si se corta el sorteo a mitad */
  const clavePend = (modo) => 'as26_pend_' + modo;
  function guardarPendiente(nombre, resultado, modo) {
    try { sessionStorage.setItem(clavePend(modo), JSON.stringify({ nombre, resultado })); } catch (e) {}
  }
  function leerPendiente(modo) {
    try { return JSON.parse(sessionStorage.getItem(clavePend(modo))); } catch (e) { return null; }
  }
  function borrarPendiente() {
    try {
      sessionStorage.removeItem(clavePend('serio'));
      sessionStorage.removeItem(clavePend('weviao'));
      sessionStorage.removeItem('as26_pend'); // clave de versiones anteriores
    } catch (e) {}
  }

  /* Foto única del resultado weviao: fija para cada par (quien → a quién), nunca la -1 */
  function fotoWeviao(quien, receptor) {
    const fs = fotosDe(receptor);
    const pool = fs.length > 1 ? fs.slice(1) : fs;
    if (!pool.length) return '';
    const s = norm(quien) + '>' + norm(receptor);
    let h = 7;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return pool[h % pool.length];
  }

  /* ------------------------------------------------------------- tómbola */
  function armarStrip() {
    const strip = $('tb-strip');
    strip.textContent = '';
    state.participantes.forEach((p) => {
      const im = document.createElement('img');
      im.alt = '';
      im.dataset.k = norm(p.nombre);
      const f = fotosDe(p.nombre)[0];
      if (f) im.src = f;
      strip.appendChild(im);
    });
  }
  function marcarStrip(k, cls = 'on') {
    document.querySelectorAll('#tb-strip img').forEach((im) => {
      im.classList.remove('on', 'winner');
      if (im.dataset.k === k) im.classList.add(cls);
    });
  }

  function irATombola(p) {
    $('tb-titulo').textContent = esWeviao() ? 'Sorteo weviao 🤪 · ' + p.nombre : 'Sorteo serio 🎁 · ' + p.nombre;
    $('tb-caption').hidden = true;
    const frame = $('tb-frame');
    frame.className = 'frame';
    $('tb-img').removeAttribute('src');
    $('tb-vacio').hidden = false;
    armarStrip();
    marcarStrip('');
    const btn = $('btn-girar');
    btn.disabled = true;
    btn.textContent = 'Cargando fotos…';
    $('btn-volver').hidden = false;
    show('screen-tombola');

    Promise.race([state.precarga, sleep(25000)]).then(() => {
      if (state.girando || $('screen-tombola').hidden) return;
      btn.disabled = false;
      btn.textContent = '¡Girar la tómbola! 🎰';
    });
  }

  async function girar() {
    if (state.girando) return;
    state.girando = true;
    const btn = $('btn-girar');
    btn.disabled = true;
    btn.textContent = 'Sorteando…';
    $('btn-volver').hidden = true;

    let resultado;
    try {
      const r = await api('sortear', { nombre: state.yo, modo: state.modo });
      if (!r.ok) {
        state.girando = false;
        toast(textoError(r.error));
        await cargarInicio();
        show('screen-inicio');
        return;
      }
      resultado = r.resultado;
    } catch (e) {
      state.girando = false;
      btn.disabled = false;
      btn.textContent = '¡Girar la tómbola! 🎰';
      $('btn-volver').hidden = false;
      toast('No hay conexión con el sorteo. Intenta de nuevo.');
      return;
    }
    // Defensa: el resultado tiene que ser un participante real
    if (!state.participantes.some((x) => norm(x.nombre) === norm(resultado))) {
      state.girando = false;
      btn.disabled = false;
      btn.textContent = '¡Girar la tómbola! 🎰';
      $('btn-volver').hidden = false;
      toast('El sorteo devolvió un dato inválido. Avisa al admin.', 6000);
      return;
    }
    guardarPendiente(state.yo, resultado, state.modo);
    // marcar este modo como hecho ya (por si la pantalla se cierra a mitad de la tómbola)
    const yo = personaActual();
    if (yo) {
      if (esWeviao()) yo.sorteadoWeviao = true;
      else yo.sorteado = true;
    }
    await correrTombola(resultado);
    state.girando = false;
  }

  async function correrTombola(resultado) {
    const frame = $('tb-frame'), img = $('tb-img');
    // La foto -1 de cada persona no entra a la tómbola (queda como foto principal del resultado).
    // Si alguien tiene una sola foto, se usa esa para que la tómbola no quede vacía.
    const paraTombola = (nombre) => {
      const fs = fotosDe(nombre);
      return fs.length > 1 ? fs.slice(1) : fs;
    };
    const todas = [];
    state.participantes.forEach((p) =>
      paraTombola(p.nombre).forEach((u) => todas.push({ k: norm(p.nombre), u }))
    );
    const fotosGanador = paraTombola(resultado);
    const kGanador = norm(resultado);
    // Serio: foto final al azar entre las 2 a 7. Weviao: la foto fija de ese par (es la que queda).
    const uWeviao = esWeviao() ? fotoWeviao(state.yo, resultado) : '';
    const final = fotosGanador.length
      ? { k: kGanador, u: uWeviao || fotosGanador[rand(fotosGanador.length)] }
      : null;

    // Línea de tiempo: parte rápido y se va frenando hasta completar TOMBOLA_MS
    const secuencia = [];
    let t = 0, ultimo = null;
    while (true) {
      const x = Math.min(t / TOMBOLA_MS, 1);
      const delay = 70 + 480 * Math.pow(x, 2.3);
      if (t + delay >= TOMBOLA_MS - 120) break;
      let f, intentos = 0;
      const restantes = (TOMBOLA_MS - t) < 1800;
      do {
        f = todas[rand(todas.length)];
        intentos++;
        // en los últimos instantes no mostramos al ganador para no arruinar el suspenso
      } while (f && intentos < 40 && ((ultimo && f.u === ultimo.u) || (restantes && f.k === kGanador)));
      if (!f) break;
      secuencia.push({ f, delay });
      ultimo = f;
      t += delay;
    }

    $('tb-vacio').hidden = true;
    $('tb-caption').hidden = true;
    frame.classList.add('girando');
    const inicio = performance.now();
    for (const paso of secuencia) {
      img.src = paso.f.u;
      marcarStrip(paso.f.k);
      await sleep(paso.delay);
    }
    // Falta lo que quede para completar exactamente 10 s
    const falta = TOMBOLA_MS - (performance.now() - inicio);
    if (falta > 0) await sleep(Math.min(falta, 700));

    frame.classList.remove('girando');
    if (final) {
      img.src = final.u;
    } else {
      img.removeAttribute('src');
      $('tb-vacio').hidden = false;
    }
    frame.classList.add('ganador');
    marcarStrip(kGanador, 'winner');
    const cap = $('tb-caption');
    ponerLeyenda(cap, resultado, esWeviao());
    cap.hidden = false;
    cap.style.animation = 'none';
    void cap.offsetWidth;
    cap.style.animation = '';
    Confeti.lanzar(4500);

    await sleep(4200);
    frame.classList.add('fade-out');
    await sleep(950);
    mostrarResultado(resultado, true);
  }

  /* ------------------------------------------------------------ resultado */
  const FRASES = ['el más weon', 'el más macabeo', 'el más infiel', 'el más mandoneao'];

  /* Leyenda minimalista; el nombre conserva la tipografía navideña de los participantes */
  function ponerLeyenda(el, nombre, weviao) {
    el.textContent = weviao ? 'Tu amigo weviao es el: ' : 'Mira la pinturita qlia que te tocó: ';
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = nombre;
    el.appendChild(n);
  }

  function mostrarResultado(resultado, conConfeti) {
    const weviao = esWeviao();
    $('screen-resultado').classList.toggle('weviao', weviao);
    ponerLeyenda($('res-caption'), resultado, weviao);
    $('res-frase').textContent = 'Tu amigo secreto es ' + FRASES[rand(FRASES.length)];
    $('res-nombre').textContent = resultado;
    const fotos = fotosDe(resultado);
    const main = $('res-main');
    const grid = $('res-grid');
    grid.textContent = '';

    // Weviao: parte con la foto fija de ese par y luego pasan todas las de la persona.
    // Serio: foto 1 como principal + las otras 6 abajo.
    let principal = weviao ? fotoWeviao(state.yo, resultado) : fotos[0] || '';
    const otras = weviao ? [] : fotos.slice(1);

    const mainB = $('res-main-b');
    detenerSlide();
    mainB.removeAttribute('src');
    mainB.style.opacity = 0;
    main.style.opacity = 1;

    const pintar = () => {
      if (principal) main.src = principal;
      else main.removeAttribute('src');
      main.parentElement.style.visibility = principal ? 'visible' : 'hidden';
    };
    pintar();
    if (weviao) iniciarSlide(principal, fotos);

    const botones = otras.map((u, idx) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', 'Ver foto ' + (idx + 2));
      const im = document.createElement('img');
      im.alt = '';
      im.src = u;
      b.appendChild(im);
      b.onclick = () => {
        // intercambiar con la principal
        const tmp = principal;
        principal = otras[idx];
        otras[idx] = tmp;
        im.src = otras[idx];
        pintar();
      };
      grid.appendChild(b);
      return b;
    });
    $('res-grid').hidden = botones.length === 0;

    const wrap = $('res-perfil');
    wrap.style.animation = 'none';
    void wrap.offsetWidth;
    wrap.style.animation = '';
    show('screen-resultado');
    if (conConfeti) Confeti.lanzar(1800);
  }

  function salir() {
    borrarPendiente();
    state.yo = null;
    $('tb-frame').className = 'frame';
    cargarInicio();
    show('screen-inicio');
  }

  /* ----------------------------------------------------------------- init */
  async function init() {
    iniciarNieve();
    try {
      const r = await fetch('fotos.json', { cache: 'no-cache' });
      if (r.ok) state.fotos = await r.json();
    } catch (e) {}
    iniciarFondo();

    $('btn-reintentar').onclick = cargarInicio;
    $('btn-girar').onclick = girar;
    $('btn-volver').onclick = () => {
      if (state.girando) return;
      irAModos();
    };
    $('btn-modo-serio').onclick = () => entrarModo('serio');
    $('btn-modo-weviao').onclick = () => entrarModo('weviao');
    $('btn-modo-volver').onclick = () => {
      state.yo = null;
      show('screen-inicio');
    };
    $('btn-mis-sorteos').onclick = irAModos;
    $('btn-salir').onclick = salir;
    $('btn-gal-volver').onclick = () => show('screen-inicio');
    $('visor-cerrar').onclick = cerrarVisor;
    $('visor-prev').onclick = () => moverVisor(-1);
    $('visor-next').onclick = () => moverVisor(1);
    let x0 = null;
    $('visor').addEventListener('touchstart', (e) => (x0 = e.touches[0].clientX), { passive: true });
    $('visor').addEventListener('touchend', (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 50) moverVisor(dx < 0 ? 1 : -1);
    });
    $('visor').addEventListener('click', (e) => {
      if (e.target === $('visor')) cerrarVisor();
    });

    await cargarInicio();

    // precargar todas las fotos de los participantes para que la tómbola vaya fluida
    const urls = [];
    state.participantes.forEach((p) => fotosDe(p.nombre).forEach((u) => urls.push(u)));
    state.precarga = precargar(urls);

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  state.precarga = Promise.resolve();
  init();
})();
