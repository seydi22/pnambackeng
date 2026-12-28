const { expect } = require('chai');
const { assertPasswordPolicy } = require('../utils/passwordPolicy');

describe('Politique de mot de passe', () => {
    it('refuse un mot de passe trop court ou trop courant', () => {
        expect(() => assertPasswordPolicy('123456')).to.throw(/10 caracteres/);
        expect(() => assertPasswordPolicy('password12')).to.throw(/courant/);
        expect(() => assertPasswordPolicy('abcdefghij')).to.throw(/lettre et un chiffre/);
    });

    it('refuse un mot de passe qui reprend le matricule', () => {
        expect(() => assertPasswordPolicy('EQP0002xyz1', { matricule: 'EQP0002' })).to.throw(/matricule/);
    });

    it('accepte un mot de passe assez long avec lettre et chiffre', () => {
        expect(assertPasswordPolicy('TerrainMoov9', { matricule: 'EQP0002' })).to.equal('TerrainMoov9');
    });
});
