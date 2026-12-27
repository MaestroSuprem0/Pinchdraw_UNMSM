/*
 * Reacciones de nivel escolar con vista molecular.
 *
 * La lente sigue el estilo de la titulación de Quimera Labs, pero aquí cada
 * dibujo es UNA molécula (no una porción de mmol): los números de la tabla se
 * pueden contar en la pantalla.
 *
 * Dos partes:
 *   1. La cuenta (sin DOM): balance, quién se acaba primero, átomos antes y
 *      después. La prueba test/reacciones_escolares.js la carga desde Node.
 *   2. La vista: el canvas y el panel. Lee docs/reacciones_escolares.js, que
 *      genera herramientas/generar_reacciones_escolares.py.
 *
 * El movimiento es ilustrativo. Lo que sí es exacto: qué átomo acaba dónde.
 */
(function (raiz, fabrica) {
  if (typeof module !== 'undefined' && module.exports) module.exports = fabrica();
  else raiz.PinchReacciones = fabrica();
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  // ── 1. La cuenta ────────────────────────────────────────────────────
  /** Cuántas veces puede ocurrir la reacción y qué sobra. n = cantidad de cada reactivo. */
  function cuenta(rx, n) {
    const veces = Math.min(...rx.reactivos.map((r, i) => Math.floor(n[i] / r.coef)));
    const razon = rx.reactivos.map((r, i) => n[i] / r.coef);
    const min = Math.min(...razon), justo = razon.every(q => q === min);
    return {
      veces,
      quedan: rx.reactivos.map((r, i) => n[i] - r.coef * veces),
      salen: rx.productos.map(p => p.coef * veces),
      // El que se acaba primero. Si están en la proporción justa, ninguno.
      limitante: justo ? -1 : razon.indexOf(min),
      justo
    };
  }

  /** Las partículas que hay en la lente al empezar. */
  function particulasIniciales(rx, n) {
    return rx.reactivos.flatMap((r, i) => Array(n[i]).fill(r.particulas).flat());
  }

  /** Aplica una reacción a una lista de partículas. null si no hay con qué. */
  function reaccionar(rx, lista) {
    const resto = lista.slice();
    for (const k of rx.evento.de) {
      const i = resto.indexOf(k);
      if (i < 0) return null;
      resto.splice(i, 1);
    }
    return resto.concat(rx.evento.a);
  }

  /** {C: 4, H: 16, …} de una lista de partículas. */
  function atomos(datos, lista) {
    const c = {};
    lista.forEach(k => datos.especies[k].atomos.forEach(a => { c[a[0]] = (c[a[0]] || 0) + 1; }));
    return c;
  }

  const ecuacion = rx => {
    const lado = l => l.map(x => (x.coef > 1 ? x.coef + ' ' : '') + x.f).join(' + ');
    return lado(rx.reactivos) + ' → ' + lado(rx.productos);
  };

  /** La primera reacción que usa esa molécula como reactivo (por su SMILES del catálogo). */
  function paraSmiles(datos, smiles) {
    return datos.reacciones.find(rx => rx.reactivos.some(r => r.smiles && r.smiles === smiles)) || null;
  }

  // ── 2. La vista ─────────────────────────────────────────────────────
  const R = 160;                                    // radio de la lente, en px lógicos
  const COLOR = {                                   // claro / base · radio en Å
    H: ['#ffffff', '#b9b6b0', 0.42], C: ['#8a94a3', '#39414d', 0.62], O: ['#ff9a93', '#c0262f', 0.62],
    N: ['#a9c2ff', '#2f57c9', 0.62], Na: ['#dcc2ff', '#7b3fc4', 0.80], Cl: ['#a8f5c2', '#17a35c', 0.95]
  };
  const T = { junta: 900, cambia: 1000, suelta: 500 };   // ms de cada fase
  const NOMBRE_ATOMO = { H: 'hidrógeno', C: 'carbono', O: 'oxígeno', N: 'nitrógeno', Na: 'sodio', Cl: 'cloro' };
  const suave = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const tope = (v, a, b) => Math.max(a, Math.min(b, v));

  function montar(caja, datos) {
    const quieto = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const radio = {};                               // radio de cada especie, en Å
    for (const k in datos.especies)
      radio[k] = Math.max(...datos.especies[k].atomos.map(a => Math.hypot(a[1], a[2]) + COLOR[a[0]][2]));

    caja.innerHTML = `
      <div class="re-familias" id="re-familias"></div>
      <div class="re-cuerpo">
        <div class="re-izq">
          <canvas id="re-lente" class="re-lente" role="img"></canvas>
          <div class="re-leyenda" id="re-leyenda"></div>
          <p class="re-escala">Cada dibujo es una molécula. En una gota de agua hay más de mil trillones.</p>
        </div>
        <div class="re-der">
          <h3 class="re-titulo" id="re-titulo"></h3>
          <div class="re-ecuacion" id="re-ecuacion"></div>
          <div class="re-cantidades" id="re-cantidades"></div>
          <div class="re-botones">
            <button type="button" class="re-boton principal" id="re-todas"></button>
            <button type="button" class="re-boton" id="re-una">Una sola vez</button>
            <button type="button" class="re-boton" id="re-reiniciar">↺ Empezar de nuevo</button>
          </div>
          <p class="re-estado" id="re-estado" role="status" aria-live="polite"></p>
          <table class="re-tabla"><thead id="re-cab"></thead><tbody id="re-filas"></tbody></table>
          <div class="re-limite">
            <div><span>Se acaba primero (reactivo limitante)</span><b id="re-limitante"></b></div>
            <div class="exceso"><span>Sobra (en exceso)</span><b id="re-exceso"></b></div>
          </div>
        </div>
      </div>
      <div class="re-atomos">
        <h4>¿Se perdió algún átomo?</h4>
        <table class="re-tabla"><thead id="re-acab"></thead><tbody id="re-afilas"></tbody></table>
        <p id="re-averedicto"></p>
      </div>
      <div class="re-texto">
        <h4>¿Qué pasa aquí?</h4><p id="re-que"></p>
        <p><b>Energía:</b> <span id="re-energia"></span> <b>Para empezar:</b> <span id="re-arranque"></span></p>
        <p id="re-dato"></p>
        <p class="re-ojo" id="re-ojo"></p>
        <p class="re-nota">El movimiento es una ilustración: en la realidad todo va muchísimo más rápido y en varios pasos. Lo que sí es exacto es con quién acaba cada átomo.</p>
      </div>`;
    const $ = id => caja.querySelector('#' + id);
    const lienzo = $('re-lente'), cx = lienzo.getContext && lienzo.getContext('2d');

    let rx, n, parts, evento, hechas, porHacer, escala, ondas, corriendo = false, previo = 0;
    let reloj = 0;                                  // ms de animación, no de pared: pestaña oculta = parado

    // Los botones de reacción, por familias.
    Object.entries(datos.familias).forEach(([clave, nombre]) => {
      const grupo = document.createElement('div');
      grupo.className = 're-familia';
      grupo.innerHTML = `<span>${nombre}</span><div></div>`;
      datos.reacciones.filter(x => x.familia === clave).forEach(x => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 're-chip'; b.dataset.rx = x.id;
        b.textContent = x.emoji + ' ' + x.corto; b.title = x.titulo;
        b.addEventListener('click', () => {
          elegir(x.id);
          // En un celular apaisado la lente queda debajo de los botones: se baja hasta ella.
          if (innerHeight < 520 && lienzo.scrollIntoView) lienzo.scrollIntoView({ block: 'start', behavior: quieto ? 'auto' : 'smooth' });
        });
        grupo.lastChild.appendChild(b);
      });
      $('re-familias').appendChild(grupo);
    });

    function elegir(id) {
      rx = datos.reacciones.find(x => x.id === id) || datos.reacciones[0];
      n = rx.inicio.slice();
      caja.querySelectorAll('.re-chip').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.rx === rx.id)));
      $('re-titulo').textContent = rx.emoji + ' ' + rx.titulo;
      $('re-ecuacion').textContent = ecuacion(rx);
      $('re-que').textContent = rx.que;
      $('re-energia').textContent = rx.energia;
      $('re-arranque').textContent = rx.arranque;
      $('re-dato').textContent = '💡 ' + rx.dato;
      $('re-ojo').textContent = rx.ojo ? '⚠ ' + rx.ojo : '';
      $('re-ojo').hidden = !rx.ojo;
      lienzo.setAttribute('aria-label', 'Moléculas de la reacción ' + ecuacion(rx));
      const cont = $('re-cantidades');
      cont.innerHTML = '';
      rx.reactivos.forEach((r, i) => {
        const fila = document.createElement('div');
        fila.className = 're-paso';
        fila.innerHTML = `<span><b>${r.f}</b> ${r.nombre}</span>
          <button type="button" class="re-mas" aria-label="Quitar una de ${r.nombre}">−</button>
          <output>${n[i]}</output>
          <button type="button" class="re-mas" aria-label="Poner una más de ${r.nombre}">+</button>`;
        const [menos, mas] = fila.querySelectorAll('button');
        const poner = v => {
          n[i] = tope(v, 0, rx.max[i]);
          fila.querySelector('output').textContent = n[i];
          menos.disabled = n[i] <= 0; mas.disabled = n[i] >= rx.max[i];
          reiniciar();
        };
        menos.addEventListener('click', () => poner(n[i] - 1));
        mas.addEventListener('click', () => poner(n[i] + 1));
        mas.disabled = n[i] >= rx.max[i];
        cont.appendChild(fila);
      });
      reiniciar();
    }

    function azar(r) { const a = Math.random() * 6.2832, d = Math.sqrt(Math.random()) * Math.max(0, R - r); return [R + Math.cos(a) * d, R + Math.sin(a) * d]; }
    function nueva(k, x, y, rot) {
      return { k, x, y, rot: rot === undefined ? Math.random() * 6.2832 : rot, vx: 0, vy: 0, r: radio[k] * escala };
    }

    function reiniciar() {
      const lista = particulasIniciales(rx, n);
      // Que quepan: la suma de las áreas ocupa como mucho un tercio de la lente,
      // contando también con lo que ocuparán los productos.
      const despues = [];
      let l = lista; while (l) { despues.push(l); l = reaccionar(rx, l); }
      const area = Math.max(1, ...despues.map(x => x.reduce((s, k) => s + radio[k] * radio[k], 0)));
      escala = Math.min(17, Math.sqrt(0.36 * R * R / area));
      parts = []; ondas = []; evento = null; hechas = 0; porHacer = 0;
      lista.map(k => nueva(k, 0, 0)).sort((a, b) => b.r - a.r).forEach(p => {
        // Se prueban sitios y se queda el más despejado: así no nacen encimadas.
        let mejor = null;
        for (let i = 0; i < 40; i++) {
          const [x, y] = azar(p.r + 4);
          const libre = parts.reduce((m, q) => Math.min(m, Math.hypot(q.x - x, q.y - y) - q.r - p.r), 99);
          if (!mejor || libre > mejor[2]) mejor = [x, y, libre];
        }
        p.x = mejor[0]; p.y = mejor[1]; parts.push(p);
      });
      panel();
      if (!corriendo) dibujar(0);
    }

    // ── Una reacción: juntar → cambiar de pareja → soltar ──
    function huecos(lista, x, y) {                  // reparte partículas en corro alrededor de (x, y)
      const rs = lista.map(k => radio[k] * escala + 1), total = rs.reduce((a, b) => a + b, 0);
      if (rs.length === 1) return [{ x, y }];
      if (rs.length === 2) return [{ x: x - rs[1], y }, { x: x + rs[0], y }];
      const c = Math.max(total / Math.PI, ...rs) * 1.08;
      let a = -Math.PI / 2;
      return rs.map((r, i) => {
        const paso = 2 * Math.PI * r / total; if (i) a += paso / 2;
        const p = { x: x + Math.cos(a) * c, y: y + Math.sin(a) * c }; a += paso / 2; if (!i) a = -Math.PI / 2 + paso / 2;
        return p;
      });
    }
    const alcance = l => Math.max(...huecos(l, 0, 0).map((p, i) => Math.hypot(p.x, p.y) + radio[l[i]] * escala));

    function empezarEvento(ahora) {
      const libres = parts.slice(), usan = [];
      for (const k of rx.evento.de) {
        const cand = libres.filter(p => p.k === k);
        if (!cand.length) return false;
        const ref = usan[0] || cand[Math.floor(Math.random() * cand.length)];
        cand.sort((a, b) => Math.hypot(a.x - ref.x, a.y - ref.y) - Math.hypot(b.x - ref.x, b.y - ref.y));
        usan.push(cand[0]); libres.splice(libres.indexOf(cand[0]), 1);
      }
      let x = usan.reduce((s, p) => s + p.x, 0) / usan.length, y = usan.reduce((s, p) => s + p.y, 0) / usan.length;
      const ancho = Math.max(alcance(rx.evento.de), alcance(rx.evento.a));
      const lim = Math.max(0, R - ancho - 5), d = Math.hypot(x - R, y - R);
      if (d > lim) { x = R + (x - R) / d * lim; y = R + (y - R) / d * lim; }
      const giro = a => ((a + Math.PI) % 6.2832 + 6.2832) % 6.2832 - Math.PI;
      evento = { t0: ahora, x, y, ancho, usan,
        desde: usan.map(p => ({ x: p.x, y: p.y, rot: giro(p.rot) })),
        va: huecos(rx.evento.de, x, y), sale: huecos(rx.evento.a, x, y) };
      usan.forEach(p => { p.ocupada = true; });
      return true;
    }
    const sitio = (k, i, h, rot) => {
      const a = datos.especies[k].atomos[i], c = Math.cos(rot || 0), s = Math.sin(rot || 0);
      return [h.x + (a[1] * c - a[2] * s) * escala, h.y + (a[1] * s + a[2] * c) * escala];
    };

    function terminarEvento() {
      parts = parts.filter(p => !p.ocupada);
      rx.evento.a.forEach((k, i) => {
        const h = evento.sale[i], p = nueva(k, h.x, h.y, 0), d = Math.hypot(h.x - evento.x, h.y - evento.y) || 1;
        p.vx = (h.x - evento.x) / d * 60; p.vy = (h.y - evento.y) / d * 60; p.brilla = 1;
        parts.push(p);
      });
      ondas.push({ x: evento.x, y: evento.y, r: evento.ancho, t: 0 });
      evento = null; hechas++; porHacer--;
      panel();
    }

    function paso(dt) {
      reloj += dt * 1000;
      if (!evento && porHacer > 0 && !empezarEvento(reloj)) porHacer = 0;
      if (evento) {
        const t = reloj - evento.t0, prisa = quieto ? 0.02 : 1;
        const k = suave(tope(t / (T.junta * prisa), 0, 1));
        evento.usan.forEach((p, i) => {
          p.x = evento.desde[i].x + (evento.va[i].x - evento.desde[i].x) * k;
          p.y = evento.desde[i].y + (evento.va[i].y - evento.desde[i].y) * k;
          p.rot = evento.desde[i].rot * (1 - k);
        });
        evento.f = tope((t / prisa - T.junta) / T.cambia, 0, 1);
        if (t > (T.junta + T.cambia + T.suelta) * prisa) terminarEvento();
      }
      if (!quieto) for (const p of parts) if (!p.ocupada) {
        p.vx = (p.vx + (Math.random() - 0.5) * 420 * dt) * 0.97; p.vy = (p.vy + (Math.random() - 0.5) * 420 * dt) * 0.97;
        p.x += p.vx * dt; p.y += p.vy * dt; p.rot += (p.vx - p.vy) * dt * 0.02;
      }
      // Que no se tapen, y que dejen sitio a la que está reaccionando.
      for (let v = 0; v < 2; v++) {
        for (let i = 0; i < parts.length; i++) {
          const a = parts[i]; if (a.ocupada) continue;
          for (let j = i + 1; j < parts.length; j++) {
            const b = parts[j]; if (b.ocupada) continue;
            const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 0.01, falta = a.r + b.r + 2 - d;
            if (falta > 0) { const q = falta / d / 2 * 0.6; a.x -= dx * q; a.y -= dy * q; b.x += dx * q; b.y += dy * q; }
          }
          if (evento) { const dx = a.x - evento.x, dy = a.y - evento.y, d = Math.hypot(dx, dy) || 0.01, falta = evento.ancho + a.r + 3 - d;
            if (falta > 0) { a.x += dx / d * falta * 0.12; a.y += dy / d * falta * 0.12; } }
          const ax = a.x - R, ay = a.y - R, d = Math.hypot(ax, ay), lim = R - a.r - 4;
          if (d > lim) { a.x = R + ax / d * lim; a.y = R + ay / d * lim; a.vx *= -0.4; a.vy *= -0.4; }
        }
      }
      for (const p of parts) if (p.brilla) p.brilla = Math.max(0, p.brilla - dt / 1.6);
      ondas.forEach(o => { o.t += dt; }); ondas = ondas.filter(o => o.t < 0.6);
    }

    // ── Dibujo ──
    function bola(el, x, y, alfa) {
      const [claro, base, ra] = COLOR[el], r = ra * escala;
      const g = cx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.15, x, y, r);
      g.addColorStop(0, claro); g.addColorStop(0.65, base); g.addColorStop(1, '#1b1420');
      cx.globalAlpha = alfa; cx.fillStyle = g; cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill();
      if (r >= 6.5) {
        cx.fillStyle = el === 'H' ? '#26211c' : '#fff'; cx.font = `700 ${Math.min(13, r * 1.05)}px system-ui,sans-serif`;
        cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(el, x, y + 0.5);
      }
      cx.globalAlpha = 1;
    }
    function palo([x0, y0], [x1, y1], orden, alfa) {
      const d = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / d, ny = (x1 - x0) / d, sep = escala * 0.26;
      cx.globalAlpha = alfa; cx.strokeStyle = '#5b6675'; cx.lineWidth = Math.max(1.4, escala * 0.16);
      for (let i = 0; i < orden; i++) {
        const o = (i - (orden - 1) / 2) * sep;
        cx.beginPath(); cx.moveTo(x0 + nx * o, y0 + ny * o); cx.lineTo(x1 + nx * o, y1 + ny * o); cx.stroke();
      }
      cx.globalAlpha = 1;
    }
    function carga(k, xy, alfa) {                   // + o − junto al átomo que la lleva
      datos.especies[k].atomos.forEach((a, i) => {
        if (!a[3]) return;
        const r = COLOR[a[0]][2] * escala, x = xy[i][0] + r * 0.85, y = xy[i][1] - r * 0.85;
        cx.globalAlpha = alfa; cx.fillStyle = '#15212c'; cx.beginPath(); cx.arc(x, y, 5, 0, 7); cx.fill();
        cx.fillStyle = '#fff'; cx.font = '700 10px system-ui,sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle';
        cx.fillText(a[3] > 0 ? '+' : '−', x, y + 0.5); cx.globalAlpha = 1;
      });
    }
    function molecula(k, xy, alfa) {
      const e = datos.especies[k];
      e.enlaces.forEach(([i, j, o]) => palo(xy[i], xy[j], o, alfa));
      e.atomos.forEach((a, i) => bola(a[0], xy[i][0], xy[i][1], alfa));
      carga(k, xy, alfa);
    }
    function halo(x, y, r, color, alfa, grosor) {
      cx.globalAlpha = alfa; cx.strokeStyle = color; cx.lineWidth = grosor;
      cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.stroke(); cx.globalAlpha = 1;
    }

    function dibujar(ahora) {
      if (!cx) return;
      const d = Math.min(window.devicePixelRatio || 1, 2);
      if (lienzo.width !== R * 2 * d) { lienzo.width = lienzo.height = R * 2 * d; }
      cx.setTransform(d, 0, 0, d, 0, 0); cx.clearRect(0, 0, R * 2, R * 2);
      const g = cx.createRadialGradient(R, R * 0.8, 10, R, R, R);
      g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#dfeaf1');
      cx.fillStyle = g; cx.beginPath(); cx.arc(R, R, R, 0, 7); cx.fill();

      const fin = hechas > 0 && !evento && !porHacer && !puede();
      for (const p of parts) if (!p.ocupada) {
        const mira = rx.espectadores.includes(p.k);
        if (p.brilla) halo(p.x, p.y, p.r + 3, '#0b8f6c', p.brilla * 0.8, 2.4);
        else if (fin && !mira && rx.evento.de.includes(p.k) && !rx.evento.a.includes(p.k))
          halo(p.x, p.y, p.r + 2, '#c2276f', 0.45 + 0.3 * Math.sin(ahora / 260 + p.x), 2.4);
        molecula(p.k, datos.especies[p.k].atomos.map((_, i) => sitio(p.k, i, p, p.rot)), mira ? 0.6 : 1);
      }
      if (evento) {
        const f = evento.f || 0, q = suave(tope((f - 0.15) / 0.7, 0, 1));
        halo(evento.x, evento.y, evento.ancho + 3, '#2f8fc4', 0.35, 1.6);
        const de = rx.evento.de.map((k, i) => datos.especies[k].atomos.map((_, j) => sitio(k, j, evento.usan[i], evento.usan[i].rot)));
        const a = rx.evento.a.map((k, i) => datos.especies[k].atomos.map((_, j) => {
          const fin = sitio(k, j, evento.sale[i]), [p0, a0] = rx.evento.mapa[i][j], ini = de[p0][a0];
          return [ini[0] + (fin[0] - ini[0]) * q, ini[1] + (fin[1] - ini[1]) * q];
        }));
        // Los enlaces viejos se borran, los átomos viajan, los nuevos aparecen.
        const viejo = 1 - tope(f / 0.25, 0, 1), nuevo = tope((f - 0.75) / 0.25, 0, 1);
        if (viejo > 0) {
          const pos = de.map(fila => fila.slice());
          rx.evento.mapa.forEach((fila, i) => fila.forEach(([p0, a0], j) => { pos[p0][a0] = a[i][j]; }));
          rx.evento.de.forEach((k, i) => datos.especies[k].enlaces.forEach(([x, y, o]) => palo(pos[i][x], pos[i][y], o, viejo)));
        }
        rx.evento.a.forEach((k, i) => datos.especies[k].enlaces.forEach(([x, y, o]) => nuevo && palo(a[i][x], a[i][y], o, nuevo)));
        rx.evento.a.forEach((k, i) => datos.especies[k].atomos.forEach((at, j) => bola(at[0], a[i][j][0], a[i][j][1], 1)));
        if (nuevo) rx.evento.a.forEach((k, i) => carga(k, a[i], nuevo));
        else if (!f) rx.evento.de.forEach((k, i) => carga(k, de[i], 1));
      }
      ondas.forEach(o => halo(o.x, o.y, o.r + o.t * 40, '#2f8fc4', 1 - o.t / 0.6, 2.2));
      cx.strokeStyle = '#15212c'; cx.lineWidth = 3; cx.beginPath(); cx.arc(R, R, R - 1.5, 0, 7); cx.stroke();
    }

    // ── Panel ──
    const minis = {};
    function miniatura(k) {                         // la misma molécula de la lente, en pequeño
      if (minis[k]) return minis[k];
      const e = datos.especies[k], m = Math.max(radio[k], 1.3) + 0.15;
      return (minis[k] = `<svg viewBox="${-m} ${-m} ${2 * m} ${2 * m}" aria-hidden="true">`
        + e.enlaces.map(([i, j]) => `<line x1="${e.atomos[i][1]}" y1="${e.atomos[i][2]}" x2="${e.atomos[j][1]}" y2="${e.atomos[j][2]}" stroke="#5b6675" stroke-width=".2"/>`).join('')
        + e.atomos.map(a => `<circle cx="${a[1]}" cy="${a[2]}" r="${COLOR[a[0]][2]}" fill="${COLOR[a[0]][1]}"/>`).join('') + '</svg>');
    }
    const lista = () => parts.map(p => p.k);
    const puede = () => !!reaccionar(rx, lista());

    function panel() {
      const c = cuenta(rx, n), hay = lista();
      const celdas = (v, et) => `<tr><th scope="row">${et}</th>${v.map(x => `<td>${x}</td>`).join('')}</tr>`;
      const todos = rx.reactivos.concat(rx.productos), nr = rx.reactivos.length;
      const rep = f => rx.productos.filter(p => p.f === f).length > 1;
      $('re-cab').innerHTML = `<tr><th>Moléculas</th>${todos.map((x, i) =>
        `<th scope="col" class="${i < nr ? '' : 'sale'}">${rep(x.f) ? x.nombre : x.f}</th>`).join('')}</tr>`;
      const cambia = todos.map((x, i) => { const v = x.coef * hechas; return !v ? '0' : (i < nr ? '−' : '+') + v; });
      $('re-filas').innerHTML =
        celdas(todos.map((_, i) => i < nr ? n[i] : 0), 'Al empezar') +
        celdas(cambia, 'Ha cambiado') +
        celdas(todos.map((x, i) => i < nr ? n[i] - x.coef * hechas : x.coef * hechas), 'Hay ahora').replace('<tr>', '<tr class="total">');

      const nom = i => rx.reactivos[i].f, sobra = c.quedan.map((q, i) => q ? `${q} de ${nom(i)}` : '').filter(Boolean);
      const falta = n.some(x => x === 0), uno = rx.reactivos.length === 1;
      $('re-limitante').textContent = falta ? '—' : uno ? nom(0) + ' (es el único)' : c.justo ? 'Ninguno: están justos' : nom(c.limitante);
      $('re-exceso').textContent = falta ? '—' : sobra.length ? sobra.join(' y ') : 'Nada';

      // Contar los átomos de lo que hay DIBUJADO, no volver a hacer la cuenta.
      const antes = atomos(datos, particulasIniciales(rx, n)), ahora = atomos(datos, hay);
      const els = Object.keys(NOMBRE_ATOMO).filter(e => antes[e] || ahora[e]);
      $('re-acab').innerHTML = `<tr><th>Átomos</th>${els.map(e => `<th scope="col">${e} · ${NOMBRE_ATOMO[e]}</th>`).join('')}</tr>`;
      $('re-afilas').innerHTML = celdas(els.map(e => antes[e] || 0), 'Al empezar') + celdas(els.map(e => ahora[e] || 0), 'Ahora');
      const igual = els.every(e => antes[e] === ahora[e]);
      $('re-averedicto').textContent = !els.length ? 'Pon alguna molécula para empezar.'
        : !igual ? 'Aquí falla algo: la cuenta no cuadra.'
        : hechas ? 'Ninguno: son los mismos átomos, con otras parejas. Por eso la masa no cambia.'
        : 'Haz la reacción y compara las dos filas.';

      const cuentas = {};
      hay.forEach(k => { cuentas[k] = (cuentas[k] || 0) + 1; });
      const orden = [...new Set(rx.reactivos.flatMap(r => r.particulas).concat(rx.productos.flatMap(p => p.particulas)))];
      $('re-leyenda').innerHTML = orden.map(k => {
        const e = datos.especies[k], mira = rx.espectadores.includes(k);
        return `<span>${miniatura(k)}<span>${e.nombre} ${e.f} <b>${cuentas[k] || 0}</b>${mira ? ' · sólo mira' : ''}</span></span>`;
      }).join('');
      estado(c, falta);
    }

    function estado(c, falta) {
      const listo = puede(), ocupado = !!evento || porHacer > 0;
      $('re-todas').textContent = ocupado ? '⏸ Parar' : '▶ Que reaccionen';
      $('re-todas').disabled = !ocupado && !listo;
      $('re-una').disabled = ocupado || !listo;
      const dichas = hechas === 1 ? 'Ha ocurrido 1 vez.' : `Ha ocurrido ${hechas} veces.`;
      $('re-estado').textContent = falta ? 'Falta uno de los reactivos: así no puede pasar nada.'
        : ocupado ? 'Mira el círculo azul: se sueltan y cambian de pareja.'
        : !listo && !hechas ? 'No alcanza para una reacción completa. Pon más moléculas.'
        : !listo ? `${dichas} ${c.quedan.some(q => q) ? 'Lo rosado sobró: ya no tiene con quién reaccionar.' : 'Se usó todo.'}`
        : hechas ? `${dichas} Todavía puede seguir.` : 'Cambia las cantidades y prueba qué sobra.';
    }

    $('re-todas').addEventListener('click', () => { porHacer = porHacer > 0 || evento ? (evento ? 1 : 0) : Infinity; panel(); });
    $('re-una').addEventListener('click', () => { porHacer = 1; panel(); });
    $('re-reiniciar').addEventListener('click', reiniciar);

    function bucle(ahora) {
      if (!corriendo) return;
      const dt = Math.min(0.05, (ahora - previo) / 1000 || 0); previo = ahora;
      const antes = porHacer;
      paso(dt); dibujar(ahora);
      if (porHacer !== antes) panel();
      requestAnimationFrame(bucle);
    }
    elegir(datos.reacciones[0].id);
    return {
      elegir,
      /** Sólo gasta CPU con la ventana abierta. */
      encender() { if (!corriendo) { corriendo = true; previo = performance.now(); requestAnimationFrame(bucle); } },
      apagar() { corriendo = false; },
      estado: () => ({ id: rx.id, n: n.slice(), hechas, hay: lista(), corriendo, evento: !!evento }),
      /** Adelanta la animación sin esperar (para las pruebas). */
      avanzar(ms) { for (let i = 0; i < ms; i += 16) paso(0.016); panel(); }
    };
  }

  return { cuenta, particulasIniciales, reaccionar, atomos, ecuacion, paraSmiles, montar };
});
