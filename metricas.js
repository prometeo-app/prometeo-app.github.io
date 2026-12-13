/* metricas.js — medición anónima de primera parte de la landing.
 *
 * Reglas de privacidad del proyecto (filosofia.md):
 *  - Sin cookies, sin identificadores personales, sin IP propia ni geolocalización.
 *  - Sin terceros: los eventos van directos a Firestore del proyecto cathub-p2p.
 *  - Solo se mide la landing: origen, UTM, clics en CTA, día, idioma, zona
 *    horaria y tamaño de pantalla.
 *  - Respeta Do Not Track y Global Privacy Control, y el apagado manual
 *    (localStorage.prometeo_sin_metricas === '1').
 */
(function () {
  'use strict';

  var PROYECTO = 'cathub-p2p';
  var CLAVE = 'AIzaSyDdkNAV1PBjXgFOdBqZ9BxGWnjNcFrtRBw';
  var COLECCION = 'prometeo_eventos';
  var URL = 'https://firestore.googleapis.com/v1/projects/' + PROYECTO +
    '/databases/(default)/documents/' + COLECCION + '?key=' + CLAVE;

  var enviados = 0;
  var MAXIMO = 60;

  function almacen(clave, valor) {
    try {
      if (valor === undefined) return localStorage.getItem(clave);
      localStorage.setItem(clave, valor);
    } catch (e) {}
    return null;
  }

  function desactivado() {
    try {
      if (navigator.doNotTrack === '1' || window.doNotTrack === '1') return true;
      if (navigator.globalPrivacyControl === true) return true;
      if (almacen('prometeo_sin_metricas') === '1') return true;
    } catch (e) {}
    return false;
  }

  function pantalla() {
    var ancho = Math.min(window.screen ? window.screen.width : 0, window.innerWidth || 0);
    if (!ancho) return 'escritorio';
    if (ancho < 720) return 'movil';
    if (ancho < 1100) return 'tablet';
    return 'escritorio';
  }

  function zona() {
    try {
      return (Intl.DateTimeFormat().resolvedOptions().timeZone || '').slice(0, 60);
    } catch (e) {
      return '';
    }
  }

  function diaLocal() {
    var d = new Date();
    var mes = String(d.getMonth() + 1).padStart(2, '0');
    var dia = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + mes + '-' + dia;
  }

  function origen() {
    var parametros = new URLSearchParams(window.location.search);
    var utm = (parametros.get('utm_source') || '').trim().toLowerCase();
    if (utm) return { origen: utm, medio: (parametros.get('utm_medium') || '').trim().toLowerCase(), campania: (parametros.get('utm_campaign') || '').trim().toLowerCase() };

    var referencia = document.referrer || '';
    if (!referencia) return { origen: 'directo', medio: '', campania: '' };
    try {
      var host = new URL(referencia).hostname.replace(/^www\./, '');
      if (host === window.location.hostname.replace(/^www\./, '')) return { origen: 'interno', medio: '', campania: '' };
      return { origen: host.slice(0, 120), medio: '', campania: '' };
    } catch (e) {
      return { origen: 'directo', medio: '', campania: '' };
    }
  }

  function recortar(texto, maximo) {
    return String(texto == null ? '' : texto).trim().slice(0, maximo);
  }

  // Firestore REST usa valores tipados. Todo se envía como cadena salvo ts/nuevo.
  function enviar(evento) {
    if (desactivado() || enviados >= MAXIMO) return;
    enviados += 1;

    var campos = {};
    Object.keys(evento).forEach(function (clave) {
      var valor = evento[clave];
      if (typeof valor === 'number') campos[clave] = { integerValue: String(Math.trunc(valor)) };
      else if (typeof valor === 'boolean') campos[clave] = { booleanValue: valor };
      else campos[clave] = { stringValue: String(valor) };
    });

    try {
      fetch(URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: campos }),
        keepalive: true,
        mode: 'cors',
        credentials: 'omit'
      }).catch(function () {});
    } catch (e) {}
  }

  function eventoBase(tipo) {
    var ref = origen();
    return {
      tipo: tipo,
      ruta: recortar(window.location.pathname || '/', 120),
      origen: ref.origen,
      medio: ref.medio,
      campania: ref.campania,
      idioma: recortar(navigator.language || '', 20),
      zona: zona(),
      pantalla: pantalla(),
      nuevo: false,
      dia: diaLocal(),
      ts: Date.now(),
      elemento: '',
      destino: ''
    };
  }

  function medirVisita() {
    var previa = almacen('prometeo_ultima_visita');
    var visita = eventoBase('visita');
    visita.nuevo = !previa;
    almacen('prometeo_ultima_visita', String(Date.now()));
    enviar(visita);
  }

  function etiqueta(elemento) {
    var propio = elemento.getAttribute('data-metrica');
    if (propio) return recortar(propio, 60);
    var id = elemento.getAttribute('id');
    if (id) return recortar(id, 60);
    var href = elemento.getAttribute('href') || '';
    if (href && href.charAt(0) === '#') return recortar('ancla:' + href.slice(1), 60);
    return recortar(elemento.textContent || elemento.tagName, 60);
  }

  function destino(elemento) {
    var href = elemento.getAttribute('href') || '';
    if (!href) return 'boton';
    if (href.charAt(0) === '#') return 'seccion:' + recortar(href.slice(1), 60);
    try {
      var url = new URL(href, window.location.href);
      if (url.hostname === window.location.hostname) return 'seccion:' + recortar(url.hash.slice(1) || url.pathname, 60);
      return recortar(url.hostname.replace(/^www\./, ''), 80);
    } catch (e) {
      return recortar(href, 80);
    }
  }

  function medirClic(evento) {
    if (!evento.target || !evento.target.closest) return;
    if (evento.target.closest('[data-sin-metricas]')) return;
    var elemento = evento.target.closest('a.btn, button.btn, .header-nav a, .header-brand, #btn-descargar-zip, #modal-video-descargar');
    if (!elemento) return;

    var clic = eventoBase('clic');
    clic.elemento = etiqueta(elemento);
    clic.destino = destino(elemento);
    enviar(clic);
  }

  function iniciar() {
    if (desactivado()) return;
    medirVisita();
    document.addEventListener('click', medirClic, { capture: true, passive: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar, { once: true });
  else iniciar();
})();
