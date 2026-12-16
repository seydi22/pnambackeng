const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const objectifs = require('../services/objectifService');

const router = express.Router();

function fail(res, err) {
    if (err && err.statusCode) return res.status(err.statusCode).json({ msg: err.message });
    console.error(err);
    return res.status(500).json({ msg: 'Les objectifs n’ont pas pu être lus.' });
}

router.get('/equipes', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await objectifs.listerJours());
    } catch (err) {
        fail(res, err);
    }
});

router.put('/equipes', authMiddleware, roleMiddleware(['admin'], { centralOnly: true }), async (req, res) => {
    try {
        res.json(await objectifs.enregistrerJours(req.body || {}));
    } catch (err) {
        fail(res, err);
    }
});

router.get('/', authMiddleware, roleMiddleware(['admin']), async (req, res) => {
    try {
        res.json(await objectifs.lire());
    } catch (err) {
        fail(res, err);
    }
});

router.put('/', authMiddleware, roleMiddleware(['admin'], { centralOnly: true }), async (req, res) => {
    try {
        res.json(await objectifs.enregistrer(req.body || {}));
    } catch (err) {
        fail(res, err);
    }
});

module.exports = router;
