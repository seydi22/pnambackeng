const express = require('express');
const multer = require('multer');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const assistance = require('../services/assistanceService');

const router = express.Router();
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 2 },
});

const FENETRE = 10 * 60 * 1000;
const tentatives = new Map();

function limite(plafond, type) {
    return function limiteRequete(req, res, next) {
    const maintenant = Date.now();
    const matricule = String((req.body && req.body.matricule) || req.query.matricule || '').trim().toLowerCase();
    const cle = `${type}::${req.ip || 'ip'}::${matricule || 'sans'}`;
    const entree = tentatives.get(cle);
    if (!entree || maintenant - entree.debut >= FENETRE) {
        tentatives.set(cle, { debut: maintenant, nombre: 1 });
        return next();
    }
    entree.nombre += 1;
    if (entree.nombre > plafond) {
        return res.status(429).json({ msg: 'Trop de messages. Réessayez dans quelques minutes.' });
    }
    return next();
    };
}

function contenu(req) {
    const fichier = (nom) => (req.files || []).find((item) => item.fieldname === nom);
    return {
        texte: req.body && req.body.texte,
        image: fichier('image'),
        vocal: fichier('vocal'),
        vocalSecondes: req.body && req.body.vocalSecondes,
    };
}

function envoyer(erreur, res) {
    const statut = erreur.statusCode || (erreur.code === 'LIMIT_FILE_SIZE' ? 400 : 500);
    const msg = erreur.code === 'LIMIT_FILE_SIZE' ? 'Fichier trop lourd (5 Mo maximum).' : (erreur.message || 'Erreur du serveur.');
    if (statut >= 500) console.error(erreur);
    return res.status(statut).json({ msg });
}

router.get('/suivi', limite(120, 'lecture'), async (req, res) => {
    try {
        return res.json(await assistance.suivre(req.query.matricule));
    } catch (err) {
        return envoyer(err, res);
    }
});

router.post('/signaler', upload.any(), limite(8, 'envoi'), async (req, res) => {
    try {
        const agent = await assistance.agentTerrain(req.body && req.body.matricule);
        if (!agent) return res.status(404).json({ msg: 'Matricule introuvable. Vérifiez-le, ou connectez-vous.' });
        const resultat = await assistance.publier({ agent, auteur: 'agent', ...contenu(req) });
        return res.status(201).json({ msg: 'Message envoyé. La réponse s’affichera ici.', message: resultat.message });
    } catch (err) {
        return envoyer(err, res);
    }
});

router.get('/moi/resume', authMiddleware, roleMiddleware(assistance.ROLES_TERRAIN), async (req, res) => {
    try {
        const agent = await assistance.agentTerrain(req.user.matricule);
        if (!agent) return res.json({ nonLu: 0 });
        const conversation = await assistance.conversationDe(agent);
        return res.json({ nonLu: conversation.nonLuAgent || 0 });
    } catch (err) {
        return envoyer(err, res);
    }
});

router.get('/moi', authMiddleware, roleMiddleware(assistance.ROLES_TERRAIN), async (req, res) => {
    try {
        const agent = await assistance.agentTerrain(req.user.matricule);
        if (!agent) return res.status(403).json({ msg: 'Assistance réservée aux comptes terrain.' });
        const conversation = await assistance.conversationDe(agent);
        const messages = await assistance.fil(conversation, false);
        return res.json({ nonLu: 0, messages });
    } catch (err) {
        return envoyer(err, res);
    }
});

router.post('/moi', authMiddleware, roleMiddleware(assistance.ROLES_TERRAIN), upload.any(), async (req, res) => {
    try {
        const agent = await assistance.agentTerrain(req.user.matricule);
        if (!agent) return res.status(403).json({ msg: 'Assistance réservée aux comptes terrain.' });
        const resultat = await assistance.publier({ agent, auteur: 'agent', auteurId: agent._id, ...contenu(req) });
        return res.status(201).json({ message: resultat.message });
    } catch (err) {
        return envoyer(err, res);
    }
});

router.get('/compteur', [authMiddleware, roleMiddleware(['admin'])], async (req, res) => {
    try {
        return res.json({ nonLus: await assistance.nonLus() });
    } catch (err) {
        return envoyer(err, res);
    }
});

router.get('/', [authMiddleware, roleMiddleware(['admin'])], async (req, res) => {
    try {
        return res.json({ conversations: await assistance.lister() });
    } catch (err) {
        return envoyer(err, res);
    }
});

router.get('/:id', [authMiddleware, roleMiddleware(['admin'])], async (req, res) => {
    try {
        return res.json(await assistance.ouvrir(req.params.id));
    } catch (err) {
        return envoyer(err, res);
    }
});

router.post('/:id/cloturer', [authMiddleware, roleMiddleware(['admin'])], async (req, res) => {
    try {
        return res.json(await assistance.cloturer(req.params.id));
    } catch (err) {
        return envoyer(err, res);
    }
});

router.post('/:id', [authMiddleware, roleMiddleware(['admin'])], upload.any(), async (req, res) => {
    try {
        const resultat = await assistance.repondre(req.params.id, req.user.id, contenu(req));
        return res.status(201).json({ message: resultat.message });
    } catch (err) {
        return envoyer(err, res);
    }
});

module.exports = router;
