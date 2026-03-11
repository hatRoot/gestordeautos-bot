/**
 * GESTOR DE AUTOS — WhatsApp Sales Bot
 * Módulo de gestión de sesiones (en memoria)
 * 
 * Cada sesión guarda: estado actual del flujo, respuestas del usuario,
 * score de calificación y tiempo de última interacción.
 * 
 * En producción: reemplaza el Map por Redis para persistencia.
 */

const sessions = new Map();

// Tiempo máximo de sesión inactiva: 30 minutos
const SESSION_TTL_MS = 30 * 60 * 1000;

// Estados posibles del flujo de ventas
const STATES = {
  INICIO:          'INICIO',           // Nunca ha interactuado
  BIENVENIDA:      'BIENVENIDA',       // Recibió mensaje de bienvenida
  P1_URGENCIA:     'P1_URGENCIA',      // Pregunta 1: ¿Para cuándo?
  P2_SERVICIO:     'P2_SERVICIO',      // Pregunta 2: ¿Qué trámite?
  P3_ESTADO:       'P3_ESTADO',        // Pregunta 3: ¿Qué estado?
  P4_DOCS:         'P4_DOCS',          // Pregunta 4: ¿Tienes documentos?
  SOLUCION:        'SOLUCION',         // Presentando la solución personalizada
  OBJECION_IA:     'OBJECION_IA',      // Manejando objeción con GPT-4
  CIERRE_PAGO:     'CIERRE_PAGO',      // El cliente pidió datos de pago
  ESCALADO_HUMANO: 'ESCALADO_HUMANO',  // Escalado a humano
  FILTRADO_FUERA:  'FILTRADO_FUERA',   // No calificó, salió del flujo
  PAGO_RECIBIDO:   'PAGO_RECIBIDO',    // El cliente dijo que pagó
};

/**
 * Obtiene o crea una sesión para un número de teléfono.
 */
function getSession(phone) {
  if (!sessions.has(phone)) {
    sessions.set(phone, createNewSession(phone));
  }
  const session = sessions.get(phone);
  
  // Si la sesión expiró, reinicia
  const ahora = Date.now();
  if (ahora - session.lastActivity > SESSION_TTL_MS) {
    const nueva = createNewSession(phone);
    sessions.set(phone, nueva);
    return nueva;
  }
  
  session.lastActivity = ahora;
  return session;
}

function createNewSession(phone) {
  return {
    phone,
    state:        STATES.INICIO,
    score:        0,           // Score de calificación (0-100)
    data: {
      nombre:     null,        // Nombre del prospecto (si lo da)
      urgencia:   null,        // 'alta' | 'media' | 'baja'
      servicio:   null,        // Servicio elegido
      estado:     null,        // CDMX | EdoMex | Morelos
      tieneDocs:  null,        // true | false
      objeciones: 0,           // Contador de objeciones
    },
    historial:    [],          // Para contexto de GPT-4
    lastActivity: Date.now(),
    createdAt:    Date.now(),
  };
}

function updateSession(phone, updates) {
  const session = getSession(phone);
  Object.assign(session, updates);
  if (updates.data) {
    Object.assign(session.data, updates.data);
  }
  session.lastActivity = Date.now();
  sessions.set(phone, session);
  return session;
}

function addScore(phone, points, razon) {
  const session = getSession(phone);
  session.score = Math.max(0, Math.min(100, session.score + points));
  console.log(`📊 [${phone}] Score: ${session.score} (${points > 0 ? '+' : ''}${points} por: ${razon})`);
  return session.score;
}

function setState(phone, newState) {
  const session = getSession(phone);
  session.state = newState;
  session.lastActivity = Date.now();
  sessions.set(phone, session);
  console.log(`🔄 [${phone}] Estado: ${newState}`);
}

function addToHistory(phone, role, content) {
  const session = getSession(phone);
  session.historial.push({ role, content });
  // Máximo 20 mensajes en contexto para no inflar tokens
  if (session.historial.length > 20) {
    session.historial.splice(0, 2);
  }
}

function deleteSession(phone) {
  sessions.delete(phone);
}

// Limpieza automática de sesiones expiradas cada 10 minutos
setInterval(() => {
  const ahora = Date.now();
  let limpias = 0;
  for (const [phone, session] of sessions.entries()) {
    if (ahora - session.lastActivity > SESSION_TTL_MS) {
      sessions.delete(phone);
      limpias++;
    }
  }
  if (limpias > 0) {
    console.log(`🧹 Sesiones expiradas eliminadas: ${limpias}`);
  }
}, 10 * 60 * 1000);

module.exports = {
  STATES,
  getSession,
  updateSession,
  addScore,
  setState,
  addToHistory,
  deleteSession,
};
