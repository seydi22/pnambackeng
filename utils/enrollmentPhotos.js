const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const MIN_BYTES = 10 * 1024;
const MIN_SIDE = 200;

function localPath(file) {
    if (!file) return null;
    if (file.destination && file.filename) {
        return path.join(file.destination, file.filename);
    }
    return null;
}

async function assertRealImage(file, label) {
    if (!file) {
        const err = new Error(`${label} est obligatoire.`);
        err.statusCode = 400;
        throw err;
    }
    const diskPath = localPath(file);
    if (!diskPath || !fs.existsSync(diskPath)) {
        return;
    }
    const size = fs.statSync(diskPath).size;
    if (size < MIN_BYTES) {
        const err = new Error(`${label} est trop petite ou incomplete.`);
        err.statusCode = 400;
        throw err;
    }
    let meta;
    try {
        meta = await sharp(diskPath).metadata();
    } catch (cause) {
        const err = new Error(`${label} n'est pas une image lisible.`);
        err.statusCode = 400;
        throw err;
    }
    if (!['jpeg', 'png', 'webp'].includes(meta.format)) {
        const err = new Error(`${label} doit etre une image JPEG, PNG ou WebP.`);
        err.statusCode = 400;
        throw err;
    }
    if ((meta.width || 0) < MIN_SIDE || (meta.height || 0) < MIN_SIDE) {
        const err = new Error(`${label} est trop petite : 200 pixels minimum de chaque cote.`);
        err.statusCode = 400;
        throw err;
    }
}

function removeUploadedFiles(files) {
    const groups = files && typeof files === 'object' ? Object.values(files) : [];
    for (const list of groups) {
        for (const file of list || []) {
            const diskPath = localPath(file);
            if (diskPath) fs.unlink(diskPath, () => {});
        }
    }
}

async function assertEnrollmentPhotos(files, typePiece) {
    const type = String(typePiece || '').trim().toLowerCase();
    if (!['cni', 'carte de sejour', 'passeport'].includes(type)) {
        const err = new Error('Le type de piece d identite est obligatoire.');
        err.statusCode = 400;
        throw err;
    }
    await assertRealImage(files.photoEnseigne && files.photoEnseigne[0], 'La photo enseigne');
    if (type === 'passeport') {
        await assertRealImage(files.photoPasseport && files.photoPasseport[0], 'La photo du passeport');
        return;
    }
    await assertRealImage(files.pieceIdentiteRecto && files.pieceIdentiteRecto[0], 'Le recto de la piece d identite');
    await assertRealImage(files.pieceIdentiteVerso && files.pieceIdentiteVerso[0], 'Le verso de la piece d identite');
}

function missingStoredPhotos(merchant) {
    if (!merchant || !merchant.photoEnseigneUrl) return 'La photo enseigne est obligatoire.';
    const piece = merchant.pieceIdentite || {};
    const type = String(piece.type || '').trim().toLowerCase();
    if (type === 'passeport') {
        return piece.passeportUrl ? '' : 'La photo du passeport est obligatoire.';
    }
    if (type === 'cni' || type === 'carte de sejour') {
        if (!piece.cniRectoUrl) return 'Le recto de la piece d identite est obligatoire.';
        if (!piece.cniVersoUrl) return 'Le verso de la piece d identite est obligatoire.';
        return '';
    }
    return 'Le type de piece d identite est obligatoire.';
}

module.exports = {
    assertEnrollmentPhotos,
    assertRealImage,
    missingStoredPhotos,
    removeUploadedFiles,
};
