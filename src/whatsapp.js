/**
 * GESTOR DE AUTOS — WhatsApp Sales Bot
 * Helper para enviar mensajes mediante la WhatsApp Cloud API (Meta)
 * 
 * Soporta: texto, botones interactivos, listas, plantillas.
 */

const axios = require('axios');

const BASE_URL = `https://graph.facebook.com/v19.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}`;
const HEADERS  = {
  'Authorization': `Bearer ${process.env.WHATSAPP_TOKEN}`,
  'Content-Type':  'application/json',
};

// ─────────────────────────────────────────────────────────────────────────────
// ENVIAR MENSAJE DE TEXTO SIMPLE
// ─────────────────────────────────────────────────────────────────────────────
async function sendText(to, text) {
  const payload = {
    messaging_product: 'whatsapp',
    to,
    type: 'text',
    text: { body: text, preview_url: false },
  };
  return _send(payload);
}

// ─────────────────────────────────────────────────────────────────────────────
// BOTONES DE RESPUESTA RÁPIDA (máx. 3 botones)
// buttons = [{ id: 'id_unico', title: 'Texto' }, ...]
// ─────────────────────────────────────────────────────────────────────────────
async function sendButtons(to, { header, body, footer, buttons }) {
  const payload = {
    messaging_product: 'whatsapp',
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      ...(header && {
        header: { type: 'text', text: header },
      }),
      body: { text: body },
      ...(footer && {
        footer: { text: footer },
      }),
      action: {
        buttons: buttons.map(b => ({
          type: 'reply',
          reply: { id: b.id, title: b.title.substring(0, 20) }, // API limit: 20 chars
        })),
      },
    },
  };
  return _send(payload);
}

// ─────────────────────────────────────────────────────────────────────────────
// LISTA DE OPCIONES (hasta 10 filas, útil para servicios)
// sections = [{ title: 'Sección', rows: [{ id, title, description }] }]
// ─────────────────────────────────────────────────────────────────────────────
async function sendList(to, { header, body, footer, buttonText, sections }) {
  const payload = {
    messaging_product: 'whatsapp',
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      ...(header && {
        header: { type: 'text', text: header },
      }),
      body: { text: body },
      ...(footer && {
        footer: { text: footer },
      }),
      action: {
        button: buttonText || 'Ver opciones',
        sections: sections.map(s => ({
          title: s.title,
          rows: s.rows.map(r => ({
            id:          r.id,
            title:       r.title.substring(0, 24),       // API limit
            description: (r.description || '').substring(0, 72), // API limit
          })),
        })),
      },
    },
  };
  return _send(payload);
}

// ─────────────────────────────────────────────────────────────────────────────
// MARCAR MENSAJE COMO LEÍDO
// ─────────────────────────────────────────────────────────────────────────────
async function markAsRead(messageId) {
  const payload = {
    messaging_product: 'whatsapp',
    status:            'read',
    message_id:        messageId,
  };
  return _send(payload, '/messages');
}

// ─────────────────────────────────────────────────────────────────────────────
// INTERNO: Ejecuta el request a Meta
// ─────────────────────────────────────────────────────────────────────────────
async function _send(payload, path = '/messages') {
  try {
    const res = await axios.post(`${BASE_URL}${path}`, payload, { headers: HEADERS });
    return res.data;
  } catch (err) {
    const errorData = err.response?.data || err.message;
    console.error('❌ Error WhatsApp API:', JSON.stringify(errorData, null, 2));
    throw err;
  }
}

module.exports = { sendText, sendButtons, sendList, markAsRead };
