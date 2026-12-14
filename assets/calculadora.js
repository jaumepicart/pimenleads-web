// Calculadora de precio de las landings de baño: con las respuestas de los primeros pasos del formulario
// prepara un rango orientativo. El último paso lo enseña tapado y pide el teléfono; al enviar, la página de
// gracias (gracias.html?de=calculadora) enseña la cifra, que se guarda en sessionStorage solo para eso.
// El resumen viaja con la solicitud como comentario (campo oculto "mensaje"), para tenerlo en la llamada.
//
// PRECIOS SIN VALIDAR: son rangos de mercado (Barcelona, materiales y mano de obra), no tarifas de nuestras
// empresas. Hay que contrastarlos con 2-3 reformistas y cambiarlos aquí.
(function () {
  var PRECIOS = {
    completa: {
      pequeno: { basicos: [4000, 5500], medios: [5000, 7000], altos: [6500, 9500] },
      mediano: { basicos: [5000, 6500], medios: [6000, 8500], altos: [8000, 11500] },
      grande: { basicos: [6000, 8000], medios: [7500, 10500], altos: [10000, 14500] }
    },
    // Cambiar la bañera por un plato de ducha casi no depende del tamaño del baño.
    ducha: { basicos: [1200, 1800], medios: [1800, 2800], altos: [2800, 4200] },
    parte: { basicos: [1000, 2500], medios: [1500, 3500], altos: [2500, 5000] }
  };
  var REFORMA = {
    "Reforma completa del baño": "completa",
    "Cambiar la bañera por un plato de ducha": "ducha",
    "Reformar solo una parte del baño": "parte",
    "Todavía no lo sé": "completa"
  };
  // El descuento por contratar (sección #bonificacion): un porcentaje del precio de la obra que sale de nuestra comisión;
  // en la web no se dice cuánto, se confirma por escrito antes de contratar. Solo para las 20 primeras obras. Solo se muestra en la calculadora si el rango llega a 5.000 €, para no prometerlo en obras pequeñas.
  var BONO_DESDE = 5000;
  // El descuento es para solicitudes enviadas hasta el 31 de diciembre de 2026 (hora de Barcelona). Pasada la fecha,
  // la calculadora deja de ofrecerlo. OJO: los textos de las landings (banner, #bonificacion, preguntas) hay que
  // cambiarlos a mano.
  var BONO_HASTA = new Date("2027-01-01T00:00:00+01:00");
  var CLAVE = "pimen_precio"; // la lee gracias.html
  var WHATSAPP = "34648215108";

  var form = document.querySelector("form[data-calculadora]");
  if (!form) { return; }
  var nota = form.querySelector("[data-nota]");
  var bono = form.querySelector("[data-bono]");
  var resumen = form.querySelector("[data-resumen]");

  // Alternativa a dejar el teléfono: pedir el precio por WhatsApp, con las respuestas ya escritas en el mensaje.
  // Va justo debajo del botón de enviar: más abajo no se veía en el móvil sin bajar la página. En el ordenador, wa.me abre WhatsApp Web o la aplicación
  // si la tienen; por si no, se ve también el número para escribir desde el móvil. Medición: clic_whatsapp, zona del formulario.
  var waLink = null;
  var enviar = form.querySelector('button[type="submit"]');
  if (enviar) {
    var caja = document.createElement("div");
    caja.className = "wa-alt";
    caja.innerHTML = '<a class="btn btn-wa" rel="noopener" href="https://wa.me/' + WHATSAPP + '">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5l1.3-3.9A8 8 0 1 1 8.4 18.7z"/></svg>' +
      'Pedir precio por WhatsApp</a>' +
      '<p class="wa-alt-nota">Así no tienes que dejar el teléfono aquí. Nuestro WhatsApp: <strong>648 21 51 08</strong>.</p>';
    enviar.insertAdjacentElement("afterend", caja);
    waLink = caja.querySelector("a");
  }

  function mensajeWhatsApp() {
    var partes = [];
    var reforma = elegido("reforma");
    var tamano = form.querySelector('input[name="tamano"]:checked');
    var calidad = form.querySelector('input[name="calidad"]:checked');
    var plazo = elegido("plazo");
    if (reforma && reforma !== "Todavía no lo sé") { partes.push(minusculas(reforma)); }
    if (tamano) { partes.push(minusculas(tamano.dataset.texto)); }
    if (calidad) { partes.push(minusculas(calidad.dataset.texto)); }
    var texto = "Hola, quiero saber el precio de mi baño" + (partes.length ? ": " + partes.join(", ") : "") + ".";
    if (plazo === "En los próximos 3 meses") { texto += " Quiero hacerlo en los próximos 3 meses."; }
    else if (plazo === "Más adelante") { texto += " Lo haría más adelante."; }
    else if (plazo) { texto += " De momento estoy mirando precios."; }
    return texto;
  }

  function elegido(name) {
    var el = form.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : "";
  }
  // Punto de miles a mano: toLocaleString("es-ES") no lo pone en cifras de 4 dígitos (4000 frente a 10.000).
  function miles(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "."); }
  function minusculas(t) { return t.charAt(0).toLowerCase() + t.slice(1); }

  function calcular() {
    if (waLink) { waLink.href = "https://wa.me/" + WHATSAPP + "?text=" + encodeURIComponent(mensajeWhatsApp()); }
    var reforma = elegido("reforma");
    var tamano = form.querySelector('input[name="tamano"]:checked');
    var calidad = form.querySelector('input[name="calidad"]:checked');
    if (!reforma || !tamano || !calidad) { return; }
    var tipo = REFORMA[reforma] || "completa";
    var tabla = PRECIOS[tipo];
    var rango = (tipo === "completa" ? tabla[tamano.dataset.clave] : tabla)[calidad.dataset.clave];

    var noSabe = reforma === "Todavía no lo sé";
    var textoNota = (noSabe ? "Reforma completa del baño" : reforma) + " · " + minusculas(tamano.dataset.texto) + " · " + minusculas(calidad.dataset.texto) + ". " +
      (noSabe ? "Es lo que cuesta una reforma completa; si al final es solo una parte, costará menos. " : "") +
      "Precio orientativo en Barcelona, con materiales y mano de obra.";
    var textoBono = rango[1] >= BONO_DESDE && new Date() < BONO_HASTA ?
      "Y si contratas con una de nuestras empresas, te llevas un descuento: un porcentaje del precio de la obra. Hasta el 31 de diciembre y solo para 20 obras." : "";

    // En el último paso van versiones cortas, para que el teléfono y los botones quepan en la pantalla del móvil.
    // Los textos completos salen en la página de gracias, junto al precio.
    nota.textContent = "Precio orientativo. " + tamano.dataset.texto + ", " + minusculas(calidad.dataset.texto) + ".";
    bono.textContent = textoBono ? "Y descuento si contratas. Hasta el 31 dic, solo 20 obras." : "";
    bono.hidden = !textoBono;
    resumen.value = "Calculadora: " + minusculas(reforma) + ", " + minusculas(tamano.dataset.texto) + ", " +
      minusculas(calidad.dataset.texto) + " → " + rango[0] + "-" + rango[1] + " €";
    try {
      sessionStorage.setItem(CLAVE, JSON.stringify({
        cifra: "Entre " + miles(rango[0]) + " y " + miles(rango[1]) + " €",
        nota: textoNota,
        bono: textoBono
      }));
    } catch (e) { /* sin sessionStorage, la página de gracias dice que le mandamos el precio */ }
  }

  form.addEventListener("change", calcular);
  calcular();
})();
