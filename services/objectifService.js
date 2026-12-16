const mongoose = require('mongoose');
const ObjectifCible = require('../models/ObjectifMois');
const Pam = require('../models/Pam');
const Merchant = require('../models/Merchant');
const Agent = require('../models/Agent');
const Eam = require('../models/Eam');
const AlerteFraude = require('../models/AlerteFraude');
const { REJETE_DEFINITIF } = require('../utils/merchantStatus');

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

function moisAvant(date) {
    const when = new Date(date);
    const point = Number.isNaN(when.getTime()) ? new Date() : when;
    return periode(cleCourante('mois', new Date(point.getFullYear(), point.getMonth() - 1, 15)));
}

function fenetresDateEgale(date) {
    const when = new Date(date);
    const point = Number.isNaN(when.getTime()) ? new Date() : when;
    const jour = point.getDate();
    const annee = point.getFullYear();
    const mois = point.getMonth();
    const fin = (year, month, day) => new Date(year, month, day, 23, 59, 59, 999);
    const jourAvant = Math.min(jour, new Date(annee, mois, 0).getDate());
    const moisAvantIndex = (mois + 11) % 12;
    return {
        jour,
        jourAvant,
        actuel: {
            start: new Date(annee, mois, 1),
            end: fin(annee, mois, jour),
            label: `${jour} ${MOIS[mois]}`,
        },
        avant: {
            start: new Date(annee, mois - 1, 1),
            end: fin(annee, mois - 1, jourAvant),
            label: `${jourAvant} ${MOIS[moisAvantIndex]}`,
        },
    };
}

function ecart(actuel, precedent) {
    return (Number(actuel) || 0) - (Number(precedent) || 0);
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
        jour: doc && Number.isInteger(doc.jour) && doc.jour > 0 ? doc.jour : null,
    };
}

async function lire() {
    const doc = await ObjectifCible.findOne({ cle: CLE }).lean();
    return present(doc);
}

function jourOuNull(value) {
    const number = entier(value);
    return number && number > 0 ? number : null;
}

function jourCommun(doc) {
    return doc && Number.isInteger(doc.jour) && doc.jour > 0 ? doc.jour : null;
}

async function listerJours() {
    const [eams, doc] = await Promise.all([
        Eam.find({ actif: { $ne: false } }).select('nom pamId').sort({ nom: 1 }).lean(),
        ObjectifCible.findOne({ cle: CLE }).select('jour').lean(),
    ]);
    const jour = jourCommun(doc);
    const pamIds = [...new Set(eams.map((eam) => eam.pamId).filter(Boolean).map(String))];
    const pams = pamIds.length
        ? await Pam.find({ _id: { $in: pamIds } }).select('nom').lean()
        : [];
    const noms = new Map(pams.map((pam) => [String(pam._id), pam.nom || '']));
    return {
        jour,
        equipes: eams.map((eam) => ({
            id: String(eam._id),
            nom: eam.nom || 'Équipe',
            pam: eam.pamId ? (noms.get(String(eam.pamId)) || '') : '',
            objectifJour: jour,
        })),
    };
}

async function enregistrerJours(body) {
    const jour = jourOuNull(body && body.jour);
    await ObjectifCible.updateOne(
        { cle: CLE },
        { $set: { jour }, $setOnInsert: { cle: CLE } },
        { upsert: true },
    );
    await Eam.updateMany({ actif: { $ne: false } }, { $set: { objectifJour: jour } });
    return listerJours();
}

async function objectifDuJour(eamId) {
    if (!eamId || !mongoose.Types.ObjectId.isValid(String(eamId))) return null;
    const eam = await Eam.findById(eamId).select('actif').lean();
    if (!eam || eam.actif === false) return null;
    const doc = await ObjectifCible.findOne({ cle: CLE }).select('jour').lean();
    return jourCommun(doc);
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
        { $set: { indicateur, ...valeurs }, $setOnInsert: { cle: CLE } },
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

function dureeJours(debut, fin) {
    const start = new Date(debut);
    const end = new Date(fin);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
    const days = (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate())
        - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86400000;
    if (days < 0) return null;
    return days;
}

function mediane(values) {
    const nums = (values || []).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
    if (!nums.length) return null;
    const mid = Math.floor(nums.length / 2);
    const value = nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
    return Math.round(value * 10) / 10;
}

async function delaiParPam(info) {
    const docs = await Merchant.find({
        validatedAt: { $gte: info.start, $lte: info.end },
        statut: { $in: CREES },
    }).select('agentRecruteurId createdAt validatedAt').lean();
    const pamOf = await pamDesRecruteurs(docs.map((doc) => doc.agentRecruteurId).filter(Boolean));
    const series = new Map();
    docs.forEach((doc) => {
        const pamId = pamOf.get(String(doc.agentRecruteurId || ''));
        const days = dureeJours(doc.createdAt, doc.validatedAt);
        if (!pamId || days === null) return;
        const list = series.get(pamId) || [];
        list.push(days);
        series.set(pamId, list);
    });
    const medians = new Map();
    series.forEach((list, pamId) => medians.set(pamId, mediane(list)));
    return medians;
}

function renvoye(merchant) {
    if (merchant.statut === 'rejeté' || merchant.statut === REJETE_DEFINITIF) return true;
    const history = Array.isArray(merchant.validationHistorique) ? merchant.validationHistorique : [];
    return history.some((row) => row.action === 'rejete');
}

function tauxRenvoi(enroles, renvoyes) {
    if (!enroles) return null;
    return Math.round((renvoyes / enroles) * 100);
}

async function qualiteParPam(info) {
    const docs = await Merchant.find({ createdAt: { $gte: info.start, $lte: info.end } })
        .select('agentRecruteurId statut validationHistorique')
        .lean();
    const pamOf = await pamDesRecruteurs(docs.map((doc) => doc.agentRecruteurId).filter(Boolean));
    const stats = new Map();
    docs.forEach((doc) => {
        const pamId = pamOf.get(String(doc.agentRecruteurId || ''));
        if (!pamId) return;
        const row = stats.get(pamId) || { enroles: 0, renvoyes: 0 };
        row.enroles += 1;
        if (renvoye(doc)) row.renvoyes += 1;
        stats.set(pamId, row);
    });
    return stats;
}

async function fraudesParPam() {
    const alertes = await AlerteFraude.find({ statut: 'ouverte' }).select('merchantId autreMerchantId').lean();
    const ids = [...new Set(alertes.flatMap((alerte) => [alerte.merchantId, alerte.autreMerchantId].filter(Boolean).map(String)))];
    const merchants = ids.length
        ? await Merchant.find({ _id: { $in: ids } }).select('agentRecruteurId').lean()
        : [];
    const pamOf = await pamDesRecruteurs(merchants.map((merchant) => merchant.agentRecruteurId).filter(Boolean));
    const merchantPam = new Map(merchants.map((merchant) => [
        String(merchant._id),
        pamOf.get(String(merchant.agentRecruteurId || '')) || '',
    ]));
    const counts = new Map();
    alertes.forEach((alerte) => {
        const pams = new Set([
            merchantPam.get(String(alerte.merchantId)),
            merchantPam.get(String(alerte.autreMerchantId)),
        ].filter(Boolean));
        pams.forEach((pamId) => counts.set(pamId, (counts.get(pamId) || 0) + 1));
    });
    return counts;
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
    const fenetre = fenetresDateEgale(moment);
    const bornes = {
        mois: periode(cleCourante('mois', moment)),
        precedent: moisAvant(moment),
        semestre: periode(cleCourante('semestre', moment)),
        annee: periode(cleCourante('annee', moment)),
    };
    const [mois, precedent, egale, egaleAvant, semestre, annee, qualite, fraudes, delais] = await Promise.all([
        realiseParPam(bornes.mois, cible.indicateur),
        realiseParPam(bornes.precedent, cible.indicateur),
        realiseParPam(fenetre.actuel, cible.indicateur),
        realiseParPam(fenetre.avant, cible.indicateur),
        realiseParPam(bornes.semestre, cible.indicateur),
        realiseParPam(bornes.annee, cible.indicateur),
        qualiteParPam(bornes.mois),
        fraudesParPam(),
        delaiParPam(bornes.mois),
    ]);
    const pams = await Pam.find({ actif: { $ne: false } }).select('nom').sort({ nom: 1 }).lean();
    const lignes = pams.map((pam) => {
        const id = String(pam._id);
        const qualitePam = qualite.get(id) || { enroles: 0, renvoyes: 0 };
        const realiseMois = mois.get(id) || 0;
        const realiseAvant = precedent.get(id) || 0;
        const realiseEgale = egale.get(id) || 0;
        const realiseEgaleAvant = egaleAvant.get(id) || 0;
        return {
            id: String(pam._id),
            nom: pam.nom || 'PAM',
            precedent: realiseAvant,
            ecart: ecart(realiseMois, realiseAvant),
            dateEgale: {
                realise: realiseEgale,
                avant: realiseEgaleAvant,
                ecart: ecart(realiseEgale, realiseEgaleAvant),
            },
            mois: mesure(realiseMois, cible.mois, bornes.mois, moment),
            semestre: mesure(semestre.get(id) || 0, cible.semestre, bornes.semestre, moment),
            annee: mesure(annee.get(id) || 0, cible.annee, bornes.annee, moment),
            qualite: {
                enroles: qualitePam.enroles,
                renvoyes: qualitePam.renvoyes,
                taux: tauxRenvoi(qualitePam.enroles, qualitePam.renvoyes),
                alertes: fraudes.get(id) || 0,
            },
            delai: delais.has(id) ? delais.get(id) : null,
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
            precedent: bornes.precedent.label,
            dateEgale: {
                actuel: fenetre.actuel.label,
                avant: fenetre.avant.label,
            },
            semestre: bornes.semestre.label,
            annee: bornes.annee.label,
        },
        pams: lignes,
        reseau: totalReseau(lignes, cible, bornes, moment),
    };
}

function totalReseau(lignes, cible, bornes, moment) {
    const liste = lignes || [];
    const somme = (horizon) => liste.reduce((total, row) => total + ((row[horizon] && row[horizon].realise) || 0), 0);
    const pour = (horizon, valeur) => mesure(
        somme(horizon),
        Number.isInteger(valeur) && liste.length ? valeur * liste.length : null,
        bornes[horizon],
        moment,
    );
    const realiseEgale = liste.reduce((total, row) => total + ((row.dateEgale && row.dateEgale.realise) || 0), 0);
    const avantEgale = liste.reduce((total, row) => total + ((row.dateEgale && row.dateEgale.avant) || 0), 0);
    return {
        pam: liste.length,
        mois: pour('mois', cible.mois),
        semestre: pour('semestre', cible.semestre),
        annee: pour('annee', cible.annee),
        dateEgale: {
            realise: realiseEgale,
            avant: avantEgale,
            ecart: ecart(realiseEgale, avantEgale),
        },
    };
}

module.exports = {
    lire,
    enregistrer,
    listerJours,
    enregistrerJours,
    objectifDuJour,
    suivis,
    mesure,
    totalReseau,
    moisAvant,
    fenetresDateEgale,
    ecart,
    tauxRenvoi,
    renvoye,
    mediane,
    dureeJours,
};
