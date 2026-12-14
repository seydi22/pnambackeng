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

async function delaisEtapes(start, end, pamId) {
    const docs = await Merchant.find({
        validatedAt: { $gte: start, $lte: end },
        statut: { $in: CREES },
    }).select('taille createdAt validatedAt deliveredAt validationHistorique agentRecruteurId').lean();
    let retenus = docs;
    if (pamId) {
        const { pamOfAgent } = await organisation(docs.map((doc) => doc.agentRecruteurId));
        const id = String(pamId);
        retenus = docs.filter((doc) => pamOfAgent.get(String(doc.agentRecruteurId || '')) === id);
    }
    return resumerEtapes(retenus.map(etapesDe));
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
    const [blocage, suivi, territoires, inscritsMois, pamsActifs, zonesActives, etapesMois] = await Promise.all([
        blocages(),
        objectifs.suivis(end),
        geo.listTerritoires(),
        Merchant.find({ createdAt: { $gte: moisDebut, $lte: moisFin } }).select('region ville').lean(),
        Pam.find({ actif: { $ne: false } }).select('nom zoneId region moughataa actif').lean(),
        Zone.find({ actif: { $ne: false } }).select('wilayas actif').lean(),
        delaisEtapes(moisDebut, moisFin),
    ]);
    const zonesVides = couverture(territoires, inscritsMois, pamsActifs, zonesActives);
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
    build,
    detail,
    dossiersBloques,
};
