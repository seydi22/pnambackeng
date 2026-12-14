const ExcelJS = require('exceljs');
const Merchant = require('../models/Merchant');
const Tournee = require('../models/Tournee');
const AlerteFraude = require('../models/AlerteFraude');
const { REJETE_DEFINITIF } = require('../utils/merchantStatus');

const NAVY = 'FF0056A8';
const ORANGE = 'FFF16522';
const INK = 'FF1D2A3A';
const MUTED = 'FF5C6B7A';
const PAPER = 'FFF8FAFC';
const DAY = 'dd/mm/yyyy';
const CLOCK = 'dd/mm/yyyy hh:mm';
const INT = '#,##0';
const DEC = '#,##0.0';

const STATUT = {
    'en attente': 'En validation',
    'validé_par_superviseur': 'Validé terrain',
    validé: 'Validé',
    cree: 'Créé',
    rejeté: 'À corriger',
    [REJETE_DEFINITIF]: 'Rejet définitif',
    livré: 'Livré',
};

function solid(argb) {
    return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function personName(user) {
    if (!user || typeof user !== 'object') return '';
    const name = [user.prenom, user.nom].filter(Boolean).join(' ').trim();
    return name || user.matricule || '';
}

function equipeOf(merchant) {
    const agent = merchant && merchant.agentRecruteurId;
    if (!agent || typeof agent !== 'object') return { equipe: '', sam: '', pam: '' };
    const eam = agent.eamId;
    if (eam && typeof eam === 'object') {
        return {
            equipe: eam.nom || '',
            sam: personName(eam.samId),
            pam: eam.pamId && eam.pamId.nom ? eam.pamId.nom : '',
        };
    }
    return { equipe: personName(agent), sam: '', pam: '' };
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

function asDate(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function asDay(value) {
    const date = asDate(value);
    if (!date) return null;
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function formatDay(date) {
    const value = asDate(date);
    if (!value) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(value.getDate())}/${pad(value.getMonth() + 1)}/${value.getFullYear()}`;
}

function periodLabel(query) {
    const start = asDate(query.startDate);
    const end = asDate(query.endDate);
    if (start && end) return `${formatDay(start)} – ${formatDay(end)}`;
    if (start) return `à partir du ${formatDay(start)}`;
    if (end) return `jusqu’au ${formatDay(end)}`;
    return 'toutes les dates';
}

function hoursBetween(start, end) {
    if (!start || !end) return null;
    const ms = new Date(end).getTime() - new Date(start).getTime();
    if (!Number.isFinite(ms) || ms < 0) return null;
    return Math.round((ms / 3600000) * 10) / 10;
}

function average(values) {
    const nums = values.filter((value) => typeof value === 'number');
    if (!nums.length) return null;
    return Math.round((nums.reduce((sum, value) => sum + value, 0) / nums.length) * 10) / 10;
}

function stepAt(merchant, etape) {
    const rows = Array.isArray(merchant.validationHistorique) ? merchant.validationHistorique : [];
    const hit = rows.find((row) => row.etape === etape && row.action === 'valide');
    return hit ? hit.at : null;
}

function statutLabel(value) {
    return STATUT[value] || value || '';
}

function blank(value) {
    return value === undefined || value === null ? null : value;
}

function openWorkbook(title) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'PNAM';
    workbook.lastModifiedBy = 'PNAM';
    workbook.created = new Date();
    workbook.modified = new Date();
    workbook.title = title;
    workbook.subject = 'Enrôlement marchand';
    workbook.calcProperties.fullCalcOnLoad = true;
    return workbook;
}

function addCover(workbook, spec) {
    const sheet = workbook.addWorksheet('Synthèse', {
        properties: { tabColor: { argb: ORANGE } },
        views: [{ showGridLines: false }],
    });
    sheet.pageSetup = {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
    };
    sheet.headerFooter = {
        oddFooter: '&LUsage interne — PNAM&RPage &P / &N',
    };
    sheet.getColumn(1).width = 3;
    sheet.getColumn(2).width = 46;
    sheet.getColumn(3).width = 22;
    sheet.getColumn(4).width = 18;
    sheet.getColumn(5).width = 18;
    sheet.getColumn(6).width = 18;

    sheet.mergeCells('B2:F2');
    const brand = sheet.getCell('B2');
    brand.value = 'PNAM  ·  Enrôlement marchand';
    brand.font = { name: 'Calibri', size: 11, bold: true, color: { argb: ORANGE } };

    sheet.mergeCells('B3:F3');
    const title = sheet.getCell('B3');
    title.value = spec.title;
    title.font = { name: 'Calibri', size: 22, bold: true, color: { argb: 'FF002F6C' } };
    sheet.getRow(3).height = 32;

    sheet.mergeCells('B4:F4');
    const lead = sheet.getCell('B4');
    lead.value = spec.lead;
    lead.font = { name: 'Calibri', size: 12, color: { argb: MUTED } };

    sheet.mergeCells('B5:F5');
    const meta = sheet.getCell('B5');
    meta.value = `Période : ${periodLabel(spec.query)}     ·     Généré le ${formatDay(new Date())}`;
    meta.font = { name: 'Calibri', size: 11, color: { argb: INK } };

    ['Indicateur', 'Valeur'].forEach((label, index) => {
        const cell = sheet.getCell(7, 2 + index);
        cell.value = label;
        cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = solid(NAVY);
        cell.alignment = { vertical: 'middle', indent: 1 };
    });
    sheet.getRow(7).height = 22;

    spec.kpis.forEach((kpi, index) => {
        const row = sheet.getRow(8 + index);
        const label = row.getCell(2);
        const value = row.getCell(3);
        label.value = kpi.label;
        value.value = kpi.value === undefined ? null : kpi.value;
        label.font = { name: 'Calibri', size: 12, color: { argb: INK } };
        value.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF002F6C' } };
        label.alignment = { vertical: 'middle', indent: 1 };
        value.alignment = { vertical: 'middle', horizontal: 'right' };
        if (kpi.format) value.numFmt = kpi.format;
        if (index % 2 === 0) {
            label.fill = solid(PAPER);
            value.fill = solid(PAPER);
        }
        row.height = 22;
    });

    const noteRow = 10 + spec.kpis.length;
    sheet.mergeCells(noteRow, 2, noteRow + 1, 6);
    const note = sheet.getCell(noteRow, 2);
    note.value = 'Chaque autre feuille est un tableau Excel : filtrez l’en-tête, triez une colonne, et la ligne Total suit le filtre. Les dates sont de vraies dates, les heures et les volumes sont des nombres.';
    note.font = { name: 'Calibri', size: 11, italic: true, color: { argb: MUTED } };
    note.alignment = { wrapText: true, vertical: 'top' };
    sheet.getRow(noteRow).height = 22;
    return sheet;
}

function writeSheet(workbook, spec) {
    const columns = spec.columns;
    const width = columns.length;
    const sheet = workbook.addWorksheet(spec.name, {
        properties: { tabColor: { argb: NAVY } },
        views: [{ state: 'frozen', ySplit: 4, showGridLines: false, activeCell: 'A5' }],
    });
    sheet.pageSetup = {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: '1:4',
        horizontalCentered: true,
    };
    sheet.headerFooter = {
        oddHeader: `&L${spec.title}&RPNAM`,
        oddFooter: '&LUsage interne — PNAM&RPage &P / &N',
    };
    sheet.pageSetup.margins = { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 };

    sheet.mergeCells(1, 1, 1, width);
    const title = sheet.getCell(1, 1);
    title.value = spec.title;
    title.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
    title.fill = solid(NAVY);
    title.alignment = { vertical: 'middle', indent: 1 };
    sheet.getRow(1).height = 28;

    sheet.mergeCells(2, 1, 2, width);
    const subtitle = sheet.getCell(2, 1);
    subtitle.value = spec.subtitle;
    subtitle.font = { name: 'Calibri', size: 10, color: { argb: MUTED } };
    subtitle.fill = solid(PAPER);
    subtitle.alignment = { vertical: 'middle', indent: 1 };
    sheet.getRow(2).height = 18;

    sheet.mergeCells(3, 1, 3, width);
    sheet.getCell(3, 1).fill = solid(ORANGE);
    sheet.getRow(3).height = 4;

    columns.forEach((column, index) => {
        const excelColumn = sheet.getColumn(index + 1);
        excelColumn.width = column.width || 18;
        if (column.format) excelColumn.numFmt = column.format;
    });

    if (!spec.rows.length) {
        const header = sheet.getRow(4);
        columns.forEach((column, index) => {
            const cell = header.getCell(index + 1);
            cell.value = column.header;
            cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
            cell.fill = solid('FF004887');
            cell.alignment = { vertical: 'middle', wrapText: true };
        });
        header.height = 22;
        sheet.mergeCells(5, 1, 5, width);
        const empty = sheet.getCell(5, 1);
        empty.value = 'Aucune donnée sur cette période.';
        empty.font = { name: 'Calibri', size: 11, italic: true, color: { argb: MUTED } };
        return sheet;
    }

    sheet.addTable({
        name: spec.table,
        ref: 'A4',
        headerRow: true,
        totalsRow: true,
        style: { theme: 'TableStyleMedium2', showRowStripes: true },
        columns: columns.map((column, index) => {
            const entry = { name: column.header, filterButton: true };
            if (index === 0) entry.totalsRowLabel = 'Total';
            else if (column.total) entry.totalsRowFunction = column.total;
            return entry;
        }),
        rows: spec.rows.map((row) => row.map((value, index) => {
            const column = columns[index];
            const cell = blank(value);
            if (column.format === '@' && cell !== null) return String(cell);
            return cell;
        })),
    });

    spec.rows.forEach((row, rowIndex) => {
        columns.forEach((column, columnIndex) => {
            const cell = sheet.getCell(5 + rowIndex, columnIndex + 1);
            if (column.format) cell.numFmt = column.format;
            cell.alignment = {
                vertical: 'middle',
                horizontal: column.total || column.format === INT || column.format === DEC ? 'right' : 'left',
            };
        });
        sheet.getRow(5 + rowIndex).height = 18;
    });

    const totalRow = sheet.getRow(5 + spec.rows.length);
    columns.forEach((column, index) => {
        const cell = totalRow.getCell(index + 1);
        if (column.format && column.total) cell.numFmt = column.format;
        cell.alignment = { vertical: 'middle', horizontal: index === 0 ? 'left' : 'right' };
    });
    totalRow.height = 20;
    return sheet;
}

function sizeColumns(totalKey) {
    return [
        { header: totalKey, width: 28 },
        { header: 'Enrôlements', width: 16, format: INT, total: 'sum' },
        { header: 'Gros', width: 12, format: INT, total: 'sum' },
        { header: 'Moyen', width: 12, format: INT, total: 'sum' },
        { header: 'Petit', width: 12, format: INT, total: 'sum' },
    ];
}

function detailColumns() {
    return [
        { header: 'Jour', width: 14, format: DAY },
        { header: 'Marchand', width: 32, total: 'count' },
        { header: 'Short code', width: 14, format: '@' },
        { header: 'Téléphone', width: 16, format: '@' },
        { header: 'Taille', width: 12 },
        { header: 'Statut', width: 18 },
        { header: 'Wilaya', width: 22 },
        { header: 'Moughataa', width: 22 },
        { header: 'PAM', width: 22 },
        { header: 'SAM', width: 24 },
        { header: 'Équipe', width: 24 },
    ];
}

function detailRow(merchant) {
    const org = equipeOf(merchant);
    return [
        asDay(merchant.createdAt),
        merchant.nom || '',
        merchant.shortCode || '',
        merchant.telephone || '',
        merchant.taille || '',
        statutLabel(merchant.statut),
        merchant.region || '',
        merchant.ville || '',
        org.pam,
        org.sam,
        org.equipe,
    ];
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
    const sizes = { Gros: 0, Moyen: 0, Petit: 0 };
    merchants.forEach((merchant) => {
        const taille = merchant.taille || '';
        if (sizes[taille] !== undefined) sizes[taille] += 1;
        const day = asDay(merchant.createdAt);
        bump(byDay, day ? day.getTime() : 0, taille);
        bump(byWilaya, merchant.region || 'Non renseignée', taille);
        bump(byMoughataa, `${merchant.region || 'Non renseignée'}|${merchant.ville || 'Non renseignée'}`, taille);
    });
    const workbook = openWorkbook('Activité');
    const subtitle = `Période : ${periodLabel(query)}`;
    addCover(workbook, {
        title: 'Activité d’enrôlement',
        lead: 'Volume des dossiers ouverts sur la période, par jour, par wilaya et par moughataa.',
        query,
        kpis: [
            { label: 'Dossiers enrôlés', value: merchants.length, format: INT },
            { label: 'Gros', value: sizes.Gros, format: INT },
            { label: 'Moyen', value: sizes.Moyen, format: INT },
            { label: 'Petit', value: sizes.Petit, format: INT },
            { label: 'Wilayas concernées', value: byWilaya.size, format: INT },
        ],
    });
    const dayRows = [...byDay.entries()]
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .map(([key, row]) => [key ? new Date(Number(key)) : null, row.total, row.Gros, row.Moyen, row.Petit]);
    writeSheet(workbook, {
        name: 'Par jour',
        table: 'ActiviteJour',
        title: 'Enrôlements par jour',
        subtitle,
        columns: [
            { header: 'Jour', width: 16, format: DAY },
            { header: 'Enrôlements', width: 16, format: INT, total: 'sum' },
            { header: 'Gros', width: 12, format: INT, total: 'sum' },
            { header: 'Moyen', width: 12, format: INT, total: 'sum' },
            { header: 'Petit', width: 12, format: INT, total: 'sum' },
        ],
        rows: dayRows,
    });
    writeSheet(workbook, {
        name: 'Par wilaya',
        table: 'ActiviteWilaya',
        title: 'Enrôlements par wilaya',
        subtitle,
        columns: sizeColumns('Wilaya'),
        rows: [...byWilaya.entries()]
            .sort((a, b) => b[1].total - a[1].total)
            .map(([key, row]) => [key, row.total, row.Gros, row.Moyen, row.Petit]),
    });
    writeSheet(workbook, {
        name: 'Par moughataa',
        table: 'ActiviteMoughataa',
        title: 'Enrôlements par moughataa',
        subtitle,
        columns: [
            { header: 'Wilaya', width: 24 },
            { header: 'Moughataa', width: 24, total: 'count' },
            { header: 'Enrôlements', width: 16, format: INT, total: 'sum' },
            { header: 'Gros', width: 12, format: INT, total: 'sum' },
            { header: 'Moyen', width: 12, format: INT, total: 'sum' },
            { header: 'Petit', width: 12, format: INT, total: 'sum' },
        ],
        rows: [...byMoughataa.entries()]
            .sort((a, b) => b[1].total - a[1].total)
            .map(([key, row]) => {
                const [wilaya, moughataa] = key.split('|');
                return [wilaya, moughataa, row.total, row.Gros, row.Moyen, row.Petit];
            }),
    });
    writeSheet(workbook, {
        name: 'Détail',
        table: 'ActiviteDetail',
        title: 'Détail des dossiers',
        subtitle: `${subtitle}. Une ligne par marchand, pour un tableau croisé.`,
        columns: detailColumns(),
        rows: merchants.map(detailRow),
    });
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
            merchant.nom || '',
            merchant.shortCode || '',
            org.pam,
            org.sam,
            org.equipe,
            merchant.taille || '',
            merchant.region || '',
            merchant.ville || '',
            asDate(merchant.createdAt),
            asDate(sam),
            hoursBetween(merchant.createdAt, sam),
            asDate(cam),
            hoursBetween(sam || merchant.createdAt, cam),
            asDate(pam),
            hoursBetween(cam || sam || merchant.createdAt, pam),
            asDate(cree),
            hoursBetween(dernierTerrain || merchant.createdAt, cree),
            statutLabel(merchant.statut),
        ];
    });
    const hours = (index) => rows.map((row) => row[index]);
    const workbook = openWorkbook('Délais');
    addCover(workbook, {
        title: 'Délais de traitement',
        lead: 'Heures entre l’enrôlement et chaque validation. Une case vide signifie que l’étape n’a pas eu lieu.',
        query,
        kpis: [
            { label: 'Dossiers', value: rows.length, format: INT },
            { label: 'Heures moyennes avant SAM', value: average(hours(10)), format: DEC },
            { label: 'Heures moyennes avant CAM', value: average(hours(12)), format: DEC },
            { label: 'Heures moyennes avant PAM', value: average(hours(14)), format: DEC },
            { label: 'Heures moyennes avant création', value: average(hours(16)), format: DEC },
        ],
    });
    writeSheet(workbook, {
        name: 'Délais',
        table: 'DelaisDossiers',
        title: 'Délais par dossier',
        subtitle: `Période : ${periodLabel(query)}. Les heures sont des nombres, les dates se trient du plus ancien au plus récent.`,
        columns: [
            { header: 'Marchand', width: 28 },
            { header: 'Short code', width: 14, format: '@', total: 'count' },
            { header: 'PAM', width: 20 },
            { header: 'SAM', width: 22 },
            { header: 'Équipe', width: 22 },
            { header: 'Taille', width: 12 },
            { header: 'Wilaya', width: 18 },
            { header: 'Moughataa', width: 18 },
            { header: 'Enrôlé le', width: 18, format: CLOCK },
            { header: 'Validé SAM', width: 18, format: CLOCK },
            { header: 'Heures avant SAM', width: 18, format: DEC, total: 'average' },
            { header: 'Validé CAM', width: 18, format: CLOCK },
            { header: 'Heures avant CAM', width: 18, format: DEC, total: 'average' },
            { header: 'Validé PAM', width: 18, format: CLOCK },
            { header: 'Heures avant PAM', width: 18, format: DEC, total: 'average' },
            { header: 'Créé le', width: 18, format: CLOCK },
            { header: 'Heures avant création', width: 22, format: DEC, total: 'average' },
            { header: 'Statut', width: 18 },
        ],
        rows,
    });
    return workbook;
}

async function qualite(query) {
    const merchants = await loadMerchants(query);
    const motifs = new Map();
    const teams = new Map();
    let rejetes = 0;
    let definitifs = 0;
    merchants.forEach((merchant) => {
        const org = equipeOf(merchant);
        const key = org.equipe || 'Sans équipe';
        if (!teams.has(key)) teams.set(key, { total: 0, rejetes: 0, definitifs: 0, pam: org.pam, sam: org.sam });
        const team = teams.get(key);
        team.total += 1;
        if (merchant.statut === 'rejeté') {
            team.rejetes += 1;
            rejetes += 1;
        }
        if (merchant.statut === REJETE_DEFINITIF) {
            team.definitifs += 1;
            definitifs += 1;
        }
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
        .populate('merchantId', 'nom region ville shortCode')
        .populate('autreMerchantId', 'nom region ville shortCode')
        .lean();
    const rate = merchants.length
        ? Math.round(((rejetes + definitifs) / merchants.length) * 1000) / 10
        : 0;
    const workbook = openWorkbook('Qualité');
    const subtitle = `Période : ${periodLabel(query)}`;
    addCover(workbook, {
        title: 'Qualité des dossiers',
        lead: 'Rejets à corriger, rejets définitifs et alertes anti-fraude encore ouvertes.',
        query,
        kpis: [
            { label: 'Dossiers de la période', value: merchants.length, format: INT },
            { label: 'À corriger', value: rejetes, format: INT },
            { label: 'Rejets définitifs', value: definitifs, format: INT },
            { label: 'Taux de rejet', value: rate, format: '0.0' },
            { label: 'Alertes anti-fraude ouvertes', value: alertes.length, format: INT },
        ],
    });
    writeSheet(workbook, {
        name: 'Motifs',
        table: 'QualiteMotifs',
        title: 'Motifs de rejet',
        subtitle,
        columns: [
            { header: 'Motif', width: 48 },
            { header: 'Dossiers', width: 14, format: INT, total: 'sum' },
        ],
        rows: [...motifs.entries()].sort((a, b) => b[1] - a[1]),
    });
    writeSheet(workbook, {
        name: 'Par équipe',
        table: 'QualiteEquipes',
        title: 'Qualité par équipe',
        subtitle: `${subtitle}. Le taux porte sur les dossiers à corriger et les rejets définitifs.`,
        columns: [
            { header: 'Équipe', width: 28 },
            { header: 'PAM', width: 22 },
            { header: 'SAM', width: 24, total: 'count' },
            { header: 'Dossiers', width: 14, format: INT, total: 'sum' },
            { header: 'À corriger', width: 14, format: INT, total: 'sum' },
            { header: 'Rejets définitifs', width: 18, format: INT, total: 'sum' },
            { header: 'Taux de rejet', width: 16, format: '0.0' },
        ],
        rows: [...teams.entries()]
            .sort((a, b) => (b[1].rejetes + b[1].definitifs) - (a[1].rejetes + a[1].definitifs))
            .map(([name, row]) => [
                name,
                row.pam,
                row.sam,
                row.total,
                row.rejetes,
                row.definitifs,
                row.total ? Math.round(((row.rejetes + row.definitifs) / row.total) * 1000) / 10 : 0,
            ]),
    });
    const lieu = (merchant) => [merchant && merchant.ville, merchant && merchant.region].filter(Boolean).join(', ');
    writeSheet(workbook, {
        name: 'Anti-fraude',
        table: 'QualiteFraude',
        title: 'Alertes anti-fraude ouvertes',
        subtitle: `${subtitle}. Score de ressemblance, du plus proche au plus éloigné. 500 alertes au maximum.`,
        columns: [
            { header: 'Type', width: 14 },
            { header: 'Score', width: 12, format: INT, total: 'average' },
            { header: 'Marchand', width: 28, total: 'count' },
            { header: 'Short code', width: 14, format: '@' },
            { header: 'Lieu', width: 28 },
            { header: 'Autre marchand', width: 28 },
            { header: 'Short code autre', width: 16, format: '@' },
            { header: 'Lieu autre', width: 28 },
            { header: 'Détectée le', width: 18, format: CLOCK },
        ],
        rows: alertes.map((alerte) => [
            alerte.kind === 'piece' ? 'Pièce' : 'Enseigne',
            alerte.score,
            alerte.merchantId && alerte.merchantId.nom ? alerte.merchantId.nom : '',
            alerte.merchantId && alerte.merchantId.shortCode ? alerte.merchantId.shortCode : '',
            lieu(alerte.merchantId),
            alerte.autreMerchantId && alerte.autreMerchantId.nom ? alerte.autreMerchantId.nom : '',
            alerte.autreMerchantId && alerte.autreMerchantId.shortCode ? alerte.autreMerchantId.shortCode : '',
            lieu(alerte.autreMerchantId),
            asDate(alerte.createdAt),
        ]),
    });
    return workbook;
}

async function livraison(query) {
    const merchants = await loadMerchants(query, { statut: { $in: ['cree', 'validé'] } });
    const now = Date.now();
    const rows = merchants.map((merchant) => {
        const org = equipeOf(merchant);
        const since = merchant.validatedAt || merchant.createdAt;
        const jours = since ? Math.floor((now - new Date(since).getTime()) / 86400000) : null;
        return [
            merchant.nom || '',
            merchant.shortCode || '',
            merchant.telephone || '',
            merchant.region || '',
            merchant.ville || '',
            org.pam,
            org.sam,
            org.equipe,
            asDate(since),
            jours,
            statutLabel(merchant.statut),
        ];
    });
    const waiting = (min) => rows.filter((row) => typeof row[9] === 'number' && row[9] >= min).length;
    const workbook = openWorkbook('À livrer');
    addCover(workbook, {
        title: 'Marchands à livrer',
        lead: 'Dossiers créés dont le QR n’a pas encore été remis. Triés du plus ancien au plus récent dans la feuille.',
        query,
        kpis: [
            { label: 'QR en attente de remise', value: rows.length, format: INT },
            { label: 'En attente depuis 7 jours ou plus', value: waiting(7), format: INT },
            { label: 'En attente depuis 14 jours ou plus', value: waiting(14), format: INT },
            { label: 'Jours d’attente moyens', value: average(rows.map((row) => row[9])), format: DEC },
        ],
    });
    writeSheet(workbook, {
        name: 'À livrer',
        table: 'LivraisonFile',
        title: 'File de livraison',
        subtitle: `Période d’enrôlement : ${periodLabel(query)}. Les jours d’attente sont calculés à la date de l’export.`,
        columns: [
            { header: 'Marchand', width: 28 },
            { header: 'Short code', width: 14, format: '@', total: 'count' },
            { header: 'Téléphone', width: 16, format: '@' },
            { header: 'Wilaya', width: 20 },
            { header: 'Moughataa', width: 20 },
            { header: 'PAM', width: 20 },
            { header: 'SAM', width: 22 },
            { header: 'Équipe', width: 22 },
            { header: 'Créé le', width: 18, format: CLOCK },
            { header: 'Jours d’attente', width: 16, format: INT, total: 'average' },
            { header: 'Statut', width: 14 },
        ],
        rows: rows.sort((a, b) => (b[9] || 0) - (a[9] || 0)),
    });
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
            asDay(debut),
            tournee.eamId && tournee.eamId.nom ? tournee.eamId.nom : '',
            personName(tournee.agentId),
            asDate(debut),
            fin,
            Math.round((minutes / 60) * 10) / 10,
            enrolements,
            fin ? 'Clôturée' : 'En cours',
        ]);
    }
    const workbook = openWorkbook('Terrain');
    addCover(workbook, {
        title: 'Présence terrain',
        lead: 'Heures de tournée et enrôlements réalisés le même jour par le compte.',
        query,
        kpis: [
            { label: 'Tournées', value: rows.length, format: INT },
            { label: 'Heures cumulées', value: Math.round(rows.reduce((sum, row) => sum + row[5], 0) * 10) / 10, format: DEC },
            { label: 'Enrôlements sur ces journées', value: rows.reduce((sum, row) => sum + row[6], 0), format: INT },
            { label: 'Tournées encore ouvertes', value: rows.filter((row) => row[7] === 'En cours').length, format: INT },
        ],
    });
    writeSheet(workbook, {
        name: 'Tournées',
        table: 'TerrainTournees',
        title: 'Tournées',
        subtitle: `Période : ${periodLabel(query)}. Une tournée sans heure de fin est comptée jusqu’à l’heure de l’export.`,
        columns: [
            { header: 'Jour', width: 14, format: DAY },
            { header: 'Équipe', width: 24, total: 'count' },
            { header: 'Compte', width: 24 },
            { header: 'Début', width: 18, format: CLOCK },
            { header: 'Fin', width: 18, format: CLOCK },
            { header: 'Heures', width: 12, format: DEC, total: 'sum' },
            { header: 'Enrôlements du jour', width: 22, format: INT, total: 'sum' },
            { header: 'État', width: 14 },
        ],
        rows,
    });
    return workbook;
}

async function cps(query) {
    const merchants = await loadMerchants(query, { 'cpsIntegration.status': 'failed' });
    const rows = merchants.map((merchant) => {
        const org = equipeOf(merchant);
        return [
            merchant.nom || '',
            merchant.shortCode || '',
            merchant.telephone || '',
            org.pam,
            org.equipe,
            statutLabel(merchant.statut),
            merchant.cpsIntegration && merchant.cpsIntegration.error ? String(merchant.cpsIntegration.error) : '',
            asDate(merchant.cpsIntegration && merchant.cpsIntegration.lastAttemptAt),
        ];
    });
    const workbook = openWorkbook('Échecs CPS');
    addCover(workbook, {
        title: 'Échecs de création Moov Money',
        lead: 'Dossiers dont le dernier appel CPS est en échec. Le texte d’erreur est celui renvoyé par Moov Money.',
        query,
        kpis: [
            { label: 'Créations en échec', value: rows.length, format: INT },
        ],
    });
    writeSheet(workbook, {
        name: 'Échecs',
        table: 'CpsEchecs',
        title: 'Échecs CPS',
        subtitle: `Période d’enrôlement : ${periodLabel(query)}`,
        columns: [
            { header: 'Marchand', width: 28 },
            { header: 'Short code', width: 14, format: '@', total: 'count' },
            { header: 'Téléphone', width: 16, format: '@' },
            { header: 'PAM', width: 20 },
            { header: 'Équipe', width: 22 },
            { header: 'Statut', width: 18 },
            { header: 'Erreur', width: 42 },
            { header: 'Dernière tentative', width: 20, format: CLOCK },
        ],
        rows,
    });
    return workbook;
}

module.exports = {
    activite,
    delais,
    qualite,
    livraison,
    terrain,
    cps,
    openWorkbook,
    addCover,
    writeSheet,
    periodLabel,
    INT,
    DEC,
};
