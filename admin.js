/* admin.js — panel de métricas de la landing (carga diferida).
 *
 * Se abre con Ctrl+Alt+Shift+P y pide contraseña. La verificación es local:
 * PBKDF2-SHA256 con sal e iteraciones (config abajo). No hay cuentas ni
 * servidores de autenticación; la sesión desbloqueada dura 30 minutos y se
 * guarda solo en sessionStorage.
 *
 * Los datos viven en Firestore (colección prometeo_eventos) con lectura
 * pública para que este panel, sin SDK ni login, pueda leerlos. Es una
 * protección por contraseña disuasoria, no un control de acceso fuerte:
 * quien conozca el nombre de la colección puede leer los eventos crudos.
 * No se guarda IP ni identidad, así que el dato expuesto es agregable y anónimo.
 */
(function () {
  'use strict';

  var CONFIG = {
    proyecto: 'cathub-p2p',
    clave: 'AIzaSyDdkNAV1PBjXgFOdBqZ9BxGWnjNcFrtRBw',
    coleccion: 'prometeo_eventos',
    limite: 3000,
    iteraciones: 210000,
    sal: 'GtoYlulbDpHNaWfm6xF+gQ==',
    hash: '5pDDpDwRh5Gen262Ao3qIRCXyEaQMzWixjj+ltGnBNA=',
    sesionMin: 30
  };

  var CLAVE_SESION = 'prometeo_admin_sesion';
  var CLAVE_INTENTOS = 'prometeo_admin_intentos';
  var CLAVE_SIN_MEDIR = 'prometeo_sin_metricas';

  var raiz = null;
  var datos = [];
  var rangoDias = 30;
  var cargando = false;
  var intentos = [];

  // ---------- utilidades criptográficas ----------

  function b64aBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesAB64(bytes) {
    var texto = '';
    for (var i = 0; i < bytes.length; i += 1) texto += String.fromCharCode(bytes[i]);
    return btoa(texto);
  }

  function derivar(clave) {
    if (!window.crypto || !window.crypto.subtle) {
      return Promise.reject(new Error('El navegador no permite validar la contraseña aquí (hace falta HTTPS).'));
    }
    var codificador = new TextEncoder();
    return crypto.subtle.importKey('raw', codificador.encode(clave), 'PBKDF2', false, ['deriveBits'])
      .then(function (material) {
        return crypto.subtle.deriveBits({
          name: 'PBKDF2',
          salt: b64aBytes(CONFIG.sal),
          iterations: CONFIG.iteraciones,
          hash: 'SHA-256'
        }, material, 256);
      })
      .then(function (bits) { return bytesAB64(new Uint8Array(bits)); });
  }

  function iguales(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    var diferencia = 0;
    for (var i = 0; i < a.length; i += 1) diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diferencia === 0;
  }

  // ---------- sesión e intentos ----------

  function sesionActiva() {
    try {
      return Number(sessionStorage.getItem(CLAVE_SESION) || 0) > Date.now();
    } catch (e) {
      return false;
    }
  }

  function abrirSesion() {
    try { sessionStorage.setItem(CLAVE_SESION, String(Date.now() + CONFIG.sesionMin * 60000)); } catch (e) {}
  }

  function cerrarSesion() {
    try { sessionStorage.removeItem(CLAVE_SESION); } catch (e) {}
  }

  function bloqueado() {
    var ahora = Date.now();
    intentos = intentos.filter(function (t) { return ahora - t < 120000; });
    return intentos.length >= 5;
  }

  function registrarIntento() {
    intentos.push(Date.now());
    try { localStorage.setItem(CLAVE_INTENTOS, JSON.stringify(intentos)); } catch (e) {}
  }

  function cargarIntentos() {
    try {
      var guardados = JSON.parse(localStorage.getItem(CLAVE_INTENTOS) || '[]');
      if (Array.isArray(guardados)) intentos = guardados.filter(function (t) { return typeof t === 'number'; });
    } catch (e) {}
  }

  function sinMedirEstaActivo() {
    try { return localStorage.getItem(CLAVE_SIN_MEDIR) === '1'; } catch (e) { return false; }
  }

  function ponerSinMedir(activo) {
    try {
      if (activo) localStorage.setItem(CLAVE_SIN_MEDIR, '1');
      else localStorage.removeItem(CLAVE_SIN_MEDIR);
    } catch (e) {}
  }

  // ---------- estilos (una sola vez) ----------

  function inyectarEstilos() {
    if (document.getElementById('pm-admin-estilos')) return;
    var estilo = document.createElement('style');
    estilo.id = 'pm-admin-estilos';
    estilo.textContent = [
      '.pm-admin{position:fixed;inset:0;z-index:9999;background:rgba(10,10,10,.82);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:24px;font-family:\'Inter\',system-ui,-apple-system,\'Segoe UI\',sans-serif;color:#ececec}',
      '.pm-admin *{box-sizing:border-box}',
      '.pm-login{width:100%;max-width:380px;background:#252526;border:1px solid #3a3a3a;border-radius:14px;padding:28px;box-shadow:0 20px 60px rgba(0,0,0,.5)}',
      '.pm-login h2{margin:0 0 6px;font-size:19px;letter-spacing:-.2px}',
      '.pm-login p{margin:0 0 18px;color:#9a9a9a;font-size:13px;line-height:1.5}',
      '.pm-login input{width:100%;padding:11px 12px;border-radius:8px;border:1px solid #3a3a3a;background:#1f1f1f;color:#ececec;font-size:14px;outline:none;font-family:inherit}',
      '.pm-login input:focus{border-color:#e07a3f;box-shadow:0 0 0 3px rgba(224,122,63,.18)}',
      '.pm-login button{width:100%;margin-top:14px;padding:11px 12px;border-radius:8px;border:0;background:#e07a3f;color:#1a1109;font-weight:600;font-size:14px;cursor:pointer;font-family:inherit}',
      '.pm-login button:hover{background:#c9662f;color:#fff}',
      '.pm-login button:disabled{opacity:.55;cursor:default}',
      '.pm-login .pm-cancelar{background:transparent;color:#9a9a9a;border:1px solid #3a3a3a;margin-top:8px;font-weight:500}',
      '.pm-login .pm-cancelar:hover{background:#2a2a2b;color:#ececec}',
      '.pm-error{min-height:18px;margin:10px 0 0!important;color:#ff8a7a!important;font-size:12px!important}',
      '.pm-pista{margin-top:14px!important;font-size:11px!important;color:#6e6e6e!important}',
      '.pm-panel{width:100%;max-width:1180px;height:100%;max-height:calc(100vh - 48px);display:flex;flex-direction:column;background:#1b1b1b;border:1px solid #3a3a3a;border-radius:14px;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,.6)}',
      '.pm-top{display:flex;align-items:center;gap:12px;justify-content:space-between;padding:14px 18px;border-bottom:1px solid #3a3a3a;background:#252526;flex-wrap:wrap}',
      '.pm-marca{display:flex;align-items:center;gap:9px;font-weight:600;font-size:14px}',
      '.pm-punto{width:9px;height:9px;border-radius:50%;background:#e07a3f;box-shadow:0 0 0 4px rgba(224,122,63,.15)}',
      '.pm-tag{font-family:\'JetBrains Mono\',monospace;font-size:10px;color:#e07a3f;background:rgba(224,122,63,.12);border:1px solid rgba(224,122,63,.3);padding:2px 6px;border-radius:4px}',
      '.pm-acciones{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.pm-acciones select,.pm-acciones button{font-family:inherit;font-size:12px;color:#c9c9c9;background:#1f1f1f;border:1px solid #3a3a3a;border-radius:7px;padding:7px 10px;cursor:pointer}',
      '.pm-acciones button:hover,.pm-acciones select:hover{color:#fff;border-color:#555}',
      '.pm-acciones .pm-cerrar{padding:7px 11px;font-size:16px;line-height:1}',
      '.pm-toggle{display:flex;align-items:center;gap:6px;font-size:11px;color:#9a9a9a;cursor:pointer;user-select:none}',
      '.pm-toggle input{accent-color:#e07a3f}',
      '.pm-cuerpo{padding:20px;overflow:auto;flex:1}',
      '.pm-estado{color:#9a9a9a;font-size:13px;padding:30px 4px;text-align:center}',
      '.pm-error-panel{color:#ff8a7a;background:rgba(255,90,70,.08);border:1px solid rgba(255,90,70,.25);border-radius:10px;padding:14px 16px;font-size:13px;line-height:1.6}',
      '.pm-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:18px}',
      '.pm-kpi{background:#252526;border:1px solid #3a3a3a;border-radius:10px;padding:14px 15px}',
      '.pm-kpi__et{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#9a9a9a}',
      '.pm-kpi__va{font-size:26px;font-weight:700;line-height:1.25;margin-top:2px;letter-spacing:-.5px}',
      '.pm-kpi__no{font-size:11px;color:#6e6e6e;margin-top:2px}',
      '.pm-rejilla{display:grid;grid-template-columns:1.35fr 1fr;gap:14px;margin-bottom:14px}',
      '@media (max-width:900px){.pm-rejilla{grid-template-columns:1fr}}',
      '.pm-caja{background:#252526;border:1px solid #3a3a3a;border-radius:10px;padding:14px 15px;min-width:0}',
      '.pm-caja h3{margin:0 0 12px;font-size:13px;font-weight:600;color:#ececec;display:flex;justify-content:space-between;align-items:baseline;gap:8px}',
      '.pm-caja h3 span{font-weight:400;font-size:11px;color:#6e6e6e}',
      '.pm-grafico{display:flex;align-items:flex-end;gap:3px;height:170px;padding-top:6px;overflow-x:auto;scrollbar-width:thin}',
      '.pm-dia{flex:1 0 6px;min-width:6px;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;height:100%}',
      '.pm-barra{width:100%;border-radius:3px 3px 0 0;background:#e07a3f;min-height:0;transition:opacity .15s}',
      '.pm-barra--clics{background:#6f6f6f}',
      '.pm-dia:hover .pm-barra{opacity:.75}',
      '.pm-eje{display:flex;justify-content:space-between;font-size:10px;color:#6e6e6e;margin-top:6px;gap:10px}',
      '.pm-leyenda{display:flex;gap:14px;font-size:11px;color:#9a9a9a;margin-top:4px}',
      '.pm-leyenda i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px;vertical-align:middle}',
      '.pm-tabla{width:100%;border-collapse:collapse;font-size:12.5px}',
      '.pm-tabla th{text-align:left;font-weight:500;color:#9a9a9a;font-size:11px;text-transform:uppercase;letter-spacing:.05em;padding:7px 6px;border-bottom:1px solid #3a3a3a}',
      '.pm-tabla td{padding:8px 6px;border-bottom:1px solid rgba(58,58,58,.55);color:#d6d6d6;vertical-align:top;word-break:break-word}',
      '.pm-tabla tr:last-child td{border-bottom:0}',
      '.pm-tabla td.num,.pm-tabla th.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.pm-vacio{color:#6e6e6e;font-size:12px;padding:12px 2px}',
      '.pm-nota{font-size:11px;color:#6e6e6e;line-height:1.6;margin-top:14px}'
    ].join('\n');
    document.head.appendChild(estilo);
  }

  // ---------- consulta a Firestore ----------

  function consultar() {
    var url = 'https://firestore.googleapis.com/v1/projects/' + CONFIG.proyecto +
      '/databases/(default)/documents:runQuery?key=' + CONFIG.clave;
    var cuerpo = {
      structuredQuery: {
        from: [{ collectionId: CONFIG.coleccion }],
        orderBy: [{ field: { fieldPath: 'ts' }, direction: 'DESCENDING' }],
        limit: CONFIG.limite
      }
    };
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo)
    }).then(function (respuesta) {
      if (!respuesta.ok) {
        throw new Error('Firestore respondió ' + respuesta.status + '. Si es 403, faltan las reglas de la colección.');
      }
      return respuesta.json();
    }).then(function (filas) {
      return (filas || []).map(function (fila) { return fila.document; }).filter(Boolean).map(function (doc) {
        var evento = {};
        var campos = doc.fields || {};
        Object.keys(campos).forEach(function (nombre) {
          var valor = campos[nombre];
          if (valor.integerValue != null) evento[nombre] = Number(valor.integerValue);
          else if (valor.booleanValue != null) evento[nombre] = valor.booleanValue;
          else if (valor.stringValue != null) evento[nombre] = valor.stringValue;
          else if (valor.doubleValue != null) evento[nombre] = Number(valor.doubleValue);
          else evento[nombre] = '';
        });
        return evento;
      });
    });
  }

  // ---------- agregación ----------

  function agrupar(lista, obtenerClave) {
    var mapa = new Map();
    lista.forEach(function (elemento) {
      var clave = obtenerClave(elemento) || '(sin dato)';
      mapa.set(clave, (mapa.get(clave) || 0) + 1);
    });
    return Array.from(mapa.entries()).sort(function (a, b) { return b[1] - a[1]; });
  }

  function filtrarPorRango(eventos, dias) {
    if (!dias) return eventos;
    var desde = Date.now() - dias * 86400000;
    return eventos.filter(function (evento) { return Number(evento.ts) >= desde; });
  }

  function porcentaje(parte, total) {
    if (!total) return '0%';
    return (parte / total * 100).toFixed(parte / total * 100 >= 10 ? 0 : 1) + '%';
  }

  function formatoNumero(valor) {
    return Number(valor || 0).toLocaleString('es');
  }

  function diasDelRango(dias, eventos) {
    var lista = [];
    var hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    if (dias) {
      for (var i = dias - 1; i >= 0; i -= 1) {
        var d = new Date(hoy.getTime() - i * 86400000);
        lista.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
      }
      return lista;
    }
    var conocidos = Array.from(new Set(eventos.map(function (e) { return e.dia; }).filter(Boolean))).sort();
    return conocidos.length ? conocidos : [];
  }

  // ---------- piezas de interfaz ----------

  function crear(etiqueta, clase, texto) {
    var elemento = document.createElement(etiqueta);
    if (clase) elemento.className = clase;
    if (texto != null) elemento.textContent = texto;
    return elemento;
  }

  function kpi(etiqueta, valor, nota) {
    var caja = crear('div', 'pm-kpi');
    caja.appendChild(crear('div', 'pm-kpi__et', etiqueta));
    caja.appendChild(crear('div', 'pm-kpi__va', valor));
    if (nota) caja.appendChild(crear('div', 'pm-kpi__no', nota));
    return caja;
  }

  function tabla(titulo, subtitulo, columnas, filas) {
    var caja = crear('div', 'pm-caja');
    var cabecera = crear('h3');
    cabecera.appendChild(crear('span', null, titulo));
    if (subtitulo) cabecera.appendChild(crear('span', null, subtitulo));
    caja.appendChild(cabecera);

    if (!filas.length) {
      caja.appendChild(crear('div', 'pm-vacio', 'Sin datos en este rango.'));
      return caja;
    }

    var t = crear('table', 'pm-tabla');
    var thead = document.createElement('thead');
    var filaCabecera = document.createElement('tr');
    columnas.forEach(function (columna) {
      var th = crear('th', columna.numero ? 'num' : null, columna.etiqueta);
      filaCabecera.appendChild(th);
    });
    thead.appendChild(filaCabecera);
    t.appendChild(thead);

    var tbody = document.createElement('tbody');
    filas.forEach(function (fila) {
      var tr = document.createElement('tr');
      columnas.forEach(function (columna) {
        tr.appendChild(crear('td', columna.numero ? 'num' : null, fila[columna.clave]));
      });
      tbody.appendChild(tr);
    });
    t.appendChild(tbody);
    caja.appendChild(t);
    return caja;
  }

  function graficoDias(dias, porDia) {
    var caja = crear('div', 'pm-caja');
    var cabecera = crear('h3');
    cabecera.appendChild(crear('span', null, 'Actividad por día'));
    cabecera.appendChild(crear('span', null, 'visitas y clics'));
    caja.appendChild(cabecera);

    var maximo = 1;
    dias.forEach(function (dia) {
      var datosDia = porDia[dia] || { visitas: 0, clics: 0 };
      maximo = Math.max(maximo, datosDia.visitas, datosDia.clics);
    });

    var contenedor = crear('div', 'pm-grafico');
    dias.forEach(function (dia) {
      var datosDia = porDia[dia] || { visitas: 0, clics: 0 };
      var columna = crear('div', 'pm-dia');
      columna.title = dia + ' · ' + datosDia.visitas + ' visitas · ' + datosDia.clics + ' clics';
      if (datosDia.visitas > 0) {
        var barraVisitas = crear('div', 'pm-barra');
        barraVisitas.style.height = Math.round(datosDia.visitas / maximo * 100) + '%';
        columna.appendChild(barraVisitas);
      }
      if (datosDia.clics > 0) {
        var barraClics = crear('div', 'pm-barra pm-barra--clics');
        barraClics.style.height = Math.round(datosDia.clics / maximo * 100) + '%';
        columna.appendChild(barraClics);
      }
      contenedor.appendChild(columna);
    });
    caja.appendChild(contenedor);

    var eje = crear('div', 'pm-eje');
    eje.appendChild(crear('span', null, dias[0] || ''));
    eje.appendChild(crear('span', null, dias[dias.length - 1] || ''));
    caja.appendChild(eje);

    var leyenda = crear('div', 'pm-leyenda');
    var v = crear('span');
    v.innerHTML = '<i style="background:#e07a3f"></i>Visitas';
    var c = crear('span');
    c.innerHTML = '<i style="background:#6f6f6f"></i>Clics';
    leyenda.appendChild(v);
    leyenda.appendChild(c);
    caja.appendChild(leyenda);
    return caja;
  }

  function pintarPanel() {
    if (!raiz) return;
    var cuerpo = raiz.querySelector('.pm-cuerpo');
    cuerpo.textContent = '';
    cuerpo.scrollTop = 0;

    if (cargando) {
      cuerpo.appendChild(crear('div', 'pm-estado', 'Cargando métricas…'));
      return;
    }

    var eventos = filtrarPorRango(datos, rangoDias);
    var visitas = eventos.filter(function (e) { return e.tipo === 'visita'; });
    var clics = eventos.filter(function (e) { return e.tipo === 'clic'; });
    var totalVisitas = visitas.length;
    var totalClics = clics.length;
    var nuevos = visitas.filter(function (e) { return e.nuevo === true; }).length;
    var ctr = totalVisitas ? (totalClics / totalVisitas * 100).toFixed(1) + '%' : '—';

    var kpis = crear('div', 'pm-kpis');
    kpis.appendChild(kpi('Visitas', formatoNumero(totalVisitas), totalVisitas ? nuevos + ' nuevas · ' + (totalVisitas - nuevos) + ' recurrentes' : 'sin datos'));
    kpis.appendChild(kpi('Clics', formatoNumero(totalClics), 'en CTA y cabecera'));
    kpis.appendChild(kpi('Clics / visita', ctr, 'intensidad de interés'));
    kpis.appendChild(kpi('Eventos cargados', formatoNumero(datos.length), 'límite ' + formatoNumero(CONFIG.limite)));
    cuerpo.appendChild(kpis);

    var dias = diasDelRango(rangoDias, eventos).sort();
    var porDia = {};
    dias.forEach(function (dia) { porDia[dia] = { visitas: 0, clics: 0 }; });
    eventos.forEach(function (evento) {
      if (!porDia[evento.dia]) porDia[evento.dia] = { visitas: 0, clics: 0 };
      if (evento.tipo === 'visita') porDia[evento.dia].visitas += 1;
      else if (evento.tipo === 'clic') porDia[evento.dia].clics += 1;
    });

    var renglon = crear('div', 'pm-rejilla');
    renglon.appendChild(graficoDias(dias, porDia));
    renglon.appendChild(tabla('Contexto', 'quién y desde dónde', [
      { clave: 'etiqueta', etiqueta: 'Dimensión' },
      { clave: 'eventos', etiqueta: 'Eventos', numero: true }
    ], contexto(visitas)));
    cuerpo.appendChild(renglon);

    var renglon2 = crear('div', 'pm-rejilla');
    var fuentes = agrupar(visitas, function (evento) {
      var medio = evento.medio ? ' · ' + evento.medio : '';
      var campania = evento.campania ? ' · ' + evento.campania : '';
      return (evento.origen || 'directo') + medio + campania;
    });
    renglon2.appendChild(tabla('Fuentes de tráfico', 'origen · medio · campaña', [
      { clave: 'fuente', etiqueta: 'Fuente' },
      { clave: 'visitas', etiqueta: 'Visitas', numero: true },
      { clave: 'cuota', etiqueta: '%', numero: true }
    ], fuentes.slice(0, 12).map(function (par) {
      return { fuente: par[0], visitas: formatoNumero(par[1]), cuota: porcentaje(par[1], totalVisitas) };
    })));

    var clicsPorElemento = agrupar(clics, function (evento) { return (evento.elemento || 'sin etiqueta') + (evento.destino ? ' → ' + evento.destino : ''); });
    renglon2.appendChild(tabla('Clics por elemento', 'qué se pulsa', [
      { clave: 'elemento', etiqueta: 'Elemento' },
      { clave: 'clics', etiqueta: 'Clics', numero: true },
      { clave: 'cuota', etiqueta: '%', numero: true }
    ], clicsPorElemento.slice(0, 12).map(function (par) {
      return { elemento: par[0], clics: formatoNumero(par[1]), cuota: porcentaje(par[1], totalClics) };
    })));
    cuerpo.appendChild(renglon2);

    var nota = crear('p', 'pm-nota');
    nota.textContent = 'Datos anónimos de primera parte: sin cookies, sin IP y sin terceros. Se guardan en Firestore (proyecto ' +
      CONFIG.proyecto + ') y este panel solo lee los últimos ' + formatoNumero(CONFIG.limite) +
      ' eventos. Actualizado: ' + new Date().toLocaleString('es') + '.';
    cuerpo.appendChild(nota);
  }

  function contexto(visitas) {
    var filas = [];
    function agregar(titulo, pares) {
      pares.slice(0, 3).forEach(function (par) {
        filas.push({ etiqueta: titulo + ': ' + par[0], eventos: formatoNumero(par[1]) });
      });
    }
    agregar('Idioma', agrupar(visitas, function (e) { return e.idioma; }));
    agregar('Zona', agrupar(visitas, function (e) { return e.zona; }));
    agregar('Pantalla', agrupar(visitas, function (e) { return e.pantalla; }));
    if (!filas.length) return [];
    return filas;
  }

  function descargarCsv() {
    var eventos = filtrarPorRango(datos, rangoDias);
    var columnas = ['tipo', 'dia', 'ts', 'origen', 'medio', 'campania', 'idioma', 'zona', 'pantalla', 'nuevo', 'elemento', 'destino'];
    var lineas = [columnas.join(',')];
    eventos.forEach(function (evento) {
      lineas.push(columnas.map(function (columna) {
        var valor = evento[columna] == null ? '' : String(evento[columna]);
        return '"' + valor.replace(/"/g, '""') + '"';
      }).join(','));
    });
    var blob = new Blob([lineas.join('\n')], { type: 'text/csv;charset=utf-8' });
    var enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(blob);
    enlace.download = 'prometeo-metricas-' + new Date().toISOString().slice(0, 10) + '.csv';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(function () { URL.revokeObjectURL(enlace.href); }, 1000);
  }

  // ---------- panel desbloqueado ----------

  function cargarDatos() {
    cargando = true;
    pintarPanel();
    consultar().then(function (eventos) {
      datos = eventos;
      cargando = false;
      pintarPanel();
    }).catch(function (error) {
      cargando = false;
      if (!raiz) return;
      var cuerpo = raiz.querySelector('.pm-cuerpo');
      cuerpo.textContent = '';
      var aviso = crear('div', 'pm-error-panel', 'No se pudieron leer las métricas. ' + error.message);
      cuerpo.appendChild(aviso);
    });
  }

  function montarPanel() {
    quitar();
    inyectarEstilos();

    var overlay = crear('div', 'pm-admin');
    overlay.id = 'pm-admin';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Panel de métricas de la landing');

    var panel = crear('div', 'pm-panel');
    var cabecera = crear('div', 'pm-top');

    var marca = crear('div', 'pm-marca');
    marca.appendChild(crear('span', 'pm-punto'));
    marca.appendChild(crear('span', null, 'Métricas de la landing'));
    marca.appendChild(crear('span', 'pm-tag', 'privado'));
    cabecera.appendChild(marca);

    var acciones = crear('div', 'pm-acciones');

    var etiquetaToggle = crear('label', 'pm-toggle');
    var check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = sinMedirEstaActivo();
    check.addEventListener('change', function () { ponerSinMedir(check.checked); });
    etiquetaToggle.appendChild(check);
    etiquetaToggle.appendChild(document.createTextNode('No medir mi navegador'));
    acciones.appendChild(etiquetaToggle);

    var selector = document.createElement('select');
    selector.setAttribute('aria-label', 'Rango de fechas');
    [[7, 'Últimos 7 días'], [30, 'Últimos 30 días'], [90, 'Últimos 90 días'], [0, 'Todo lo cargado']].forEach(function (opcion) {
      var o = document.createElement('option');
      o.value = String(opcion[0]);
      o.textContent = opcion[1];
      if (opcion[0] === rangoDias) o.selected = true;
      selector.appendChild(o);
    });
    selector.addEventListener('change', function () {
      rangoDias = Number(selector.value);
      pintarPanel();
    });
    acciones.appendChild(selector);

    var refrescar = crear('button', null, 'Refrescar');
    refrescar.type = 'button';
    refrescar.addEventListener('click', function () { cargarDatos(); });
    acciones.appendChild(refrescar);

    var csv = crear('button', null, 'CSV');
    csv.type = 'button';
    csv.title = 'Exportar los eventos del rango actual';
    csv.addEventListener('click', function () { descargarCsv(); });
    acciones.appendChild(csv);

    var bloquear = crear('button', null, 'Bloquear');
    bloquear.type = 'button';
    bloquear.addEventListener('click', function () {
      cerrarSesion();
      montarLogin('Sesión bloqueada. Introduce la contraseña de nuevo.');
    });
    acciones.appendChild(bloquear);

    var cerrar = crear('button', 'pm-cerrar', '×');
    cerrar.type = 'button';
    cerrar.setAttribute('aria-label', 'Cerrar panel');
    cerrar.addEventListener('click', quitar);
    acciones.appendChild(cerrar);

    cabecera.appendChild(acciones);
    panel.appendChild(cabecera);
    panel.appendChild(crear('div', 'pm-cuerpo'));
    overlay.appendChild(panel);
    overlay.addEventListener('click', function (evento) { if (evento.target === overlay) quitar(); });
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
    raiz = overlay;

    cargarDatos();
  }

  // ---------- login ----------

  function montarLogin(mensaje) {
    quitar();
    inyectarEstilos();
    cargarIntentos();

    var overlay = crear('div', 'pm-admin');
    overlay.id = 'pm-admin';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Acceso al panel de métricas');

    var formulario = document.createElement('form');
    formulario.className = 'pm-login';
    formulario.noValidate = true;

    formulario.appendChild(crear('h2', null, 'Acceso restringido'));
    formulario.appendChild(crear('p', null, mensaje || 'Introduce la contraseña de administración para ver las métricas.'));

    var entrada = document.createElement('input');
    entrada.type = 'password';
    entrada.name = 'clave';
    entrada.autocomplete = 'current-password';
    entrada.placeholder = 'Contraseña';
    entrada.setAttribute('aria-label', 'Contraseña de administración');
    entrada.required = true;
    formulario.appendChild(entrada);

    var error = crear('p', 'pm-error');
    error.setAttribute('role', 'alert');
    formulario.appendChild(error);

    var boton = crear('button', null, 'Entrar');
    boton.type = 'submit';
    formulario.appendChild(boton);

    var cancelar = crear('button', 'pm-cancelar', 'Cancelar');
    cancelar.type = 'button';
    cancelar.addEventListener('click', quitar);
    formulario.appendChild(cancelar);

    formulario.appendChild(crear('p', 'pm-pista', 'Atajo: Ctrl + Alt + Shift + P'));

    formulario.addEventListener('submit', function (evento) {
      evento.preventDefault();
      error.textContent = '';

      if (bloqueado()) {
        error.textContent = 'Demasiados intentos. Espera 2 minutos.';
        return;
      }
      var clave = entrada.value;
      if (!clave) {
        error.textContent = 'Escribe la contraseña.';
        return;
      }

      boton.disabled = true;
      boton.textContent = 'Validando…';
      derivar(clave).then(function (resultado) {
        if (!iguales(resultado, CONFIG.hash)) {
          registrarIntento();
          throw new Error('Contraseña incorrecta.');
        }
        abrirSesion();
        ponerSinMedir(true);
        montarPanel();
      }).catch(function (fallo) {
        boton.disabled = false;
        boton.textContent = 'Entrar';
        entrada.value = '';
        entrada.focus();
        error.textContent = fallo.message || 'No se pudo validar la contraseña.';
      });
    });

    overlay.appendChild(formulario);
    overlay.addEventListener('click', function (evento) { if (evento.target === overlay) quitar(); });
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';
    raiz = overlay;
    setTimeout(function () { entrada.focus(); }, 30);
  }

  function quitar() {
    if (raiz && raiz.parentNode) raiz.parentNode.removeChild(raiz);
    raiz = null;
    if (!document.querySelector('.pm-admin')) document.body.style.overflow = '';
  }

  // ---------- atajo ----------

  function abrir() {
    if (sesionActiva()) montarPanel();
    else montarLogin();
  }

  document.addEventListener('keydown', function (evento) {
    if (evento.key === 'Escape' && raiz) {
      quitar();
      return;
    }
    if (evento.ctrlKey && evento.altKey && evento.shiftKey && (evento.code === 'KeyP' || evento.key === 'P' || evento.key === 'p')) {
      evento.preventDefault();
      abrir();
    }
  });

  window.__prometeoAdmin = { abrir: abrir };
})();
