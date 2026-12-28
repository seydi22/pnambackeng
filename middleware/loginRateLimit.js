// Protection de POST /login : plafond global, plafond par adresse publique,
// et lecture du verrouillage de compte. Les echecs derriere le FortiGate
// partagent 172.16.0.250 : le verrouillage par matricule reste le controle principal.

const WINDOW_MS = 15 * 60 * 1000;
const MAX_PER_PUBLIC_IP = 20;
const MAX_GLOBAL_FAILURES = 40;
const LOCK_MS = 30 * 60 * 1000;
const MAX_ACCOUNT_FAILURES = 5;

const attemptsByIp = new Map();
let globalWindowStart = Date.now();
let globalFailures = 0;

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

function prune(now) {
    for (const [key, entry] of attemptsByIp.entries()) {
        if (now - entry.windowStart >= WINDOW_MS) attemptsByIp.delete(key);
    }
    if (now - globalWindowStart >= WINDOW_MS) {
        globalWindowStart = now;
        globalFailures = 0;
    }
}

function tooMany(res, retryAfterSec) {
    res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
    return res.status(429).json({
        msg: 'Trop de tentatives de connexion. Reessayez plus tard.',
    });
}

function loginRateLimit(req, res, next) {
    const now = Date.now();
    prune(now);

    if (globalFailures >= MAX_GLOBAL_FAILURES) {
        return tooMany(res, Math.ceil((WINDOW_MS - (now - globalWindowStart)) / 1000));
    }

    const ip = clientIp(req);
    if (!isPrivateIp(ip)) {
        let entry = attemptsByIp.get(ip);
        if (!entry || now - entry.windowStart >= WINDOW_MS) {
            entry = { windowStart: now, failures: 0 };
            attemptsByIp.set(ip, entry);
        }
        if (entry.failures >= MAX_PER_PUBLIC_IP) {
            return tooMany(res, Math.ceil((WINDOW_MS - (now - entry.windowStart)) / 1000));
        }
    }

    return next();
}

function recordLoginFailure(req) {
    const now = Date.now();
    prune(now);
    globalFailures += 1;
    const ip = clientIp(req);
    if (isPrivateIp(ip)) return;
    let entry = attemptsByIp.get(ip);
    if (!entry || now - entry.windowStart >= WINDOW_MS) {
        entry = { windowStart: now, failures: 0 };
        attemptsByIp.set(ip, entry);
    }
    entry.failures += 1;
}

function isAccountLocked(agent) {
    return Boolean(agent && agent.lockUntil && agent.lockUntil.getTime() > Date.now());
}

async function registerAccountFailure(agent) {
    if (!agent) return;
    agent.failedLoginCount = (agent.failedLoginCount || 0) + 1;
    if (agent.failedLoginCount >= MAX_ACCOUNT_FAILURES) {
        agent.lockUntil = new Date(Date.now() + LOCK_MS);
        agent.failedLoginCount = 0;
    }
    await agent.save();
}

async function registerAccountSuccess(agent) {
    if (!agent) return;
    if (!agent.failedLoginCount && !agent.lockUntil) return;
    agent.failedLoginCount = 0;
    agent.lockUntil = null;
    await agent.save();
}

function resetLoginGuardsForTests() {
    attemptsByIp.clear();
    globalWindowStart = Date.now();
    globalFailures = 0;
}

module.exports = loginRateLimit;
module.exports.recordLoginFailure = recordLoginFailure;
module.exports.isAccountLocked = isAccountLocked;
module.exports.registerAccountFailure = registerAccountFailure;
module.exports.registerAccountSuccess = registerAccountSuccess;
module.exports.resetLoginGuardsForTests = resetLoginGuardsForTests;
module.exports.LOCK_MS = LOCK_MS;
module.exports.MAX_ACCOUNT_FAILURES = MAX_ACCOUNT_FAILURES;
