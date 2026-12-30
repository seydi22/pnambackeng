// Protection de POST /login : verrouillage par compte, plafond par adresse
// publique et limite identique pour les matricules inconnus.
// Aucun blocage global : derriere le FortiGate, tous les visiteurs partagent
// 172.16.0.250 et un attaquant pourrait couper l'acces a tout le monde.

const Agent = require('../models/Agent');

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_PUBLIC_IP = 20;
const LOCK_MS = 30 * 60 * 1000;
const MAX_ACCOUNT_FAILURES = 5;
const MAX_UNKNOWN = 20000;

const attemptsByIp = new Map();
const unknownAttempts = new Map();
const inFlight = new Map();

function clientIp(req) {
    return String(req.ip || (req.connection && req.connection.remoteAddress) || 'unknown');
}

function isPrivateIp(ip) {
    const value = String(ip || '').replace('::ffff:', '');
    return (
        value === 'unknown' ||
        value === '127.0.0.1' ||
        value === '::1' ||
        value.startsWith('10.') ||
        value.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(value)
    );
}

function tooMany(res, retryAfterSec) {
    res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
    return res.status(429).json({
        msg: 'Trop de tentatives de connexion. Reessayez plus tard.',
    });
}

function ipEntry(ip, now) {
    const entry = attemptsByIp.get(ip);
    if (entry && now - entry.windowStart < WINDOW_MS) return entry;
    attemptsByIp.delete(ip);
    return null;
}

function loginRateLimit(req, res, next) {
    const now = Date.now();
    const ip = clientIp(req);
    if (!isPrivateIp(ip)) {
        const entry = ipEntry(ip, now);
        if (entry && entry.failures >= MAX_PER_PUBLIC_IP) {
            return tooMany(res, Math.ceil((WINDOW_MS - (now - entry.windowStart)) / 1000));
        }
    }
    return next();
}

function recordLoginFailure(req) {
    const now = Date.now();
    const ip = clientIp(req);
    if (isPrivateIp(ip)) return;
    if (attemptsByIp.size > MAX_UNKNOWN) {
        for (const key of attemptsByIp.keys()) ipEntry(key, now);
    }
    const entry = ipEntry(ip, now) || { windowStart: now, failures: 0 };
    entry.failures += 1;
    attemptsByIp.set(ip, entry);
}

// Les matricules inconnus se comportent comme les vrais comptes.
function unknownEntry(matricule, now) {
    const entry = unknownAttempts.get(matricule);
    if (entry && now < entry.expiresAt) return entry;
    unknownAttempts.delete(matricule);
    return null;
}

function isUnknownLocked(matricule) {
    const entry = unknownEntry(matricule, Date.now());
    return Boolean(entry && entry.failures >= MAX_ACCOUNT_FAILURES);
}

function recordUnknownFailure(matricule) {
    const now = Date.now();
    if (unknownAttempts.size >= MAX_UNKNOWN) {
        unknownAttempts.delete(unknownAttempts.keys().next().value);
    }
    const entry = unknownEntry(matricule, now) || { failures: 0 };
    entry.failures += 1;
    entry.expiresAt = now + LOCK_MS;
    unknownAttempts.set(matricule, entry);
}

// Empeche des essais simultanes de depasser le plafond d'un compte.
function beginAttempt(agent) {
    const key = String(agent._id);
    const running = inFlight.get(key) || 0;
    if (running + (agent.failedLoginCount || 0) >= MAX_ACCOUNT_FAILURES) return null;
    inFlight.set(key, running + 1);
    return () => {
        const left = (inFlight.get(key) || 1) - 1;
        if (left > 0) inFlight.set(key, left);
        else inFlight.delete(key);
    };
}

function isAccountLocked(agent) {
    return Boolean(agent && agent.lockUntil && agent.lockUntil.getTime() > Date.now());
}

async function registerAccountFailure(agent) {
    if (!agent) return;
    const updated = await Agent.findOneAndUpdate(
        { _id: agent._id },
        { $inc: { failedLoginCount: 1 } },
        { new: true }
    ).select('failedLoginCount');
    if (updated && updated.failedLoginCount >= MAX_ACCOUNT_FAILURES) {
        await Agent.updateOne(
            { _id: agent._id },
            { $set: { lockUntil: new Date(Date.now() + LOCK_MS), failedLoginCount: 0 } }
        );
    }
}

async function registerAccountSuccess(agent) {
    if (!agent) return;
    await Agent.updateOne(
        { _id: agent._id, $or: [{ failedLoginCount: { $gt: 0 } }, { lockUntil: { $ne: null } }] },
        { $set: { failedLoginCount: 0, lockUntil: null } }
    );
}

function resetLoginGuardsForTests() {
    attemptsByIp.clear();
    unknownAttempts.clear();
    inFlight.clear();
}

module.exports = loginRateLimit;
module.exports.tooMany = tooMany;
module.exports.recordLoginFailure = recordLoginFailure;
module.exports.isUnknownLocked = isUnknownLocked;
module.exports.recordUnknownFailure = recordUnknownFailure;
module.exports.beginAttempt = beginAttempt;
module.exports.isAccountLocked = isAccountLocked;
module.exports.registerAccountFailure = registerAccountFailure;
module.exports.registerAccountSuccess = registerAccountSuccess;
module.exports.resetLoginGuardsForTests = resetLoginGuardsForTests;
module.exports.LOCK_MS = LOCK_MS;
module.exports.MAX_ACCOUNT_FAILURES = MAX_ACCOUNT_FAILURES;
