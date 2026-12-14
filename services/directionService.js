const Merchant = require('../models/Merchant');
const Agent = require('../models/Agent');
const Eam = require('../models/Eam');
const Pam = require('../models/Pam');
const objectifs = require('./objectifService');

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

function ligne(merchant, since) {
    return {
        id: String(merchant._id),
        nom: merchant.nom || 'Marchand',
        lieu: lieu(merchant),
        heures: heuresDepuis(since),
    };
}

function retenir(rows) {
    const tries = rows.sort((a, b) => b.heures - a.heures);
    return { total: tries.length, dossiers: tries.slice(0, LISTE_MAX) };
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

async function blocages() {
    const cutoff = new Date(Date.now() - SEUIL_MS);
    const [terrain, cps, livraison] = await Promise.all([
        Merchant.find({ statut: 'en attente' })
            .select('nom region ville validationEtape validationHistorique createdAt')
            .lean(),
        Merchant.find({
            'cpsIntegration.status': 'failed',
            statut: { $in: ['validé_par_superviseur', 'validé'] },
        }).select('nom region ville cpsIntegration.lastAttemptAt validatedBySupervisorAt createdAt').lean(),
        Merchant.find({
            statut: { $in: ['cree', 'validé'] },
            $or: [{ deliveredAt: null }, { deliveredAt: { $exists: false } }],
            validatedAt: { $lte: cutoff },
        }).select('nom region ville validatedAt createdAt').lean(),
    ]);

    const sam = [];
    const cam = [];
    const pam = [];
    terrain.forEach((merchant) => {
        const since = attenteTerrain(merchant);
        if (since > cutoff) return;
        const row = ligne(merchant, since);
        const etape = merchant.validationEtape || 'sam';
        if (etape === 'cam') cam.push(row);
        else if (etape === 'pam') pam.push(row);
        else if (etape === 'sam') sam.push(row);
    });

    const cpsRows = cps
        .map((merchant) => ligne(
            merchant,
            merchant.cpsIntegration && merchant.cpsIntegration.lastAttemptAt
                ? merchant.cpsIntegration.lastAttemptAt
                : merchant.validatedBySupervisorAt || merchant.createdAt,
        ))
        .filter((row) => row.heures >= SEUIL_HEURES);

    const livraisonRows = livraison.map((merchant) => ligne(merchant, merchant.validatedAt || merchant.createdAt));

    return {
        seuilHeures: SEUIL_HEURES,
        sam: retenir(sam),
        cam: retenir(cam),
        pam: retenir(pam),
        cps: retenir(cpsRows),
        livraison: retenir(livraisonRows),
    };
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
    const [blocage, suivi] = await Promise.all([
        blocages(),
        objectifs.suivis(end),
    ]);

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
    };
}

module.exports = {
    SEUIL_HEURES,
    bounds,
    entonnoir,
    build,
};
