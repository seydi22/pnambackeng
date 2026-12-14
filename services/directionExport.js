const direction = require('./directionService');
const excel = require('./pilotageExport');

const RYTHME = {
    avance: 'En avance',
    rythme: 'Dans le rythme',
    retard: 'En retard',
    atteint: 'Atteint',
    depasse: 'Dépassé',
};

function objectifDe(mesure) {
    return mesure && Number.isInteger(mesure.objectif) ? mesure.objectif : null;
}

function rythmeDe(mesure) {
    if (!mesure || !mesure.statut) return '';
    return RYTHME[mesure.statut] || '';
}

function lignePam(pam) {
    const qualite = pam.qualite || {};
    const taux = qualite.taux === null || qualite.taux === undefined ? null : qualite.taux;
    const delai = pam.delai === null || pam.delai === undefined ? null : pam.delai;
    return [
        pam.nom || 'PAM',
        pam.mois ? pam.mois.realise || 0 : 0,
        objectifDe(pam.mois),
        rythmeDe(pam.mois),
        pam.precedent || 0,
        Number.isFinite(pam.ecart) ? pam.ecart : 0,
        pam.semestre ? pam.semestre.realise || 0 : 0,
        objectifDe(pam.semestre),
        rythmeDe(pam.semestre),
        pam.annee ? pam.annee.realise || 0 : 0,
        objectifDe(pam.annee),
        rythmeDe(pam.annee),
        qualite.enroles || 0,
        qualite.renvoyes || 0,
        taux,
        qualite.alertes || 0,
        pam.retards || 0,
        delai,
    ];
}

const COLONNES_PAM = [
    { header: 'PAM', width: 24, total: 'count' },
    { header: 'Réalisé', width: 12, format: excel.INT, total: 'sum' },
    { header: 'Objectif', width: 12, format: excel.INT },
    { header: 'Rythme', width: 16 },
    { header: 'Mois d’avant', width: 14, format: excel.INT, total: 'sum' },
    { header: 'Écart', width: 12, format: excel.INT, total: 'sum' },
    { header: 'Réalisé 6 mois', width: 15, format: excel.INT, total: 'sum' },
    { header: 'Objectif 6 mois', width: 16, format: excel.INT },
    { header: 'Rythme 6 mois', width: 16 },
    { header: 'Réalisé année', width: 15, format: excel.INT, total: 'sum' },
    { header: 'Objectif année', width: 16, format: excel.INT },
    { header: 'Rythme année', width: 16 },
    { header: 'Enrôlés', width: 12, format: excel.INT, total: 'sum' },
    { header: 'Renvoyés', width: 12, format: excel.INT, total: 'sum' },
    { header: 'Taux de renvoi', width: 15, format: '0" %"' },
    { header: 'Anti-fraude', width: 14, format: excel.INT, total: 'sum' },
    { header: 'En retard', width: 12, format: excel.INT, total: 'sum' },
    { header: 'Délai (jours)', width: 14, format: excel.DEC },
];

async function classeur(query) {
    const [data, bloques] = await Promise.all([
        direction.build(query),
        direction.dossiersBloques(),
    ]);
    const suivi = data.objectifs || {};
    const production = data.production || {};
    const blocages = data.blocages || {};
    const couverture = data.couverture || {};
    const periodes = suivi.periodes || {};
    const indicateur = suivi.indicateurLabel || 'Créés';
    const totalBlocages = ['sam', 'cam', 'pam', 'cps', 'livraison']
        .reduce((sum, key) => sum + ((blocages[key] && blocages[key].total) || 0), 0);

    const workbook = excel.openWorkbook('Tableau de direction');
    excel.addCover(workbook, {
        title: 'Tableau de direction',
        lead: `Objectifs en marchands ${String(indicateur).toLowerCase()}. Le mois d’avant et l’écart portent sur le même indicateur. Les renvois, le délai par étape et la couverture portent sur ${periodes.mois || 'le mois'}. Les blocages sont la situation actuelle, au-delà de 24 heures.`,
        query,
        kpis: [
            { label: 'Enrôlés', value: production.enroles || 0, format: excel.INT },
            { label: 'Validés terrain', value: production.validesTerrain || 0, format: excel.INT },
            { label: 'Créés', value: production.crees || 0, format: excel.INT },
            { label: 'Livrés', value: production.livres || 0, format: excel.INT },
            { label: 'Renvoyés en correction', value: production.rejetes || 0, format: excel.INT },
            { label: 'Blocages de plus de 24 h', value: totalBlocages, format: excel.INT },
            { label: 'Moughataas sans enrôlement', value: couverture.vides || 0, format: excel.INT },
            ...['sam', 'cam', 'pam', 'creation', 'qr'].map((id) => {
                const noms = { sam: 'Délai SAM (jours)', cam: 'Délai CAM (jours)', pam: 'Délai PAM (jours)', creation: 'Délai création (jours)', qr: 'Délai QR (jours)' };
                const row = data.etapes && data.etapes[id];
                return {
                    label: noms[id],
                    value: row && Number.isFinite(row.jours) ? row.jours : null,
                    format: excel.DEC,
                };
            }),
        ],
    });
    excel.writeSheet(workbook, {
        name: 'PAM',
        table: 'DirectionPam',
        title: 'PAM',
        subtitle: `Indicateur : ${indicateur}     ·     Mois : ${periodes.mois || '—'}     ·     Mois d’avant : ${periodes.precedent || '—'}     ·     Période du tableau : ${excel.periodLabel(query)}`,
        columns: COLONNES_PAM,
        rows: (suivi.pams || []).map(lignePam),
    });
    excel.writeSheet(workbook, {
        name: 'Blocages',
        table: 'DirectionBlocages',
        title: 'Blocages de plus de 24 heures',
        subtitle: 'Situation actuelle, indépendante de la période. Heures depuis le début de l’attente.',
        columns: [
            { header: 'Étape', width: 22 },
            { header: 'Marchand', width: 32, total: 'count' },
            { header: 'Lieu', width: 28 },
            { header: 'PAM', width: 24 },
            { header: 'Heures', width: 12, format: excel.INT, total: 'average' },
        ],
        rows: bloques.map((row) => [row.etape, row.nom, row.lieu, row.pam, row.heures]),
    });
    return workbook;
}

module.exports = {
    lignePam,
    classeur,
};
