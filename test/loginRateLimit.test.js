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

    it('ne bloque pas tous les visiteurs derriere la passerelle', () => {
        const req = { ip: '172.16.0.250', body: { matricule: 'ADMIN' } };
        for (let i = 0; i < 500; i += 1) {
            loginRateLimit.recordLoginFailure(req);
            loginRateLimit.recordUnknownFailure(`inconnu${i}`);
        }
        let nextCalled = false;
        loginRateLimit(req, mockRes(), () => { nextCalled = true; });
        expect(nextCalled).to.equal(true);
    });

    it('verrouille un matricule inconnu comme un vrai compte', () => {
        for (let i = 0; i < 5; i += 1) loginRateLimit.recordUnknownFailure('admin');
        expect(loginRateLimit.isUnknownLocked('admin')).to.equal(true);
        expect(loginRateLimit.isUnknownLocked('autre')).to.equal(false);
    });

    it('limite les essais simultanes sur un compte', () => {
        const agent = { _id: 'a1', failedLoginCount: 3 };
        const first = loginRateLimit.beginAttempt(agent);
        expect(loginRateLimit.beginAttempt(agent)).to.be.a('function');
        expect(loginRateLimit.beginAttempt(agent)).to.equal(null);
        first();
        expect(loginRateLimit.beginAttempt(agent)).to.be.a('function');
    });

    it('bloque une adresse publique apres trop d echecs', () => {
        const req = { ip: '203.0.113.7', body: { matricule: 'ADMIN' } };
        for (let i = 0; i < 20; i += 1) {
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
