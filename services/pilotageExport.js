const ExcelJS = require('exceljs');
const Merchant = require('../models/Merchant');
const Tournee = require('../models/Tournee');
const AlerteFraude = require('../models/AlerteFraude');
const { REJETE_DEFINITIF } = require('../utils/merchantStatus');

const HEADER = { bold: true, color: { argb: 'FFFFFFFF' } };
const FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0056A8' } };

function personName(user) {
    if (!user || typeof user !== 'object') return '—';
    const name = [user.prenom, user.nom].filter(Boolean).join(' ').trim();
    return name || user.matricule || '—';
}

function equipeOf(merchant) {
    const agent = merchant && merchant.agentRecruteurId;
    if (!agent || typeof agent !== 'object') return { equipe: '—', sam: '—', pam: '—' };
    const eam = agent.eamId;
    if (eam && typeof eam === 'object') {
        return {
            equipe: eam.nom || '—',
            sam: personName(eam.samId),
            pam: eam.pamId && eam.pamId.nom ? eam.pamId.nom : '—',
        };
    }
    return { equipe: personName(agent), sam: '—', pam: '—' };
}

function dateFilter(query, field) {
    if (!query.startDate && !query.endDate) return {};
    const range = {};
    if (query.startDate) range.$gte = new Date(query.startDate);
    if (query.endDate) range.$lte = new Date(query.endDate);
    return { [field]: range };
}

function recruiterPopulate() {
    return {
        path: 'agentRecruteurId',
        select: 'matricule nom prenom eamId',
        populate: {
            path: 'eamId',
            select: 'nom samId pamId',
            populate: [
                { path: 'samId', select: 'matricule nom prenom' },
                { path: 'pamId', select: 'nom' },
            ],
        },
    };
}

function loadMerchants(query, extra) {
    return Merchant.find({ ...dateFilter(query, 'createdAt'), ...extra })
        .populate(recruiterPopulate())
        .sort({ createdAt: -1 })
        .lean();
}

function stamp(date) {
    if (!date) return '';
    const value = new Date(date);
    if (Number.isNaN(value.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}`;
}

function dayKey(date) {
    const value = new Date(date);
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

function hoursBetween(start, end) {
    if (!start || !end) return '';
    const ms = new Date(end).getTime() - new Date(start).getTime();
    if (!Number.isFinite(ms) || ms < 0) return '';
    return Math.round((ms / 3600000) * 10) / 10;
}

function stepAt(merchant, etape) {
    const rows = Array.isArray(merchant.validationHistorique) ? merchant.validationHistorique : [];
    const hit = rows.find((row) => row.etape === etape && row.action === 'valide');
    return hit ? hit.at : null;
}

function addSheet(workbook, title, headers, rows) {
    const sheet = workbook.addWorksheet(title);
    const header = sheet.addRow(headers);
    header.eachCell((cell) => {
        cell.font = HEADER;
        cell.fill = FILL;
    });
    rows.forEach((row) => sheet.addRow(row));
    if (!rows.length) sheet.addRow(['Aucune donnée sur la période.']);
    sheet.columns.forEach((column) => {
        let width = 12;
        column.eachCell({ includeEmpty: true }, (cell) => {
            const length = cell.value ? String(cell.value).length : 10;
            if (length + 2 > width) width = Math.min(length + 2, 48);
        });
        column.width = width;
    });
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.autoFilter = { from: 'A1', to: { row: 1, column: headers.length } };
    return sheet;
}

function bump(map, key, taille) {
    if (!map.has(key)) map.set(key, { total: 0, Gros: 0, Moyen: 0, Petit: 0 });
    const row = map.get(key);
    row.total += 1;
    if (row[taille] !== undefined) row[taille] += 1;
    return row;
}

async function activite(query) {
    const merchants = await loadMerchants(query);
    const byDay = new Map();
    const byWilaya = new Map();
    const byMoughataa = new Map();
    merchants.forEach((merchant) => {
        const taille = merchant.taille || '';
        bump(byDay, dayKey(merchant.createdAt), taille);
        bump(byWilaya, merchant.region || '—', taille);
        bump(byMoughataa, `${merchant.region || '—'}|${merchant.ville || '—'}`, taille);
    });
    const sizeRow = (key, row) => [key, row.total, row.Gros, row.Moyen, row.Petit];
    const workbook = new ExcelJS.Workbook();
    addSheet(workbook, 'Par jour', ['Jour', 'Enrôlements', 'Gros', 'Moyen', 'Petit'],
        [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([key, row]) => sizeRow(key, row)));
    addSheet(workbook, 'Par wilaya', ['Wilaya', 'Enrôlements', 'Gros', 'Moyen', 'Petit'],
        [...byWilaya.entries()].sort((a, b) => b[1].total - a[1].total).map(([key, row]) => sizeRow(key, row)));
    addSheet(workbook, 'Par moughataa', ['Wilaya', 'Moughataa', 'Enrôlements', 'Gros', 'Moyen', 'Petit'],
        [...byMoughataa.entries()].sort((a, b) => b[1].total - a[1].total).map(([key, row]) => {
            const [wilaya, moughataa] = key.split('|');
            return [wilaya, moughataa, row.total, row.Gros, row.Moyen, row.Petit];
        }));
    return workbook;
}

async function delais(query) {
    const merchants = await loadMerchants(query);
    const rows = merchants.map((merchant) => {
        const org = equipeOf(merchant);
        const sam = stepAt(merchant, 'sam');
        const cam = stepAt(merchant, 'cam');
        const pam = stepAt(merchant, 'pam');
        const cree = merchant.validatedAt || null;
        const dernierTerrain = pam || cam || sam;
        return [
            merchant.nom,
            org.equipe,
            org.sam,
            merchant.taille || '',
            merchant.region || '',
            merchant.ville || '',
            stamp(merchant.createdAt),
            stamp(sam),
            hoursBetween(merchant.createdAt, sam),
            stamp(cam),
            hoursBetween(sam || merchant.createdAt, cam),
            stamp(pam),
            hoursBetween(cam || sam || merchant.createdAt, pam),
            stamp(cree),
            hoursBetween(dernierTerrain || merchant.createdAt, cree),
            merchant.statut || '',
        ];
    });
    const workbook = new ExcelJS.Workbook();
    addSheet(workbook, 'Délais', [
        'Marchand', 'Équipe', 'SAM', 'Taille', 'Wilaya', 'Moughataa',
        'Enrôlé le', 'Validé SAM', 'Heures avant SAM',
        'Validé CAM', 'Heures avant CAM',
        'Validé PAM', 'Heures avant PAM',
        'Créé le', 'Heures avant création', 'Statut',
    ], rows);
    return workbook;
}

async function qualite(query) {
    const merchants = await loadMerchants(query);
    const motifs = new Map();
    const teams = new Map();
    merchants.forEach((merchant) => {
        const org = equipeOf(merchant);
        if (!teams.has(org.equipe)) teams.set(org.equipe, { total: 0, rejetes: 0, definitifs: 0 });
        const team = teams.get(org.equipe);
        team.total += 1;
        if (merchant.statut === 'rejeté') team.rejetes += 1;
        if (merchant.statut === REJETE_DEFINITIF) team.definitifs += 1;
        if (merchant.statut === 'rejeté' || merchant.statut === REJETE_DEFINITIF) {
            const reason = String(merchant.rejectionReason || 'Sans motif').trim() || 'Sans motif';
            motifs.set(reason, (motifs.get(reason) || 0) + 1);
        }
    });
    const alertFilter = { statut: 'ouverte' };
    if (query.startDate || query.endDate) Object.assign(alertFilter, dateFilter(query, 'createdAt'));
    const alertes = await AlerteFraude.find(alertFilter)
        .sort({ score: -1 })
        .limit(500)
        .populate('merchantId', 'nom region ville')
        .populate('autreMerchantId', 'nom region ville')
        .lean();
    const workbook = new ExcelJS.Workbook();
    addSheet(workbook, 'Motifs de rejet', ['Motif', 'Dossiers'],
        [...motifs.entries()].sort((a, b) => b[1] - a[1]));
    addSheet(workbook, 'Par équipe', ['Équipe', 'Dossiers', 'À corriger', 'Rejets définitifs', 'Taux de rejet %'],
        [...teams.entries()].sort((a, b) => b[1].rejetes - a[1].rejetes).map(([name, row]) => [
            name,
            row.total,
            row.rejetes,
            row.definitifs,
            row.total ? Math.round(((row.rejetes + row.definitifs) / row.total) * 1000) / 10 : 0,
        ]));
    addSheet(workbook, 'Anti-fraude ouverte', ['Type', 'Score %', 'Marchand', 'Lieu', 'Autre marchand', 'Lieu autre', 'Détectée le'],
        alertes.map((alerte) => {
            const lieu = (merchant) => [merchant && merchant.ville, merchant && merchant.region].filter(Boolean).join(', ');
            return [
                alerte.kind === 'piece' ? 'Pièce' : 'Enseigne',
                alerte.score,
                alerte.merchantId && alerte.merchantId.nom ? alerte.merchantId.nom : '—',
                lieu(alerte.merchantId),
                alerte.autreMerchantId && alerte.autreMerchantId.nom ? alerte.autreMerchantId.nom : '—',
                lieu(alerte.autreMerchantId),
                stamp(alerte.createdAt),
            ];
        }));
    return workbook;
}

async function livraison(query) {
    const merchants = await loadMerchants(query, { statut: { $in: ['cree', 'validé'] } });
    const now = Date.now();
    const rows = merchants.map((merchant) => {
        const org = equipeOf(merchant);
        const since = merchant.validatedAt || merchant.createdAt;
        const jours = since ? Math.floor((now - new Date(since).getTime()) / 86400000) : '';
        return [
            merchant.nom,
            merchant.shortCode || '',
            merchant.contact || '',
            org.equipe,
            org.sam,
            merchant.region || '',
            merchant.ville || '',
            stamp(since),
            jours,
        ];
    });
    const workbook = new ExcelJS.Workbook();
    addSheet(workbook, 'À livrer', [
        'Marchand', 'Short code', 'Téléphone', 'Équipe', 'SAM', 'Wilaya', 'Moughataa', 'Créé le', 'Jours d’attente',
    ], rows);
    return workbook;
}

async function terrain(query) {
    const tournees = await Tournee.find(dateFilter(query, 'debut'))
        .populate('agentId', 'matricule nom prenom')
        .populate('eamId', 'nom')
        .sort({ debut: -1 })
        .lean();
    const rows = [];
    for (const tournee of tournees) {
        const debut = new Date(tournee.debut);
        const finJour = new Date(debut);
        finJour.setHours(23, 59, 59, 999);
        const debutJour = new Date(debut);
        debutJour.setHours(0, 0, 0, 0);
        const enrolements = tournee.agentId
            ? await Merchant.countDocuments({
                agentRecruteurId: tournee.agentId._id || tournee.agentId,
                createdAt: { $gte: debutJour, $lte: finJour },
            })
            : 0;
        const fin = tournee.fin ? new Date(tournee.fin) : null;
        const minutes = Math.max(0, Math.round(((fin || new Date()).getTime() - debut.getTime()) / 60000));
        rows.push([
            dayKey(debut),
            tournee.eamId && tournee.eamId.nom ? tournee.eamId.nom : '—',
            personName(tournee.agentId),
            stamp(debut),
            fin ? stamp(fin) : 'En cours',
            Math.round((minutes / 60) * 10) / 10,
            enrolements,
        ]);
    }
    const workbook = new ExcelJS.Workbook();
    addSheet(workbook, 'Tournées', [
        'Jour', 'Équipe', 'Compte', 'Début', 'Fin', 'Heures', 'Enrôlements du jour',
    ], rows);
    return workbook;
}

async function cps(query) {
    const merchants = await loadMerchants(query, { 'cpsIntegration.status': 'failed' });
    const rows = merchants.map((merchant) => {
        const org = equipeOf(merchant);
        return [
            merchant.nom,
            merchant.shortCode || '',
            org.equipe,
            merchant.statut || '',
            merchant.cpsIntegration && merchant.cpsIntegration.error ? merchant.cpsIntegration.error : '',
            stamp(merchant.cpsIntegration && merchant.cpsIntegration.lastAttemptAt),
        ];
    });
    const workbook = new ExcelJS.Workbook();
    addSheet(workbook, 'Échecs CPS', [
        'Marchand', 'Short code', 'Équipe', 'Statut', 'Erreur', 'Dernière tentative',
    ], rows);
    return workbook;
}

module.exports = {
    activite,
    delais,
    qualite,
    livraison,
    terrain,
    cps,
};
