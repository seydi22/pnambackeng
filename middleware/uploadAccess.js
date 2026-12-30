const crypto = require('crypto');
const express = require('express');

// Champs remplis uniquement par le serveur. Aucun autre champ n'est signé,
// pour qu'un texte saisi par un utilisateur ne produise jamais de lien valide.
const SIGNED_FIELDS = new Set([
    'photoEnseigneUrl',
    'qrCodePhotoUrl',
    'paymentTestPhotoUrl',
    'cniRectoUrl',
    'cniVersoUrl',
    'passeportUrl',
    'pieceUrl',
    'pieceVersoUrl',
    'imageUrl',
    'vocalUrl',
]);

const WINDOW_S = 60 * 60;
const URL_PATTERN = /^((?:https?:\/\/[^/?#\s]+)?\/uploads\/)([^/?#\\]+)$/;
const NAME_PATTERN = /^[^./\\:\0][^/\\:\0]*\.(jpe?g|png|webp|gif|m4a|mp3|webm|ogg)$/i;

function decodeName(raw) {
    try {
        return decodeURIComponent(raw);
    } catch (err) {
        return '';
    }
}

function signature(name, exp) {
    const key = crypto.createHmac('sha256', String(process.env.JWT_SECRET)).update('pnam-uploads-v1').digest();
    return crypto.createHmac('sha256', key).update(`${name}:${exp}`).digest('base64url');
}

// L'expiration est arrondie à l'heure pour garder des liens stables (cache).
// Un lien reste valable entre une et deux heures.
function signUploadUrl(value, now = Date.now()) {
    const match = URL_PATTERN.exec(value);
    const name = match ? decodeName(match[2]) : '';
    if (!NAME_PATTERN.test(name)) return value;
    const exp = (Math.floor(now / 1000 / WINDOW_S) + 2) * WINDOW_S;
    return `${match[1]}${encodeURIComponent(name)}?exp=${exp}&sig=${signature(name, exp)}`;
}

function isValidSignature(name, exp, sig, now = Date.now()) {
    if (typeof exp !== 'string' || typeof sig !== 'string' || !/^\d{1,12}$/.test(exp)) return false;
    if (Number(exp) <= now / 1000) return false;
    const expected = Buffer.from(signature(name, exp));
    const given = Buffer.from(sig);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function signJsonReplacer(key, value) {
    return typeof value === 'string' && SIGNED_FIELDS.has(key) ? signUploadUrl(value) : value;
}

function protectedUploads(directory) {
    const router = express.Router();
    const files = express.static(directory, {
        index: false,
        dotfiles: 'deny',
        fallthrough: false,
        redirect: false,
        setHeaders(res) {
            res.setHeader('Cache-Control', 'private, max-age=3600');
        },
    });
    router.use((req, res, next) => {
        const name = decodeName(req.path.slice(1));
        if ((req.method !== 'GET' && req.method !== 'HEAD')
            || !NAME_PATTERN.test(name)
            || !isValidSignature(name, req.query.exp, req.query.sig)) {
            res.setHeader('Cache-Control', 'no-store');
            return res.status(403).json({ msg: 'Lien invalide ou expire. Rechargez la page.' });
        }
        return files(req, res, () => res.status(404).json({ msg: 'Fichier introuvable.' }));
    });
    return router;
}

module.exports = { protectedUploads, signJsonReplacer, signUploadUrl, isValidSignature };
