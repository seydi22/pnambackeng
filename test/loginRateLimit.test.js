const { expect } = require('chai');
const loginRateLimit = require('../middleware/loginRateLimit');

function mockRes() {
    return {
        statusCode: 200,
        headers: {},
        body: null,
        setHeader(name, value) {
            this.headers[name] = value;
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
}

describe('Protection des connexions', () => {
    beforeEach(() => {
        loginRateLimit.resetLoginGuardsForTests();
    });

    it('bloque apres trop d echecs globaux, meme derriere une adresse privee', () => {
        const req = { ip: '172.16.0.250', body: { matricule: 'ADMIN' } };
        for (let i = 0; i < 40; i += 1) {
            loginRateLimit.recordLoginFailure(req);
        }
        const res = mockRes();
        let nextCalled = false;
        loginRateLimit(req, res, () => {
            nextCalled = true;
        });
        expect(nextCalled).to.equal(false);
        expect(res.statusCode).to.equal(429);
    });

    it('laisse passer une tentative tant que le plafond n est pas atteint', () => {
        const req = { ip: '172.16.0.250', body: { matricule: 'ADMIN' } };
        const res = mockRes();
        let nextCalled = false;
        loginRateLimit(req, res, () => {
            nextCalled = true;
        });
        expect(nextCalled).to.equal(true);
        expect(res.statusCode).to.equal(200);
    });
});
