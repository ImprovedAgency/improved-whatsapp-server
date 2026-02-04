/**
 * Script de test pour vérifier le serveur SMS
 * 
 * Usage:
 * node test-sms.js
 */

const fetch = require('node-fetch');

const API_URL = 'http://localhost:3000';

// Couleurs pour le terminal
const colors = {
    reset: '\x1b[0m',
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    cyan: '\x1b[36m'
};

function log(message, color = 'reset') {
    console.log(`${colors[color]}${message}${colors.reset}`);
}

async function testHealthCheck() {
    log('\n📡 Test 1: Health Check', 'cyan');
    try {
        const response = await fetch(`${API_URL}/health`);
        const data = await response.json();

        if (data.status === 'OK') {
            log('✅ Serveur opérationnel', 'green');
            log(`   Timestamp: ${data.timestamp}`, 'blue');
            return true;
        } else {
            log('❌ Serveur ne répond pas correctement', 'red');
            return false;
        }
    } catch (error) {
        log('❌ Impossible de se connecter au serveur', 'red');
        log(`   Erreur: ${error.message}`, 'red');
        log('   Assurez-vous que le serveur est démarré (npm start)', 'yellow');
        return false;
    }
}

async function testSMS() {
    log('\n📱 Test 2: Envoi SMS de test', 'cyan');

    const testData = {
        phoneNumber: '+237690123456', // Remplacez par votre numéro de test
        fullName: 'Test Utilisateur',
        courseType: 'INTENSIVE',
        startDate: '2026-02-15'
    };

    log(`   Envoi à: ${testData.phoneNumber}`, 'blue');

    try {
        const response = await fetch(`${API_URL}/api/send-confirmation-sms`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(testData)
        });

        const data = await response.json();

        if (data.success) {
            log('✅ SMS envoyé avec succès', 'green');
            log(`   SID Twilio: ${data.twilioSid}`, 'blue');
            log(`   Envoyé à: ${data.sentTo}`, 'blue');
            return true;
        } else {
            log('❌ Échec de l\'envoi SMS', 'red');
            log(`   Erreur: ${data.error}`, 'red');
            if (data.details) {
                log(`   Détails: ${data.details}`, 'yellow');
            }
            return false;
        }
    } catch (error) {
        log('❌ Erreur lors de l\'envoi', 'red');
        log(`   ${error.message}`, 'red');
        return false;
    }
}

async function testInvalidNumber() {
    log('\n🔍 Test 3: Validation numéro invalide', 'cyan');

    const testData = {
        phoneNumber: '123', // Numéro invalide
        fullName: 'Test',
        courseType: 'INTENSIVE'
    };

    try {
        const response = await fetch(`${API_URL}/api/send-confirmation-sms`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(testData)
        });

        const data = await response.json();

        if (!data.success) {
            log('✅ Validation fonctionne correctement', 'green');
            log(`   Message d'erreur: ${data.error}`, 'blue');
            return true;
        } else {
            log('⚠️  Validation devrait rejeter ce numéro', 'yellow');
            return false;
        }
    } catch (error) {
        log('❌ Erreur inattendue', 'red');
        return false;
    }
}

async function runAllTests() {
    log('╔════════════════════════════════════════════╗', 'cyan');
    log('║   TEST SERVEUR SMS - IMPROVED SKILLS       ║', 'cyan');
    log('╚════════════════════════════════════════════╝', 'cyan');

    const results = [];

    // Test 1: Health Check
    results.push(await testHealthCheck());

    if (!results[0]) {
        log('\n⚠️  Serveur non accessible. Tests suivants annulés.', 'yellow');
        process.exit(1);
    }

    // Test 2: Envoi SMS
    results.push(await testSMS());

    // Test 3: Validation
    results.push(await testInvalidNumber());

    // Résumé
    log('\n╔════════════════════════════════════════════╗', 'cyan');
    log('║              RÉSUMÉ DES TESTS              ║', 'cyan');
    log('╚════════════════════════════════════════════╝', 'cyan');

    const passed = results.filter(r => r).length;
    const total = results.length;

    log(`\nTests réussis: ${passed}/${total}`, passed === total ? 'green' : 'yellow');

    if (passed === total) {
        log('\n🎉 Tous les tests sont passés !', 'green');
        log('Votre serveur SMS est prêt à être utilisé.', 'green');
    } else {
        log('\n⚠️  Certains tests ont échoué.', 'yellow');
        log('Vérifiez la configuration de votre serveur.', 'yellow');
    }

    log('\n📚 Pour plus d\'informations, consultez:', 'blue');
    log('   - server/README.md', 'blue');
    log('   - server/NOTES.md', 'blue');
    log('   - GUIDE_DEMARRAGE.md', 'blue');
}

// Exécution
runAllTests().catch(error => {
    log('\n❌ Erreur critique:', 'red');
    log(error.message, 'red');
    process.exit(1);
});
