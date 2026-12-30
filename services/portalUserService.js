const bcrypt = require('bcryptjs');
const Agent = require('../models/Agent');
const mfa = require('./mfaService');
const { HABILITATIONS, sanitize } = require('../utils/habilitations');
const { assertPasswordPolicy } = require('../utils/passwordPolicy');

function assertPortalPassword(motDePasse, matricule) {
    try {
        assertPasswordPolicy(motDePasse, { matricule });
    } catch (err) {
        throw new PortalError(err.message);
    }
}

class PortalError extends Error {
    constructor(message, statusCode = 400) {
        super(message);
        this.statusCode = statusCode;
    }
}

function present(agent) {
    return {
        _id: agent._id,
        matricule: agent.matricule,
        nom: agent.nom || '',
        prenom: agent.prenom || '',
        actif: agent.actif !== false,
        mfaActive: Boolean(agent.mfaEnabledAt),
        habilitations: agent.habilitations || [],
    };
}

async function list() {
    const users = await Agent.find({ role: 'backoffice' }).sort({ matricule: 1 }).lean();
    return { habilitations: HABILITATIONS, comptes: users.map(present) };
}

async function create({ nom, prenom, matricule, motDePasse, habilitations }) {
    const code = String(matricule || '').trim();
    const keys = sanitize(habilitations);
    if (!code) throw new PortalError('Le matricule est requis.');
    assertPortalPassword(motDePasse, code);
    if (!keys.length) throw new PortalError('Cochez au moins une habilitation.');
    const existing = await Agent.findOne({ matricule: code }).select('_id');
    if (existing) throw new PortalError('Ce matricule existe déjà.');
    const agent = await Agent.create({
        matricule: code,
        motDePasse: await bcrypt.hash(String(motDePasse), 10),
        nom: String(nom || '').trim(),
        prenom: String(prenom || '').trim(),
        role: 'backoffice',
        affiliation: 'Portail',
        actif: true,
        habilitations: keys,
    });
    return present(agent);
}

async function update(id, { nom, prenom, motDePasse, habilitations, actif }) {
    const agent = await Agent.findById(id).select('+motDePasse');
    if (!agent || agent.role !== 'backoffice') throw new PortalError('Compte introuvable.', 404);
    if (nom != null) agent.nom = String(nom).trim();
    if (prenom != null) agent.prenom = String(prenom).trim();
    if (habilitations != null) {
        const keys = sanitize(habilitations);
        if (!keys.length) throw new PortalError('Cochez au moins une habilitation.');
        agent.habilitations = keys;
    }
    if (actif != null) agent.actif = Boolean(actif);
    if (motDePasse) {
        assertPortalPassword(motDePasse, agent.matricule);
        agent.motDePasse = await bcrypt.hash(String(motDePasse), 10);
        agent.tokenVersion = (agent.tokenVersion || 0) + 1;
        agent.failedLoginCount = 0;
        agent.lockUntil = null;
    }
    await agent.save();
    return present(agent);
}

function presentLogisticien(agent) {
    return {
        _id: agent._id,
        matricule: agent.matricule,
        nom: agent.nom || '',
        prenom: agent.prenom || '',
        actif: agent.actif !== false,
        mfaActive: Boolean(agent.mfaEnabledAt),
    };
}

async function listLogisticiens() {
    const users = await Agent.find({ role: 'logisticien' }).sort({ matricule: 1 }).lean();
    return users.map(presentLogisticien);
}

async function createLogisticien({ nom, prenom, matricule, motDePasse }) {
    const code = String(matricule || '').trim();
    if (!code) throw new PortalError('Le matricule est requis.');
    assertPortalPassword(motDePasse, code);
    const existing = await Agent.findOne({ matricule: code }).select('_id');
    if (existing) throw new PortalError('Ce matricule existe déjà.');
    const agent = await Agent.create({
        matricule: code,
        motDePasse: await bcrypt.hash(String(motDePasse), 10),
        nom: String(nom || '').trim(),
        prenom: String(prenom || '').trim(),
        role: 'logisticien',
        affiliation: 'Logistique',
        actif: true,
        habilitations: [],
    });
    return presentLogisticien(agent);
}

async function updateLogisticien(id, { nom, prenom, motDePasse, actif }) {
    const agent = await Agent.findById(id).select('+motDePasse');
    if (!agent || agent.role !== 'logisticien') throw new PortalError('Compte introuvable.', 404);
    if (nom != null) agent.nom = String(nom).trim();
    if (prenom != null) agent.prenom = String(prenom).trim();
    if (actif != null) agent.actif = Boolean(actif);
    if (motDePasse) {
        assertPortalPassword(motDePasse, agent.matricule);
        agent.motDePasse = await bcrypt.hash(String(motDePasse), 10);
        agent.tokenVersion = (agent.tokenVersion || 0) + 1;
        agent.failedLoginCount = 0;
        agent.lockUntil = null;
    }
    await agent.save();
    return presentLogisticien(agent);
}

async function resetMfa(id) {
    const agent = await mfa.reset({ _id: id, role: { $in: ['backoffice', 'logisticien'] } });
    if (!agent) throw new PortalError('Compte introuvable.', 404);
    return { msg: 'Double authentification réinitialisée.' };
}

module.exports = {
    PortalError,
    resetMfa,
    list,
    create,
    update,
    listLogisticiens,
    createLogisticien,
    updateLogisticien,
};
