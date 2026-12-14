const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const direction = require('../services/directionService');

const router = express.Router();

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
