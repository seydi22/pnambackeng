const { expect } = require('chai');
const { buildCreateTopOrgXml } = require('../services/cpsSyncApi');

describe('CreateTopOrg KYC promotion fields', () => {
    it('sends each team member MSISDN in its matching Promotion field', () => {
        const xml = buildCreateTopOrgXml({
            promotionAam1Value: '22240000001',
            promotionAam2Value: '22240000002',
            promotionSamValue: '22240000003',
            promotionCamValue: '22240000004',
            promotionPamValue: '22240000005',
        });

        for (const [role, msisdn] of [
            ['AAM1', '22240000001'],
            ['AAM2', '22240000002'],
            ['SAM', '22240000003'],
            ['CAM', '22240000004'],
            ['PAM', '22240000005'],
        ]) {
            expect(xml).to.include(
                `<com:KYCName>[KYC][Promotion][${role}]</com:KYCName>\n` +
                `              <com:KYCValue>${msisdn}</com:KYCValue>`
            );
        }
    });
});
