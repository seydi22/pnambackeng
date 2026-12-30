const { expect } = require('chai');
const totp = require('../utils/totp');

describe('Codes de double authentification', () => {
    const secret = totp.base32Encode(Buffer.from('12345678901234567890'));

    it('respecte les vecteurs de la RFC 6238', () => {
        expect(totp.codeAt(secret, totp.stepAt(59000))).to.equal('287082');
        expect(totp.codeAt(secret, totp.stepAt(1111111109000))).to.equal('081804');
        expect(totp.codeAt(secret, totp.stepAt(2000000000000))).to.equal('279037');
    });

    it('genere un secret relisible', () => {
        const generated = totp.generateSecret();
        expect(generated).to.have.length(32);
        expect(totp.base32Encode(totp.base32Decode(generated))).to.equal(generated);
    });

    it('tolere 30 secondes et refuse le reste', () => {
        const now = 1700000000000;
        const step = totp.stepAt(now);
        expect(totp.matchStep(secret, totp.codeAt(secret, step - 1), now)).to.equal(step - 1);
        expect(totp.matchStep(secret, totp.codeAt(secret, step - 5), now)).to.equal(null);
        expect(totp.matchStep(secret, 'abcdef', now)).to.equal(null);
    });
});
