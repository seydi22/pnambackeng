// Réinitialise la double authentification d'un compte du portail (téléphone perdu).
// Usage : docker exec pnam-backend node scripts/resetMfa.js <matricule>
const mongoose = require('mongoose');
require('dotenv').config({ quiet: true });
const mfa = require('../services/mfaService');
const Log = require('../models/Log');

async function main() {
    const matricule = String(process.argv[2] || '').trim();
    if (!matricule) throw new Error('Usage : node scripts/resetMfa.js <matricule>');
    await mongoose.connect(process.env.MONGO_URI);
    try {
        const agent = await mfa.reset({ matricule, role: { $in: mfa.MFA_ROLES } });
        if (!agent) throw new Error(`Aucun compte du portail nommé ${matricule}.`);
        await Log.create({
            matricule: 'Système',
            action: 'Réinitialisation de la double authentification',
            outcome: 'succes',
            cible: agent.matricule,
            cibleId: String(agent._id),
            detail: 'Commande exécutée sur le serveur',
        });
        console.log(`Double authentification réinitialisée pour ${agent.matricule}. Un nouveau QR code sera proposé à la prochaine connexion.`);
    } finally {
        await mongoose.disconnect();
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
});
