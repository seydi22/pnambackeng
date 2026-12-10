const bcrypt = require('bcryptjs');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const Agent = require('../models/Agent');

dotenv.config();

async function createCentralAdmin() {
    const {
        MONGO_URI,
        CENTRAL_ADMIN_MATRICULE,
        CENTRAL_ADMIN_PASSWORD,
        CENTRAL_ADMIN_AFFILIATION,
        CONFIRM_CREATE_CENTRAL_ADMIN,
    } = process.env;

    if (CONFIRM_CREATE_CENTRAL_ADMIN !== 'CREATE') {
        throw new Error('Confirmez la creation avec CONFIRM_CREATE_CENTRAL_ADMIN=CREATE.');
    }
    if (!MONGO_URI) {
        throw new Error('MONGO_URI est requis.');
    }

    const matricule = String(CENTRAL_ADMIN_MATRICULE || '').trim();
    const affiliation = String(CENTRAL_ADMIN_AFFILIATION || '').trim();
    const password = CENTRAL_ADMIN_PASSWORD || '';

    if (!matricule || !affiliation || password.length < 12) {
        throw new Error('Matricule et affiliation requis; mot de passe de 12 caracteres minimum.');
    }

    await mongoose.connect(MONGO_URI);
    try {
        const existing = await Agent.findOne({ matricule }).select('_id role');
        if (existing) {
            throw new Error(`Le matricule ${matricule} existe deja (role: ${existing.role}). Aucun compte modifie.`);
        }

        const motDePasse = await bcrypt.hash(password, await bcrypt.genSalt(10));
        const admin = await Agent.create({
            matricule,
            motDePasse,
            role: 'admin',
            affiliation,
        });

        console.log(`Administrateur central cree : ${admin.matricule} (role: ${admin.role}).`);
    } finally {
        await mongoose.disconnect();
    }
}

createCentralAdmin().catch((error) => {
    console.error(`Creation impossible : ${error.message}`);
    process.exitCode = 1;
});
