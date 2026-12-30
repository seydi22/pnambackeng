const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { expect } = require('chai');
const { protectedUploads, signJsonReplacer, signUploadUrl } = require('../middleware/uploadAccess');

describe('Protection des fichiers /uploads', () => {
    let dir;
    let app;
    const Merchant = require('../models/Merchant');

    before(() => {
        process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnam-'));
        fs.writeFileSync(path.join(dir, 'a.jpg'), 'image');
        fs.writeFileSync(path.join(dir, 'b.jpg'), 'autre');
        app = express();
        app.set('json replacer', signJsonReplacer);
        app.use('/uploads', protectedUploads(dir));
        app.get('/doc', (_req, res) => res.json(new Merchant({
            nom: '/uploads/b.jpg',
            photoEnseigneUrl: 'https://exemple.mr/uploads/a.jpg',
            pieceIdentite: { cniRectoUrl: '/uploads/a.jpg' },
        })));
        app.use('/api/assistance', require('../routes/assistanceRoutes'));
    });
    after(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('sert un fichier avec le lien signe renvoye par l API', async () => {
        const { body } = await request(app).get('/doc');
        expect(body.nom).to.equal('/uploads/b.jpg');
        expect(body.photoEnseigneUrl).to.include('sig=');
        expect((await request(app).get(body.pieceIdentite.cniRectoUrl)).status).to.equal(200);
        const other = body.pieceIdentite.cniRectoUrl.replace('a.jpg', 'b.jpg');
        expect((await request(app).get(other)).status).to.equal(403);
    });

    it('refuse un lien sans signature ou expire', async () => {
        expect((await request(app).get('/uploads/a.jpg')).status).to.equal(403);
        expect((await request(app).get('/uploads/')).status).to.equal(403);
        const old = signUploadUrl('/uploads/a.jpg', Date.now() - 3 * 3600 * 1000);
        expect((await request(app).get(old)).status).to.equal(403);
    });

    it('ferme l assistance publique', async () => {
        expect((await request(app).get('/api/assistance/suivi?matricule=EQP0002')).status).to.equal(401);
        expect((await request(app).post('/api/assistance/signaler')).status).to.equal(401);
    });
});
