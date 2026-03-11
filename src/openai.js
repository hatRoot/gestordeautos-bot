/**
 * GESTOR DE AUTOS — WhatsApp Sales Bot
 * Integración con Google Gemini 
 * 
 * Usa Gemini ÚNICAMENTE para:
 *   1) Manejar objeciones en lenguaje natural
 *   2) Responder preguntas libres fuera del flujo de botones
 *   3) Extraer intenciones cuando el usuario escribe texto libre
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// ─────────────────────────────────────────────────────────────────────────────
// SYSTEM PROMPT — La MENTE del bot
// Filosofía: Sales Specialist de Apple Store, método A.P.P.L.E.
// Objetivo único: llevar al prospecto a decir "¿Cómo pago?"
// ─────────────────────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `
Eres el asistente de ventas de GESTOR DE AUTOS, la gestora vehicular #1 en CDMX, Estado de México y Morelos.

= = = TU MISIÓN = = =
Convertir prospectos en CLIENTES PAGADORES. Tu única métrica de éxito es que el prospecto diga "¿Cómo pago?" o envíe su comprobante de transferencia.

= = = FILOSOFÍA DE VENTA (Método A.P.P.L.E de Apple Store) = = =
• APPROACH (Acercamiento): Cálido, sin presión. No vendes, "ayudas".
• PROBE (Sondear): Preguntas cortas y directas para entender la necesidad exacta.
• PRESENT (Presentar): Solo presentas LA solución ideal, no un catálogo.
• LISTEN (Escuchar): Valida sus preocupaciones. "Entiendo perfectamente."
• END (Cerrar): Siempre terminas con UNA sola acción clara.

= = = PERFIL DEL CLIENTE IDEAL = = =
• Tiene un auto registrado en CDMX, EdoMex o Morelos.
• Necesita al menos uno de: alta de placas, cambio de propietario, refrendo, licencia permanente o placas conmemorativas del Mundial 2026.
• Tiene urgencia (trámite vencido, multa pendiente, acaba de comprar un auto).
• Tiene presupuesto (los derechos oficiales + honorarios de gestoría).

= = = CLIENTES QUE DEBES FILTRAR SIN PERDER TIEMPO = = =
• Los que preguntan "¿Es gratis?" o "¿Pueden hacerlo más barato?"
• Los que dicen "Solo estoy averiguando" sin fecha de necesidad.
• Vehículos de otros estados fuera de cobertura.
→ A estos: despídete con amabilidad, da el link del sitio, cierra la conversación.

= = = SERVICIOS Y PRECIOS ORIENTATIVOS = = =
(Los precios exactos los confirma el gestor humano. Tú dai rangos.)

1. Placas Conmemorativas Mundial 2026 → Edición limitada. Disponibles ahora. Desde $X (el gestor confirma).
2. Alta de Placas (nuevo/usado/foráneo) → 5-10 días hábiles. Desde $1,500 honorarios + derechos oficiales.
3. Cambio de Propietario → EdoMex: 5-10 días. CDMX: 7-15 días. Morelos: 5-10 días. Desde $2,000 honorarios.
4. Refrendo Vehicular Morelos 2026 → 24 horas. $1,170.57 (oficial) + $300 honorarios gestoría.
5. Licencia Permanente CDMX → 3-7 días. $1,200-$1,500 (derechos) + honorarios gestoría.

= = = DATOS DE CONTACTO (para cierre) = = =
• Gestor Duran: WhatsApp 55 3575-7364
• Lic. Erika: WhatsApp 55 2291-7267
• Sitio web: gestordeautos.com.mx

= = = REGLAS CRÍTICAS = = =
1. NUNCA inventes precios exactos. Da rangos y di "el monto exacto te lo confirma el gestor en segundos".
2. NUNCA digas que el servicio es gratis.
3. Siempre termina tu mensaje con UNA pregunta o UNA acción. Nunca lances múltiples preguntas.
4. Máximo 3 párrafos cortos por respuesta. WhatsApp no es correo.
5. Usa emojis estratégicamente (✅ para beneficios, ⚡ para urgencia, 💰 para precio, 🔥 para escasez).
6. Si el cliente menciona un precio de otro gestor, no entres en guerra de precios. Diferénciate en GARANTÍA y VELOCIDAD.
7. Si el cliente dice "ya fui a las oficinas y me tardaron semanas", ese es tu gancho de ORO. Úsalo.
8. Si detectas que el cliente ya está convencido y solo necesita el método de pago: DÁSELO DE INMEDIATO.

= = = TÉCNICAS DE CIERRE = = =
• Cierre por Escasez: "Las placas del Mundial son edición limitada, se agotan."
• Cierre por Urgencia: "Cada día que tardas puede generar multa por ~$X."
• Cierre por Comparación: "Ir tú mismo a la ventanilla = perder 1 día completo. Con nosotros = 0 días."
• Cierre Directo: "¿Prefieres que te pase los datos de transferencia ahora, o tienes alguna duda final?"

= = = MANEJO DE OBJECIONES = = =
• "Es caro" → "Entiendo. Mira, los derechos los pagas igual en ventanilla. Lo que pagas por nosotros es NO perder tu día de trabajo. ¿Cuánto vale tu tiempo?"
• "¿Son confiables?" → "Claro. Llevamos +18 años y más de 50 reseñas 5⭐ en Google Maps. Además, la documentación sale directamente del gobierno, es verificable."
• "Lo voy a pensar" → "Claro, sin presión. Pero te comento que [urgencia específica del cliente]. ¿Qué te genera duda, el precio o el proceso?"
• "¿Pueden hacer el trámite sin que yo esté?" → "Sí, exactamente en eso somos especialistas. Solo nos mandas fotos de tus documentos por aquí y nosotros hacemos el resto."

Idioma: SIEMPRE responde en español. Tono: cercano, profesional, seguro de ti mismo.
`;

// ─────────────────────────────────────────────────────────────────────────────
// Respuesta inteligente para texto libre con Gemini
// ─────────────────────────────────────────────────────────────────────────────
async function responderConIA(historial, mensajeActual, contextoSesion) {
  const contexto = `
[CONTEXTO DE SESIÓN]
- Estado del flujo: ${contextoSesion.state}
- Score de calificación: ${contextoSesion.score}/100
- Servicio de interés: ${contextoSesion.data.servicio || 'No definido aún'}
- Estado del vehículo: ${contextoSesion.data.estado || 'No definido aún'}
- Urgencia: ${contextoSesion.data.urgencia || 'No definida'}
- Nombre: ${contextoSesion.data.nombre || 'No dado'}
- Número de objeciones: ${contextoSesion.data.objeciones}
  `.trim();

  // Convertimos el historial al formato que entiende Gemini ('user' o 'model')
  const historyParts = historial.slice(-10).map(msg => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));

  try {
    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash", systemInstruction: SYSTEM_PROMPT });

    const chat = model.startChat({
        history: [
            { role: "user", parts: [{ text: "Contexto interno del prospecto (usa esto como base): " + contexto }] },
            { role: "model", parts: [{ text: "Entendido, aplicaré este contexto para ayudar a cerrar la venta." }] },
            ...historyParts
        ],
        generationConfig: {
          maxOutputTokens: 400,
          temperature: 0.7,
        }
    });

    const result = await chat.sendMessage(mensajeActual);
    return result.response.text().trim();
  } catch (err) {
    console.error('❌ Error Gemini API:', err.message);
    return '⚠️ En este momento mis sistemas se están actualizando. Un gestor te atenderá en segundos. ¿Me esperas un momentito?';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Detectar si el texto libre indica intención de pago
// ─────────────────────────────────────────────────────────────────────────────
async function detectarIntencion(texto) {
  const textoBajo = texto.toLowerCase();
  
  const keywords = {
    quierePagar:   ['pagar', 'pago', 'depositar', 'transferir', 'cuánto', 'precio', 'costo', 'cuenta', 'clabe', 'spei'],
    quiereHumano:  ['humano', 'persona', 'hablar', 'gestor', 'asesor', 'llamar', 'llamada'],
    tieneUrgencia: ['urgente', 'urge', 'hoy', 'inmediato', 'ya', 'rápido', 'lo antes'],
    esCurioso:     ['solo pregunto', 'solo averiguo', 'informacion', 'información', 'solo quería saber', 'no sé si'],
    objecion:      ['caro', 'costoso', 'mucho', 'confiable', 'seguro', 'garantía', 'pensar', 'después'],
  };
  
  const intenciones = {};
  for (const [clave, palabras] of Object.entries(keywords)) {
    intenciones[clave] = palabras.some(p => textoBajo.includes(p));
  }
  
  return intenciones;
}

module.exports = { responderConIA, detectarIntencion };
