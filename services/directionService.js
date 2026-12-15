const objectifs = require('./objectifService');
const Merchant = require('../models/Merchant');
const Agent = require('../models/Agent');
const Eam = require('../models/Eam');
const Pam = require('../models/Pam');
const Zone = require('../models/Zone');
const geo = require('./geoReferentielService');
const { slug } = require('../data/territoires');

const NOMS_MOIS = [
    'janvier', 'février', 'mars', 'avril', 'mai', 'juin',
    'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre',
];

const SEUIL_HEURES = 24;
const SEUIL_MS = SEUIL_HEURES * 60 * 60 * 1000;
const LISTE_MAX = 40;
const CREES = ['cree', 'livré', 'validé'];

function bounds(query) {
    const now = new Date();
    let start = query.startDate ? new Date(query.startDate) : new Date(now.getFullYear(), now.getMonth(), 1);
    let end = query.endDate ? new Date(query.endDate) : now;
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        const error = new Error('Période invalide.');
        error.statusCode = 400;
        throw error;
    }
    if (start > end) {
        const swap = start;
        start = end;
        end = swap;
    }
    return { start, end };
}

function inRange(value, start, end) {
    if (!value) return false;
    const time = new Date(value).getTime();
    if (Number.isNaN(time)) return false;
    return time >= start.getTime() && time <= end.getTime();
}

function history(merchant) {
    return Array.isArray(merchant.validationHistorique) ? merchant.validationHistorique : [];
}

function validatedStep(merchant, etape) {
    return history(merchant).some((row) => row.etape === etape && row.action === 'valide');
}

function terrainFini(merchant) {
    return merchant.validationEtape === 'admin'
        || ['validé_par_superviseur', 'validé', 'cree', 'livré'].includes(merchant.statut);
}

function etapeFranchie(merchant, etape) {
    if (validatedStep(merchant, etape)) return true;
    const order = ['sam', 'cam', 'pam'];
    const later = order.slice(order.indexOf(etape) + 1);
    if (later.some((step) => validatedStep(merchant, step))) return true;
    return terrainFini(merchant);
}

function cree(merchant) {
    return CREES.includes(merchant.statut);
}

function livre(merchant) {
    return merchant.statut === 'livré';
}

function percent(part, whole) {
    if (!whole) return 0;
    return Math.round((part / whole) * 100);
}

function entonnoir(cohort) {
    const enroles = cohort.length;
    const gros = cohort.filter((merchant) => merchant.taille === 'Gros');
    const sam = cohort.filter((merchant) => etapeFranchie(merchant, 'sam')).length;
    const cam = gros.filter((merchant) => etapeFranchie(merchant, 'cam')).length;
    const pam = cohort.filter((merchant) => etapeFranchie(merchant, 'pam')).length;
    const crees = cohort.filter(cree).length;
    const livres = cohort.filter(livre).length;
    const ecarts = [
        { label: 'entre l’enrôlement et le SAM', n: enroles - sam },
        { label: 'entre le SAM et le PAM', n: sam - pam },
        { label: 'parmi les marchands Gros, avant le CAM', n: gros.length - cam },
        { label: 'entre le PAM et la création', n: pam - crees },
        { label: 'entre la création et la remise du QR', n: crees - livres },
    ].filter((item) => item.n > 0);
    ecarts.sort((a, b) => b.n - a.n);
    const premier = ecarts[0];
    return {
        enroles,
        sam: { passes: sam, base: enroles, part: percent(sam, enroles) },
        cam: { passes: cam, base: gros.length, part: percent(cam, gros.length) },
        pam: { passes: pam, base: enroles, part: percent(pam, enroles) },
        crees: { passes: crees, base: enroles, part: percent(crees, enroles) },
        livres: { passes: livres, base: enroles, part: percent(livres, enroles) },
        ecart: premier
            ? `Le plus grand écart est ${premier.label} : ${premier.n} dossier${premier.n > 1 ? 's' : ''}.`
            : '',
    };
}

function bump(map, key, field) {
    if (!map.has(key)) map.set(key, { enroles: 0, crees: 0, livres: 0 });
    map.get(key)[field] += 1;
}

function cleLieu(region, moughataa) {
    return `${slug(region)}|${slug(moughataa)}`;
}

function pamDeLaZone(pams, zones) {
    const zoneById = new Map((zones || []).filter((zone) => zone.actif !== false).map((zone) => [String(zone._id), zone]));
    return function pour(wilaya, moughataa) {
        const noms = [];
        (pams || []).forEach((pam) => {
            if (pam.actif === false) return;
            const zone = pam.zoneId ? zoneById.get(String(pam.zoneId)) : null;
            const parZone = zone && (zone.wilayas || []).some((item) => slug(item) === slug(wilaya));
            const parLieu = pam.region && pam.moughataa
                && slug(pam.region) === slug(wilaya)
                && slug(pam.moughataa) === slug(moughataa);
            if (parZone || parLieu) noms.push(pam.nom || 'PAM');
        });
        const uniques = [...new Set(noms)].sort((a, b) => a.localeCompare(b, 'fr'));
        return uniques.length ? uniques.join(', ') : 'Aucun PAM';
    };
}

function couverture(territoires, merchants, pams, zones) {
    const vus = new Set();
    const qui = pamDeLaZone(pams, zones);
    (merchants || []).forEach((merchant) => {
        if (!merchant.region || !merchant.ville) return;
        vus.add(cleLieu(merchant.region, merchant.ville));
    });
    const lignes = [];
    let total = 0;
    (territoires || []).forEach((wilaya) => {
        (wilaya.moughataas || []).forEach((moughataa) => {
            total += 1;
            if (vus.has(cleLieu(wilaya.region, moughataa.nom))) return;
            lignes.push({
                wilaya: wilaya.region,
                moughataa: moughataa.nom,
                enroles: 0,
                pam: qui(wilaya.region, moughataa.nom),
            });
        });
    });
    lignes.sort((a, b) => a.wilaya.localeCompare(b.wilaya, 'fr') || a.moughataa.localeCompare(b.moughataa, 'fr'));
    return { total, vides: lignes.length, lignes };
}

function rowsOf(map, labels) {
    const keys = new Set([...map.keys(), ...labels.keys()]);
    return [...keys].map((key) => {
        const counts = map.get(key) || { enroles: 0, crees: 0, livres: 0 };
        return { nom: labels.get(key) || 'PAM', ...counts };
    }).sort((a, b) => b.enroles - a.enroles || b.crees - a.crees || a.nom.localeCompare(b.nom, 'fr'));
}

function lieu(merchant) {
    return [merchant.ville, merchant.region].filter(Boolean).join(', ');
}

function heuresDepuis(date) {
    const time = new Date(date).getTime();
    if (Number.isNaN(time)) return 0;
    return Math.max(0, Math.floor((Date.now() - time) / (60 * 60 * 1000)));
}

function attenteTerrain(merchant) {
    const last = history(merchant);
    const at = last.length ? last[last.length - 1].at : merchant.createdAt;
    return new Date(at || merchant.createdAt);
}

function ligne(merchant, since, etape) {
    return {
        id: String(merchant._id),
        nom: merchant.nom || 'Marchand',
        lieu: lieu(merchant),
        heures: heuresDepuis(since),
        etape,
        recruteur: String(merchant.agentRecruteurId || ''),
    };
}

function sansRecruteur(row) {
    return {
        id: row.id,
        nom: row.nom,
        lieu: row.lieu,
        heures: row.heures,
    };
}

function retenir(rows) {
    const tries = rows.sort((a, b) => b.heures - a.heures || a.nom.localeCompare(b.nom, 'fr'));
    return { total: tries.length, dossiers: tries.slice(0, LISTE_MAX).map(sansRecruteur) };
}

function pourPam(rows, pamId, pamOfAgent) {
    const id = String(pamId || '');
    return (rows || []).filter((row) => pamOfAgent.get(String(row.recruteur || '')) === id);
}

function presenterRetards(rows) {
    const tries = [...(rows || [])].sort((a, b) => b.heures - a.heures || a.nom.localeCompare(b.nom, 'fr'));
    return {
        total: tries.length,
        dossiers: tries.slice(0, LISTE_MAX).map((row) => ({
            id: row.id,
            nom: row.nom,
            lieu: row.lieu,
            heures: row.heures,
            etape: row.etape,
        })),
    };
}

function presenterLentes(rows) {
    const tries = (rows || [])
        .filter((row) => Number.isFinite(row.jours))
        .sort((a, b) => b.jours - a.jours || a.nom.localeCompare(b.nom, 'fr'));
    return {
        total: tries.length,
        dossiers: tries.slice(0, LISTE_MAX).map((row) => ({
            id: row.id,
            nom: row.nom,
            lieu: row.lieu,
            jours: row.jours,
        })),
    };
}

async function organisation(recruiterIds) {
    const ids = [...new Set(recruiterIds.filter(Boolean).map(String))];
    const agents = ids.length
        ? await Agent.find({ _id: { $in: ids } }).select('eamId pamId').lean()
        : [];
    const eamIds = [...new Set(agents.map((agent) => agent.eamId).filter(Boolean).map(String))];
    const eams = eamIds.length
        ? await Eam.find({ _id: { $in: eamIds } }).select('pamId').lean()
        : [];
    const eamPam = new Map(eams.map((eam) => [String(eam._id), eam.pamId ? String(eam.pamId) : '']));
    const pamOfAgent = new Map();
    agents.forEach((agent) => {
        const viaEam = agent.eamId ? eamPam.get(String(agent.eamId)) : '';
        pamOfAgent.set(String(agent._id), viaEam || (agent.pamId ? String(agent.pamId) : ''));
    });
    const referenced = new Set(pamOfAgent.values());
    const pams = await Pam.find().select('nom actif').lean();
    const names = new Map();
    pams.forEach((pam) => {
        const id = String(pam._id);
        if (pam.actif === false && !referenced.has(id)) return;
        names.set(id, pam.nom || 'PAM');
    });
    return { pamOfAgent, names };
}

function classerRetards(terrain, cps, livraison, maintenant) {
    const cutoff = new Date(maintenant.getTime() - SEUIL_MS);
    const lignes = [];
    const sam = [];
    const cam = [];
    const pam = [];
    const cpsRows = [];
    const garder = (merchant, since, etape) => {
        const row = ligne(merchant, since, etape);
        lignes.push(row);
        return row;
    };
    (terrain || []).forEach((merchant) => {
        const since = attenteTerrain(merchant);
        if (since > cutoff) return;
        const etape = merchant.validationEtape || 'sam';
        if (etape !== 'cam' && etape !== 'pam' && etape !== 'sam') return;
        const row = garder(merchant, since, etape);
        if (etape === 'cam') cam.push(row);
        else if (etape === 'pam') pam.push(row);
        else sam.push(row);
    });
    (cps || []).forEach((merchant) => {
        const since = merchant.cpsIntegration && merchant.cpsIntegration.lastAttemptAt
            ? merchant.cpsIntegration.lastAttemptAt
            : merchant.validatedBySupervisorAt || merchant.createdAt;
        const row = ligne(merchant, since, 'cps');
        if (row.heures < SEUIL_HEURES) return;
        lignes.push(row);
        cpsRows.push(row);
    });
    const livraisonRows = (livraison || []).map((merchant) => garder(
        merchant,
        merchant.validatedAt || merchant.createdAt,
        'livraison',
    ));
    return { sam, cam, pam, cps: cpsRows, livraison: livraisonRows, lignes };
}

async function chargerRetards() {
    const maintenant = new Date();
    const cutoff = new Date(maintenant.getTime() - SEUIL_MS);
    const [terrain, cps, livraison] = await Promise.all([
        Merchant.find({ statut: 'en attente' })
            .select('nom region ville validationEtape validationHistorique createdAt agentRecruteurId')
            .lean(),
        Merchant.find({
            'cpsIntegration.status': 'failed',
            statut: { $in: ['validé_par_superviseur', 'validé'] },
        }).select('nom region ville cpsIntegration.lastAttemptAt validatedBySupervisorAt createdAt agentRecruteurId').lean(),
        Merchant.find({
            statut: { $in: ['cree', 'validé'] },
            $or: [{ deliveredAt: null }, { deliveredAt: { $exists: false } }],
            validatedAt: { $lte: cutoff },
        }).select('nom region ville validatedAt createdAt agentRecruteurId').lean(),
    ]);
    return classerRetards(terrain, cps, livraison, maintenant);
}

async function blocages() {
    const classes = await chargerRetards();
    return {
        seuilHeures: SEUIL_HEURES,
        sam: retenir(classes.sam),
        cam: retenir(classes.cam),
        pam: retenir(classes.pam),
        cps: retenir(classes.cps),
        livraison: retenir(classes.livraison),
        recruteurs: classes.lignes.map((row) => row.recruteur),
    };
}

async function creationsDuMois(start, end) {
    const docs = await Merchant.find({
        validatedAt: { $gte: start, $lte: end },
        statut: { $in: CREES },
    }).select('nom region ville createdAt validatedAt agentRecruteurId').lean();
    return docs.map((doc) => ({
        id: String(doc._id),
        nom: doc.nom || 'Marchand',
        lieu: lieu(doc),
        jours: objectifs.dureeJours(doc.createdAt, doc.validatedAt),
        recruteur: String(doc.agentRecruteurId || ''),
    }));
}

async function detail(pamId, query) {
    const { end } = bounds(query || {});
    let pam;
    try {
        pam = await Pam.findById(pamId).select('nom').lean();
    } catch (err) {
        if (err && err.name === 'CastError') {
            const error = new Error('PAM introuvable.');
            error.statusCode = 404;
            throw error;
        }
        throw err;
    }
    if (!pam) {
        const error = new Error('PAM introuvable.');
        error.statusCode = 404;
        throw error;
    }
    const moisDebut = new Date(end.getFullYear(), end.getMonth(), 1);
    const moisFin = new Date(end.getFullYear(), end.getMonth() + 1, 0, 23, 59, 59, 999);
    const [retards, creations, etapes] = await Promise.all([
        chargerRetards(),
        creationsDuMois(moisDebut, moisFin),
        delaisEtapes(moisDebut, moisFin, pam._id),
    ]);
    const { pamOfAgent } = await organisation([
        ...retards.lignes.map((row) => row.recruteur),
        ...creations.map((row) => row.recruteur),
    ]);
    return {
        id: String(pam._id),
        nom: pam.nom || 'PAM',
        mois: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
        retards: presenterRetards(pourPam(retards.lignes, pam._id, pamOfAgent)),
        lentes: presenterLentes(pourPam(creations, pam._id, pamOfAgent)),
        etapes,
    };
}

function dateEtape(merchant, etape) {
    const times = history(merchant)
        .filter((row) => row.etape === etape && row.action === 'valide' && row.at)
        .map((row) => new Date(row.at).getTime())
        .filter((time) => !Number.isNaN(time));
    if (!times.length) return null;
    return new Date(Math.min(...times));
}

function etapesDe(merchant) {
    const sam = dateEtape(merchant, 'sam');
    const cam = merchant.taille === 'Gros' ? dateEtape(merchant, 'cam') : null;
    const pam = dateEtape(merchant, 'pam');
    const dernier = pam || cam || sam;
    return {
        sam: sam ? objectifs.dureeJours(merchant.createdAt, sam) : null,
        cam: cam ? objectifs.dureeJours(sam || merchant.createdAt, cam) : null,
        pam: pam ? objectifs.dureeJours(cam || sam || merchant.createdAt, pam) : null,
        creation: merchant.validatedAt
            ? objectifs.dureeJours(dernier || merchant.createdAt, merchant.validatedAt)
            : null,
        qr: merchant.deliveredAt && merchant.validatedAt
            ? objectifs.dureeJours(merchant.validatedAt, merchant.deliveredAt)
            : null,
    };
}

function resumerEtapes(series) {
    const keys = ['sam', 'cam', 'pam', 'creation', 'qr'];
    const resume = {};
    keys.forEach((key) => {
        const values = (series || []).map((row) => row[key]).filter((value) => Number.isFinite(value));
        resume[key] = { jours: objectifs.mediane(values), dossiers: values.length };
    });
    return resume;
}

const CLES_ETAPE = new Set(['sam', 'cam', 'pam', 'creation', 'qr']);
const NOMS_ETAPE = {
    sam: 'SAM',
    cam: 'CAM',
    pam: 'PAM',
    creation: 'Création',
    qr: 'QR',
};

async function dossiersCreesDuMois(start, end, pamId) {
    const docs = await Merchant.find({
        validatedAt: { $gte: start, $lte: end },
        statut: { $in: CREES },
    }).select('nom region ville taille createdAt validatedAt deliveredAt validationHistorique agentRecruteurId').lean();
    if (!pamId) return docs;
    const { pamOfAgent } = await organisation(docs.map((doc) => doc.agentRecruteurId));
    const id = String(pamId);
    return docs.filter((doc) => pamOfAgent.get(String(doc.agentRecruteurId || '')) === id);
}

function listerEtape(docs, etape) {
    const lignes = (docs || []).map((doc) => {
        const jours = etapesDe(doc)[etape];
        if (!Number.isFinite(jours)) return null;
        return {
            id: String(doc._id),
            nom: doc.nom || 'Marchand',
            lieu: lieu(doc),
            jours,
        };
    }).filter(Boolean);
    lignes.sort((a, b) => b.jours - a.jours || a.nom.localeCompare(b.nom, 'fr'));
    return { total: lignes.length, dossiers: lignes.slice(0, LISTE_MAX) };
}

function samValidant(merchant) {
    const rows = history(merchant)
        .filter((row) => row.etape === 'sam' && row.action === 'valide' && row.at && row.agentId)
        .map((row) => ({ at: new Date(row.at).getTime(), agentId: String(row.agentId) }))
        .filter((row) => !Number.isNaN(row.at));
    if (!rows.length) return '';
    rows.sort((a, b) => a.at - b.at);
    return rows[0].agentId;
}

function dossiersDuSam(docs, samId) {
    const id = String(samId || '');
    return listerEtape((docs || []).filter((doc) => samValidant(doc) === id), 'sam');
}

function compterRetardsSam(rows, samOfRecruiter) {
    const counts = new Map();
    (rows || []).forEach((row) => {
        const samId = samOfRecruiter.get(String(row.recruteur || ''));
        if (!samId) return;
        counts.set(samId, (counts.get(samId) || 0) + 1);
    });
    return counts;
}

function retardsDuSam(rows, samOfRecruiter, samId) {
    const id = String(samId || '');
    const duSam = (rows || []).filter((row) => samOfRecruiter.get(String(row.recruteur || '')) === id);
    return presenterRetards(duSam);
}

function fusionnerSams(valides, retards, identites) {
    const parId = new Map((valides || []).map((row) => [row.id, { ...row, retards: 0 }]));
    (retards || new Map()).forEach((count, id) => {
        const row = parId.get(id);
        if (row) {
            row.retards = count;
            return;
        }
        const identite = (identites && identites.get(id)) || { nom: 'SAM', pam: 'Aucun PAM' };
        parId.set(id, {
            id,
            nom: identite.nom || 'SAM',
            pam: identite.pam || 'Aucun PAM',
            dossiers: 0,
            jours: null,
            retards: count,
        });
    });
    const lignes = [...parId.values()];
    lignes.sort((a, b) => {
        const aMesure = Number.isFinite(a.jours);
        const bMesure = Number.isFinite(b.jours);
        if (aMesure && bMesure && a.jours !== b.jours) return b.jours - a.jours;
        if (aMesure !== bMesure) return aMesure ? -1 : 1;
        return (b.retards || 0) - (a.retards || 0)
            || (b.dossiers - a.dossiers)
            || a.nom.localeCompare(b.nom, 'fr');
    });
    return lignes;
}

function classerSams(docs, identites) {
    const series = new Map();
    (docs || []).forEach((doc) => {
        const jours = etapesDe(doc).sam;
        const samId = samValidant(doc);
        if (!samId || !Number.isFinite(jours)) return;
        const list = series.get(samId) || [];
        list.push(jours);
        series.set(samId, list);
    });
    const lignes = [...series.entries()].map(([id, values]) => {
        const identite = (identites && identites.get(id)) || { nom: 'SAM', pam: 'Aucun PAM' };
        return {
            id,
            nom: identite.nom || 'SAM',
            pam: identite.pam || 'Aucun PAM',
            dossiers: values.length,
            jours: objectifs.mediane(values),
        };
    });
    lignes.sort((a, b) => (b.jours - a.jours) || (b.dossiers - a.dossiers) || a.nom.localeCompare(b.nom, 'fr'));
    return lignes;
}

function nomPersonne(agent) {
    const nom = [agent && agent.prenom, agent && agent.nom].filter(Boolean).join(' ').trim();
    return nom || (agent && agent.matricule) || 'SAM';
}

async function identitesSam(ids) {
    const uniques = [...new Set((ids || []).filter(Boolean).map(String))];
    if (!uniques.length) return new Map();
    const [agents, eams] = await Promise.all([
        Agent.find({ _id: { $in: uniques } }).select('nom prenom matricule pamId').lean(),
        Eam.find({ samId: { $in: uniques }, actif: { $ne: false } }).select('samId pamId actif').lean(),
    ]);
    const pamIds = new Set();
    agents.forEach((agent) => { if (agent.pamId) pamIds.add(String(agent.pamId)); });
    eams.forEach((eam) => { if (eam.pamId) pamIds.add(String(eam.pamId)); });
    const pams = pamIds.size
        ? await Pam.find({ _id: { $in: [...pamIds] } }).select('nom').lean()
        : [];
    const pamNom = new Map(pams.map((pam) => [String(pam._id), pam.nom || 'PAM']));
    const pamParSam = new Map();
    eams.forEach((eam) => {
        if (!eam.pamId) return;
        const id = String(eam.samId);
        const noms = pamParSam.get(id) || new Set();
        const nom = pamNom.get(String(eam.pamId));
        if (nom) noms.add(nom);
        pamParSam.set(id, noms);
    });
    const map = new Map();
    agents.forEach((agent) => {
        const id = String(agent._id);
        const viaAgent = agent.pamId ? pamNom.get(String(agent.pamId)) : '';
        const noms = [...new Set([viaAgent, ...(pamParSam.get(id) || [])].filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, 'fr'));
        map.set(id, { nom: nomPersonne(agent), pam: noms.length ? noms.join(', ') : 'Aucun PAM' });
    });
    return map;
}

async function samDesRecruteurs(ids) {
    const uniques = [...new Set((ids || []).filter(Boolean).map(String))];
    if (!uniques.length) return new Map();
    const agents = await Agent.find({ _id: { $in: uniques } }).select('eamId').lean();
    const eamIds = [...new Set(agents.map((agent) => agent.eamId).filter(Boolean).map(String))];
    const eams = eamIds.length
        ? await Eam.find({ _id: { $in: eamIds } }).select('samId').lean()
        : [];
    const eamSam = new Map(eams.map((eam) => [String(eam._id), eam.samId ? String(eam.samId) : '']));
    const map = new Map();
    agents.forEach((agent) => {
        map.set(String(agent._id), agent.eamId ? (eamSam.get(String(agent.eamId)) || '') : '');
    });
    return map;
}

async function delaisSams(start, end) {
    const [docs, retards] = await Promise.all([
        dossiersCreesDuMois(start, end),
        chargerRetards(),
    ]);
    const samOf = await samDesRecruteurs(retards.sam.map((row) => row.recruteur));
    const counts = compterRetardsSam(retards.sam, samOf);
    const ids = [...docs.map(samValidant), ...counts.keys()].filter(Boolean);
    const identites = await identitesSam(ids);
    return fusionnerSams(classerSams(docs, identites), counts, identites);
}

async function detailSam(samId, query) {
    const { end } = bounds(query || {});
    let agent;
    try {
        agent = await Agent.findById(samId).select('nom prenom matricule pamId').lean();
    } catch (err) {
        if (err && err.name === 'CastError') {
            const error = new Error('SAM introuvable.');
            error.statusCode = 404;
            throw error;
        }
        throw err;
    }
    if (!agent) {
        const error = new Error('SAM introuvable.');
        error.statusCode = 404;
        throw error;
    }
    const moisDebut = new Date(end.getFullYear(), end.getMonth(), 1);
    const moisFin = new Date(end.getFullYear(), end.getMonth() + 1, 0, 23, 59, 59, 999);
    const [docs, retards, identites] = await Promise.all([
        dossiersCreesDuMois(moisDebut, moisFin),
        chargerRetards(),
        identitesSam([agent._id]),
    ]);
    const samOf = await samDesRecruteurs(retards.sam.map((row) => row.recruteur));
    const identite = identites.get(String(agent._id)) || { nom: nomPersonne(agent), pam: 'Aucun PAM' };
    return {
        id: String(agent._id),
        nom: identite.nom,
        pam: identite.pam,
        mois: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
        valides: dossiersDuSam(docs, agent._id),
        retards: retardsDuSam(retards.sam, samOf, agent._id),
    };
}

async function delaisEtapes(start, end, pamId) {
    const docs = await dossiersCreesDuMois(start, end, pamId);
    return resumerEtapes(docs.map(etapesDe));
}

async function detailEtape(etape, query) {
    if (!CLES_ETAPE.has(etape)) {
        const error = new Error('Étape inconnue.');
        error.statusCode = 404;
        throw error;
    }
    const { end } = bounds(query || {});
    let pam = null;
    if (query && query.pamId) {
        try {
            pam = await Pam.findById(query.pamId).select('nom').lean();
        } catch (err) {
            if (err && err.name === 'CastError') {
                const error = new Error('PAM introuvable.');
                error.statusCode = 404;
                throw error;
            }
            throw err;
        }
        if (!pam) {
            const error = new Error('PAM introuvable.');
            error.statusCode = 404;
            throw error;
        }
    }
    const moisDebut = new Date(end.getFullYear(), end.getMonth(), 1);
    const moisFin = new Date(end.getFullYear(), end.getMonth() + 1, 0, 23, 59, 59, 999);
    const docs = await dossiersCreesDuMois(moisDebut, moisFin, pam && pam._id);
    return {
        etape,
        label: NOMS_ETAPE[etape],
        mois: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
        pam: pam ? (pam.nom || 'PAM') : '',
        ...listerEtape(docs, etape),
    };
}

const STATUT_FR = {
    'en attente': 'En validation',
    'validé_par_superviseur': 'Validé terrain',
    validé: 'Validé',
    cree: 'Créé',
    rejeté: 'À corriger',
    'rejeté_définitivement': 'Rejet définitif',
    livré: 'Livré',
};

function rattachementEquipe(equipe, personnes, pams) {
    const samId = equipe.samId ? String(equipe.samId) : '';
    const pamId = equipe.pamId ? String(equipe.pamId) : '';
    return {
        id: String(equipe._id || equipe.id || ''),
        equipe: equipe.nom || 'Équipe',
        commune: equipe.commune || '',
        sam: samId ? ((personnes && personnes.get(samId)) || 'SAM') : 'Aucun SAM',
        pam: pamId ? ((pams && pams.get(pamId)) || 'PAM') : 'Aucun PAM',
    };
}

function volumesEquipes(enroles, crees, livres, retardRows, eamOf, equipes, personnes, pams) {
    const volumes = new Map();
    const ajouter = (docs, field, lire) => {
        (docs || []).forEach((doc) => {
            const id = eamOf.get(String(lire(doc) || ''));
            if (!id) return;
            const row = volumes.get(id) || { enroles: 0, crees: 0, livres: 0 };
            row[field] += 1;
            volumes.set(id, row);
        });
    };
    ajouter(enroles, 'enroles', (doc) => doc.agentRecruteurId);
    ajouter(crees, 'crees', (doc) => doc.agentRecruteurId);
    ajouter(livres, 'livres', (doc) => doc.agentRecruteurId);
    const retards = new Map();
    (retardRows || []).forEach((row) => {
        const id = eamOf.get(String(row.recruteur || ''));
        if (!id) return;
        retards.set(id, (retards.get(id) || 0) + 1);
    });
    const lignes = (equipes || []).filter((equipe) => equipe.actif !== false).map((equipe) => {
        const base = rattachementEquipe(equipe, personnes, pams);
        const volume = volumes.get(base.id) || { enroles: 0, crees: 0, livres: 0 };
        return {
            ...base,
            enroles: volume.enroles,
            crees: volume.crees,
            livres: volume.livres,
            retards: retards.get(base.id) || 0,
        };
    });
    lignes.sort((a, b) => b.enroles - a.enroles
        || b.crees - a.crees
        || b.livres - a.livres
        || b.retards - a.retards
        || a.equipe.localeCompare(b.equipe, 'fr'));
    return {
        total: lignes.length,
        vides: lignes.filter((ligne) => ligne.enroles === 0).length,
        lignes,
    };
}

function presenterInscrits(docs) {
    const tries = (docs || []).map((doc) => ({
        id: String(doc._id),
        nom: doc.nom || 'Marchand',
        lieu: lieu(doc),
        statut: STATUT_FR[doc.statut] || doc.statut || '',
    })).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    return { total: tries.length, dossiers: tries.slice(0, LISTE_MAX) };
}

async function eamDesRecruteurs(ids) {
    const uniques = [...new Set((ids || []).filter(Boolean).map(String))];
    if (!uniques.length) return new Map();
    const agents = await Agent.find({ _id: { $in: uniques } }).select('eamId').lean();
    const map = new Map();
    agents.forEach((agent) => {
        map.set(String(agent._id), agent.eamId ? String(agent.eamId) : '');
    });
    return map;
}

async function nomsDesEquipes(equipes) {
    const samIds = [...new Set((equipes || []).map((equipe) => equipe.samId).filter(Boolean).map(String))];
    const pamIds = [...new Set((equipes || []).map((equipe) => equipe.pamId).filter(Boolean).map(String))];
    const [sams, pams] = await Promise.all([
        samIds.length ? Agent.find({ _id: { $in: samIds } }).select('nom prenom matricule').lean() : [],
        pamIds.length ? Pam.find({ _id: { $in: pamIds } }).select('nom').lean() : [],
    ]);
    return {
        personnes: new Map(sams.map((agent) => [String(agent._id), nomPersonne(agent)])),
        pams: new Map(pams.map((pam) => [String(pam._id), pam.nom || 'PAM'])),
    };
}

async function equipesDuMois(start, end) {
    const range = { $gte: start, $lte: end };
    const [enroles, crees, livres, classes, equipes] = await Promise.all([
        Merchant.find({ createdAt: range }).select('agentRecruteurId').lean(),
        Merchant.find({ validatedAt: range, statut: { $in: CREES } }).select('agentRecruteurId').lean(),
        Merchant.find({ deliveredAt: range }).select('agentRecruteurId').lean(),
        chargerRetards(),
        Eam.find({ actif: { $ne: false } }).select('nom commune pamId samId actif').lean(),
    ]);
    const eamOf = await eamDesRecruteurs([
        ...enroles.map((doc) => doc.agentRecruteurId),
        ...crees.map((doc) => doc.agentRecruteurId),
        ...livres.map((doc) => doc.agentRecruteurId),
        ...classes.lignes.map((row) => row.recruteur),
    ]);
    const noms = await nomsDesEquipes(equipes);
    return volumesEquipes(enroles, crees, livres, classes.lignes, eamOf, equipes, noms.personnes, noms.pams);
}

async function detailEquipe(equipeId, query) {
    const { end } = bounds(query || {});
    let equipe;
    try {
        equipe = await Eam.findById(equipeId).select('nom commune pamId samId').lean();
    } catch (err) {
        if (err && err.name === 'CastError') {
            const error = new Error('Équipe introuvable.');
            error.statusCode = 404;
            throw error;
        }
        throw err;
    }
    if (!equipe) {
        const error = new Error('Équipe introuvable.');
        error.statusCode = 404;
        throw error;
    }
    const moisDebut = new Date(end.getFullYear(), end.getMonth(), 1);
    const moisFin = new Date(end.getFullYear(), end.getMonth() + 1, 0, 23, 59, 59, 999);
    const [docs, classes, noms] = await Promise.all([
        Merchant.find({ createdAt: { $gte: moisDebut, $lte: moisFin } })
            .select('nom region ville statut agentRecruteurId')
            .lean(),
        chargerRetards(),
        nomsDesEquipes([equipe]),
    ]);
    const eamOf = await eamDesRecruteurs([
        ...docs.map((doc) => doc.agentRecruteurId),
        ...classes.lignes.map((row) => row.recruteur),
    ]);
    const id = String(equipe._id);
    const inscrits = docs.filter((doc) => eamOf.get(String(doc.agentRecruteurId || '')) === id);
    const attente = classes.lignes.filter((row) => eamOf.get(String(row.recruteur || '')) === id);
    return {
        ...rattachementEquipe(equipe, noms.personnes, noms.pams),
        mois: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
        enroles: presenterInscrits(inscrits),
        retards: presenterRetards(attente),
    };
}

function compterRetards(pams, recruteurs, pamOfAgent) {
    const counts = new Map();
    (recruteurs || []).forEach((id) => {
        const pamId = pamOfAgent.get(String(id || ''));
        if (!pamId) return;
        counts.set(pamId, (counts.get(pamId) || 0) + 1);
    });
    return (pams || []).map((pam) => ({
        ...pam,
        retards: counts.get(String(pam.id || '')) || 0,
    }));
}

function pamsEnRetard(objectifs) {
    const source = objectifs || {};
    const mois = source.reseau && source.reseau.mois;
    if (!mois || !Number.isInteger(mois.objectif)) return null;
    return (source.pams || [])
        .filter((row) => row.mois && row.mois.statut === 'retard')
        .map((row) => ({
            id: row.id,
            nom: row.nom || 'PAM',
            realise: row.mois.realise || 0,
            objectif: row.mois.objectif,
            reste: Number.isInteger(row.mois.reste) ? row.mois.reste : 0,
        }));
}

function pamsEnBaisse(objectifs) {
    const source = objectifs || {};
    const fenetre = source.periodes && source.periodes.dateEgale;
    if (!fenetre || !fenetre.actuel || !fenetre.avant) return null;
    return (source.pams || [])
        .filter((row) => row.dateEgale && Number.isFinite(row.dateEgale.ecart) && row.dateEgale.ecart < 0)
        .map((row) => ({
            id: row.id,
            nom: row.nom || 'PAM',
            realise: row.dateEgale.realise || 0,
            avant: row.dateEgale.avant || 0,
            ecart: row.dateEgale.ecart,
        }))
        .sort((a, b) => a.ecart - b.ecart || a.nom.localeCompare(b.nom, 'fr'));
}

function equipesSansEnrolement(source) {
    const lignes = ((source.equipes && source.equipes.lignes) || [])
        .filter((row) => (row.enroles || 0) === 0);
    return {
        total: lignes.length,
        lignes: lignes.slice(0, LISTE_MAX).map((row) => ({
            id: row.id,
            equipe: row.equipe || 'Équipe',
            commune: row.commune || '',
            sam: row.sam || 'Aucun SAM',
            pam: row.pam || 'Aucun PAM',
        })),
    };
}

function moughataasSansEnrolement(source) {
    const couverture = (source && source.couverture) || {};
    const lignes = couverture.lignes || [];
    return {
        total: couverture.total || 0,
        vides: couverture.vides || lignes.length,
        lignes: lignes.slice(0, LISTE_MAX).map((row) => ({
            wilaya: row.wilaya || 'Wilaya non renseignée',
            moughataa: row.moughataa || 'Moughataa',
            pam: row.pam || 'Aucun PAM',
        })),
    };
}

function renvoisDuMois(objectifs) {
    const pams = ((objectifs && objectifs.pams) || []).map((row) => {
        const qualite = row.qualite || {};
        return {
            id: row.id,
            nom: row.nom || 'PAM',
            enroles: qualite.enroles || 0,
            renvoyes: qualite.renvoyes || 0,
            taux: Number.isFinite(qualite.taux) ? qualite.taux : null,
        };
    });
    const enroles = pams.reduce((total, row) => total + row.enroles, 0);
    const renvoyes = pams.reduce((total, row) => total + row.renvoyes, 0);
    const liste = pams
        .filter((row) => row.renvoyes > 0)
        .sort((a, b) => (b.taux === null ? -1 : b.taux) - (a.taux === null ? -1 : a.taux)
            || b.renvoyes - a.renvoyes
            || a.nom.localeCompare(b.nom, 'fr'));
    return {
        enroles,
        renvoyes,
        taux: enroles ? Math.round((renvoyes / enroles) * 100) : null,
        total: liste.length,
        pams: liste.slice(0, LISTE_MAX),
    };
}

function alertesDuMois(objectifs) {
    const liste = ((objectifs && objectifs.pams) || []).map((row) => ({
        id: row.id,
        nom: row.nom || 'PAM',
        alertes: (row.qualite && row.qualite.alertes) || 0,
    })).filter((row) => row.alertes > 0)
        .sort((a, b) => b.alertes - a.alertes || a.nom.localeCompare(b.nom, 'fr'));
    return {
        total: liste.reduce((sum, row) => sum + row.alertes, 0),
        comptes: liste.length,
        pams: liste.slice(0, LISTE_MAX),
    };
}

function delaiDuMois(source) {
    const etapes = (source && source.etapes) || {};
    const ordre = [
        ['sam', 'SAM'],
        ['cam', 'CAM'],
        ['pam', 'PAM'],
        ['creation', 'Création'],
        ['qr', 'QR'],
    ];
    const ligne = (id) => {
        const row = etapes[id] || {};
        return {
            id,
            jours: Number.isFinite(row.jours) ? row.jours : null,
            dossiers: row.dossiers || 0,
        };
    };
    return {
        label: etapes.label || '',
        creation: ligne('creation'),
        etapes: ordre.map(([id, label]) => ({ label, ...ligne(id) })),
    };
}

function horizonReseau(mesure, label) {
    const source = mesure || {};
    return {
        label: label || '',
        realise: source.realise || 0,
        objectif: Number.isInteger(source.objectif) ? source.objectif : null,
        statut: source.statut || null,
    };
}

function entonnoirMatin(entonnoir) {
    const source = entonnoir || {};
    const etape = (id, label, detail) => {
        const row = source[id] || {};
        return {
            label,
            detail,
            passes: row.passes || 0,
            part: Number.isFinite(row.part) ? row.part : null,
        };
    };
    return {
        enroles: source.enroles || 0,
        ecart: source.ecart || '',
        etapes: [
            etape('sam', 'SAM', 'des enrôlés'),
            etape('cam', 'CAM', 'des Gros'),
            etape('pam', 'PAM', 'des enrôlés'),
            etape('crees', 'Créés', 'des enrôlés'),
            etape('livres', 'Livrés', 'des enrôlés'),
        ],
    };
}

function dateEgaleReseau(objectifs) {
    const source = objectifs || {};
    const chiffres = source.reseau && source.reseau.dateEgale;
    const fenetre = source.periodes && source.periodes.dateEgale;
    if (!chiffres || !fenetre || !fenetre.actuel || !fenetre.avant) return null;
    const realise = chiffres.realise || 0;
    const avant = chiffres.avant || 0;
    return {
        realise,
        avant,
        ecart: Number.isFinite(chiffres.ecart) ? chiffres.ecart : realise - avant,
        actuel: fenetre.actuel,
        precedent: fenetre.avant,
    };
}

function triVolumes(a, b) {
    return b.enroles - a.enroles
        || b.crees - a.crees
        || b.livres - a.livres
        || a.nom.localeCompare(b.nom, 'fr');
}

function pamsActifsDuMois(source) {
    const lignes = ((source && source.pam) || [])
        .filter((row) => (row.enroles || 0) || (row.crees || 0) || (row.livres || 0))
        .map((row) => ({
            nom: row.nom || 'PAM',
            enroles: row.enroles || 0,
            crees: row.crees || 0,
            livres: row.livres || 0,
        }))
        .sort(triVolumes);
    return {
        total: lignes.length,
        premiere: lignes[0] ? { nom: lignes[0].nom, enroles: lignes[0].enroles } : null,
        lignes: lignes.slice(0, LISTE_MAX),
    };
}

function equipesActivesDuMois(source) {
    const lignes = (((source && source.equipes && source.equipes.lignes) || []))
        .filter((row) => (row.enroles || 0) || (row.crees || 0) || (row.livres || 0))
        .map((row) => ({
            id: row.id,
            nom: row.equipe || 'Équipe',
            commune: row.commune || '',
            sam: row.sam || 'Aucun SAM',
            pam: row.pam || 'Aucun PAM',
            enroles: row.enroles || 0,
            crees: row.crees || 0,
            livres: row.livres || 0,
        }))
        .sort(triVolumes);
    return {
        total: lignes.length,
        premiere: lignes[0] ? { nom: lignes[0].nom, enroles: lignes[0].enroles } : null,
        lignes: lignes.slice(0, LISTE_MAX),
    };
}

function wilayasDuMois(source) {
    const lignes = ((source && source.wilayas) || [])
        .filter((row) => (row.enroles || 0) || (row.crees || 0) || (row.livres || 0))
        .map((row) => ({
            nom: row.nom || 'Wilaya non renseignée',
            enroles: row.enroles || 0,
            crees: row.crees || 0,
            livres: row.livres || 0,
        }))
        .sort((a, b) => b.enroles - a.enroles
            || b.crees - a.crees
            || b.livres - a.livres
            || a.nom.localeCompare(b.nom, 'fr'));
    return {
        total: lignes.length,
        premiere: lignes[0] ? { nom: lignes[0].nom, enroles: lignes[0].enroles } : null,
        lignes: lignes.slice(0, LISTE_MAX),
    };
}

function formulerPoint(data) {
    const source = data || {};
    const blocages = source.blocages || {};
    const totalBlocages = ['sam', 'cam', 'pam', 'cps', 'livraison']
        .reduce((sum, key) => sum + ((blocages[key] && blocages[key].total) || 0), 0);
    const sams = (source.sams && source.sams.lignes) || [];
    const sam = sams.find((row) => Number.isFinite(row.jours)) || null;
    const objectifs = source.objectifs || {};
    const reseauSource = objectifs.reseau || {};
    const mois = reseauSource.mois || {};
    const dateEgale = dateEgaleReseau(objectifs);
    const periodes = objectifs.periodes || {};
    const production = source.production || {};
    const moughataas = moughataasSansEnrolement(source);
    const wilayas = wilayasDuMois(source);
    const pamsActifs = pamsActifsDuMois(source);
    const equipesActives = equipesActivesDuMois(source);
    const retards = {};
    ETAPES_RETARD.forEach((etape) => {
        retards[etape] = (blocages[etape] && blocages[etape].total) || 0;
    });
    return {
        reseau: {
            label: objectifs.periodes ? objectifs.periodes.mois || '' : '',
            indicateur: objectifs.indicateurLabel || '',
            realise: mois.realise || 0,
            objectif: Number.isInteger(mois.objectif) ? mois.objectif : null,
            statut: mois.statut || null,
            pam: reseauSource.pam || 0,
            dateEgale,
            semestre: horizonReseau(reseauSource.semestre, periodes.semestre),
            annee: horizonReseau(reseauSource.annee, periodes.annee),
        },
        production: {
            enroles: production.enroles || 0,
            validesTerrain: production.validesTerrain || 0,
            crees: production.crees || 0,
            livres: production.livres || 0,
        },
        entonnoir: entonnoirMatin(source.entonnoir),
        renvois: renvoisDuMois(objectifs),
        alertes: alertesDuMois(objectifs),
        delai: delaiDuMois(source),
        blocages: totalBlocages,
        retards,
        pamsRetard: pamsEnRetard(objectifs),
        pamsBaisse: pamsEnBaisse(objectifs),
        equipes: (source.equipes && source.equipes.vides) || 0,
        equipesVides: equipesSansEnrolement(source),
        moughataas: moughataas.vides,
        moughataasVides: moughataas,
        wilayas,
        pamsActifs,
        equipesActives,
        sam: sam ? {
            id: sam.id || '',
            nom: sam.nom || 'SAM',
            pam: sam.pam || '',
            jours: sam.jours,
        } : null,
    };
}

function bornesJour(maintenant, decalage) {
    const jour = new Date(maintenant);
    jour.setHours(0, 0, 0, 0);
    jour.setDate(jour.getDate() - decalage);
    const fin = new Date(jour);
    fin.setHours(23, 59, 59, 999);
    return {
        debut: jour,
        fin,
        label: `${jour.getDate()} ${NOMS_MOIS[jour.getMonth()]}`,
    };
}

function bornesHier(maintenant) {
    return bornesJour(maintenant, 1);
}

function ecartJour(hier, avant) {
    const jour = hier || {};
    const precedent = avant || {};
    return {
        enroles: (jour.enroles || 0) - (precedent.enroles || 0),
        crees: (jour.crees || 0) - (precedent.crees || 0),
        livres: (jour.livres || 0) - (precedent.livres || 0),
    };
}

const TYPES_HIER = {
    enroles: {
        label: 'Enrôlés',
        filtre(range) { return { createdAt: range }; },
    },
    crees: {
        label: 'Créés',
        filtre(range) { return { validatedAt: range, statut: { $in: CREES } }; },
    },
    livres: {
        label: 'Livrés',
        filtre(range) { return { deliveredAt: range }; },
    },
};

function presenterHier(docs, equipeDe) {
    const tries = (docs || []).map((doc) => {
        const equipe = equipeDe.get(String(doc.agentRecruteurId || ''));
        return {
            id: String(doc._id),
            nom: doc.nom || 'Marchand',
            lieu: lieu(doc),
            equipe: equipe || 'Aucune équipe',
        };
    }).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
    return { total: tries.length, dossiers: tries.slice(0, LISTE_MAX) };
}

async function detailHier(type) {
    const spec = TYPES_HIER[type];
    if (!spec) {
        const error = new Error('Journée inconnue.');
        error.statusCode = 404;
        throw error;
    }
    const bornes = bornesHier(new Date());
    const docs = await Merchant.find(spec.filtre({ $gte: bornes.debut, $lte: bornes.fin }))
        .select('nom region ville agentRecruteurId')
        .lean();
    return {
        type,
        label: spec.label,
        jour: bornes.label,
        ...presenterHier(docs, await equipesDesDossiers(docs)),
    };
}

async function equipesDesDossiers(docs) {
    const eamOf = await eamDesRecruteurs((docs || []).map((doc) => doc.agentRecruteurId));
    const eamIds = [...new Set([...eamOf.values()].filter(Boolean))];
    const eams = eamIds.length
        ? await Eam.find({ _id: { $in: eamIds } }).select('nom').lean()
        : [];
    const noms = new Map(eams.map((eam) => [String(eam._id), eam.nom || 'Équipe']));
    const equipeDe = new Map();
    eamOf.forEach((eamId, agentId) => {
        if (eamId) equipeDe.set(agentId, noms.get(eamId) || 'Équipe');
    });
    return equipeDe;
}

async function detailProduction(type, query) {
    const spec = TYPES_HIER[type];
    if (!spec) {
        const error = new Error('Production inconnue.');
        error.statusCode = 404;
        throw error;
    }
    const { start, end } = bounds(query || {});
    const docs = await Merchant.find(spec.filtre({ $gte: start, $lte: end }))
        .select('nom region ville agentRecruteurId')
        .lean();
    return {
        type,
        label: spec.label,
        ...presenterHier(docs, await equipesDesDossiers(docs)),
    };
}

async function compteJour(bornes) {
    const range = { $gte: bornes.debut, $lte: bornes.fin };
    const [enroles, crees, livres] = await Promise.all([
        Merchant.countDocuments({ createdAt: range }),
        Merchant.countDocuments({ validatedAt: range, statut: { $in: CREES } }),
        Merchant.countDocuments({ deliveredAt: range }),
    ]);
    return { label: bornes.label, enroles, crees, livres };
}

const ETAPES_RETARD = ['sam', 'cam', 'pam', 'cps', 'livraison'];

const RETARD_LABEL = {
    sam: 'Validation SAM',
    cam: 'Validation CAM',
    pam: 'Validation PAM',
    cps: 'Échec Moov Money',
    livraison: 'QR non remis',
};

async function detailRetard(etape) {
    const label = RETARD_LABEL[etape];
    if (!label) {
        const error = new Error('Étape inconnue.');
        error.statusCode = 404;
        throw error;
    }
    const classes = await chargerRetards();
    const rows = [...(classes[etape] || [])];
    rows.sort((a, b) => b.heures - a.heures || a.nom.localeCompare(b.nom, 'fr'));
    const { pamOfAgent, names } = await organisation(rows.map((row) => row.recruteur));
    return {
        etape,
        label,
        seuilHeures: SEUIL_HEURES,
        total: rows.length,
        dossiers: rows.slice(0, LISTE_MAX).map((row) => {
            const pamId = pamOfAgent.get(String(row.recruteur || ''));
            return {
                id: row.id,
                nom: row.nom,
                lieu: row.lieu,
                heures: row.heures,
                pam: pamId ? (names.get(pamId) || 'PAM') : 'Non rattaché',
            };
        }),
    };
}

async function compteHier(maintenant) {
    const instant = maintenant || new Date();
    const [hier, avant] = await Promise.all([
        compteJour(bornesHier(instant)),
        compteJour(bornesJour(instant, 2)),
    ]);
    return {
        ...hier,
        avant,
        ecart: ecartJour(hier, avant),
    };
}

async function point(query) {
    const maintenant = new Date();
    const fin = query && query.endDate ? query.endDate : maintenant.toISOString();
    const [tableau, hier] = await Promise.all([
        build({ endDate: fin }),
        compteHier(maintenant),
    ]);
    return { ...formulerPoint(tableau), hier };
}

async function build(query) {
    const { start, end } = bounds(query);
    const range = { $gte: start, $lte: end };
    const select = 'nom region ville taille statut validationEtape validationHistorique createdAt validatedAt deliveredAt agentRecruteurId';
    const [cohort, validesTerrain, creesDocs, livresDocs, rejetes] = await Promise.all([
        Merchant.find({ createdAt: range }).select(select).lean(),
        Merchant.countDocuments({ validatedBySupervisorAt: range }),
        Merchant.find({
            validatedAt: range,
            statut: { $in: CREES },
        }).select('region agentRecruteurId').lean(),
        Merchant.find({ deliveredAt: range }).select('region agentRecruteurId').lean(),
        Merchant.countDocuments({
            validationHistorique: { $elemMatch: { action: 'rejete', at: range } },
        }),
    ]);

    const recruiterIds = [
        ...cohort.map((merchant) => merchant.agentRecruteurId),
        ...creesDocs.map((merchant) => merchant.agentRecruteurId),
        ...livresDocs.map((merchant) => merchant.agentRecruteurId),
    ];
    const { pamOfAgent, names } = await organisation(recruiterIds);
    const pamCounts = new Map();
    const wilayaCounts = new Map();
    const pamKey = (merchant) => pamOfAgent.get(String(merchant.agentRecruteurId || '')) || 'non-rattache';
    const wilayaKey = (merchant) => merchant.region || 'Non renseignée';

    cohort.forEach((merchant) => {
        bump(pamCounts, pamKey(merchant), 'enroles');
        bump(wilayaCounts, wilayaKey(merchant), 'enroles');
    });
    creesDocs.forEach((merchant) => {
        bump(pamCounts, pamKey(merchant), 'crees');
        bump(wilayaCounts, wilayaKey(merchant), 'crees');
    });
    livresDocs.forEach((merchant) => {
        bump(pamCounts, pamKey(merchant), 'livres');
        bump(wilayaCounts, wilayaKey(merchant), 'livres');
    });

    const pamLabels = new Map(names);
    if ([...pamCounts.keys()].includes('non-rattache')) pamLabels.set('non-rattache', 'Non rattaché');
    names.forEach((nom, id) => {
        if (!pamCounts.has(id)) pamCounts.set(id, { enroles: 0, crees: 0, livres: 0 });
    });

    const wilayaLabels = new Map([...wilayaCounts.keys()].map((key) => [key, key]));
    const moisDebut = new Date(end.getFullYear(), end.getMonth(), 1);
    const moisFin = new Date(end.getFullYear(), end.getMonth() + 1, 0, 23, 59, 59, 999);
    const [blocage, suivi, territoires, inscritsMois, pamsActifs, zonesActives, etapesMois, samsMois] = await Promise.all([
        blocages(),
        objectifs.suivis(end),
        geo.listTerritoires(),
        Merchant.find({ createdAt: { $gte: moisDebut, $lte: moisFin } }).select('region ville agentRecruteurId').lean(),
        Pam.find({ actif: { $ne: false } }).select('nom zoneId region moughataa actif').lean(),
        Zone.find({ actif: { $ne: false } }).select('wilayas actif').lean(),
        delaisEtapes(moisDebut, moisFin),
        delaisSams(moisDebut, moisFin),
    ]);
    const zonesVides = couverture(territoires, inscritsMois, pamsActifs, zonesActives);
    const equipesMois = await equipesDuMois(moisDebut, moisFin);
    const rattachement = await organisation(blocage.recruteurs || []);
    if (suivi && Array.isArray(suivi.pams)) {
        suivi.pams = compterRetards(suivi.pams, blocage.recruteurs, rattachement.pamOfAgent);
    }
    delete blocage.recruteurs;

    return {
        periode: { debut: start.toISOString(), fin: end.toISOString() },
        production: {
            enroles: cohort.length,
            validesTerrain,
            crees: creesDocs.length,
            livres: livresDocs.length,
            rejetes,
        },
        entonnoir: entonnoir(cohort),
        blocages: blocage,
        pam: rowsOf(pamCounts, pamLabels).filter((row) => row.nom !== 'Non rattaché' || row.enroles || row.crees || row.livres),
        wilayas: rowsOf(wilayaCounts, wilayaLabels),
        objectifs: suivi,
        couverture: {
            label: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
            ...zonesVides,
        },
        etapes: {
            label: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
            ...etapesMois,
        },
        sams: {
            label: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
            lignes: samsMois,
        },
        equipes: {
            label: `${NOMS_MOIS[end.getMonth()]} ${end.getFullYear()}`,
            ...equipesMois,
        },
    };
}

const ETAPES = {
    sam: 'Validation SAM',
    cam: 'Validation CAM',
    pam: 'Validation PAM',
    cps: 'Échec Moov Money',
    livraison: 'QR non remis',
};

async function dossiersBloques() {
    const classes = await chargerRetards();
    const { pamOfAgent, names } = await organisation(classes.lignes.map((row) => row.recruteur));
    return classes.lignes
        .map((row) => {
            const pamId = pamOfAgent.get(String(row.recruteur || ''));
            return {
                etape: ETAPES[row.etape] || row.etape,
                nom: row.nom,
                lieu: row.lieu || '',
                pam: pamId ? (names.get(pamId) || 'PAM') : 'Non rattaché',
                heures: row.heures,
            };
        })
        .sort((a, b) => b.heures - a.heures || a.nom.localeCompare(b.nom, 'fr'));
}

module.exports = {
    SEUIL_HEURES,
    bounds,
    entonnoir,
    couverture,
    compterRetards,
    pourPam,
    presenterRetards,
    presenterLentes,
    classerRetards,
    etapesDe,
    resumerEtapes,
    listerEtape,
    samValidant,
    classerSams,
    dossiersDuSam,
    compterRetardsSam,
    retardsDuSam,
    fusionnerSams,
    volumesEquipes,
    presenterInscrits,
    formulerPoint,
    detailRetard,
    bornesHier,
    bornesJour,
    ecartJour,
    presenterHier,
    build,
    point,
    detailHier,
    detailProduction,
    detail,
    detailEtape,
    detailSam,
    detailEquipe,
    dossiersBloques,
};
