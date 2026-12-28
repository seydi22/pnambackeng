const MIN_LENGTH = 10;

const COMMON = new Set([
    '123456',
    '1234567',
    '12345678',
    '123456789',
    '1234567890',
    '0123456789',
    'password',
    'password1',
    'password12',
    'azerty',
    'azerty123',
    'azertyuiop',
    'qwerty',
    'qwerty123',
    'admin',
    'admin123',
    'admin1234',
    'administrateur',
    'motdepasse',
    'motdepasse1',
    'moovmoney',
    'moovmoney1',
    'moov123456',
    'changeme',
    'welcome',
    'welcome1',
    'letmein',
    'abc123456',
    '1111111111',
    '0000000000',
]);

class PasswordPolicyError extends Error {
    constructor(message) {
        super(message);
        this.statusCode = 400;
    }
}

function assertPasswordPolicy(password, { matricule } = {}) {
    const value = String(password || '');
    if (value.length < MIN_LENGTH) {
        throw new PasswordPolicyError(`Le mot de passe doit contenir au moins ${MIN_LENGTH} caracteres.`);
    }
    if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) {
        throw new PasswordPolicyError('Le mot de passe doit contenir au moins une lettre et un chiffre.');
    }
    const lowered = value.toLowerCase();
    if (COMMON.has(lowered)) {
        throw new PasswordPolicyError('Ce mot de passe est trop courant.');
    }
    const code = String(matricule || '').trim().toLowerCase();
    if (code && (lowered === code || lowered.includes(code))) {
        throw new PasswordPolicyError('Le mot de passe ne doit pas reprendre le matricule.');
    }
    return value;
}

module.exports = {
    MIN_LENGTH,
    PasswordPolicyError,
    assertPasswordPolicy,
};
