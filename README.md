# 🤖 Gestor de Autos — WhatsApp Sales Bot

Bot de ventas automatizado para WhatsApp que filtra prospectos, maneja objeciones con IA y guía al cliente hasta el pago.

---

## 🧠 Filosfía de Venta

Método **A.P.P.L.E** (estilo Apple Store):

| Paso | Descripción | En el bot |
|------|-------------|-----------|
| **A**pproach | Acercamiento cálido, sin presión | Mensaje de bienvenida |
| **P**robe | Sondear la necesidad real | 3 preguntas con botones |
| **P**resent | Presentar LA solución ideal | Resumen personalizado |
| **L**isten | Escuchar y manejar objeciones | GPT-4 responde en texto libre |
| **E**nd | Cerrar con UNA acción clara | "¿Datos de pago o gestor?" |

---

## 🔄 Flujo de Conversación

```
Cliente escribe por primera vez
        │
        ▼
[BIENVENIDA] — 3 botones: Empecemos / Ver sitio / Hablar con gestor
        │
        ▼
[P1: URGENCIA] — 🔥 Urgente (+25pts) / 📅 Esta semana (+10) / 🔍 Solo viendo (-30 → FILTRADO)
        │
        ▼
[P2: SERVICIO] — Lista con 6 servicios (+15pts)
        │
        ▼
[P3: ESTADO] — CDMX / EdoMex / Morelos (+15pts) / Otro (-40 → FILTRADO)
        │
        ▼
[P4: DOCUMENTOS] — Sí/Casi/No (informativo, +5-10pts)
        │
        ▼
[SOLUCIÓN PERSONALIZADA] — Resumen + precio orientativo + urgencia
        │
        ├──► [💳 DATOS DE PAGO] → Instrucciones SPEI → Espera comprobante
        ├──► [💬 HABLAR CON GESTOR] → Escalado + notificación al equipo
        └──► [❓ PREGUNTA/OBJECIÓN] → GPT-4 maneja → Vuelve a cierre
```

---

## 📊 Sistema de Scoring

| Evento | Puntos |
|--------|--------|
| Urgencia alta ("lo necesito ya") | +25 |
| Urgencia media ("esta semana") | +10 |
| Urgencia baja ("solo viendo") | **-30** → Filtrado suave |
| Servicio elegido | +15 |
| Estado cubierto (CDMX/EdoMex/Morelos) | +15 |
| Estado NO cubierto | **-40** → Filtrado inmediato |
| Tiene documentos completos | +10 |
| Documentos incompletos | +5 |

**Score mínimo para continuar: 30 puntos**

---

## 🚀 Instalación

### Paso 1: Instalar dependencias

```bash
cd gestordeautos-bot
npm install
```

### Paso 2: Configurar variables de entorno

```bash
cp .env.example .env
# Edita .env con tus valores reales
```

| Variable | Dónde obtenerla |
|----------|-----------------|
| `WHATSAPP_TOKEN` | developers.facebook.com → Tu App → WhatsApp → Configuración de API |
| `WHATSAPP_PHONE_NUMBER_ID` | Misma página, "Phone number ID" |
| `WEBHOOK_VERIFY_TOKEN` | Invéntalo tú (cualquier cadena secreta) |
| `OPENAI_API_KEY` | platform.openai.com → API Keys |
| `BANCO_CLABE` | Tu CLABE interbancaria de 18 dígitos |
| `GESTOR_DURAN_PHONE` | 5215535757364 (con código de país, sin +) |

### Paso 3: Configurar Meta Business (WhatsApp Cloud API)

1. Ve a [developers.facebook.com](https://developers.facebook.com)
2. Crea una App → Tipo "Business"
3. Agrega el producto "WhatsApp"
4. En **Configuración de API**: Copia el Token y el Phone Number ID
5. En **Webhook**: URL = `https://TU_DOMINIO/webhook`, Token = tu `WEBHOOK_VERIFY_TOKEN`
6. Suscribirse a: `messages`

### Paso 4: Pruebas locales con ngrok

```bash
# Terminal 1
npm run dev

# Terminal 2
npx ngrok http 3000
# Usa la URL HTTPS que te da ngrok como URL del webhook en Meta
```

### Paso 5: Producción

Opciones recomendadas:

| Plataforma | Costo | Facilidad |
|------------|-------|-----------|
| **Railway** | ~$5/mes | ⭐⭐⭐⭐⭐ Conecta repo GitHub, deploy automático |
| **Render** | Gratis | ⭐⭐⭐⭐ Web Service Node.js |
| **VPS DigitalOcean** | $6/mes | ⭐⭐⭐ SSH + PM2 + Nginx |

---

## 📁 Estructura del Proyecto

```
gestordeautos-bot/
├── index.js            # Servidor Express + Webhook de Meta
├── src/
│   ├── flows.js        # Motor de flujos de venta (estado + scoring)
│   ├── sessions.js     # Sesiones en memoria (30 min TTL)
│   ├── whatsapp.js     # Helper WhatsApp Cloud API (texto, botones, listas)
│   └── openai.js       # GPT-4 + System Prompt estilo Apple Sales
├── .env.example        # Plantilla de variables de entorno
└── package.json
```

---

## 🧪 Comandos del chat (para testing)

| Comando | Efecto |
|---------|--------|
| `reiniciar` | Reinicia el flujo |
| `gestor` | Escala a humano |
| `hola` | Saludo / reinicio si expiró |

---

## ⚠️ Notas importantes

1. **Token permanente**: El token temporal expira. Genera uno permanente en Meta Business Manager.
2. **Ventana de 24h**: WhatsApp solo permite responder dentro de 24h del último mensaje del cliente. Para iniciar conversaciones necesitas "Message Templates" aprobadas.
3. **Sesiones**: En producción con múltiples instancias, usa Redis en lugar del Map en memoria.
4. **OpenAI**: GPT-4 solo se usa en objeciones/texto libre. Los botones no gastan tokens.
