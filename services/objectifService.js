const ObjectifCible = require('../models/ObjectifMois');
const Pam = require('../models/Pam');
const Merchant = require('../models/Merchant');
const Agent = require('../models/Agent');
const Eam = require('../models/Eam');

const INDICATEURS = {
    enroles: 'Enrôlés',
    crees: 'Créés',
    livres: 'Livrés',
};

const MOIS = [
    'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
    'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

const CREES = ['cree', 'livré', 'validé'];
const CLE = 'principal';

function fail(message) {
    const error = new Error(message);
    error.statusCode = 400;
    return error;
}

function entier(value) {
    if (value === '' || value === null || value === undefined) return null;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0 || number > 100000) {
        throw fail('Chaque objectif est un nombre entier, entre 0 et 100 000.');
    }
    return number;
}

function cleCourante(horizon, date = new Date()) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    if (horizon === 'annee') return String(year);
    if (horizon === 'semestre') return `${year}-S${month <= 6 ? 1 : 2}`;
    return `${year}-${String(month).padStart(2, '0')}`;
}

function periode(cle) {
    const value = String(cle || '');
    const yearMonth = value.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
    if (yearMonth) {
        const year = Number(yearMonth[1]);
        const month = Number(yearMonth[2]);
        return {
            label: `${MOIS[month - 1]} ${year}`,
            start: new Date(year, month - 1, 1),
            end: new Date(year, month, 0, 23, 59, 59, 999),
        };
    }
    const semester = value.match(/^(\d{4})-S([12])$/);
    if (semester) {
        const year = Number(semester[1]);
        const second = semester[2] === '2';
        return {
            label: second ? `2e semestre ${year}` : `1er semestre ${year}`,
            start: new Date(year, second ? 6 : 0, 1),
            end: new Date(year, second ? 12 : 6, 0, 23, 59, 59, 999),
        };
    }
    const year = Number(value);
    return {
        label: `année ${year}`,
        start: new Date(year, 0, 1),
        end: new Date(year, 11, 31, 23, 59, 59, 999),
    };
}

function present(doc) {
    return {
        indicateur: doc && INDICATEURS[doc.indicateur] ? doc.indicateur : 'crees',
        indicateurs: Object.entries(INDICATEURS).map(([id, label]) => ({ id, label })),
        mois: doc && Number.isInteger(doc.mois) ? doc.mois : null,
        semestre: doc && Number.isInteger(doc.semestre) ? doc.semestre : null,
        annee: doc && Number.isInteger(doc.annee) ? doc.annee : null,
    };
}

async function lire() {
    const doc = await ObjectifCible.findOne({ cle: CLE }).lean();
    return present(doc);
}

async function enregistrer(body) {
    const indicateur = body.indicateur;
    if (!INDICATEURS[indicateur]) throw fail('L’indicateur doit être enrôlés, créés ou livrés.');
    const valeurs = {
        mois: entier(body.mois),
        semestre: entier(body.semestre),
        annee: entier(body.annee),
    };
    const doc = await ObjectifCible.findOneAndUpdate(
        { cle: CLE },
        { cle: CLE, indicateur, ...valeurs },
        { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
    return present(doc);
}

async function pamDesRecruteurs(ids) {
    const agents = ids.length
        ? await Agent.find({ _id: { $in: ids } }).select('eamId pamId').lean()
        : [];
    const eamIds = [...new Set(agents.map((agent) => agent.eamId).filter(Boolean).map(String))];
    const eams = eamIds.length ? await Eam.find({ _id: { $in: eamIds } }).select('pamId').lean() : [];
    const eamPam = new Map(eams.map((eam) => [String(eam._id), eam.pamId ? String(eam.pamId) : '']));
    const map = new Map();
    agents.forEach((agent) => {
        const viaEam = agent.eamId ? eamPam.get(String(agent.eamId)) : '';
        map.set(String(agent._id), viaEam || (agent.pamId ? String(agent.pamId) : ''));
    });
    return map;
}

async function realiseParPam(info, indicateur) {
    const range = { $gte: info.start, $lte: info.end };
    const filter = indicateur === 'enroles'
        ? { createdAt: range }
        : indicateur === 'livres'
            ? { deliveredAt: range }
            : { validatedAt: range, statut: { $in: CREES } };
    const docs = await Merchant.find(filter).select('agentRecruteurId').lean();
    const pamOf = await pamDesRecruteurs(docs.map((doc) => doc.agentRecruteurId).filter(Boolean));
    const counts = new Map();
    docs.forEach((doc) => {
        const pamId = pamOf.get(String(doc.agentRecruteurId || ''));
        if (!pamId) return;
        counts.set(pamId, (counts.get(pamId) || 0) + 1);
    });
    return counts;
}

function jours(debut, fin) {
    const debutUtc = Date.UTC(debut.getFullYear(), debut.getMonth(), debut.getDate());
    const finUtc = Date.UTC(fin.getFullYear(), fin.getMonth(), fin.getDate());
    return Math.round((finUtc - debutUtc) / 86400000) + 1;
}

function mesure(realise, objectif, info, asOf) {
    if (!Number.isInteger(objectif)) {
        return { realise, objectif: null, reste: null, part: null, projection: null, statut: null };
    }
    const point = new Date(asOf);
    const clos = point >= info.end;
    const total = jours(info.start, info.end);
    const ecoules = point < info.start ? 0 : jours(info.start, clos ? info.end : point);
    let projection = realise;
    if (!clos && ecoules > 0 && ecoules < total) {
        projection = Math.round((realise / ecoules) * total);
    } else if (!clos && ecoules === 0) {
        projection = 0;
    }
    let statut = 'retard';
    if (clos) {
        if (realise > objectif) statut = 'depasse';
        else if (realise === objectif) statut = 'atteint';
        else statut = 'retard';
    } else if (realise >= objectif) {
        statut = 'avance';
    } else if (objectif === 0) {
        statut = realise === 0 ? 'rythme' : 'avance';
    } else {
        const ratio = projection / objectif;
        if (ratio > 1.05) statut = 'avance';
        else if (ratio >= 0.95) statut = 'rythme';
        else statut = 'retard';
    }
    return {
        realise,
        objectif,
        reste: objectif - realise,
        part: objectif > 0 ? Math.min(100, Math.round((realise / objectif) * 100)) : 100,
        projection,
        statut,
        clos,
    };
}

async function suivis(date) {
    const when = new Date(date);
    const moment = Number.isNaN(when.getTime()) ? new Date() : when;
    const doc = await ObjectifCible.findOne({ cle: CLE }).lean();
    const cible = present(doc);
    const bornes = {
        mois: periode(cleCourante('mois', moment)),
        semestre: periode(cleCourante('semestre', moment)),
        annee: periode(cleCourante('annee', moment)),
    };
    const [mois, semestre, annee] = await Promise.all([
        realiseParPam(bornes.mois, cible.indicateur),
        realiseParPam(bornes.semestre, cible.indicateur),
        realiseParPam(bornes.annee, cible.indicateur),
    ]);
    const pams = await Pam.find({ actif: { $ne: false } }).select('nom').sort({ nom: 1 }).lean();
    const lignes = pams.map((pam) => {
        const id = String(pam._id);
        return {
            nom: pam.nom || 'PAM',
            mois: mesure(mois.get(id) || 0, cible.mois, bornes.mois, moment),
            semestre: mesure(semestre.get(id) || 0, cible.semestre, bornes.semestre, moment),
            annee: mesure(annee.get(id) || 0, cible.annee, bornes.annee, moment),
        };
    });
    lignes.sort((a, b) => {
        const reste = (row) => (row.mois.reste === null ? -1 : row.mois.reste);
        return reste(b) - reste(a) || a.nom.localeCompare(b.nom, 'fr');
    });
    return {
        indicateur: cible.indicateur,
        indicateurLabel: INDICATEURS[cible.indicateur],
        cibles: { mois: cible.mois, semestre: cible.semestre, annee: cible.annee },
        periodes: {
            mois: bornes.mois.label,
            semestre: bornes.semestre.label,
            annee: bornes.annee.label,
        },
        pams: lignes,
    };
}

module.exports = {
    lire,
    enregistrer,
    suivis,
    mesure,
};
