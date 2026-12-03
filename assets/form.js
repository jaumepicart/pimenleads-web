// Envío de formularios a Formspree, compartido por todas las páginas.
// Cada <form data-lead-form> configura su envío con atributos data-*:
//   data-subject        texto del asunto del correo
//   data-subject-field  campo cuyo valor se añade al asunto
//   data-origen         de qué página viene la solicitud
//   data-next           página a la que se redirige al enviar
//   data-error          mensaje si faltan campos obligatorios
// Si el formulario tiene bloques .step, se muestra por pasos (sin JS se ven todos).
(function () {
  var ENDPOINT = "https://formspree.io/f/myekaoar";
  var SIN_NOMBRE = "Sin nombre"; // el panel lo reconoce (panel.js) para no saludar «Hola Sin»
  var UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"];
  var each = function (list, fn) { Array.prototype.forEach.call(list, fn); };
  // Eventos de medición (assets/medicion.js los manda a GA4 si aceptaron cookies y a la medición propia sin cookies);
  // no hace nada si esos scripts no están cargados.
  function medir(nombre, datos) { if (window.pimenEvento) { window.pimenEvento(nombre, datos); } else if (window.pimenVisitas) { window.pimenVisitas.evento(nombre, datos); } }

  // De dónde llega la visita (anuncio, Instagram…), para saber qué canal trae cada solicitud.
  // Se lee de la URL de la propia página; no se guarda nada en el navegador.
  var params = new URLSearchParams(location.search);
  var campaign = {};
  UTM_KEYS.forEach(function (k) { if (params.get(k)) { campaign[k] = params.get(k); } });
  if (document.referrer && document.referrer.indexOf(location.host) === -1) {
    campaign.referrer = document.referrer;
  }

  // Los enlaces a las landings conservan el origen: si se entra por la portada, el formulario está en otra página.
  each(document.querySelectorAll('a[href^="reforma-"]'), function (a) {
    var url = new URL(a.href);
    UTM_KEYS.forEach(function (k) { if (campaign[k]) { url.searchParams.set(k, campaign[k]); } });
    a.href = url.href;
  });

  // Teléfono: uno español tiene 9 cifras y empieza por 6, 7, 8 o 9, con o sin +34 delante (el prefijo no cuenta
  // como cifras del número). Los extranjeros se aceptan si llevan + o 00 y su prefijo.
  function telValido(v) {
    var t = v.replace(/[\s().\/-]/g, "");
    if (!/^\+?\d+$/.test(t)) { return false; }
    t = t.replace(/^00/, "+");
    if (t.charAt(0) === "+" && t.indexOf("+34") !== 0) { return /^\+[1-9]\d{7,14}$/.test(t); }
    return /^(\+34|34)?[6789]\d{8}$/.test(t);
  }

  function isValid(el) {
    var v = el.value.trim();
    if (!v) { return false; }
    if (el.type === "email") { return /^\S+@\S+\.\S+$/.test(v); }
    if (el.type === "tel") { return telValido(v); }
    return true;
  }

  function mark(el, ok) {
    if (ok) { el.removeAttribute("aria-invalid"); } else { el.setAttribute("aria-invalid", "true"); }
    return ok;
  }

  // Campos obligatorios sin rellenar (y teléfonos mal escritos) dentro de `scope`, en orden de aparición.
  // Los grupos de opciones (radio) se marcan con <fieldset data-required>.
  function invalidFields(scope) {
    var bad = [];
    each(scope.querySelectorAll("input[required]:not([type=checkbox]):not([type=radio]), select[required], textarea[required], input[type=tel], fieldset[data-required]"), function (el) {
      var opcionalVacio = el.type === "tel" && !el.required && !el.value.trim();
      var ok = el.tagName === "FIELDSET" ? !!el.querySelector("input:checked") : opcionalVacio || isValid(el);
      if (!mark(el, ok)) { bad.push(el); }
    });
    return bad;
  }

  function focusField(el) {
    (el.tagName === "FIELDSET" ? el.querySelector("input") : el).focus();
  }

  each(document.querySelectorAll("form[data-lead-form]"), function (form) {
    var msg = form.querySelector(".msg");
    var btn = form.querySelector('button[type="submit"]');
    // La casilla de consentimiento es opcional: las landings de baño llevan en su lugar un campo oculto
    // con una nota para el equipo (el permiso para pasar los datos a empresas se pide en la llamada).
    var consent = form.querySelector('input[name="consent"]');
    var consentLabel = consent && consent.type === "checkbox" ? consent.closest("label") : null;
    var steps = form.querySelectorAll(".step");
    var current = 0;
    var lastPointer = 0;

    function showError(text, field) {
      msg.className = "msg err";
      msg.textContent = text;
      if (field) { focusField(field); }
    }

    function showStep(i, moveFocus) {
      current = i;
      each(steps, function (s, k) { s.hidden = k !== i; });
      form.querySelector(".progress span").style.width = ((i + 1) / steps.length * 100) + "%";
      form.querySelector(".stepcount").textContent = "Paso " + (i + 1) + " de " + steps.length;
      msg.className = "msg";
      msg.textContent = "";
      if (moveFocus) {
        var card = form.closest(".formcard");
        if (card.getBoundingClientRect().top < 0) { card.scrollIntoView({ block: "start" }); }
        steps[i].querySelector(".step-title").focus({ preventScroll: true });
      }
    }

    function nextStep() {
      var bad = invalidFields(steps[current]);
      if (bad.length) {
        medir("form_error", { campo: bad[0].name || bad[0].id || "" });
        showError(bad[0].getAttribute("data-error") || steps[current].dataset.error || form.dataset.error, bad[0]);
        return;
      }
      medir("form_paso", { paso: current + 1 }); // pasos completados: 1 = pasó de la 1.ª a la 2.ª pantalla
      showStep(current + 1, true);
    }

    // "Todavía no lo sé": aparece un cuadro para que la persona cuente qué quiere hacer.
    var detalleBox = form.querySelector("[data-detalle-box]");
    var detalleTa = detalleBox && detalleBox.querySelector("textarea");
    function syncDetalle() {
      if (!detalleBox) { return; }
      var on = !!form.querySelector("input[data-detalle]:checked");
      detalleBox.hidden = !on;
      detalleTa.required = on;
    }

    // "Solo quiero saber el precio": el último paso ofrece una orientación de precio, por WhatsApp de entrada,
    // en vez de los presupuestos. Los textos de ese caso van en data-alt-precio.
    var contactoTocado = false;
    function syncPrecio() {
      var on = !!form.querySelector("input[data-precio]:checked");
      each(form.querySelectorAll("[data-alt-precio]"), function (el) {
        if (!el.hasAttribute("data-texto")) { el.setAttribute("data-texto", el.textContent); }
        el.textContent = on ? el.getAttribute("data-alt-precio") : el.getAttribute("data-texto");
      });
      var wa = form.querySelector('input[name="contacto"][value="WhatsApp"]');
      var llamada = form.querySelector('input[name="contacto"][value="Llamada"]');
      // Solo en los formularios con la opción de precio: los demás dejan marcado lo que traiga el HTML.
      if (wa && llamada && !contactoTocado && form.querySelector("input[data-precio]")) { (on ? wa : llamada).checked = true; }
    }

    if (steps.length) {
      form.classList.add("js-steps");
      showStep(0, false);
      // Un enlace (por ejemplo, de un anuncio) puede llegar con la reforma ya elegida:
      // ?opcion=2 marca la segunda tarjeta del primer paso y pasa directamente al segundo.
      var opcion = parseInt(params.get("opcion"), 10);
      var tarjetas = steps[0].querySelectorAll("input[type=radio]");
      if (opcion > 0 && tarjetas[opcion - 1]) {
        tarjetas[opcion - 1].checked = true;
        syncDetalle();
        showStep(tarjetas[opcion - 1].hasAttribute("data-detalle") ? 0 : 1, false);
      }
      form.addEventListener("click", function (e) {
        if (e.target.closest(".step-next")) { nextStep(); }
        if (e.target.closest(".step-back")) { showStep(current - 1, true); }
      });
      // Al tocar una opción se pasa solo al paso siguiente; con teclado (flechas) no,
      // para que se pueda recorrer las opciones sin saltar de paso.
      form.addEventListener("pointerdown", function () { lastPointer = Date.now(); });
      form.addEventListener("change", function (e) {
        var step = e.target.closest(".step");
        if (e.target.name === "contacto") { contactoTocado = true; }
        syncDetalle();
        syncPrecio();
        if (e.target.type === "radio" && step && step.hasAttribute("data-auto") && !e.target.hasAttribute("data-detalle") && Date.now() - lastPointer < 1500) {
          mark(e.target.closest("fieldset"), true);
          setTimeout(nextStep, 180);
        }
      });
    }

    form.addEventListener("input", function (e) {
      if (e.target.getAttribute("aria-invalid") === "true" && isValid(e.target)) {
        e.target.removeAttribute("aria-invalid");
      }
    });

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      // Intro en un paso intermedio = pasar al siguiente.
      if (steps.length && current < steps.length - 1) { nextStep(); return; }
      msg.className = "msg";

      var bad = invalidFields(form);
      if (bad.length) {
        var primero = bad[0].tagName === "FIELDSET" ? bad[0].querySelector("input") : bad[0];
        medir("form_error", { campo: (primero && primero.name) || "" });
        var step = bad[0].closest(".step");
        if (step) { showStep(Array.prototype.indexOf.call(steps, step), false); invalidFields(step); }
        showError(bad[0].getAttribute("data-error") || (step && step.dataset.error) || form.dataset.error, bad[0]);
        return;
      }
      if (consentLabel && !consent.checked) {
        medir("form_error", { campo: "consent" });
        showError("No se ha enviado: marca la casilla de consentimiento para continuar.");
        consentLabel.classList.add("bad");
        consentLabel.scrollIntoView({ behavior: "smooth", block: "center" });
        consent.focus();
        return;
      }
      if (consentLabel) { consentLabel.classList.remove("bad"); }

      var data = new FormData();
      var datos = { tipo_solicitud: form.dataset.tipo === "empresa" ? "empresa" : "particular", tipo: form.dataset.tipo, origen: {} };
      var subjectValue = form.elements[form.dataset.subjectField].value.trim();
      data.append("_subject", form.dataset.subject + " · " + subjectValue);
      data.append("origen", form.dataset.origen);
      var groups = {};
      each(form.elements, function (el) {
        if (!el.name || el.name === "consent" || el.tagName === "BUTTON" || el.tagName === "FIELDSET") { return; }
        if (el.type === "checkbox" || el.type === "radio") {
          groups[el.name] = groups[el.name] || [];
          if (el.checked) { groups[el.name].push(el.value); }
          return;
        }
        var val = el.value.trim();
        datos[el.name] = val;
        data.append(el.name, val || (el.name === "_gotcha" ? "" : "—"));
      });
      Object.keys(groups).forEach(function (k) {
        // En la base de datos, las casillas múltiples van como lista y las de una opción como texto.
        datos[k] = form.querySelector('input[type=radio][name="' + k + '"]') ? (groups[k][0] || "") : groups[k];
        data.append(k, groups[k].join(", ") || "—");
      });
      // "Todavía no lo sé": lo que cuenta la persona viaja como comentario, aunque el formulario no tenga campo de mensaje.
      if (detalleTa && detalleTa.value.trim() && !detalleBox.hidden) {
        datos.mensaje = "Qué quiere hacer: " + detalleTa.value.trim() + (datos.mensaje ? " | " + datos.mensaje : "");
        data.set("mensaje", datos.mensaje);
      }
      // Llamada o WhatsApp: la base de datos no tiene columna para esto, así que va delante del comentario.
      if (datos.contacto) {
        datos.mensaje = "Prefiere " + (datos.contacto === "WhatsApp" ? "WhatsApp" : "llamada") + (datos.mensaje ? " | " + datos.mensaje : "");
        data.set("mensaje", datos.mensaje);
      }
      // Las landings de particulares solo piden el teléfono; la base de datos exige un nombre, que se pregunta en la llamada.
      if (datos.tipo_solicitud === "particular" && !datos.nombre) {
        datos.nombre = SIN_NOMBRE;
        data.append("nombre", SIN_NOMBRE);
      }
      if (consent && consent.value && consent.value !== "on") {
        data.append("consentimiento", consent.value);
        datos.consentimiento = consent.value;
      }
      data.append("pagina", location.pathname);
      datos.origen.pagina = location.pathname;
      Object.keys(campaign).forEach(function (k) {
        data.append(k, campaign[k]);
        datos.origen[k] = campaign[k];
      });

      btn.disabled = true;
      msg.textContent = "Enviando…";
      var sends = [fetch(ENDPOINT, {
        method: "POST",
        body: data,
        headers: { "Accept": "application/json" }
      })];
      var cfg = window.PIMEN_CONFIG || {};
      if (cfg.supabaseUrl && cfg.supabaseKey) {
        sends.push(fetch(cfg.supabaseUrl + "/rest/v1/rpc/recibir_solicitud", {
          method: "POST",
          body: JSON.stringify({ datos: datos }),
          headers: { "Content-Type": "application/json", "apikey": cfg.supabaseKey, "Authorization": "Bearer " + cfg.supabaseKey }
        }));
      }
      // Basta con que llegue a uno de los dos sitios (correo o base de datos).
      Promise.all(sends.map(function (p) {
        return p.then(function (r) { return r.ok; }, function () { return false; });
      })).then(function (oks) {
        if (oks.indexOf(true) === -1) { throw new Error("fallo"); }
        form.reset();
        medir("form_ok", { tipo: form.dataset.tipo || "" });
        location.href = form.dataset.next;
      }).catch(function () {
        showError("No se ha podido enviar. Inténtalo de nuevo o escríbenos a comercial@pimenleads.com.");
        btn.disabled = false;
      });
    });
  });

  // Botón fijo en móvil: aparece cuando el formulario ha quedado por encima de la pantalla.
  var sticky = document.querySelector(".sticky");
  var card = document.querySelector(".formcard");
  if (sticky && card && "IntersectionObserver" in window) {
    new IntersectionObserver(function (entries) {
      var e = entries[0];
      sticky.classList.toggle("show", !e.isIntersecting && e.boundingClientRect.top < 0);
    }).observe(card);
  }
})();
