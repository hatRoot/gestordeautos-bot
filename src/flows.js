/**
 * GESTOR DE AUTOS — WhatsApp Sales Bot
 * Motor de flujos de venta — El cerebro de la conversación
 * 
 * Arquitectura: Máquina de estados + Scoring
 * 
 * FLUJO DE VENTA:
 * INICIO → P1_URGENCIA → P2_SERVICIO → P3_ESTADO → P4_DOCS
 *       → SOLUCION → [CIERRE_PAGO | ESCALADO_HUMANO | OBJECION_IA]
 *       → [PAGO_RECIBIDO | FILTRADO_FUERA]
 */

const wa       = require('./whatsapp');
const { STATES, getSession, updateSession, addScore, setState, addToHistory } = require('./sessions');
const { responderConIA, detectarIntencion } = require('./openai');

// ─────────────────────────────────────────────────────────────────────────────
// CONSTANTES DE NEGOCIO
// ─────────────────────────────────────────────────────────────────────────────
const SCORING = {
  URGENCIA_ALTA:     +25,
  URGENCIA_MEDIA:    +10,
  URGENCIA_BAJA:     -30,  // Descalificador suave
  SERVICIO_ELEGIDO:  +15,
  ESTADO_CUBIERTO:   +15,
  ESTADO_NO_CUBIERTO:-40,  // Descalificador duro
  TIENE_DOCS:        +10,
  NO_TIENE_DOCS:      +5,  // Aún puede calificar
};

const SCORE_MINIMO_CALIFICADO = 30; // Score mínimo para continuar el flujo

const SERVICIOS = {
  'mundial_2026':    '🌍 Placas Conmemorativas Mundial 2026',
  'alta_placas':     '🚗 Alta de Placas (nuevo/usado/foráneo)',
  'cambio_prop':     '🔄 Cambio de Propietario',
  'refrendo_mor':    '📄 Refrendo Vehicular Morelos 2026',
  'licencia_cdmx':   '🪪 Licencia Permanente CDMX',
  'no_se':           '🤔 No estoy seguro / Otro',
};

const PRECIOS_ORIENTATIVOS = {
  'mundial_2026':    'Edición limitada. El gestor te confirma costo en segundos.',
  'alta_placas':     'Desde $1,500 honorarios + derechos oficiales según estado.',
  'cambio_prop':     'Desde $2,000 honorarios + derechos oficiales ($1,500-$4,000).',
  'refrendo_mor':    '$1,170.57 (derechos oficiales Morelos) + $300 honorarios gestoría.',
  'licencia_cdmx':   '$1,200-$1,500 (derechos CDMX) + honorarios gestoría.',
  'no_se':           'El gestor te asesorará sin costo.',
};

// ─────────────────────────────────────────────────────────────────────────────
// ROUTER PRINCIPAL — Decide qué hacer con cada mensaje entrante
// ─────────────────────────────────────────────────────────────────────────────
async function procesarMensaje(phone, mensaje, messageId) {
  const session = getSession(phone);
  
  console.log(`📨 [${phone}] Estado: ${session.state} | Msg: "${mensaje.substring(0, 60)}..."`);
  
  // Marcar como leído (muestra el doble check azul)
  if (messageId) {
    await wa.markAsRead(messageId).catch(() => {}); // No bloquear si falla
  }

  // ─── Comandos especiales del prospecto ───────────────────────────────────
  const msgLower = mensaje.toLowerCase().trim();
  
  if (['hola', 'hi', 'buenos días', 'buenas', 'buenas tardes', 'buenas noches', 'bienvenido'].includes(msgLower)
    && session.state !== STATES.INICIO) {
    // Re-saludo: Reiniciar flujo gentilmente si lleva mucho tiempo
    if (Date.now() - session.createdAt > 3600000) {
      updateSession(phone, { state: STATES.INICIO, score: 0 });
    }
  }
  
  if (msgLower === 'reiniciar' || msgLower === 'reset' || msgLower === 'inicio') {
    updateSession(phone, { state: STATES.INICIO, score: 0, data: {} });
    return enviarBienvenida(phone);
  }
  
  // ─── Máquina de estados ───────────────────────────────────────────────────
  switch (session.state) {
    case STATES.INICIO:
      return enviarBienvenida(phone);
    
    case STATES.BIENVENIDA:
      return manejarBienvenidaRespuesta(phone, mensaje, session);
    
    case STATES.P1_URGENCIA:
      return manejarUrgencia(phone, mensaje, session);
    
    case STATES.P2_SERVICIO:
      return manejarServicio(phone, mensaje, session);
    
    case STATES.P3_ESTADO:
      return manejarEstado(phone, mensaje, session);
    
    case STATES.P4_DOCS:
      return manejarDocs(phone, mensaje, session);
    
    case STATES.SOLUCION:
      return manejarDecisionSolucion(phone, mensaje, session);
    
    case STATES.OBJECION_IA:
      return manejarObjecionConIA(phone, mensaje, session);
    
    case STATES.CIERRE_PAGO:
      return manejarCierrePago(phone, mensaje, session);
    
    case STATES.ESCALADO_HUMANO:
      // Si el cliente sigue escribiendo después de escalar, el humano debe responder
      // Bot solo confirma que el gestor verá el mensaje
      return wa.sendText(phone,
        '👋 Tu mensaje fue visto. El gestor te responde en cuanto pueda. '
        + 'Durante horario pico puede tomar hasta 15 min. ¡Gracias por la paciencia!'
      );
    
    case STATES.FILTRADO_FUERA:
      // Si regresa el filtrado, darle una última oportunidad
      return wa.sendButtons(phone, {
        body: '¡Hola de nuevo! ¿Ya estás listo para iniciar tu trámite? 😊',
        buttons: [
          { id: 'btn_volver_inicio', title: '✅ Sí, quiero empezar' },
          { id: 'btn_info_sitio',    title: '🌐 Ver el sitio web' },
        ],
      });
    
    case STATES.PAGO_RECIBIDO:
      return wa.sendText(phone,
        '¡Perfecto! 🎉 El gestor confirmará tu pago y te dará seguimiento. '
        + '¿Hay algo más en lo que pueda ayudarte?'
      );
    
    default:
      // Estado desconocido: reiniciar
      updateSession(phone, { state: STATES.INICIO });
      return enviarBienvenida(phone);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 0: BIENVENIDA (Approach)
// ─────────────────────────────────────────────────────────────────────────────
async function enviarBienvenida(phone) {
  setState(phone, STATES.BIENVENIDA);
  
  await wa.sendText(phone,
    '¡Hola! 👋 Bienvenido a *Gestor de Autos*, la gestoría vehicular #1 en CDMX, EdoMex y Morelos. 🚗\n\n'
    + 'Estoy aquí para ayudarte a resolver tu trámite vehicular *rápido y sin filas*.\n\n'
    + 'Para darte la mejor atención, solo necesito hacerte *3 preguntas rápidas* ⚡'
  );
  
  // Pequeña pausa para que se lea el primer mensaje
  await delay(1200);
  
  return wa.sendButtons(phone, {
    body: '¿Listo para empezar?',
    footer: 'Gestor de Autos · gestordeautos.com.mx',
    buttons: [
      { id: 'btn_empezar',    title: '¡Empecemos! →' },
      { id: 'btn_ver_sitio',  title: '🌐 Ver más info' },
      { id: 'btn_humano_ya',  title: '💬 Hablar ya con un gestor' },
    ],
  });
}

async function manejarBienvenidaRespuesta(phone, mensaje, session) {
  const id = extractButtonId(mensaje);
  
  if (id === 'btn_humano_ya' || mensaje.toLowerCase().includes('humano') || mensaje.toLowerCase().includes('gestor')) {
    return escalarAHumano(phone, session, 'Solicitó hablar con humano desde bienvenida');
  }
  
  if (id === 'btn_ver_sitio' || mensaje.toLowerCase().includes('sitio')) {
    await wa.sendText(phone, `🌐 Aquí tienes más información sobre nuestros servicios:\n${process.env.SITE_URL}`);
    await delay(800);
  }
  
  // Continuar al flujo principal
  return enviarPreguntaUrgencia(phone);
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 1: PREGUNTA URGENCIA (Probe #1)
// ─────────────────────────────────────────────────────────────────────────────
async function enviarPreguntaUrgencia(phone) {
  setState(phone, STATES.P1_URGENCIA);
  
  return wa.sendButtons(phone, {
    header: '⏰ Pregunta 1 de 3',
    body: '¿Para cuándo necesitas resolver tu trámite vehicular?',
    footer: 'Esto nos ayuda a darte el servicio más adecuado',
    buttons: [
      { id: 'urgencia_alta',  title: '🔥 Lo necesito urgente' },
      { id: 'urgencia_media', title: '📅 Esta semana o mes' },
      { id: 'urgencia_baja',  title: '🔍 Solo estoy viendo' },
    ],
  });
}

async function manejarUrgencia(phone, mensaje, session) {
  const id = extractButtonId(mensaje);
  
  if (id === 'urgencia_alta' || mensaje.toLowerCase().match(/urgent|hoy|ya|inmediato|rápid/)) {
    addScore(phone, SCORING.URGENCIA_ALTA, 'urgencia alta');
    updateSession(phone, { data: { urgencia: 'alta' } });
    await wa.sendText(phone, '⚡ Entendido. Damos prioridad a casos urgentes y generalmente resolvemos en *24-72 horas*.');
    await delay(800);
  } else if (id === 'urgencia_media' || mensaje.toLowerCase().match(/semana|mes|pronto/)) {
    addScore(phone, SCORING.URGENCIA_MEDIA, 'urgencia media');
    updateSession(phone, { data: { urgencia: 'media' } });
    await wa.sendText(phone, '📅 Perfecto. Tenemos tiempo suficiente para hacerlo bien.');
    await delay(800);
  } else if (id === 'urgencia_baja') {
    // Curioso → Filtrar suavemente
    addScore(phone, SCORING.URGENCIA_BAJA, 'solo está viendo');
    updateSession(phone, { data: { urgencia: 'baja' }, state: STATES.FILTRADO_FUERA });
    return enviarDespedidaSuave(phone,
      'Claro, no hay problema. Cuando tengas tu trámite listo, con gusto te ayudaremos. 😊'
    );
  } else {
    // Texto libre → IA detecta intención
    const intenciones = await detectarIntencion(mensaje);
    if (intenciones.tieneUrgencia) {
      addScore(phone, SCORING.URGENCIA_ALTA, 'urgencia detectada por IA');
      updateSession(phone, { data: { urgencia: 'alta' } });
    } else {
      addScore(phone, SCORING.URGENCIA_MEDIA, 'urgencia neutra');
      updateSession(phone, { data: { urgencia: 'media' } });
    }
  }
  
  return enviarPreguntaServicio(phone);
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 2: PREGUNTA SERVICIO (Probe #2)
// ─────────────────────────────────────────────────────────────────────────────
async function enviarPreguntaServicio(phone) {
  setState(phone, STATES.P2_SERVICIO);
  
  return wa.sendList(phone, {
    header: '🚗 Pregunta 2 de 3',
    body: '¿Qué trámite vehicular necesitas?\nElige la opción más cercana a tu caso:',
    footer: 'Todos son 100% legales y verificables ✅',
    buttonText: 'Ver servicios',
    sections: [{
      title: '📋 Servicios disponibles',
      rows: [
        { id: 'mundial_2026', title: '🌍 Placas Mundial 2026',    description: 'Edición limitada conmemorativa · Rápido' },
        { id: 'alta_placas',  title: '🚗 Alta de Placas',          description: 'Nuevo, usado o foráneo · EdoMex/CDMX/Morelos' },
        { id: 'cambio_prop',  title: '🔄 Cambio de Propietario',   description: 'Compra/venta de auto · Tarjeta oficial' },
        { id: 'refrendo_mor', title: '📄 Refrendo Morelos 2026',   description: 'Tarjeta digital en 24h · $1,170.57 + gestoría' },
        { id: 'licencia_cdmx',title: '🪪 Licencia Permanente CDMX',description: 'Tipo A · Sin fecha de vencimiento' },
        { id: 'no_se',        title: '🤔 Otro / No estoy seguro',   description: 'El gestor te asesora gratis' },
      ],
    }],
  });
}

async function manejarServicio(phone, mensaje, session) {
  const id = extractButtonId(mensaje) || extractListId(mensaje);
  
  let servicioElegido = id;
  
  // Si escribe texto libre, intentar mapear
  if (!servicioElegido || servicioElegido === 'no_se') {
    const msgLow = mensaje.toLowerCase();
    if (msgLow.includes('mundial') || msgLow.includes('conmemor'))          servicioElegido = 'mundial_2026';
    else if (msgLow.includes('alta') || msgLow.includes('placa'))           servicioElegido = 'alta_placas';
    else if (msgLow.includes('cambio') || msgLow.includes('propietario'))   servicioElegido = 'cambio_prop';
    else if (msgLow.includes('refrendo') || msgLow.includes('morelos'))     servicioElegido = 'refrendo_mor';
    else if (msgLow.includes('licencia') || msgLow.includes('conducir'))    servicioElegido = 'licencia_cdmx';
  }
  
  if (servicioElegido && SERVICIOS[servicioElegido]) {
    addScore(phone, SCORING.SERVICIO_ELEGIDO, `servicio: ${servicioElegido}`);
    updateSession(phone, { data: { servicio: servicioElegido } });
    
    const nombreServicio = SERVICIOS[servicioElegido];
    await wa.sendText(phone, `✅ Perfecto. Tramitamos *${nombreServicio}* con frecuencia y sabemos exactamente qué se necesita.`);
    await delay(800);
  } else {
    // Texto libre que no reconocemos → IA
    updateSession(phone, { data: { servicio: 'no_se', objeciones: session.data.objeciones + 1 } });
    const respuesta = await responderConIA(session.historial, mensaje, getSession(phone));
    await wa.sendText(phone, respuesta);
    await delay(1000);
  }
  
  return enviarPreguntaEstado(phone);
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 3: PREGUNTA ESTADO (Probe #3 — Calificación dura)
// ─────────────────────────────────────────────────────────────────────────────
async function enviarPreguntaEstado(phone) {
  setState(phone, STATES.P3_ESTADO);
  
  return wa.sendButtons(phone, {
    header: '📍 Pregunta 3 de 3 — ¡Última!',
    body: '¿En qué estado está registrado (o registrarás) tu vehículo?',
    footer: 'Solo cubrimos estos 3 estados por ahora',
    buttons: [
      { id: 'estado_cdmx',   title: '🏙️ Ciudad de México' },
      { id: 'estado_edomex', title: '🌳 Estado de México' },
      { id: 'estado_mor',    title: '🌴 Morelos' },
    ],
  });
}

async function manejarEstado(phone, mensaje, session) {
  const id = extractButtonId(mensaje);
  const msgLow = mensaje.toLowerCase();
  
  let estadoElegido = null;
  
  if (id === 'estado_cdmx' || msgLow.includes('cdmx') || msgLow.includes('ciudad de méxico')) {
    estadoElegido = 'CDMX';
  } else if (id === 'estado_edomex' || msgLow.includes('edomex') || msgLow.includes('estado de méxico') || msgLow.includes('estado de mexico')) {
    estadoElegido = 'EdoMex';
  } else if (id === 'estado_mor' || msgLow.includes('morelos') || msgLow.includes('cuernavaca') || msgLow.includes('cuautla')) {
    estadoElegido = 'Morelos';
  } else {
    // Estado no cubierto
    addScore(phone, SCORING.ESTADO_NO_CUBIERTO, 'estado no cubierto');
    updateSession(phone, { state: STATES.FILTRADO_FUERA });
    return enviarDespedidaSuave(phone,
      `Lamentablemente por ahora solo cubrimos *CDMX, Estado de México y Morelos*. 😔\n\n`
      + `Si tu vehículo se puede registrar en alguno de esos estados, con gusto te ayudamos. `
      + `¡No dudes en escribirnos cuando sea el caso!`
    );
  }
  
  addScore(phone, SCORING.ESTADO_CUBIERTO, `estado: ${estadoElegido}`);
  updateSession(phone, { data: { estado: estadoElegido } });
  
  // ¿Ya califica con el score actual?
  const scoreActual = getSession(phone).score;
  console.log(`📊 Score tras estado: ${scoreActual}`);
  
  if (scoreActual < SCORE_MINIMO_CALIFICADO) {
    // Score muy bajo incluso con estado correcto → filtrar
    addScore(phone, 0, 'score insuficiente');
    updateSession(phone, { state: STATES.FILTRADO_FUERA });
    return enviarDespedidaSuave(phone,
      '¡Gracias por tu interés! Cuando tengas tu trámite definido, escríbenos y te atendemos con gusto. 😊'
    );
  }
  
  return enviarPreguntaDocs(phone, estadoElegido);
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 4: DOCUMENTOS (Calificación final + urgencia)
// ─────────────────────────────────────────────────────────────────────────────
async function enviarPreguntaDocs(phone, estado) {
  setState(phone, STATES.P4_DOCS);
  
  return wa.sendButtons(phone, {
    header: '📄 ¡Casi listo!',
    body: `¿Ya tienes tus documentos (INE, factura del vehículo, comprobante de domicilio en ${estado})?`,
    footer: 'No te preocupes si no los tienes todos, te orientamos',
    buttons: [
      { id: 'docs_si',    title: '✅ Sí, los tengo' },
      { id: 'docs_casi',  title: '🔄 Tengo algunos' },
      { id: 'docs_no',    title: '❌ No los tengo aún' },
    ],
  });
}

async function manejarDocs(phone, mensaje, session) {
  const id = extractButtonId(mensaje);
  
  if (id === 'docs_si') {
    addScore(phone, SCORING.TIENE_DOCS, 'tiene documentos completos');
    updateSession(phone, { data: { tieneDocs: true } });
  } else {
    addScore(phone, SCORING.NO_TIENE_DOCS, 'documentos incompletos');
    updateSession(phone, { data: { tieneDocs: false } });
  }
  
  return presentarSolucion(phone, getSession(phone));
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 5: PRESENTAR SOLUCIÓN PERSONALIZADA (Present)
// ─────────────────────────────────────────────────────────────────────────────
async function presentarSolucion(phone, session) {
  setState(phone, STATES.SOLUCION);
  
  const { servicio, estado, urgencia, tieneDocs } = session.data;
  const nombreServicio = SERVICIOS[servicio] || 'gestión vehicular';
  const precio = PRECIOS_ORIENTATIVOS[servicio] || 'A confirmar por el gestor.';
  
  const urgenciaTexto = {
    alta:   '⚡ *Urgente* — Podemos iniciar hoy mismo.',
    media:  '📅 *Normal* — En los próximos días sin problema.',
    baja:   '🔍 *Exploratoria* — Cuando quieras iniciar.',
  }[urgencia] || '';

  const docsTexto = tieneDocs
    ? '📂 *Documentos:* Completos — Listo para arrancar.'
    : '📂 *Documentos:* Incompletos — Te decimos qué necesitas exactamente.';
  
  const mensaje =
    `✨ *Solución personalizada para ti:*\n\n`
    + `📋 *Trámite:* ${nombreServicio}\n`
    + `📍 *Estado:* ${estado}\n`
    + `${urgenciaTexto}\n`
    + `${docsTexto}\n\n`
    + `💰 *Inversión aproximada:*\n${precio}\n\n`
    + `🔒 *¿Por qué con nosotros?*\n`
    + `✅ +18 años de experiencia\n`
    + `✅ Documentación oficial, verificable en gobierno\n`
    + `✅ Sin que pierdas un día de trabajo\n`
    + `✅ +50 reseñas 5⭐ en Google Maps`;
  
  await wa.sendText(phone, mensaje);
  await delay(1500);
  
  // El cierre Apple: una sola pregunta, dos opciones claras
  return wa.sendButtons(phone, {
    header: '🎯 ¿Cómo prefieres continuar?',
    body: 'Basado en tu caso, tenemos todo listo para empezar. ¿Cuál es el siguiente paso?',
    footer: '¡Sin presión! Toma la decisión que más te acomode.',
    buttons: [
      { id: 'cierre_pago',    title: '💳 Ver datos de pago' },
      { id: 'cierre_humano',  title: '💬 Hablar con gestor' },
      { id: 'cierre_duda',    title: '❓ Tengo una pregunta' },
    ],
  });
}

async function manejarDecisionSolucion(phone, mensaje, session) {
  const id = extractButtonId(mensaje);
  const intenciones = await detectarIntencion(mensaje);
  
  if (id === 'cierre_pago' || intenciones.quierePagar) {
    return enviarDatosPago(phone, session);
  }
  
  if (id === 'cierre_humano' || intenciones.quiereHumano) {
    return escalarAHumano(phone, session, 'El cliente eligió hablar con humano después de ver la solución');
  }
  
  if (id === 'cierre_duda' || intenciones.objecion) {
    return manejarObjecionConIA(phone, mensaje, session);
  }
  
  // Texto libre → IA
  setState(phone, STATES.OBJECION_IA);
  updateSession(phone, { data: { objeciones: session.data.objeciones + 1 } });
  const respuesta = await responderConIA(session.historial, mensaje, getSession(phone));
  addToHistory(phone, 'user', mensaje);
  addToHistory(phone, 'assistant', respuesta);
  await wa.sendText(phone, respuesta);
  await delay(1000);
  
  // Después de la respuesta de IA, volver a ofrecer las opciones de cierre
  return wa.sendButtons(phone, {
    body: '¿Te quedó claro? ¿Cómo seguimos?',
    buttons: [
      { id: 'cierre_pago',   title: '💳 Ver datos de pago' },
      { id: 'cierre_humano', title: '💬 Hablar con gestor' },
    ],
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 6A: CIERRE — DATOS DE PAGO (End / Close)
// ─────────────────────────────────────────────────────────────────────────────
async function enviarDatosPago(phone, session) {
  setState(phone, STATES.CIERRE_PAGO);
  
  const { servicio, estado } = session.data;
  const precio = PRECIOS_ORIENTATIVOS[servicio] || 'El gestor te confirma el monto.';
  
  const mensaje =
    `🎉 *¡Excelente decisión!*\n\n`
    + `Para iniciar tu trámite de *${SERVICIOS[servicio] || 'gestoría vehicular'}* en *${estado}*:\n\n`
    + `─────────────────────\n`
    + `🏦 *Transferencia / SPEI:*\n`
    + `👤 Titular: ${process.env.BANCO_TITULAR}\n`
    + `🏦 Banco: ${process.env.BANCO_NOMBRE}\n`
    + `💳 CLABE: \`${process.env.BANCO_CLABE}\`\n\n`
    + `💰 *Inversión:* ${precio}\n`
    + `─────────────────────\n\n`
    + `📋 *Pasos para iniciar:*\n`
    + `1️⃣ Realiza la transferencia\n`
    + `2️⃣ Envía aquí tu *comprobante de pago* 📸\n`
    + `3️⃣ El gestor confirma en *menos de 2 horas* ✅\n\n`
    + `🔒 *Tu trámite queda garantizado una vez confirmado el pago.*`;
  
  await wa.sendText(phone, mensaje);
  await delay(1200);
  
  return wa.sendButtons(phone, {
    body: '¿Ya realizaste la transferencia?',
    buttons: [
      { id: 'pago_realizado', title: '✅ Ya pagué, aquí va el comprobante' },
      { id: 'pago_duda',      title: '❓ Tengo una duda del pago' },
      { id: 'pago_humano',    title: '💬 Hablar con el gestor' },
    ],
  });
}

async function manejarCierrePago(phone, mensaje, session) {
  const id = extractButtonId(mensaje);
  const msgLow = mensaje.toLowerCase();
  
  if (id === 'pago_realizado' || msgLow.includes('pag') || msgLow.includes('transf') || msgLow.includes('deposit')) {
    setState(phone, STATES.PAGO_RECIBIDO);
    await wa.sendText(phone,
      '🎉 *¡Excelente!* Recibimos tu comprobante.\n\n'
      + '✅ El gestor revisará y confirmará tu pago *en las próximas 2 horas*.\n\n'
      + '📲 Te llegará confirmación por aquí mismo. '
      + 'Si tienes dudas, escribe `gestor` en cualquier momento.'
    );
    // Notificar internamente al equipo
    await notificarEquipo(phone, session, '💰 PAGO RECIBIDO — Revisar comprobante');
    return;
  }
  
  if (id === 'pago_humano') {
    return escalarAHumano(phone, session, 'Duda en proceso de pago');
  }
  
  // Duda → IA
  const respuesta = await responderConIA(session.historial, mensaje, getSession(phone));
  addToHistory(phone, 'user', mensaje);
  addToHistory(phone, 'assistant', respuesta);
  return wa.sendText(phone, respuesta);
}

// ─────────────────────────────────────────────────────────────────────────────
// PASO 6B: ESCALAR A HUMANO (Listen + Hand-off)
// ─────────────────────────────────────────────────────────────────────────────
async function escalarAHumano(phone, session, razon) {
  setState(phone, STATES.ESCALADO_HUMANO);
  
  await wa.sendText(phone,
    '💬 *Perfecto*. Te voy a conectar con uno de nuestros gestores ahora mismo.\n\n'
    + '⏳ Mientras esperas, ¿ya tienes listos:\n'
    + '• 📸 Foto de tu INE (frente y vuelta)\n'
    + '• 📄 Factura del vehículo\n'
    + '• 🏠 Comprobante de domicilio?\n\n'
    + 'Tenerlos listos *acelera el proceso* ⚡'
  );
  
  // Notificar al equipo que hay un prospecto calificado esperando
  await notificarEquipo(phone, session, `🔴 PROSPECTO CALIFICADO LISTO (Score: ${session.score}/100)\nMotivo: ${razon}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// MANEJO DE OBJECIONES CON IA (Listen)
// ─────────────────────────────────────────────────────────────────────────────
async function manejarObjecionConIA(phone, mensaje, session) {
  setState(phone, STATES.OBJECION_IA);
  updateSession(phone, { data: { objeciones: session.data.objeciones + 1 } });
  
  // Si hay más de 3 objeciones, escalar a humano
  if (session.data.objeciones >= 3) {
    return escalarAHumano(phone, session, 'Múltiples objeciones — necesita humano');
  }
  
  addToHistory(phone, 'user', mensaje);
  const respuesta = await responderConIA(session.historial, mensaje, getSession(phone));
  addToHistory(phone, 'assistant', respuesta);
  
  await wa.sendText(phone, respuesta);
  await delay(1000);
  
  // Tras resolver objeción, intentar cierre nuevamente
  const intenciones = await detectarIntencion(respuesta);
  if (!intenciones.quierePagar) {
    await delay(500);
    return wa.sendButtons(phone, {
      body: '¿Aclarado? ¿Cómo seguimos? 😊',
      buttons: [
        { id: 'cierre_pago',   title: '💳 Ver datos de pago' },
        { id: 'cierre_humano', title: '💬 Hablar con gestor' },
      ],
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// DESPEDIDA SUAVE (para no calificados)
// ─────────────────────────────────────────────────────────────────────────────
async function enviarDespedidaSuave(phone, mensajePersonalizado) {
  await wa.sendText(phone,
    mensajePersonalizado + '\n\n'
    + `🌐 Puedes ver todos nuestros servicios en:\n${process.env.SITE_URL}\n\n`
    + '¡Hasta pronto! Si en algún momento necesitas apoyo con tu trámite vehicular, aquí estaremos. 👋😊'
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// NOTIFICACIÓN INTERNA AL EQUIPO
// Cuando hay un lead calificado o un pago, notifica a Gestor Duran / Erika
// ─────────────────────────────────────────────────────────────────────────────
async function notificarEquipo(phone, session, evento) {
  const resumen =
    `🔔 *ALERTA BOT — GESTOR DE AUTOS*\n\n`
    + `📱 Cliente: wa.me/${phone}\n`
    + `📊 Score: ${session.score}/100\n`
    + `🎯 Servicio: ${SERVICIOS[session.data.servicio] || 'No definido'}\n`
    + `📍 Estado: ${session.data.estado || 'No definido'}\n`
    + `⏰ Urgencia: ${session.data.urgencia || 'No definida'}\n`
    + `📄 Docs: ${session.data.tieneDocs ? '✅ Listos' : '⚠️ Incompletos'}\n\n`
    + `📝 *Evento:* ${evento}`;
  
  // Enviar notificación al número del Gestor Duran
  try {
    await wa.sendText(process.env.GESTOR_DURAN_PHONE, resumen);
  } catch (e) {
    console.error('No se pudo notificar a Gestor Duran:', e.message);
  }
  
  console.log(`📢 [TEAM] Notificación enviada para ${phone}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILIDADES
// ─────────────────────────────────────────────────────────────────────────────
function extractButtonId(mensaje) {
  // WhatsApp devuelve el ID del botón en el payload interactivo
  // Esta función extrae el ID si el mensaje ya viene procesado como string del ID
  return mensaje?.startsWith('btn_') || mensaje?.startsWith('urgencia_')
    || mensaje?.startsWith('estado_') || mensaje?.startsWith('docs_')
    || mensaje?.startsWith('cierre_') || mensaje?.startsWith('pago_')
    ? mensaje : null;
}

function extractListId(mensaje) {
  const validIds = Object.keys(SERVICIOS);
  return validIds.includes(mensaje) ? mensaje : null;
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { procesarMensaje };
