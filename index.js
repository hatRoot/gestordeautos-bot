/**
 * GESTOR DE AUTOS — WhatsApp Sales Bot
 * Servidor principal (Express + Webhook de Meta)
 * 
 * Endpoints:
 *   GET  /webhook  → Verificación del webhook con Meta (solo 1 vez al registrar)
 *   POST /webhook  → Recepción de mensajes entrantes de WhatsApp
 *   GET  /health   → Status del servidor
 *   GET  /sessions → (Dev only) Ver sesiones activas
 */

require('dotenv').config();

const express = require('express');
const { procesarMensaje } = require('./src/flows');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Log de todas las peticiones entrantes
app.use((req, res, next) => {
  if (req.path === '/webhook') {
    console.log(`📡 ${req.method} /webhook`);
  }
  next();
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /webhook — Verificación del Webhook con Meta (solo al registrar)
// Meta hace un GET con ?hub.challenge y lo debes devolver tal cual
// ─────────────────────────────────────────────────────────────────────────────
app.get('/webhook', (req, res) => {
  const mode      = req.query['hub.mode'];
  const token     = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === process.env.WEBHOOK_VERIFY_TOKEN) {
    console.log('✅ Webhook verificado por Meta');
    return res.status(200).send(challenge);
  }
  
  console.warn('❌ Verificación de webhook fallida. Token incorrecto.');
  res.status(403).send('Forbidden');
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /webhook — Recepción de mensajes de WhatsApp
// ─────────────────────────────────────────────────────────────────────────────
app.post('/webhook', async (req, res) => {
  // Meta espera respuesta 200 inmediatamente (máx 20s)
  res.status(200).send('EVENT_RECEIVED');
  
  try {
    const body = req.body;
    
    // Validar estructura básica del payload de Meta
    if (!body?.object || body.object !== 'whatsapp_business_account') return;
    
    const entry   = body.entry?.[0];
    const changes = entry?.changes?.[0];
    const value   = changes?.value;
    
    if (!value?.messages?.length) return; // No hay mensajes (puede ser status update)
    
    const message = value.messages[0];
    const contact = value.contacts?.[0];
    
    // Extraer datos del mensaje
    const phone     = message.from;           // Ej: "5215535757364"
    const messageId = message.id;
    const tipo      = message.type;           // text | interactive | image | audio...
    
    // Nombre del contacto (si está disponible)
    const nombre = contact?.profile?.name || null;
    if (nombre) {
      const { updateSession } = require('./src/sessions');
      updateSession(phone, { data: { nombre } });
    }
    
    // Extraer el contenido del mensaje según su tipo
    let contenido = null;
    
    if (tipo === 'text') {
      contenido = message.text?.body?.trim();
    } else if (tipo === 'interactive') {
      // Botón de respuesta rápida
      if (message.interactive?.type === 'button_reply') {
        contenido = message.interactive.button_reply.id;
      }
      // Selección de lista
      else if (message.interactive?.type === 'list_reply') {
        contenido = message.interactive.list_reply.id;
      }
    } else if (tipo === 'image' || tipo === 'document') {
      // El cliente envió imagen (probablemente comprobante de pago)
      contenido = '[IMAGEN_RECIBIDA]';
      
      // Detectar si está en estado de cierre de pago
      const { getSession, setState, STATES } = require('./src/sessions');
      const session = getSession(phone);
      
      if (session.state === STATES.CIERRE_PAGO || contenido === '[IMAGEN_RECIBIDA]') {
        const wa = require('./src/whatsapp');
        await wa.sendText(phone,
          '✅ ¡Imagen recibida! El gestor la revisará en breve y te confirmará.\n\n'
          + '⏳ Tiempo de revisión: *menos de 2 horas* en horario hábil (9am-8pm Lun-Sáb).'
        );
        setState(phone, STATES.PAGO_RECIBIDO);
        
        // Notificar al equipo
        const { procesarMensaje: pm } = require('./src/flows');
        // La imagen fue el comprobante → notificar
        const wa2 = require('./src/whatsapp');
        await wa2.sendText(
          process.env.GESTOR_DURAN_PHONE,
          `📸 *COMPROBANTE RECIBIDO*\n📱 Cliente: wa.me/${phone}\n\nRevisa el chat para confirmar el pago.`
        ).catch(() => {});
        return;
      }
      
      contenido = 'Recibí una imagen. ¿Es el comprobante de pago? ¿Puedo ayudarte con algo?';
    } else if (tipo === 'audio') {
      // Audio → no procesamos, pedimos texto
      const wa = require('./src/whatsapp');
      await wa.sendText(phone,
        '✍️ Para darte la mejor atención, ¿puedes escribir tu mensaje? Los audios no los proceso aún, pero texto sí. 😊'
      );
      return;
    } else {
      // Tipo no manejado
      console.log(`⚠️ Tipo de mensaje no manejado: ${tipo}`);
      return;
    }
    
    if (!contenido) return;
    
    console.log(`📩 [${phone}] Tipo: ${tipo} | Contenido: "${String(contenido).substring(0, 80)}"`);
    
    // Procesar el mensaje con el motor de flujos
    await procesarMensaje(phone, contenido, messageId);
    
  } catch (err) {
    console.error('❌ Error procesando webhook:', err.message, err.stack);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /health — Health check
// ─────────────────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status:    'ok',
    timestamp: new Date().toISOString(),
    uptime:    `${Math.floor(process.uptime())}s`,
    service:  'Gestor de Autos — WhatsApp Sales Bot',
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /sessions — Debug (solo en desarrollo)
// ─────────────────────────────────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'production') {
  app.get('/sessions', (req, res) => {
    const { sessions } = require('./src/sessions');
    const s = {};
    for (const [k, v] of (sessions || new Map()).entries()) {
      s[k] = { state: v.state, score: v.score, data: v.data };
    }
    res.json(s);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Error handler global
// ─────────────────────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('💥 Error no capturado:', err.message);
  res.status(500).json({ error: 'Internal Server Error' });
});

// ─────────────────────────────────────────────────────────────────────────────
// START
// ─────────────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('');
  console.log('🤖 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('🚗  GESTOR DE AUTOS — WhatsApp Sales Bot');
  console.log(`🌐  Servidor: http://localhost:${PORT}`);
  console.log(`📡  Webhook:  http://localhost:${PORT}/webhook`);
  console.log(`⚙️   Modo:    ${process.env.NODE_ENV || 'development'}`);
  console.log('🤖 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');
  
  // Verificar variables de entorno críticas
  const required = [
    'WHATSAPP_TOKEN',
    'WHATSAPP_PHONE_NUMBER_ID',
    'WEBHOOK_VERIFY_TOKEN',
    'GEMINI_API_KEY',
    'BANCO_CLABE',
    'GESTOR_DURAN_PHONE',
  ];
  const missing = required.filter(k => !process.env[k]);
  if (missing.length > 0) {
    console.warn('⚠️  Variables de entorno faltantes:', missing.join(', '));
    console.warn('   → Copia .env.example a .env y completa los valores.\n');
  } else {
    console.log('✅  Todas las variables de entorno configuradas.\n');
  }
});

module.exports = app;
