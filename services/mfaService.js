// Double authentification obligatoire pour les comptes du portail.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const QRCode = require('qrcode');
const Agent = require('../models/Agent');
const totp = require('../utils/totp');

const MFA_ROLES = ['admin', 'backoffice', 'logisticien'];
const MAX_FAILURES = 5;
const LOCK_MS = 30 * 60 * 1000;
const CHALLENGE_S = 10 * 60;
const RECOVERY_COUNT = 8;

class MfaError extends Error {
    constructor(message, statusCode, code) {
        super(message);
        this.statusCode = statusCode;
        this.code = code;
    }
}

const expired = () => new MfaError('La vérification a expiré. Reconnectez-vous.', 403, 'mfa_expired');
const locked = () => new MfaError('Trop de codes incorrects. Réessayez dans 30 minutes.', 429, 'mfa_locked');

function isRequired(role) {
    return MFA_ROLES.includes(role);
}

function derive(purpose, root = process.env.JWT_SECRET) {
    return crypto.createHmac('sha256', String(root)).update(`pnam-mfa-${purpose}`).digest();
}

const storageKey = () => derive('storage', process.env.MFA_ENCRYPTION_KEY || process.env.JWT_SECRET);

function seal(secret) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', storageKey(), iv);
    const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url')).join('.');
}

function unseal(sealed) {
    const [iv, tag, data] = String(sealed).split('.').map((part) => Buffer.from(part, 'base64url'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', storageKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function hashRecovery(code) {
    return crypto.createHash('sha256').update(code).digest('hex');
}

function normalize(code) {
    return typeof code === 'string' ? code.slice(0, 40).toUpperCase().replace(/[\s-]/g, '') : '';
}

function newRecoveryCodes() {
    return Array.from({ length: RECOVERY_COUNT }, () => totp.base32Encode(crypto.randomBytes(8)).slice(0, 12));
}

function isLocked(agent) {
    return Boolean(agent.mfa && agent.mfa.lockUntil && agent.mfa.lockUntil.getTime() > Date.now());
}

async function loadAgent(id) {
    return Agent.findById(id).select('+mfa');
}

// Appelé après un mot de passe correct. Aucune session n'est ouverte à ce stade.
async function startChallenge(account) {
    const agent = await loadAgent(account._id);
    if (!agent) throw expired();
    if (isLocked(agent)) throw locked();

    const setup = !agent.mfaEnabledAt;
    const secret = setup ? totp.generateSecret() : null;
    const challenge = jwt.sign({
        sub: String(agent._id),
        v: agent.tokenVersion || 0,
        ...(setup ? { pending: seal(secret) } : {}),
    }, derive('challenge'), { algorithm: 'HS256', expiresIn: CHALLENGE_S });

    if (!setup) {
        return { code: 'mfa_required', msg: 'Code de double authentification requis. Connectez-vous sur le portail.', challenge };
    }
    const qr = await QRCode.toDataURL(totp.otpauthUrl(secret, agent.matricule), { width: 240, margin: 2 });
    return {
        code: 'mfa_setup',
        msg: 'Activez la double authentification en vous connectant sur le portail.',
        challenge,
        secret,
        qr,
    };
}

function readChallenge(token) {
    if (typeof token !== 'string' || !token) throw expired();
    try {
        return jwt.verify(token, derive('challenge'), { algorithms: ['HS256'] });
    } catch (err) {
        throw expired();
    }
}

// Chaque essai est décompté avant la vérification, même en cas d'envois simultanés.
async function reserveAttempt(agent) {
    const reserved = await Agent.updateOne(
        { _id: agent._id, 'mfa.failures': { $not: { $gte: MAX_FAILURES } } },
        { $inc: { 'mfa.failures': 1 } }
    );
    if (!reserved.modifiedCount) {
        await lock(agent);
        throw locked();
    }
}

async function lock(agent) {
    await Agent.updateOne(
        { _id: agent._id, 'mfa.failures': { $gte: MAX_FAILURES } },
        { $set: { 'mfa.failures': 0, 'mfa.lockUntil': new Date(Date.now() + LOCK_MS) } }
    );
}

async function fail(agent) {
    const fresh = await loadAgent(agent._id);
    if (fresh && fresh.mfa && fresh.mfa.failures >= MAX_FAILURES) {
        await lock(agent);
        throw locked();
    }
    throw new MfaError('Code incorrect ou déjà utilisé.', 400, 'mfa_invalid');
}

async function completeSetup(agent, pending, code) {
    const step = totp.matchStep(unseal(pending), code);
    if (step === null) return fail(agent);
    const recovery = newRecoveryCodes();
    const saved = await Agent.updateOne(
        { _id: agent._id, mfaEnabledAt: null },
        {
            $set: {
                mfaEnabledAt: new Date(),
                mfa: { secret: pending, lastStep: step, recovery: recovery.map(hashRecovery), failures: 0, lockUntil: null },
            },
            $inc: { tokenVersion: 1 },
        }
    );
    if (!saved.modifiedCount) throw expired();
    agent.tokenVersion = (agent.tokenVersion || 0) + 1;
    return recovery.map((item) => item.match(/.{4}/g).join('-'));
}

async function verify(agent, code) {
    const clear = { 'mfa.failures': 0, 'mfa.lockUntil': null };
    let result = null;
    if (/^\d{6}$/.test(code)) {
        let secret;
        try {
            secret = unseal(agent.mfa.secret);
        } catch (err) {
            console.error(`Secret MFA illisible pour ${agent.matricule}. Utiliser un code de secours ou scripts/resetMfa.js.`);
            throw new MfaError('Utilisez un code de secours ou contactez l’administrateur.', 400, 'mfa_invalid');
        }
        const step = totp.matchStep(secret, code);
        if (step !== null) {
            result = await Agent.updateOne(
                { _id: agent._id, 'mfa.secret': agent.mfa.secret, 'mfa.lastStep': { $lt: step } },
                { $set: { ...clear, 'mfa.lastStep': step } }
            );
        }
    } else if (code.length === 12) {
        const hash = hashRecovery(code);
        result = await Agent.updateOne(
            { _id: agent._id, 'mfa.recovery': hash },
            { $set: clear, $pull: { 'mfa.recovery': hash } }
        );
    }
    if (!result || !result.modifiedCount) await fail(agent);
}

// Renvoie le compte authentifié, et les codes de secours lors de l'activation.
async function finishChallenge(token, rawCode, onIdentified = () => {}) {
    const challenge = readChallenge(token);
    const agent = await loadAgent(challenge.sub);
    if (!agent || agent.actif === false || !isRequired(agent.role)) throw expired();
    onIdentified(agent);
    if ((agent.tokenVersion || 0) !== challenge.v) throw expired();
    if (Boolean(challenge.pending) === Boolean(agent.mfaEnabledAt)) throw expired();
    if (isLocked(agent)) throw locked();

    await reserveAttempt(agent);
    const code = normalize(rawCode);
    if (challenge.pending) {
        return { agent, recoveryCodes: await completeSetup(agent, challenge.pending, code) };
    }
    await verify(agent, code);
    return { agent, recoveryCodes: null };
}

// Le compte devra associer un nouveau téléphone à sa prochaine connexion.
async function reset(filter) {
    return Agent.findOneAndUpdate(
        filter,
        { $set: { mfaEnabledAt: null }, $unset: { mfa: 1 }, $inc: { tokenVersion: 1 } },
        { new: true }
    );
}

module.exports = { MFA_ROLES, MfaError, isRequired, startChallenge, finishChallenge, reset };
