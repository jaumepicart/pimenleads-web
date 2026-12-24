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
  // La bonificación por contratar (sección #bonificacion): 50 € en obras de 5.000 a 9.999 €, 100 € desde 10.000 €.
  // El 24 dic 2026 se volvió a esta oferta, la que mejor funcionó (19-25 nov: dejaban el teléfono 4 de cada 21).
  // Después se probó «te regalamos dinero» (PR 40) y «un descuento, un porcentaje de la obra, solo 20 obras» (PR 44),
  // y con este último casi nadie dejaba el teléfono.
  var BONO_DESDE = 5000;
  var BONO_ALTO_DESDE = 10000;
  // El regalo es para solicitudes enviadas hasta el 31 de enero de 2027 (hora de Barcelona; el 24 dic 2026 se alargó
  // desde el 31 de diciembre). Pasada la fecha,
  // la calculadora deja de ofrecerlo. OJO: los textos de las landings (banner, #bonificacion, preguntas) hay que
  // cambiarlos a mano.
  var BONO_HASTA = new Date("2027-02-01T00:00:00+01:00");
  var CLAVE = "pimen_precio"; // la lee gracias.html

  var form = document.querySelector("form[data-calculadora]");
  if (!form) { return; }
  var nota = form.querySelector("[data-nota]");
  var bono = form.querySelector("[data-bono]");
  var resumen = form.querySelector("[data-resumen]");

  // El 16 dic 2026 se quitó del último paso el botón «Pedir precio por WhatsApp» (PR 42 y PR 47): nadie lo usaba y,
  // al decir que no hacía falta dejar el teléfono, coincidió con una caída de los envíos (del 15 % al 4 %).

  function importeBono(rango) {
    return rango[0] >= BONO_ALTO_DESDE ? "100 €" : "50 €";
  }

  function elegido(name) {
    var el = form.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : "";
  }
  // Punto de miles a mano: toLocaleString("es-ES") no lo pone en cifras de 4 dígitos (4000 frente a 10.000).
  function miles(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "."); }
  function minusculas(t) { return t.charAt(0).toLowerCase() + t.slice(1); }

  function calcular() {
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
      "Y si contratas con una de nuestras empresas, te regalamos " + importeBono(rango) +
      ". Solo para solicitudes hasta el 31 de enero." : "";

    // En el último paso van versiones cortas, para que el teléfono y el botón quepan en la pantalla del móvil.
    // Los textos completos salen en la página de gracias, junto al precio.
    nota.textContent = "Precio orientativo. " + tamano.dataset.texto + ", " + minusculas(calidad.dataset.texto) + ".";
    bono.textContent = textoBono ? "Y te regalamos " + importeBono(rango) + " si contratas. Hasta el 31 ene." : "";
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
