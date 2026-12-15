const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const direction = require('../services/directionService');
const directionExport = require('../services/directionExport');

const router = express.Router();

function stamp(date) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

router.get('/retard/:etape', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.detailRetard(req.params.etape));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Les dossiers en attente n’ont pas pu être préparés.' });
    }
});

router.get('/production/:type', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.detailProduction(req.params.type, req.query));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Les dossiers de la période n’ont pas pu être préparés.' });
    }
});

router.get('/hier/:type', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.detailHier(req.params.type));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Les dossiers d’hier n’ont pas pu être préparés.' });
    }
});

router.get('/point', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.point(req.query));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Le point du matin n’a pas pu être préparé.' });
    }
});

router.get('/export', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        const workbook = await directionExport.classeur(req.query);
        const filename = `PNAM_Direction_${stamp(new Date())}.xlsx`;
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=${filename}`);
        await workbook.xlsx.write(res);
        res.end();
    } catch (err) {
        if (err && err.statusCode && !res.headersSent) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        if (!res.headersSent) return res.status(500).json({ msg: 'L’export du tableau de direction n’a pas pu être préparé.' });
    }
});

router.get('/equipe/:id', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.detailEquipe(req.params.id, req.query));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Le détail de l’équipe n’a pas pu être préparé.' });
    }
});

router.get('/sam/:id', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.detailSam(req.params.id, req.query));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Le détail du SAM n’a pas pu être préparé.' });
    }
});

router.get('/etape/:etape', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.detailEtape(req.params.etape, req.query));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Le détail de l’étape n’a pas pu être préparé.' });
    }
});

router.get('/pam/:id', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.detail(req.params.id, req.query));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Le détail du PAM n’a pas pu être préparé.' });
    }
});

router.get('/', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await direction.build(req.query));
    } catch (err) {
        if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
        console.error(err);
        return res.status(500).json({ msg: 'Le tableau de direction n’a pas pu être préparé.' });
    }
});

module.exports = router;
