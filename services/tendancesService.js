const Merchant = require('../models/Merchant');

const CREES = ['cree', 'livré', 'validé'];
const JOUR_MS = 24 * 60 * 60 * 1000;
const INDICATEURS = ['enroles', 'validesTerrain', 'crees', 'livres', 'rejets'];

const PERIODES = {
    '30j': { granularite: 'jour', pas: 30 },
    '12m': { granularite: 'mois', pas: 12 },
};

function fenetres(periode, maintenant) {
    const { granularite, pas } = PERIODES[periode];
    if (granularite === 'jour') {
        const fin = new Date(Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), maintenant.getUTCDate() + 1));
        const debut = new Date(fin.getTime() - pas * JOUR_MS);
        const debutPrecedent = new Date(debut.getTime() - pas * JOUR_MS);
        const cles = [];
        for (let i = 0; i < pas; i += 1) {
            cles.push(new Date(debut.getTime() + i * JOUR_MS).toISOString().slice(0, 10));
        }
        return { granularite, format: '%Y-%m-%d', debutPrecedent, debut, fin, cles };
    }
    const annee = maintenant.getUTCFullYear();
    const mois = maintenant.getUTCMonth();
    const fin = new Date(Date.UTC(annee, mois + 1, 1));
    const debut = new Date(Date.UTC(annee, mois + 1 - pas, 1));
    const debutPrecedent = new Date(Date.UTC(annee, mois + 1 - 2 * pas, 1));
    const cles = [];
    for (let i = 0; i < pas; i += 1) {
        cles.push(new Date(Date.UTC(annee, mois + 1 - pas + i, 1)).toISOString().slice(0, 7));
    }
    return { granularite, format: '%Y-%m', debutPrecedent, debut, fin, cles };
}

function groupe(champ, format) {
    return { $group: { _id: { $dateToString: { format, date: `$${champ}`, timezone: 'UTC' } }, n: { $sum: 1 } } };
}

function pipelineDate(champ, filtre, debut, fin, format) {
    return [
        { $match: { ...filtre, [champ]: { $gte: debut, $lt: fin } } },
        groupe(champ, format),
    ];
}

function pipelineRejets(debut, fin, format) {
    return [
        { $match: { 'validationHistorique.at': { $gte: debut, $lt: fin } } },
        { $unwind: '$validationHistorique' },
        { $match: { 'validationHistorique.action': 'rejete', 'validationHistorique.at': { $gte: debut, $lt: fin } } },
        { $project: { at: '$validationHistorique.at' } },
        groupe('at', format),
    ];
}

async function calculer(periode = '30j', maintenant = new Date()) {
    const cle = PERIODES[periode] ? periode : '30j';
    const f = fenetres(cle, maintenant);
    const { debutPrecedent: debut, fin, format } = f;

    const [enroles, validesTerrain, crees, livres, rejets] = await Promise.all([
        Merchant.aggregate(pipelineDate('createdAt', {}, debut, fin, format)),
        Merchant.aggregate(pipelineDate('validatedBySupervisorAt', {}, debut, fin, format)),
        Merchant.aggregate(pipelineDate('validatedAt', { statut: { $in: CREES } }, debut, fin, format)),
        Merchant.aggregate(pipelineDate('deliveredAt', {}, debut, fin, format)),
        Merchant.aggregate(pipelineRejets(debut, fin, format)),
    ]);

    const series = { enroles, validesTerrain, crees, livres, rejets };
    const parCle = {};
    INDICATEURS.forEach((indicateur) => {
        parCle[indicateur] = new Map(series[indicateur].map((row) => [row._id, row.n]));
    });

    const debutCourant = f.cles[0];
    const totaux = {};
    const precedent = {};
    INDICATEURS.forEach((indicateur) => {
        totaux[indicateur] = 0;
        precedent[indicateur] = 0;
        parCle[indicateur].forEach((n, k) => {
            if (k >= debutCourant) totaux[indicateur] += n;
            else precedent[indicateur] += n;
        });
    });

    return {
        periode: cle,
        granularite: f.granularite,
        debut: f.debut,
        fin: f.fin,
        points: f.cles.map((k) => {
            const point = { cle: k };
            INDICATEURS.forEach((indicateur) => {
                point[indicateur] = parCle[indicateur].get(k) || 0;
            });
            return point;
        }),
        totaux,
        precedent,
    };
}

module.exports = { calculer, PERIODES };
