const Agent = require('../models/Agent');

/** Matricules du jeu de démonstration (scripts/demoData.js). */
const PREFIXE_DEMO = 'DEMO-';

async function estDossierDemo(merchant) {
    const id = merchant && merchant.agentRecruteurId && (merchant.agentRecruteurId._id || merchant.agentRecruteurId);
    if (!id) return false;
    const agent = await Agent.findById(id).select('matricule').lean();
    return !!(agent && String(agent.matricule || '').startsWith(PREFIXE_DEMO));
}

module.exports = { PREFIXE_DEMO, estDossierDemo };
