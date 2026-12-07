/*
 * PinchDraw — lectura de señas (letras de deletreo con una mano).
 * ================================================================
 *
 * Vive fuera del HTML, igual que pinchdraw_trazos.js, para que las pruebas
 * puedan cargarlo en Node sin navegador. En el navegador se expone en
 * window.PINCHDRAW_SENAS; en Node se exporta con module.exports.
 *
 * QUÉ HACE Y QUÉ NO
 * -----------------
 * MediaPipe sólo entrega 21 puntos de la mano: NO trae letras de ninguna
 * lengua de señas. Este módulo compara cada cuadro con EJEMPLOS grabados
 * por una persona (con el Laboratorio de señas o con «Enseñar letras» dentro
 * de PinchDraw, ver crearGrabadora) y vota entre los K más parecidos. Sin
 * ejemplos no lee nada, y lo dice.
 *
 * Es el mismo método que el Laboratorio (Laboratorio señas/index.html), y la
 * misma medición honesta: cada TOMA se evalúa sólo contra las demás tomas,
 * nunca contra sí misma, porque los cuadros de una toma son casi idénticos y
 * darían un acierto inflado.
 *
 * Limites declarados:
 *   - Sólo letras QUIETAS. Las que llevan movimiento no se leen con un cuadro.
 *   - Lo que se mide es la mano, la cámara y la luz de quien grabó.
 *   - Qué letras se confunden es una pregunta empírica: `medir()` la responde
 *     con las grabaciones reales; no se supone. Con las fotos de referencia de
 *     la profesora de LSP (Laboratorio señas/LEEME.md) los pares a vigilar son
 *     A–O y C–O, y H–N sólo se separan por la orientación.
 */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica();
  else raiz.PINCHDRAW_SENAS = fabrica();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ───────── Ajustes (los mismos que el Laboratorio) ───────── */
  const K = 5;                  // vecinos que votan
  const VENTANA = 8;            // cuadros que se suavizan para que no parpadee
  const FRACCION_MIN = 0.6;     // por debajo, la lectura se marca como dudosa
  const FACTOR_LEJOS = 2.5;     // más lejos que esto × lo habitual => «?»
  // Qué es «lo habitual»: el percentil 90 (no la mediana) de la distancia al
  // vecino de OTRA toma de la misma letra. Con la mediana, tomas muy parecidas
  // entre sí bajaban tanto el corte que la seña en vivo salía «?»: medido con
  // grabaciones reales (8 nov 2026), 15,8 % de «?» falsos con la mediana y
  // 2,0 % con el p90, y una letra nunca grabada sigue dando «?» si su forma es
  // distinta. Criterio fijado antes de medir: menos de 5 % de «?» falsos.
  const PERCENTIL_HABITUAL = 0.9;
  const MAX_REFERENCIA = 600;   // cuadros que se usan para calcularlo (coste n²)
  const UMBRAL_ALARMA = 0.10;   // fijado ANTES de medir: confusión > 10 % = problema
  const MIN_TOMAS = 2;          // una letra con menos tomas no se puede medir
  const LARGO_VECTOR = 63;      // 21 puntos × (x, y, z)
  const MAX_MUESTRAS = 40000;   // tope al importar: un .json enorme no cuelga la app
  const CONFIRMAR_MS = 800;     // cuánto hay que sostener una letra para escribirla
  // Enseñar letras dentro de PinchDraw (misma receta que el Laboratorio).
  const CUENTA_MS = 3000;       // cuenta atrás 3-2-1 antes de grabar
  const GRABAR_MS = 3000;       // duración de una toma
  const MIN_CUADROS_TOMA = 15;  // menos cuadros con la mano a la vista => la toma no se guarda
  const MIN_TOMAS_ENSENAR = 3;  // tomas por letra antes de leerla con tus ejemplos

  /* ───────── Geometría de la mano ───────── */
  // 21 puntos → 63 números que no dependen de dónde está la mano ni de lo
  // lejos que está. NO se quita la rotación: en deletreo la misma forma girada
  // puede ser otra letra.
  function vectorizar(lm, mano, aspecto) {
    const w = lm[0], m = lm[9];
    const dx = (m.x - w.x) * aspecto, dy = m.y - w.y, dz = (m.z - w.z) * aspecto;
    const escala = Math.hypot(dx, dy, dz) || 1e-6;
    const espejo = mano === 'Left' ? -1 : 1;  // izquierda y derecha se comparan igual
    const v = [];
    for (const p of lm) {
      v.push(espejo * (p.x - w.x) * aspecto / escala, (p.y - w.y) / escala, (p.z - w.z) * aspecto / escala);
    }
    return v.map(n => Math.round(n * 1e4) / 1e4);
  }

  /* ───────── Vecinos más cercanos ───────── */
  function dist2(a, b) { let s = 0; for (let i = 0; i < a.length; i++) { const t = a[i] - b[i]; s += t * t; } return s; }

  // Espejo de un vector: la misma forma hecha con la otra mano.
  function espejo(v) { return v.map((n, i) => (i % 3 === 0 ? -n : n)); }

  /* ───────── Segunda representación: ángulos de la mano ───────── */
  // Las posiciones crudas (63 números) mezclan la FORMA de la mano con cómo
  // está girada y con las proporciones de cada persona. Esta representación
  // separa las dos cosas:
  //   15  flexión: en cada articulación de los 5 dedos, el ángulo entre un
  //       segmento y el siguiente (0 = recto). Pulgar en 1, 2 y 3; los demás
  //       en el nudillo, la articulación media y la de la punta.
  //    4  separación entre dedos vecinos: ángulo entre sus falanges proximales.
  //    6  orientación de la palma: normal del plano muñeca–índice–meñique
  //       (puntos 0, 5, 17) y dirección muñeca → nudillo del medio (0 → 9).
  // Se calcula a partir del vector de 63 de vectorizar(), así que hereda su
  // invariancia a posición, tamaño y mano izquierda/derecha. La orientación se
  // CONSERVA a propósito: la H y la N tienen la misma forma y sólo se
  // distinguen por el giro.
  const FLEXION = [
    [0, 1, 2], [1, 2, 3], [2, 3, 4],          // pulgar
    [0, 5, 6], [5, 6, 7], [6, 7, 8],          // índice
    [0, 9, 10], [9, 10, 11], [10, 11, 12],    // medio
    [0, 13, 14], [13, 14, 15], [14, 15, 16],  // anular
    [0, 17, 18], [17, 18, 19], [18, 19, 20]   // meñique
  ];
  const PROXIMALES = [[2, 3], [5, 6], [9, 10], [13, 14], [17, 18]];
  const LARGO_ANGULOS = FLEXION.length + PROXIMALES.length - 1 + 6;   // 25

  const pto = (v, i) => [v[3 * i], v[3 * i + 1], v[3 * i + 2]];
  const resta = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cruz = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function unitario(a) { const n = Math.hypot(a[0], a[1], a[2]); return n > 1e-9 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 0]; }
  function angulo(a, b) {
    const u = unitario(a), w = unitario(b);
    return Math.acos(Math.max(-1, Math.min(1, u[0] * w[0] + u[1] * w[1] + u[2] * w[2])));
  }

  function rasgosAngulos(v) {
    const P = i => pto(v, i), f = [];
    for (const [a, b, c] of FLEXION) f.push(angulo(resta(P(b), P(a)), resta(P(c), P(b))));
    for (let i = 0; i + 1 < PROXIMALES.length; i++) {
      const [a1, b1] = PROXIMALES[i], [a2, b2] = PROXIMALES[i + 1];
      f.push(angulo(resta(P(b1), P(a1)), resta(P(b2), P(a2))));
    }
    f.push(...unitario(cruz(resta(P(5), P(0)), resta(P(17), P(0)))));   // normal de la palma
    f.push(...unitario(resta(P(9), P(0))));                              // muñeca → nudillo medio
    return f.map(n => Math.round(n * 1e4) / 1e4);
  }
  // La misma forma con la otra mano: los ángulos no cambian; al espejar las x,
  // la normal (producto vectorial) pasa a (nx, −ny, −nz) y la dirección a (−dx, dy, dz).
  function espejoAngulos(f) {
    const g = f.slice();
    g[20] = -g[20]; g[21] = -g[21];
    g[22] = -g[22];
    return g;
  }

  // Cada representación: cómo se calcula desde el vector de 63 y cómo se espeja.
  // Variante «pinza» (PREPARADA, NO ACTIVA): las 63 posiciones más la
  // apertura pulgar–índice multiplicada por PESO_PINZA, para que pese más la
  // diferencia entre la O (círculo cerrado) y la C (hueco). Peso fijado ANTES
  // de tener las grabaciones nuevas, con la escala de la base: la diferencia
  // de apertura O–C de la base (0,47 − 0,27 = 0,20) pasa a pesar 0,6, unas 4
  // veces la distancia típica entre tomas de una misma letra (0,14). Su
  // criterio de adopción está en herramientas/comparar_rasgos_senas.js.
  const PESO_PINZA = 3;
  const REPRESENTACIONES = {
    posiciones: { rasgos: v => v, espejo, largo: LARGO_VECTOR },
    angulos: { rasgos: rasgosAngulos, espejo: espejoAngulos, largo: LARGO_ANGULOS },
    pinza: {
      rasgos: v => v.concat(PESO_PINZA * aperturaPulgarIndice(v)),
      espejo: f => espejo(f.slice(0, LARGO_VECTOR)).concat(f[LARGO_VECTOR]),   // la apertura no cambia al espejar
      largo: LARGO_VECTOR + 1
    }
  };
  // La que usa la app. Se cambia SÓLO si la medición lo justifica
  // (herramientas/comparar_rasgos_senas.js, criterio fijado antes de medir).
  const REPRESENTACION = 'posiciones';
  function representacion(nombre) {
    const r = REPRESENTACIONES[nombre || REPRESENTACION];
    if (!r) throw new Error('Representación desconocida: ' + nombre);
    return r;
  }
  function enRepresentacion(muestras, nombre) {
    const r = representacion(nombre);
    if (r === REPRESENTACIONES.posiciones) return muestras;
    return muestras.map(m => ({ letra: m.letra, toma: m.toma, v: r.rasgos(m.v) }));
  }

  // Cada ejemplo se compara con el cuadro TAL CUAL y ESPEJADO, y cuenta la menor
  // de las dos distancias. Motivo (medido, 15 nov 2026): MediaPipe a veces se
  // equivoca de mano en vivo —con los dedos hacia abajo (N) o la mano cerrada
  // (O)— y entonces el vector salía espejado: 100 % de «?» en cualquier letra.
  // Sin depender de la etiqueta: 98 % de acierto con la etiqueta bien o mal y
  // ninguna confusión nueva. Y en deletreo es lo correcto: la misma letra con
  // la otra mano es la misma letra.
  // v y pool tienen que estar en la MISMA representación (por defecto, la de la app).
  function clasificar(v, pool, k, nombreRep) {
    k = k || K;
    if (!pool.length) return null;
    const vEspejo = representacion(nombreRep).espejo(v);
    const mejores = [];
    for (const m of pool) {
      const d = Math.min(dist2(v, m.v), dist2(vEspejo, m.v));
      if (mejores.length < k) { mejores.push([d, m.letra]); mejores.sort((a, b) => a[0] - b[0]); }
      else if (d < mejores[k - 1][0]) { mejores[k - 1] = [d, m.letra]; mejores.sort((a, b) => a[0] - b[0]); }
    }
    const votos = {};
    for (const [, l] of mejores) votos[l] = (votos[l] || 0) + 1;
    const ranking = Object.entries(votos)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([letra, n]) => ({ letra, frac: n / mejores.length }));
    // cercana: la letra del ejemplo más parecido (para el diagnóstico).
    return { ranking, dmin: Math.sqrt(mejores[0][0]), cercana: mejores[0][1] };
  }

  // Distancia habitual entre un cuadro y el más parecido de OTRA toma de su
  // misma letra. Sirve para saber cuándo una forma «no se parece a nada».
  function distanciaTipica(muestras, percentil) {
    percentil = percentil === undefined ? PERCENTIL_HABITUAL : percentil;
    const ds = [];
    const paso = Math.max(1, Math.ceil(muestras.length / MAX_REFERENCIA));
    const sub = muestras.filter((_, i) => i % paso === 0);
    for (const s of sub) {
      let mejor = Infinity;
      for (const m of muestras) if (m.letra === s.letra && m.toma !== s.toma) mejor = Math.min(mejor, dist2(s.v, m.v));
      if (mejor < Infinity) ds.push(Math.sqrt(mejor));
    }
    ds.sort((a, b) => a - b);
    return ds.length ? ds[Math.min(ds.length - 1, Math.floor(ds.length * percentil))] : null;
  }

  /* ───────── Ejemplos importados ───────── */
  // El .json viene de fuera (del Laboratorio, pero un archivo es un archivo):
  // se comprueba la forma ANTES de usarlo y se devuelve el motivo si falla.
  function validarEjemplos(d) {
    if (!d || typeof d !== 'object') return { ok: false, error: 'El archivo no es un objeto JSON.' };
    if (!Array.isArray(d.muestras) || !d.muestras.length) return { ok: false, error: 'No trae ejemplos (muestras).' };
    if (d.muestras.length > MAX_MUESTRAS) return { ok: false, error: `Trae demasiados cuadros (máximo ${MAX_MUESTRAS}).` };
    const limpias = [];
    for (let i = 0; i < d.muestras.length; i++) {
      const m = d.muestras[i];
      if (!m || typeof m.letra !== 'string' || !m.letra || m.letra.length > 3 ||
          typeof m.toma !== 'string' || !m.toma ||
          !Array.isArray(m.v) || m.v.length !== LARGO_VECTOR ||
          !m.v.every(n => typeof n === 'number' && Number.isFinite(n))) {
        return { ok: false, error: `El ejemplo ${i + 1} no tiene el formato esperado (letra, toma y 63 números).` };
      }
      const limpia = { letra: m.letra, toma: m.toma, v: m.v };
      if (m.mano === 'Left' || m.mano === 'Right') limpia.mano = m.mano;
      limpias.push(limpia);
    }
    const letras = [...new Set(limpias.map(m => m.letra))];
    const tomas = new Set(limpias.map(m => m.toma)).size;
    return { ok: true, muestras: limpias, letras, tomas };
  }

  /* ───────── Lector con suavizado ───────── */
  // leer(v) devuelve { letra, fraccion, dudosa, lejos, ... } o null si no hay ejemplos.
  //   letra   la ganadora de los últimos cuadros, o null si «no se parece a nada»
  //   dudosa  ganó con menos del 60 % de los últimos cuadros
  //   lejos   la forma está más lejos de lo habitual de cualquier ejemplo
  // Y, para el diagnóstico, lo de ESTE cuadro sin suavizar:
  //   cercana la letra del ejemplo más parecido · dmin su distancia
  //   umbral  la distancia a partir de la cual el cuadro cuenta como «?»
  // v es SIEMPRE el vector de 63 de vectorizar(): el lector lo pasa a su
  // representación (opciones.representacion; por defecto, la de la app).
  function crearLector(muestras, opciones) {
    opciones = opciones || {};
    const nombre = opciones.representacion || REPRESENTACION;
    const rep = representacion(nombre);
    const pool = enRepresentacion(muestras, nombre);
    const tipica = pool.length ? distanciaTipica(pool) : null;
    const umbral = tipica ? tipica * FACTOR_LEJOS : null;
    let historial = [];
    function mirar(v) {
      const r = clasificar(rep.rasgos(v), pool, K, nombre);
      return { r, lejos: !!(umbral && r.dmin > umbral) };
    }
    return {
      get hayEjemplos() { return muestras.length > 0; },
      representacion: nombre,
      umbral,
      reiniciar() { historial = []; },
      leer(v) {
        if (!muestras.length) return null;
        const { r, lejos } = mirar(v);
        historial.push(lejos ? '?' : r.ranking[0].letra);
        if (historial.length > VENTANA) historial.shift();
        const cuenta = {};
        for (const l of historial) cuenta[l] = (cuenta[l] || 0) + 1;
        const [letra, n] = Object.entries(cuenta).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
        const fraccion = n / historial.length;
        const diag = { ranking: r.ranking, cercana: r.cercana, dmin: r.dmin, umbral, lejosCuadro: lejos };
        if (letra === '?') return { letra: null, fraccion, dudosa: true, lejos: true, ...diag };
        return { letra, fraccion, dudosa: fraccion < FRACCION_MIN, lejos: false, ...diag };
      }
    };
  }

  /* ───────── Confirmar una letra (sostenerla) ───────── */
  // Una letra se escribe cuando se sostiene CONFIRMAR_MS sin dudar. Para
  // repetir la misma letra (OO) hay que soltarla —otra letra, «?» o sin
  // mano— y volver a hacerla: así no se escribe sola mientras la mano reposa.
  function crearConfirmador(ms) {
    ms = ms || CONFIRMAR_MS;
    let candidata = null, desde = 0, bloqueada = null;
    return {
      // lectura = resultado de leer() o null; ahora = ms (performance.now())
      alimentar(lectura, ahora) {
        const letra = lectura && lectura.letra && !lectura.dudosa ? lectura.letra : null;
        if (letra === null) { candidata = null; bloqueada = null; return null; }
        if (letra === bloqueada) return null;
        bloqueada = null;
        if (letra !== candidata) { candidata = letra; desde = ahora; return null; }
        if (ahora - desde >= ms) { bloqueada = letra; candidata = null; return { letra }; }
        return null;
      },
      progreso(ahora) { return candidata ? Math.min(1, (ahora - desde) / ms) : 0; },
      get candidata() { return candidata; },
      reiniciar() { candidata = null; bloqueada = null; }
    };
  }

  /* ───────── Medir (misma regla que el Laboratorio) ───────── */
  function tomasDe(muestras, letra) { return new Set(muestras.filter(m => m.letra === letra).map(m => m.toma)).size; }

  // opciones.representacion  'posiciones' | 'angulos' (por defecto, la de la app)
  // opciones.minTomas        tomas que necesita una letra para medirse (2 en el
  //                          Laboratorio; 3 al enseñar dentro de PinchDraw)
  function medir(muestras, opciones) {
    opciones = opciones || {};
    const minTomas = opciones.minTomas || MIN_TOMAS;
    const nombre = opciones.representacion || REPRESENTACION;
    const letras = [...new Set(muestras.map(m => m.letra))];
    const validas = letras.filter(l => tomasDe(muestras, l) >= minTomas);
    const faltan = letras.filter(l => tomasDe(muestras, l) < minTomas);
    if (validas.length < 2) return { ok: false, letras, validas, faltan, error: `Hacen falta al menos 2 letras con ${minTomas} tomas cada una.` };
    const pool = enRepresentacion(muestras, nombre);
    const sinToma = poolsSinToma(pool);
    const conf = {}, total = {}, porToma = {};
    for (const f of validas) { conf[f] = {}; for (const c of letras) conf[f][c] = 0; total[f] = 0; }
    for (const s of pool) {
      if (!validas.includes(s.letra)) continue;
      const r = clasificar(s.v, sinToma.get(s.toma), K, nombre);   // fuera la toma entera
      const leyo = r.ranking[0].letra;
      conf[s.letra][leyo]++;
      total[s.letra]++;
      const t = porToma[s.toma] || (porToma[s.toma] = { toma: s.toma, letra: s.letra, cuadros: 0, aciertos: 0 });
      t.cuadros++; if (leyo === s.letra) t.aciertos++;
    }
    let aciertos = 0, n = 0; const pares = [];
    for (const f of validas) {
      aciertos += conf[f][f]; n += total[f];
      for (const c of letras) if (c !== f && conf[f][c]) pares.push({ hizo: f, leyo: c, p: conf[f][c] / total[f] });
    }
    pares.sort((a, b) => b.p - a.p);
    const tomas = Object.values(porToma);
    return {
      ok: true, representacion: nombre, letras, validas, faltan, matriz: conf, total, cuadros: n,
      acierto: aciertos / n, pares,
      alarmas: pares.filter(x => x.p > UMBRAL_ALARMA),
      // Por toma: una toma «se acierta» si la mayoría de sus cuadros se leen bien.
      tomas, aciertoTomas: tomas.filter(t => t.aciertos * 2 > t.cuadros).length / tomas.length
    };
  }
  /* ───────── Entre sesiones (lo que pasa en vivo) ───────── */
  // Medido el 6 dic 2026: dentro de una sesión todo daba 100 %, pero las C/O
  // de un día leídas con las de otro día sólo se leían bien el 15 %. «Cada
  // toma contra las demás» mide contra tomas del MISMO día (misma luz, misma
  // postura) y eso no es lo que pasa al usar la app otro día.
  //
  // De qué sesión es una toma, por su nombre:
  //   «C-20261206-200249-3»  página de regrabar  → «20261206-200249»
  //   «C-1795406675467»      Laboratorio / app   → el día (UTC) de esa marca
  // Si el nombre no dice nada, la toma es su propia sesión (nunca se mezcla).
  function sesionDeToma(toma) {
    const t = String(toma);
    let m = t.match(/^[^-]+-(\d{8}-\d{6})-\d+$/);
    if (m) return m[1];
    m = t.match(/^[^-]+-(\d{12,14})$/);
    if (m) { const d = new Date(+m[1]); if (!isNaN(d)) return d.toISOString().slice(0, 10).replace(/-/g, ''); }
    return 'toma:' + t;
  }
  // Cada sesión se lee con un lector hecho SÓLO con las otras sesiones, con
  // «?» como en la app. Cuentan sólo las letras que tienen al menos otra
  // sesión con la que compararse. Por cuadro y sin suavizar.
  function medirEntreSesiones(muestras, opciones) {
    opciones = opciones || {};
    const nombre = opciones.representacion || REPRESENTACION;
    const pool = enRepresentacion(muestras, nombre).map(m => Object.assign({}, m, { sesion: sesionDeToma(m.toma) }));
    const sesionesDe = {};
    for (const m of pool) (sesionesDe[m.letra] = sesionesDe[m.letra] || new Set()).add(m.sesion);
    const letras = Object.keys(sesionesDe).filter(l => sesionesDe[l].size >= 2).sort();
    const porLetra = {}; let n = 0, bien = 0, q = 0;
    for (const ses of new Set(pool.map(m => m.sesion))) {
      const prueba = pool.filter(m => m.sesion === ses && letras.includes(m.letra));
      if (!prueba.length) continue;
      const resto = pool.filter(m => m.sesion !== ses), tipica = distanciaTipica(resto);
      for (const s of prueba) {
        const r = clasificar(s.v, resto, K, nombre);
        const leyo = tipica && r.dmin > tipica * FACTOR_LEJOS ? '?' : r.ranking[0].letra;
        const e = porLetra[s.letra] || (porLetra[s.letra] = { n: 0, bien: 0, q: 0, leyo: {} });
        e.n++; n++; e.leyo[leyo] = (e.leyo[leyo] || 0) + 1;
        if (leyo === s.letra) { e.bien++; bien++; } else if (leyo === '?') { e.q++; q++; }
      }
    }
    return {
      letras, sesiones: [...new Set(pool.map(m => m.sesion))].filter(x => !x.startsWith('toma:')).sort(),
      cuadros: n, acierto: n ? bien / n : null, interrogantes: n ? q / n : null, porLetra
    };
  }

  function poolsSinToma(pool) {
    const m = new Map();
    for (const t of new Set(pool.map(x => x.toma))) m.set(t, pool.filter(x => x.toma !== t));
    return m;
  }
  function vecinoMasCercano(v, pool, nombre) {
    const ve = representacion(nombre).espejo(v);
    let mejor = Infinity;
    for (const m of pool) mejor = Math.min(mejor, dist2(v, m.v), dist2(ve, m.v));
    return Math.sqrt(mejor);
  }

  // ¿Cuántas veces dice «?» con una seña que SÍ conoce, y cuántas con una que no?
  //   falsos      cada toma contra un lector hecho con las DEMÁS tomas (con su
  //               propio umbral): fracción de sus cuadros que salen «?». Por
  //               cuadro, sin suavizar: más estricto que en vivo.
  //   verdaderos  cada letra contra un lector SIN esa letra: fracción de sus
  //               cuadros que salen «?» (lo que se quiere es que sea alta).
  // Margen entre dos letras (p. ej. O frente a C): para cada cuadro de la
  // letra A, distancia a la B más cercana ÷ distancia a la A más cercana de
  // OTRA toma. Mediana de todos. > 1: la A queda más cerca de sí misma que de
  // la B; cuanto más alto, más separadas. Sirve cuando la confusión ya es 0 %
  // y no puede bajar más, pero sí puede quedar más o menos al límite.
  function margenEntre(muestras, letraA, letraB, opciones) {
    opciones = opciones || {};
    const nombre = opciones.representacion || REPRESENTACION;
    const pool = enRepresentacion(muestras, nombre), esp = representacion(nombre).espejo;
    const B = pool.filter(m => m.letra === letraB), cocientes = [];
    for (const s of pool) {
      if (s.letra !== letraA) continue;
      const se = esp(s.v);
      let dA = Infinity, dB = Infinity;
      for (const m of pool) {
        if (m.letra === letraA && m.toma !== s.toma) dA = Math.min(dA, dist2(s.v, m.v), dist2(se, m.v));
      }
      for (const m of B) dB = Math.min(dB, dist2(s.v, m.v), dist2(se, m.v));
      if (dA < Infinity && dB < Infinity && dA > 0) cocientes.push(Math.sqrt(dB / dA));
    }
    cocientes.sort((x, y) => x - y);
    return cocientes.length ? cocientes[cocientes.length >> 1] : null;
  }

  function medirInterrogantes(muestras, opciones) {
    opciones = opciones || {};
    const minTomas = opciones.minTomas || MIN_TOMAS;
    const nombre = opciones.representacion || REPRESENTACION;
    const pool = enRepresentacion(muestras, nombre);
    const letras = [...new Set(pool.map(m => m.letra))];
    const validas = letras.filter(l => tomasDe(pool, l) >= minTomas);
    let nF = 0, falsos = 0; const porLetra = {};
    for (const t of new Set(pool.filter(m => validas.includes(m.letra)).map(m => m.toma))) {
      const resto = pool.filter(m => m.toma !== t), tipica = distanciaTipica(resto);
      if (!tipica) continue;
      for (const s of pool.filter(m => m.toma === t)) {
        const q = vecinoMasCercano(s.v, resto, nombre) > tipica * FACTOR_LEJOS;
        nF++; if (q) falsos++;
        const e = porLetra[s.letra] || (porLetra[s.letra] = { n: 0, q: 0 }); e.n++; if (q) e.q++;
      }
    }
    let nV = 0, verdaderos = 0;
    if (letras.length >= 3) for (const l of letras) {
      const resto = pool.filter(m => m.letra !== l), tipica = distanciaTipica(resto);
      if (!tipica) continue;
      for (const s of pool.filter(m => m.letra === l)) { nV++; if (vecinoMasCercano(s.v, resto, nombre) > tipica * FACTOR_LEJOS) verdaderos++; }
    }
    return {
      representacion: nombre,
      falsos: nF ? falsos / nF : null, cuadrosFalsos: nF,
      falsosPorLetra: Object.fromEntries(Object.entries(porLetra).map(([l, e]) => [l, e.q / e.n])),
      verdaderos: nV ? verdaderos / nV : null, cuadrosVerdaderos: nV
    };
  }

  /* ───────── Enseñar letras dentro de PinchDraw ───────── */
  // Una toma: cuenta atrás 3-2-1, 3 s de grabación y se guarda. Sólo cuentan
  // los cuadros NUEVOS de MediaPipe con la mano a la vista; si son menos de
  // MIN_CUADROS_TOMA, la toma no se guarda y se dice por qué.
  //   actualizar(ahora, cuadro)  cuadro = { v, mano } o null (sin mano / sin
  //   cuadro nuevo). Devuelve la fase: 'libre', 'cuenta' (con segundos),
  //   'grabando' (con progreso y cuadros) o, una sola vez, 'hecha' con la toma.
  function crearGrabadora(opciones) {
    opciones = opciones || {};
    const cuentaMs = opciones.cuentaMs !== undefined ? opciones.cuentaMs : CUENTA_MS;
    const grabarMs = opciones.grabarMs !== undefined ? opciones.grabarMs : GRABAR_MS;
    const minCuadros = opciones.minCuadros !== undefined ? opciones.minCuadros : MIN_CUADROS_TOMA;
    let fase = 'libre', letra = null, desde = 0, id = null, cuadros = [];
    return {
      get fase() { return fase; },
      get letra() { return letra; },
      empezar(l, ahora, idToma) {
        if (fase !== 'libre' || typeof l !== 'string' || !l || l.length > 3) return false;
        letra = l; desde = ahora; id = idToma || `${l}-${Date.now()}`; cuadros = []; fase = 'cuenta';
        return true;
      },
      cancelar() { fase = 'libre'; cuadros = []; },
      actualizar(ahora, cuadro) {
        if (fase === 'libre') return { fase };
        if (fase === 'cuenta') {
          const queda = cuentaMs - (ahora - desde);
          if (queda > 0) return { fase, letra, segundos: Math.ceil(queda / 1000), progreso: 1 - queda / cuentaMs };
          fase = 'grabando'; desde += cuentaMs;
        }
        const t = ahora - desde;
        if (t < grabarMs) {
          if (cuadro && Array.isArray(cuadro.v) && cuadro.v.length === LARGO_VECTOR) {
            cuadros.push({ letra, toma: id, mano: cuadro.mano === 'Left' ? 'Left' : 'Right', v: cuadro.v });
          }
          return { fase, letra, cuadros: cuadros.length, progreso: Math.max(0, t) / grabarMs };
        }
        fase = 'libre';
        const ok = cuadros.length >= minCuadros;
        const hecha = {
          fase: 'hecha', letra, toma: id, ok, cuadros: cuadros.length, muestras: ok ? cuadros : [],
          motivo: ok ? null : `Sólo ${cuadros.length} cuadros con la mano a la vista (hacen falta ${minCuadros}). Repite la toma con la mano entera dentro de la imagen.`
        };
        cuadros = [];
        return hecha;
      }
    };
  }

  // Cuántas tomas tiene cada letra y cuántas le faltan para poder leerla.
  function resumenTomas(muestras, minTomas) {
    minTomas = minTomas || MIN_TOMAS_ENSENAR;
    const por = new Map();
    for (const m of muestras) {
      if (!por.has(m.letra)) por.set(m.letra, { letra: m.letra, tomas: new Set(), cuadros: 0 });
      const e = por.get(m.letra); e.tomas.add(m.toma); e.cuadros++;
    }
    const lista = [...por.values()]
      .map(e => ({ letra: e.letra, tomas: e.tomas.size, cuadros: e.cuadros, faltan: Math.max(0, minTomas - e.tomas.size) }))
      .sort((a, b) => a.letra.localeCompare(b.letra));
    const listas = lista.filter(e => !e.faltan).map(e => e.letra);
    return { lista, listas, incompletas: lista.filter(e => e.faltan), puedeLeer: listas.length >= 2, minTomas };
  }
  // Sólo las letras que ya tienen sus tomas: una letra a medias no se lee.
  function soloCompletas(muestras, minTomas) {
    const listas = new Set(resumenTomas(muestras, minTomas).listas);
    return muestras.filter(m => listas.has(m.letra));
  }
  // Añade tomas sin duplicar: una toma ya guardada (misma letra y nombre) se salta.
  function fusionarTomas(actuales, nuevas) {
    const clave = m => m.letra + '\u0000' + m.toma;
    const vistas = new Set(actuales.map(clave)), anadidas = new Set(), repetidas = new Set();
    const muestras = actuales.slice();
    for (const m of nuevas) {
      const c = clave(m);
      if (vistas.has(c)) { repetidas.add(c); continue; }
      anadidas.add(c); muestras.push(m);
    }
    return { muestras, anadidas: anadidas.size, repetidas: repetidas.size };
  }
  function ultimaToma(muestras, letra) {
    for (let i = muestras.length - 1; i >= 0; i--) if (muestras[i].letra === letra) return muestras[i].toma;
    return null;
  }
  function quitarToma(muestras, letra, toma) { return muestras.filter(m => !(m.letra === letra && m.toma === toma)); }
  // Mismo formato que exporta el Laboratorio: lo leen validarEjemplos() y
  // herramientas/generar_senas_base.js.
  function exportarTomas(muestras, fecha) {
    return {
      version: 1, origen: 'PinchDraw · Enseñar letra', fecha: fecha || new Date().toISOString(),
      letras: [...new Set(muestras.map(m => m.letra))].sort(),
      muestras: muestras.map(m => ({ letra: m.letra, toma: m.toma, mano: m.mano === 'Left' ? 'Left' : 'Right', v: m.v }))
    };
  }

  /* ───────── La cámara ───────── */
  // Lo que se le PIDE a la cámara, en un solo sitio: lo usan la app y la
  // página de regrabar. Es «ideal», no «exact»: una cámara que no da 1280×720
  // entrega lo que tenga y todo sigue funcionando (la vectorización usa el
  // tamaño REAL del vídeo, y el diagnóstico lo enseña).
  // Ojo: las señas base (datos/senas/ejemplos_base_SFS_2026-11-09.json) se
  // grabaron a 640×480 en el Laboratorio. Lo que cambie al pasar a 1280×720 no
  // se ha medido: las letras se regrabarán con esta cámara.
  const CAMARA = Object.freeze({ ancho: 1280, alto: 720 });
  // Opciones del modelo de manos de MediaPipe: las mismas en la app y en la
  // página de regrabar, para que las tomas salgan del mismo detector. (La app
  // puede bajar modelComplexity a 0 si va lenta: ver calidadAdaptativa.)
  const OPCIONES_MANOS = Object.freeze({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.75, minTrackingConfidence: 0.6 });
  // ── Celular ──────────────────────────────────────────────────────
  // En un teléfono se pide menos: 640×480 (el detector de MediaPipe reduce la
  // imagen igual, así que más píxeles sólo cuestan tiempo de subida y FPS) y la
  // cámara FRONTAL de forma explícita (algunos teléfonos abren la trasera). El
  // umbral para ACEPTAR una mano baja a 0,5: con la luz y la cámara de un
  // teléfono la mano real a menudo no llegaba a 0,75 y no aparecía. Eso sólo
  // decide si hay mano; los 21 puntos salen del mismo modelo (modelComplexity
  // igual), así que las señas base se comparan igual.
  const CAMARA_MOVIL = Object.freeze({ ancho: 640, alto: 480 });
  const OPCIONES_MANOS_MOVIL = Object.freeze({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
  // nav/ventana se pasan para poder probarlo sin navegador.
  function esMovil(nav, ventana) {
    nav = nav || (typeof navigator !== 'undefined' ? navigator : {});
    ventana = ventana || (typeof window !== 'undefined' ? window : null);
    if (nav.userAgentData && typeof nav.userAgentData.mobile === 'boolean' && nav.userAgentData.mobile) return true;
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent || '')) return true;
    // iPad con «versión de escritorio»: táctil y sin ratón, con pantalla de tableta.
    try {
      const tactil = ventana && ventana.matchMedia && ventana.matchMedia('(pointer: coarse)').matches && !ventana.matchMedia('(any-pointer: fine)').matches;
      const lado = ventana && ventana.screen ? Math.min(ventana.screen.width, ventana.screen.height) : Infinity;
      return !!tactil && lado <= 1024;
    } catch (e) { return false; }
  }
  function opcionesManos(movil) {
    return (movil === undefined ? esMovil() : movil) ? OPCIONES_MANOS_MOVIL : OPCIONES_MANOS;
  }
  function restriccionesCamara(deviceId, movil) {
    movil = movil === undefined ? esMovil() : movil;
    const c = movil ? CAMARA_MOVIL : CAMARA;
    const video = { width: { ideal: c.ancho }, height: { ideal: c.alto } };
    // `exact` en el dispositivo a propósito: sin él el navegador puede devolver otra cámara.
    if (deviceId) video.deviceId = { exact: deviceId };
    else if (movil) video.facingMode = 'user';
    return video;
  }

  /* ───────── De la imagen de la cámara a la pantalla ───────── */
  // El vídeo se pinta con object-fit: contain («letterbox»): entero, sin
  // deformar y sin recortar, centrado, con barras negras donde sobre pantalla.
  // Los puntos de MediaPipe (0..1 sobre el vídeo) pasan a píxeles con esta
  // MISMA cuenta, espejados como el vídeo. Es la ÚNICA transformación
  // vídeo→pantalla: la usan el esqueleto, el origen de las bolitas y la pinza.
  //   escala = mín(anchoPantalla / anchoVídeo, altoPantalla / altoVídeo)
  //   dx, dy = la mitad de lo que sobra (el ancho de cada barra)
  function encajar(videoW, videoH, ancho, alto) {
    if (!(videoW > 0 && videoH > 0 && ancho > 0 && alto > 0)) return null;
    const escala = Math.min(ancho / videoW, alto / videoH);
    return { escala, dx: (ancho - videoW * escala) / 2, dy: (alto - videoH * escala) / 2, videoW, videoH, ancho, alto };
  }
  function aPantalla(p, t, espejado) {
    const x = espejado === false ? p.x : 1 - p.x;
    return { x: t.dx + x * t.videoW * t.escala, y: t.dy + p.y * t.videoH * t.escala };
  }

  /* ───────── Pulgar e índice ───────── */
  // Distancia punta del pulgar (4) – punta del índice (8) en el vector de 63,
  // que ya está normalizado por el tamaño de la mano (muñeca → nudillo medio
  // = 1). En la O tiene que ser pequeña (círculo cerrado) y en la C, grande.
  function aperturaPulgarIndice(v) {
    return Math.hypot(v[12] - v[24], v[13] - v[25], v[14] - v[26]);
  }

  /* ───────── Agarrar bolitas con la pinza ───────── */
  // Pulgar e índice juntos = pinza. Se agarra una bolita SÓLO si la pinza se
  // CIERRA encima de ella; si se cierra fuera, no agarra nada aunque luego
  // pase por encima (así hacer una O delante de la mesa no arrastra bolitas:
  // la O de la base tiene una apertura de 0,27, por encima de PINZA_CIERRA).
  // Histéresis: se cierra por debajo de 0,20 y se abre por encima de 0,35,
  // para que el temblor de la mano no la suelte y la vuelva a agarrar.
  const PINZA_CIERRA = 0.20, PINZA_ABRE = 0.35;
  //   alimentar(apertura, punto, circulos)
  //     apertura  aperturaPulgarIndice(v), o null si no hay mano
  //     punto     dónde está la pinza en la pantalla {x, y}
  //     circulos  las bolitas en pantalla [{x, y, r}]
  //   devuelve null o {tipo:'agarra'|'mueve'|'suelta', indice, dx, dy}
  //   (dx, dy: cuánto se movió la pinza desde que agarró)
  function crearAgarre(opciones) {
    opciones = opciones || {};
    const cierra = opciones.cierra || PINZA_CIERRA, abre = opciones.abre || PINZA_ABRE;
    let agarrada = null, cerrada = false, desde = null;
    const soltar = () => { const ev = agarrada !== null ? { tipo: 'suelta', indice: agarrada } : null; agarrada = null; return ev; };
    return {
      get agarrada() { return agarrada; },
      get cerrada() { return cerrada; },
      reiniciar() { agarrada = null; cerrada = false; },
      alimentar(apertura, punto, circulos) {
        if (apertura === null || apertura === undefined || !punto) { cerrada = false; return soltar(); }
        if (!cerrada && apertura < cierra) {
          cerrada = true;
          let mejor = null, dm = Infinity;
          (circulos || []).forEach((c, i) => { const d = Math.hypot(c.x - punto.x, c.y - punto.y); if (d <= c.r && d < dm) { dm = d; mejor = i; } });
          if (mejor === null) return null;
          agarrada = mejor; desde = { x: punto.x, y: punto.y };
          return { tipo: 'agarra', indice: mejor, dx: 0, dy: 0 };
        }
        if (cerrada && apertura > abre) { cerrada = false; return soltar(); }
        if (agarrada !== null) return { tipo: 'mueve', indice: agarrada, dx: punto.x - desde.x, dy: punto.y - desde.y };
        return null;
      }
    };
  }

  // Conexiones del esqueleto de MediaPipe (pares de puntos).
  const CONEXIONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20]];

  // Esqueletos de referencia de la profesora de LSP (8 nov 2026): los 21
  // puntos en píxeles de UNA foto por letra. Copiados del Laboratorio de señas
  // (Laboratorio señas/index.html, const REFERENCIAS). Son una guía visual, no
  // ejemplos: no entran en el lector ni en ninguna medida.
  const REFERENCIAS_PROFESORA = {"A":{"p":[[171,934],[241,938],[315,873],[352,802],[389,756],[297,790],[329,741],[300,791],[272,834],[247,768],[282,713],[254,787],[233,835],[194,756],[224,707],[208,786],[194,831],[135,754],[164,720],[165,773],[160,804]],"texto":"Puño cerrado con el pulgar estirado hacia arriba, pegado al costado del índice."},"C":{"p":[[42,1247],[158,1257],[233,1227],[292,1204],[350,1175],[196,1046],[268,957],[323,980],[347,1027],[166,1024],[234,910],[305,929],[335,990],[130,1013],[192,891],[272,911],[312,960],[95,1022],[168,931],[239,931],[285,956]],"texto":"Mano curvada en forma de C: el índice doblado sobre el pulgar, con un hueco entre ellos."},"H":{"p":[[-51,1230],[-20,1141],[76,1100],[170,1129],[234,1171],[78,1125],[232,1134],[319,1155],[393,1172],[93,1200],[254,1212],[353,1229],[428,1238],[93,1264],[202,1248],[191,1227],[160,1216],[85,1310],[157,1280],[151,1250],[127,1234]],"texto":"Índice y medio estirados y juntos, apuntando de lado (horizontal). Los demás dedos doblados.","nota":"En la foto la muñeca quedó fuera del cuadro y MediaPipe casi no detectó la mano: al grabar, deja la mano entera dentro de la cámara."},"N":{"p":[[80,844],[168,844],[242,892],[252,967],[251,1028],[239,836],[252,969],[245,1044],[235,1101],[162,836],[185,1002],[186,1092],[181,1156],[93,859],[128,1008],[138,1007],[138,980],[40,892],[80,1006],[97,1001],[100,971]],"texto":"Índice y medio estirados y juntos, apuntando hacia ABAJO. Es la misma forma que la H, girada."},"O":{"p":[[162,1078],[228,1063],[291,1029],[333,1010],[357,985],[237,875],[319,843],[355,898],[355,948],[201,869],[303,838],[345,900],[347,949],[171,881],[269,848],[312,912],[314,962],[147,912],[229,896],[273,938],[286,976]],"texto":"Las yemas de los dedos tocan la del pulgar y forman un círculo cerrado."}};

  /* ───────── De letras a fórmula ───────── */
  // En señas no hay mayúsculas ni minúsculas: «NA» puede ser Na (sodio) y «CO»
  // puede ser CO (monóxido) o Co (cobalto). Se devuelven TODAS las lecturas
  // posibles y se marca la ambigüedad en vez de elegir en silencio.
  const SIMBOLOS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr ' +
    'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir ' +
    'Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og')
    .split(' ');
  const SET_SIMBOLOS = new Set(SIMBOLOS.map(s => s.toUpperCase()));
  const SUB = '₀₁₂₃₄₅₆₇₈₉';
  const subindice = n => String(n).split('').map(d => SUB[+d]).join('');

  function interpretaciones(texto) {
    const t = String(texto || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!t) return { ok: false, error: 'No hay letras todavía.' };
    if (/^[0-9]/.test(t)) return { ok: false, error: 'Una fórmula empieza por un elemento, no por un número.' };
    // Se parte en tramos «letras» y «números»; cada tramo de letras se
    // descompone en símbolos de 1 o 2 letras.
    const partes = t.match(/[A-Z]+|[0-9]+/g);
    let lecturas = [[]];
    for (let i = 0; i < partes.length; i++) {
      const p = partes[i];
      if (/^[0-9]/.test(p)) {
        const n = parseInt(p, 10);
        lecturas = lecturas.map(l => { const c = l.slice(); c[c.length - 1] = { ...c[c.length - 1], n }; return c; });
        continue;
      }
      const descomp = descomponer(p);
      if (!descomp.length) {
        // ¿Falta sólo la letra siguiente? «A» sola no es un elemento, pero «AL» es Al.
        const ult = p[p.length - 1], resto = p.slice(0, -1);
        const esFinal = i === partes.length - 1;
        const empiezan = SIMBOLOS.filter(x => x.length === 2 && x[0] === ult);
        if (esFinal && empiezan.length && (!resto || descomponer(resto).length))
          return { ok: false, incompleto: true, error: `«${ult}» sola no es un elemento; con la letra siguiente puede formar uno (${empiezan.slice(0, 3).join(', ')}…).` };
        return { ok: false, error: `«${p}» no se puede leer como elementos.` };
      }
      const nuevas = [];
      for (const l of lecturas) for (const d of descomp) { nuevas.push(l.concat(d.map(s => ({ simbolo: s, n: 1 })))); if (nuevas.length > 50) break; }
      lecturas = nuevas;
    }
    const lista = lecturas.map(l => ({
      elementos: l,
      texto: l.map(e => e.simbolo + (e.n > 1 ? subindice(e.n) : '')).join(''),
      dosLetras: l.filter(e => e.simbolo.length === 2).length
    })).sort((a, b) => a.dosLetras - b.dosLetras);
    // sin repetidos con el mismo texto
    const vistos = new Set(); const unicas = lista.filter(x => !vistos.has(x.texto) && vistos.add(x.texto));
    return { ok: true, principal: unicas[0], alternativas: unicas.slice(1), ambigua: unicas.length > 1 };
  }
  // Qué alternativas se ENSEÑAN al lado de la lectura principal. Con
  // fórmulas largas las combinaciones se disparan (OCNHHOCNOO daba 19) y la
  // lista deja de ayudar: sólo con 4 letras o menos, y como mucho 3.
  const MAX_ALTERNATIVAS = 3, MAX_LETRAS_ALTERNATIVAS = 4;
  function alternativasVisibles(texto) {
    const letras = String(texto || '').toUpperCase().replace(/[^A-Z]/g, '').length;
    if (!letras || letras > MAX_LETRAS_ALTERNATIVAS) return [];
    const r = interpretaciones(texto);
    return r.ok && r.ambigua ? r.alternativas.slice(0, MAX_ALTERNATIVAS).map(a => a.texto) : [];
  }
  function descomponer(letras) {
    const memo = new Map();
    function rec(i) {
      if (i === letras.length) return [[]];
      if (memo.has(i)) return memo.get(i);
      const salida = [];
      if (SET_SIMBOLOS.has(letras[i])) for (const r of rec(i + 1)) salida.push([letras[i], ...r]);
      if (i + 1 < letras.length && SET_SIMBOLOS.has(letras.slice(i, i + 2))) {
        const s = letras[i] + letras[i + 1].toLowerCase();
        for (const r of rec(i + 2)) salida.push([s, ...r]);
      }
      const corta = salida.slice(0, 50);
      memo.set(i, corta); return corta;
    }
    return rec(0).map(l => l.map(s => s.length === 1 ? s : s));
  }

  /* ───────── De lo deletreado a bolitas ───────── */
  // Colores y nombres: los MISMOS que Explosive Lab (src/lib/elementos.json,
  // colores CPK), para que un elemento se vea igual en todo QUIMERA.
  const BOLITAS = {"H":{"color":"#ffffff","nombre":"Hidrógeno"},"He":{"color":"#d9ffff","nombre":"Helio"},"Li":{"color":"#cc80ff","nombre":"Litio"},"Be":{"color":"#c2ff00","nombre":"Berilio"},"B":{"color":"#ffb5b5","nombre":"Boro"},"C":{"color":"#909090","nombre":"Carbono"},"N":{"color":"#3050ff","nombre":"Nitrógeno"},"O":{"color":"#ff0d0d","nombre":"Oxígeno"},"F":{"color":"#90e050","nombre":"Flúor"},"Na":{"color":"#ab5cf2","nombre":"Sodio"},"Mg":{"color":"#8aff00","nombre":"Magnesio"},"Al":{"color":"#bfa6a6","nombre":"Aluminio"},"Si":{"color":"#f0c8a0","nombre":"Silicio"},"P":{"color":"#ff8000","nombre":"Fósforo"},"S":{"color":"#ffff30","nombre":"Azufre"},"Cl":{"color":"#1ff01f","nombre":"Cloro"}};
  const COLOR_OTRO = '#b8c4d6';   // elementos que Explosive Lab no trae
  const MAX_BOLITAS = 12;

  // Una bolita por átomo de la lectura principal: «H2O» → H, H, O. Si la
  // última letra todavía no forma un elemento («NAOHA»), va al final como
  // bolita PENDIENTE: se ve que se espera otra letra, no se inventa un átomo.
  function bolitas(texto) {
    const t = String(texto || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const r = interpretaciones(t);
    const lista = [];
    const ponerAtomos = lectura => { for (const e of lectura.principal.elementos) for (let k = 0; k < e.n && lista.length < MAX_BOLITAS; k++) lista.push({ simbolo: e.simbolo }); };
    if (r.ok) ponerAtomos(r);
    else if (r.incompleto) {
      const previa = interpretaciones(t.slice(0, -1));
      if (previa.ok) ponerAtomos(previa);
      lista.push({ simbolo: t[t.length - 1], pendiente: true });
    }
    return lista.slice(0, MAX_BOLITAS).map(b => {
      const d = b.pendiente ? null : BOLITAS[b.simbolo];
      return { simbolo: b.simbolo, pendiente: !!b.pendiente, color: d ? d.color : COLOR_OTRO, nombre: d ? d.nombre : null };
    });
  }

  return {
    vectorizar, espejo, clasificar, sesionDeToma, medirEntreSesiones, distanciaTipica, validarEjemplos, bolitas, BOLITAS,
    rasgosAngulos, espejoAngulos, REPRESENTACIONES, REPRESENTACION, enRepresentacion,
    crearLector, crearConfirmador, medir, medirInterrogantes, margenEntre, interpretaciones, PESO_PINZA,
    crearGrabadora, resumenTomas, soloCompletas, fusionarTomas, ultimaToma, quitarToma, exportarTomas,
    CAMARA, CAMARA_MOVIL, restriccionesCamara, OPCIONES_MANOS, OPCIONES_MANOS_MOVIL, esMovil, opcionesManos, encajar, aPantalla, aperturaPulgarIndice, CONEXIONES, REFERENCIAS_PROFESORA,
    crearAgarre, PINZA_CIERRA, PINZA_ABRE,
    alternativasVisibles,
    AJUSTES: {
      K, VENTANA, FRACCION_MIN, FACTOR_LEJOS, PERCENTIL_HABITUAL, UMBRAL_ALARMA, MIN_TOMAS, LARGO_VECTOR, LARGO_ANGULOS,
      MAX_MUESTRAS, CONFIRMAR_MS, CUENTA_MS, GRABAR_MS, MIN_CUADROS_TOMA, MIN_TOMAS_ENSENAR,
      MAX_ALTERNATIVAS, MAX_LETRAS_ALTERNATIVAS
    }
  };
}));
