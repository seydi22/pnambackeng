// Codes à usage unique (RFC 6238) compatibles Google et Microsoft Authenticator.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_S = 30;

function base32Encode(buffer) {
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of buffer) {
        value = (value << 8) | byte;
        bits += 8;
        while (bits >= 5) {
            out += ALPHABET[(value >>> (bits - 5)) & 31];
            bits -= 5;
        }
        value &= (1 << bits) - 1;
    }
    if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
    return out;
}

function base32Decode(text) {
    let bits = 0;
    let value = 0;
    const out = [];
    for (const char of String(text).toUpperCase()) {
        const index = ALPHABET.indexOf(char);
        if (index < 0) throw new Error('Secret base32 invalide.');
        value = (value << 5) | index;
        bits += 5;
        if (bits >= 8) {
            out.push((value >>> (bits - 8)) & 255);
            bits -= 8;
        }
        value &= (1 << bits) - 1;
    }
    return Buffer.from(out);
}

function generateSecret() {
    return base32Encode(crypto.randomBytes(20));
}

function stepAt(now = Date.now()) {
    return Math.floor(now / 1000 / STEP_S);
}

function codeAt(secret, step) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
    const offset = hmac[hmac.length - 1] & 15;
    return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

// Tolère 30 secondes d'écart d'horloge. Renvoie la période reconnue ou null.
function matchStep(secret, code, now = Date.now()) {
    if (!/^\d{6}$/.test(code)) return null;
    const current = stepAt(now);
    for (const step of [current, current - 1, current + 1]) {
        if (crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) return step;
    }
    return null;
}

function otpauthUrl(secret, account) {
    const issuer = 'PNAM Moov Money';
    return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
        + `?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_S}`;
}

module.exports = { base32Encode, base32Decode, generateSecret, stepAt, codeAt, matchStep, otpauthUrl };
