const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const Agent = require('../models/Agent');
const { AssistanceConversation, AssistanceMessage } = require('../models/Assistance');
const images = require('./imageStorage');

const ROLES_TERRAIN = ['aam', 'sam', 'cam', 'pam', 'agent', 'superviseur'];
const TEXTE_MAX = 1000;
const VOCAL_MAX_OCTETS = 1500 * 1024;
const VOCAL_MAX_SECONDES = 60;
const IMAGE_MIME = {
    'image/jpeg': true,
    'image/jpg': true,
    'image/png': true,
    'image/webp': true,
};
const VOCAL_EXT = {
    'audio/mp4': '.m4a',
    'audio/m4a': '.m4a',
    'audio/x-m4a': '.m4a',
    'audio/aac': '.m4a',
    'audio/mpeg': '.mp3',
    'audio/webm': '.webm',
    'audio/ogg': '.ogg',
};

class AssistanceError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.statusCode = status;
    }
}

function echapper(valeur) {
    return String(valeur || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function urlDe(fichier) {
    if (!fichier) return '';
    return `${images.publicUploadBase()}/${fichier}`;
}

function presenterMessage(doc) {
    return {
        id: String(doc._id),
        auteur: doc.auteur,
        texte: doc.texte || '',
        imageUrl: urlDe(doc.image),
        vocalUrl: urlDe(doc.vocal),
        vocalSecondes: doc.vocalSecondes || 0,
        creeLe: doc.createdAt,
    };
}

function extraitDe({ texte, image, vocal }) {
    const court = String(texte || '').replace(/\s+/g, ' ').trim();
    if (court) return court.length > 90 ? `${court.slice(0, 89)}…` : court;
    if (vocal) return 'Message vocal';
    if (image) return 'Photo';
    return '';
}

async function agentTerrain(matricule) {
    const saisi = String(matricule || '').trim();
    if (!saisi || saisi.length > 40) return null;
    return Agent.findOne({
        matricule: new RegExp(`^${echapper(saisi)}$`, 'i'),
        role: { $in: ROLES_TERRAIN },
        actif: { $ne: false },
    }).select('matricule nom prenom role');
}

async function conversationDe(agent) {
    const maj = {
        matricule: agent.matricule,
        nom: agent.nom || '',
        prenom: agent.prenom || '',
        role: agent.role || '',
    };
    const doc = await AssistanceConversation.findOneAndUpdate(
        { agentId: agent._id },
        { $set: maj, $setOnInsert: { agentId: agent._id, statut: 'ouverte' } },
        { new: true, upsert: true }
    );
    return doc;
}

function ecrireFichier(nom, contenu) {
    const dossier = images.ensureUploadDir();
    fs.writeFileSync(path.join(dossier, nom), contenu);
    return nom;
}

async function imageDe(fichier) {
    if (!fichier) return '';
    const mime = String(fichier.mimetype || '').toLowerCase();
    const nom = String(fichier.originalname || '').toLowerCase();
    if (!IMAGE_MIME[mime] && !/\.(jpe?g|png|webp)$/.test(nom)) {
        throw new AssistanceError('Photo acceptée : JPEG, PNG ou WebP.');
    }
    if (fichier.size > 5 * 1024 * 1024) throw new AssistanceError('Photo trop lourde (5 Mo maximum).');
    const sortie = `assistance_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.jpg`;
    const contenu = await sharp(fichier.buffer).rotate().jpeg({ quality: 80 }).toBuffer();
    return ecrireFichier(sortie, contenu);
}

function vocalDe(fichier, secondes) {
    if (!fichier) return { fichier: '', secondes: 0 };
    const nom = String(fichier.originalname || '').toLowerCase();
    const ext = VOCAL_EXT[String(fichier.mimetype || '').toLowerCase()]
        || ['.m4a', '.mp3', '.webm', '.ogg'].find((item) => nom.endsWith(item));
    if (!ext) throw new AssistanceError('Vocal accepté : m4a, mp3, webm ou ogg.');
    if (fichier.size > VOCAL_MAX_OCTETS) throw new AssistanceError('Vocal trop lourd.');
    const duree = Math.round(Number(secondes) || 0);
    if (duree > VOCAL_MAX_SECONDES) throw new AssistanceError('Le vocal dure une minute au maximum.');
    const sortie = `assistance_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
    return { fichier: ecrireFichier(sortie, fichier.buffer), secondes: Math.max(0, duree) };
}

async function publier({ agent, auteur, auteurId, texte, image, vocal, vocalSecondes }) {
    const contenu = String(texte || '').replace(/\s+/g, ' ').trim();
    if (contenu.length > TEXTE_MAX) throw new AssistanceError('Message trop long (1000 caractères maximum).');
    const photo = await imageDe(image);
    const son = vocalDe(vocal, vocalSecondes);
    if (!contenu && !photo && !son.fichier) throw new AssistanceError('Écrivez un message, ou joignez une photo ou un vocal.');

    const conversation = await conversationDe(agent);
    const message = await AssistanceMessage.create({
        conversationId: conversation._id,
        auteur,
        auteurId: auteurId || agent._id,
        texte: contenu,
        image: photo,
        vocal: son.fichier,
        vocalSecondes: son.secondes,
    });
    conversation.dernierExtrait = extraitDe({ texte: contenu, image: photo, vocal: son.fichier });
    conversation.dernierAuteur = auteur;
    conversation.dernierMessageAt = message.createdAt;
    conversation.statut = 'ouverte';
    if (auteur === 'agent') conversation.nonLuPortail += 1;
    else conversation.nonLuAgent += 1;
    await conversation.save();
    return { conversation, message: presenterMessage(message) };
}

async function suivre(matricule) {
    const agent = await agentTerrain(matricule);
    if (!agent) throw new AssistanceError('Matricule introuvable.', 404);
    const conversation = await AssistanceConversation.findOne({ agentId: agent._id });
    if (!conversation || !conversation.dernierMessageAt) return { messages: [] };
    return { messages: await fil(conversation, false) };
}

async function fil(conversation, pourPortail) {
    const messages = await AssistanceMessage.find({ conversationId: conversation._id }).sort({ createdAt: 1 }).limit(400).lean();
    if (pourPortail) {
        if (conversation.nonLuPortail) {
            conversation.nonLuPortail = 0;
            await conversation.save();
        }
    } else if (conversation.nonLuAgent) {
        conversation.nonLuAgent = 0;
        await conversation.save();
    }
    return messages.map(presenterMessage);
}

async function contexteAgents(ids) {
    const agents = await Agent.find({ _id: { $in: ids } })
        .select('eamId pamId')
        .populate({ path: 'eamId', select: 'nom pamId', populate: { path: 'pamId', select: 'nom' } })
        .populate('pamId', 'nom')
        .lean();
    return new Map(agents.map((agent) => {
        const eam = agent.eamId && agent.eamId.nom ? agent.eamId : null;
        const pam = (eam && eam.pamId && eam.pamId.nom) || (agent.pamId && agent.pamId.nom) || '';
        return [String(agent._id), { equipe: eam ? eam.nom : '', pam }];
    }));
}

async function lister() {
    const lignes = await AssistanceConversation.find({ dernierMessageAt: { $ne: null } })
        .sort({ nonLuPortail: -1, dernierMessageAt: -1 })
        .limit(300)
        .lean();
    const contexte = await contexteAgents(lignes.map((ligne) => ligne.agentId));
    return lignes.map((ligne) => {
        const lieu = contexte.get(String(ligne.agentId)) || { equipe: '', pam: '' };
        return {
            id: String(ligne._id),
            matricule: ligne.matricule,
            nom: [ligne.prenom, ligne.nom].filter(Boolean).join(' '),
            role: ligne.role,
            equipe: lieu.equipe,
            pam: lieu.pam,
            statut: ligne.statut,
            extrait: ligne.dernierExtrait,
            dernierAuteur: ligne.dernierAuteur,
            dernierMessageAt: ligne.dernierMessageAt,
            nonLu: ligne.nonLuPortail || 0,
        };
    });
}

async function ouvrir(id) {
    const conversation = await AssistanceConversation.findById(id);
    if (!conversation) throw new AssistanceError('Conversation introuvable.', 404);
    const messages = await fil(conversation, true);
    return { id: String(conversation._id), matricule: conversation.matricule, nom: [conversation.prenom, conversation.nom].filter(Boolean).join(' '), statut: conversation.statut, messages };
}

async function repondre(id, auteurId, contenu) {
    const conversation = await AssistanceConversation.findById(id);
    if (!conversation) throw new AssistanceError('Conversation introuvable.', 404);
    const agent = await Agent.findById(conversation.agentId).select('matricule nom prenom role');
    if (!agent) throw new AssistanceError('Le compte de cet agent n’existe plus.', 404);
    return publier({ agent, auteur: 'backoffice', auteurId, ...contenu });
}

async function cloturer(id) {
    const conversation = await AssistanceConversation.findById(id);
    if (!conversation) throw new AssistanceError('Conversation introuvable.', 404);
    const messages = await AssistanceMessage.find({ conversationId: conversation._id }).select('image vocal').lean();
    const dossier = images.uploadDirectory();
    messages.forEach((message) => {
        [message.image, message.vocal].filter(Boolean).forEach((fichier) => {
            const nom = path.basename(String(fichier));
            if (!nom.startsWith('assistance_')) return;
            fs.unlink(path.join(dossier, nom), () => {});
        });
    });
    const supprimes = await AssistanceMessage.deleteMany({ conversationId: conversation._id });
    await conversation.deleteOne();
    return { supprime: true, messages: supprimes.deletedCount };
}

async function nonLus() {
    return AssistanceConversation.countDocuments({ nonLuPortail: { $gt: 0 } });
}

module.exports = {
    AssistanceError,
    ROLES_TERRAIN,
    agentTerrain,
    conversationDe,
    publier,
    fil,
    suivre,
    lister,
    ouvrir,
    repondre,
    cloturer,
    nonLus,
    presenterMessage,
};
