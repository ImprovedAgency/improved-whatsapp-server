/**
 * ========================================
 * IMPROVED SKILLS - SERVEUR WHATSAPP PRO
 * ========================================
 * 
 * Serveur WhatsApp complet avec :
 * - Connexion Baileys
 * - Stockage Firestore
 * - Envoi programmé
 * - Envoi en masse
 * - Historique des messages
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const http = require('http');
const makeWASocket = require('@whiskeysockets/baileys').default;
const { DisconnectReason, useMultiFileAuthState } = require('@whiskeysockets/baileys');
const QRCode = require('qrcode');
const pino = require('pino');
const fs = require('fs');
const path = require('path');
const admin = require('firebase-admin');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST']
    }
});

const PORT = process.env.PORT || 3000;

// ========================================
// FIREBASE ADMIN INITIALIZATION
// ========================================
const firebaseConfig = {
    apiKey: "AIzaSyBWXOLhcgGECVKKkXpQJLSQdTgkSKQIaJo",
    authDomain: "improvedskills-academy.firebaseapp.com",
    projectId: "improvedskills-academy",
    storageBucket: "improvedskills-academy.firebasestorage.app",
    messagingSenderId: "1007942341046",
    appId: "1:1007942341046:web:d3e7f4e8e9a0b1c2d3e4f5"
};

// Initialize Firebase Admin (si pas déjà initialisé)
if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert({
            projectId: firebaseConfig.projectId,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n')
        }),
        databaseURL: `https://${firebaseConfig.projectId}.firebaseio.com`
    });
}

const db = admin.firestore();

// ========================================
// MIDDLEWARE
// ========================================
app.use(cors({ origin: '*', methods: ['GET', 'POST'] }));
app.use(express.json());
app.use(express.static('public'));

// ========================================
// WHATSAPP STATE
// ========================================
let sock = null;
let qrCodeData = null;
let isConnected = false;
let connectionStatus = 'disconnected';
let phoneNumber = null;
let scheduledMessages = new Map(); // Messages programmés

// ========================================
// BAILEYS CONNECTION
// ========================================
async function connectToWhatsApp() {
    const authFolder = path.join(__dirname, 'auth_info_baileys');

    if (!fs.existsSync(authFolder)) {
        fs.mkdirSync(authFolder);
    }

    const { state, saveCreds } = await useMultiFileAuthState(authFolder);

    sock = makeWASocket({
        auth: state,
        printQRInTerminal: true,
        logger: pino({ level: 'silent' }),
        browser: ['Improved Skills Academy', 'Chrome', '1.0.0']
    });

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            qrCodeData = await QRCode.toDataURL(qr);
            connectionStatus = 'qr_ready';
            console.log('📱 QR Code généré !');
            io.emit('qr', qrCodeData);
        }

        if (connection === 'close') {
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            console.log('❌ Connexion fermée. Reconnexion:', shouldReconnect);

            isConnected = false;
            connectionStatus = 'disconnected';
            phoneNumber = null;
            io.emit('status', { connected: false, status: 'disconnected' });

            if (shouldReconnect) {
                setTimeout(() => connectToWhatsApp(), 3000);
            }
        } else if (connection === 'open') {
            console.log('✅ Connecté à WhatsApp !');
            isConnected = true;
            connectionStatus = 'connected';
            qrCodeData = null;

            try {
                const user = sock.user;
                phoneNumber = user.id.split(':')[0];
                console.log(`📱 Numéro connecté: +${phoneNumber}`);

                // Sauvegarder la connexion dans Firestore
                await db.collection('whatsapp_config').doc('connection').set({
                    phoneNumber: phoneNumber,
                    connectedAt: admin.firestore.FieldValue.serverTimestamp(),
                    status: 'connected'
                });
            } catch (e) {
                console.warn('Impossible de récupérer le numéro');
            }

            io.emit('status', {
                connected: true,
                status: 'connected',
                phoneNumber: phoneNumber
            });

            // Démarrer le scheduler de messages
            startMessageScheduler();
        }
    });

    sock.ev.on('creds.update', saveCreds);
}

// ========================================
// MESSAGE SCHEDULER
// ========================================
async function startMessageScheduler() {
    console.log('🕐 Scheduler de messages démarré');

    setInterval(async () => {
        if (!isConnected || !sock) return;

        try {
            // Récupérer les messages programmés à envoyer
            const now = new Date();
            const snapshot = await db.collection('scheduled_messages')
                .where('status', '==', 'pending')
                .where('scheduledFor', '<=', now)
                .limit(10)
                .get();

            for (const doc of snapshot.docs) {
                const message = doc.data();
                await sendScheduledMessage(doc.id, message);
            }
        } catch (error) {
            console.error('Erreur scheduler:', error);
        }
    }, 10000); // Vérifier toutes les 10 secondes
}

async function sendScheduledMessage(messageId, messageData) {
    try {
        const jid = `${messageData.phoneNumber.replace(/[^0-9]/g, '')}@s.whatsapp.net`;

        await sock.sendMessage(jid, { text: messageData.message });

        // Mettre à jour le statut
        await db.collection('scheduled_messages').doc(messageId).update({
            status: 'sent',
            sentAt: admin.firestore.FieldValue.serverTimestamp()
        });

        // Ajouter à l'historique
        await db.collection('message_history').add({
            phoneNumber: messageData.phoneNumber,
            message: messageData.message,
            status: 'sent',
            sentAt: admin.firestore.FieldValue.serverTimestamp(),
            type: 'scheduled'
        });

        console.log(`✅ Message programmé envoyé à ${messageData.phoneNumber}`);
        io.emit('message_sent', { messageId, phoneNumber: messageData.phoneNumber });

    } catch (error) {
        console.error(`❌ Erreur envoi message programmé:`, error);

        await db.collection('scheduled_messages').doc(messageId).update({
            status: 'failed',
            error: error.message,
            failedAt: admin.firestore.FieldValue.serverTimestamp()
        });
    }
}

// ========================================
// ROUTES API
// ========================================

app.get('/health', (req, res) => {
    res.json({
        status: 'OK',
        message: 'Serveur WhatsApp Pro opérationnel',
        connected: isConnected,
        timestamp: new Date().toISOString()
    });
});

app.get('/qr', async (req, res) => {
    if (isConnected) {
        return res.json({
            success: false,
            message: 'Déjà connecté à WhatsApp',
            connected: true,
            phoneNumber: phoneNumber
        });
    }

    if (qrCodeData) {
        return res.json({
            success: true,
            qrCode: qrCodeData,
            message: 'Scannez ce QR code avec WhatsApp'
        });
    }

    res.json({
        success: false,
        message: 'QR code en cours de génération...',
        status: connectionStatus
    });
});

app.get('/status', (req, res) => {
    res.json({
        connected: isConnected,
        status: connectionStatus,
        phoneNumber: phoneNumber,
        timestamp: new Date().toISOString()
    });
});

app.post('/logout', async (req, res) => {
    try {
        if (sock) {
            await sock.logout();
            isConnected = false;
            connectionStatus = 'disconnected';
            phoneNumber = null;
            qrCodeData = null;

            const authFolder = path.join(__dirname, 'auth_info_baileys');
            if (fs.existsSync(authFolder)) {
                fs.rmSync(authFolder, { recursive: true, force: true });
            }

            // Mettre à jour Firestore
            await db.collection('whatsapp_config').doc('connection').update({
                status: 'disconnected',
                disconnectedAt: admin.firestore.FieldValue.serverTimestamp()
            });

            res.json({
                success: true,
                message: 'Déconnecté de WhatsApp avec succès'
            });
        } else {
            res.json({
                success: false,
                message: 'Aucune connexion active'
            });
        }
    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Envoyer un message immédiat
app.post('/send-message', async (req, res) => {
    try {
        if (!isConnected || !sock) {
            return res.status(503).json({
                success: false,
                error: 'WhatsApp non connecté'
            });
        }

        const { phoneNumber: targetNumber, message } = req.body;

        if (!targetNumber || !message) {
            return res.status(400).json({
                success: false,
                error: 'Numéro et message requis'
            });
        }

        const formattedNumber = targetNumber.replace(/[^0-9]/g, '');
        const jid = `${formattedNumber}@s.whatsapp.net`;

        await sock.sendMessage(jid, { text: message });

        // Sauvegarder dans l'historique
        await db.collection('message_history').add({
            phoneNumber: formattedNumber,
            message: message,
            status: 'sent',
            sentAt: admin.firestore.FieldValue.serverTimestamp(),
            type: 'instant'
        });

        console.log(`✅ Message envoyé à ${formattedNumber}`);

        res.json({
            success: true,
            message: 'Message envoyé avec succès',
            sentTo: formattedNumber
        });

    } catch (error) {
        console.error('❌ Erreur envoi:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Programmer un message
app.post('/schedule-message', async (req, res) => {
    try {
        const { phoneNumber, message, scheduledFor } = req.body;

        if (!phoneNumber || !message || !scheduledFor) {
            return res.status(400).json({
                success: false,
                error: 'Numéro, message et date requis'
            });
        }

        const docRef = await db.collection('scheduled_messages').add({
            phoneNumber: phoneNumber.replace(/[^0-9]/g, ''),
            message: message,
            scheduledFor: new Date(scheduledFor),
            status: 'pending',
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        res.json({
            success: true,
            message: 'Message programmé avec succès',
            messageId: docRef.id
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Envoi en masse avec délai aléatoire
app.post('/send-bulk', async (req, res) => {
    try {
        if (!isConnected || !sock) {
            return res.status(503).json({
                success: false,
                error: 'WhatsApp non connecté'
            });
        }

        const { contacts, message } = req.body;

        if (!contacts || !Array.isArray(contacts) || contacts.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'Liste de contacts requise'
            });
        }

        if (!message) {
            return res.status(400).json({
                success: false,
                error: 'Message requis'
            });
        }

        // Créer une campagne
        const campaignRef = await db.collection('campaigns').add({
            message: message,
            totalContacts: contacts.length,
            sentCount: 0,
            failedCount: 0,
            status: 'in_progress',
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        // Envoyer en arrière-plan avec délai aléatoire
        sendBulkMessages(campaignRef.id, contacts, message);

        res.json({
            success: true,
            message: `Envoi en masse démarré pour ${contacts.length} contacts`,
            campaignId: campaignRef.id
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

async function sendBulkMessages(campaignId, contacts, message) {
    let sentCount = 0;
    let failedCount = 0;

    for (const contact of contacts) {
        try {
            const formattedNumber = contact.phoneNumber.replace(/[^0-9]/g, '');
            const jid = `${formattedNumber}@s.whatsapp.net`;

            // Personnaliser le message si un nom est fourni
            const personalizedMessage = contact.name
                ? message.replace('{nom}', contact.name).replace('{name}', contact.name)
                : message;

            await sock.sendMessage(jid, { text: personalizedMessage });

            // Sauvegarder dans l'historique
            await db.collection('message_history').add({
                phoneNumber: formattedNumber,
                message: personalizedMessage,
                status: 'sent',
                sentAt: admin.firestore.FieldValue.serverTimestamp(),
                type: 'bulk',
                campaignId: campaignId
            });

            sentCount++;
            console.log(`✅ Message envoyé à ${formattedNumber} (${sentCount}/${contacts.length})`);

            // Émettre la progression
            io.emit('bulk_progress', {
                campaignId,
                sentCount,
                failedCount,
                total: contacts.length,
                progress: Math.round((sentCount + failedCount) / contacts.length * 100)
            });

            // Délai aléatoire entre 1.8 et 2.6 secondes
            const delay = Math.random() * (2600 - 1800) + 1800;
            await new Promise(resolve => setTimeout(resolve, delay));

        } catch (error) {
            failedCount++;
            console.error(`❌ Erreur envoi à ${contact.phoneNumber}:`, error.message);

            await db.collection('message_history').add({
                phoneNumber: contact.phoneNumber,
                message: message,
                status: 'failed',
                error: error.message,
                sentAt: admin.firestore.FieldValue.serverTimestamp(),
                type: 'bulk',
                campaignId: campaignId
            });
        }
    }

    // Mettre à jour la campagne
    await db.collection('campaigns').doc(campaignId).update({
        sentCount: sentCount,
        failedCount: failedCount,
        status: 'completed',
        completedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    io.emit('bulk_completed', {
        campaignId,
        sentCount,
        failedCount,
        total: contacts.length
    });

    console.log(`🎉 Campagne ${campaignId} terminée: ${sentCount} envoyés, ${failedCount} échoués`);
}

// Obtenir l'historique des messages
app.get('/message-history', async (req, res) => {
    try {
        const limit = parseInt(req.query.limit) || 50;

        const snapshot = await db.collection('message_history')
            .orderBy('sentAt', 'desc')
            .limit(limit)
            .get();

        const messages = [];
        snapshot.forEach(doc => {
            messages.push({
                id: doc.id,
                ...doc.data(),
                sentAt: doc.data().sentAt?.toDate()
            });
        });

        res.json({
            success: true,
            messages: messages,
            count: messages.length
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Obtenir les statistiques
app.get('/stats', async (req, res) => {
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const [totalMessages, todayMessages, campaigns] = await Promise.all([
            db.collection('message_history').count().get(),
            db.collection('message_history')
                .where('sentAt', '>=', today)
                .count().get(),
            db.collection('campaigns').count().get()
        ]);

        res.json({
            success: true,
            stats: {
                totalMessages: totalMessages.data().count,
                todayMessages: todayMessages.data().count,
                totalCampaigns: campaigns.data().count,
                connected: isConnected,
                phoneNumber: phoneNumber
            }
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// ========================================
// WEBSOCKET
// ========================================
io.on('connection', (socket) => {
    console.log('🔌 Client connecté');

    socket.emit('status', {
        connected: isConnected,
        status: connectionStatus,
        phoneNumber: phoneNumber
    });

    if (qrCodeData && !isConnected) {
        socket.emit('qr', qrCodeData);
    }

    socket.on('disconnect', () => {
        console.log('🔌 Client déconnecté');
    });
});

// ========================================
// ERROR HANDLING
// ========================================
app.use((err, req, res, next) => {
    console.error('Erreur serveur:', err);
    res.status(500).json({
        success: false,
        error: 'Erreur interne du serveur'
    });
});

app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: 'Route non trouvée'
    });
});

// ========================================
// START SERVER
// ========================================
server.listen(PORT, () => {
    console.log(`
╔════════════════════════════════════════════╗
║   IMPROVED SKILLS - WHATSAPP PRO           ║
╚════════════════════════════════════════════╝

✅ Serveur démarré sur le port ${PORT}
🌐 URL: http://localhost:${PORT}
📱 Connexion WhatsApp: ${isConnected ? 'Connecté' : 'En attente'}
🔥 Firestore: Activé
📊 Scheduler: Actif

Endpoints:
- GET  /health
- GET  /qr
- GET  /status
- GET  /stats
- GET  /message-history
- POST /logout
- POST /send-message
- POST /schedule-message
- POST /send-bulk

WebSocket: ws://localhost:${PORT}
    `);

    connectToWhatsApp().catch(err => {
        console.error('Erreur connexion WhatsApp:', err);
    });
});

module.exports = { app, server };
