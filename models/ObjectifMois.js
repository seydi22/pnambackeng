const mongoose = require('mongoose');

const objectifCibleSchema = new mongoose.Schema({
    cle: { type: String, default: 'principal', unique: true },
    indicateur: { type: String, enum: ['enroles', 'crees', 'livres'], default: 'crees' },
    mois: { type: Number, default: null, min: 0 },
    semestre: { type: Number, default: null, min: 0 },
    annee: { type: Number, default: null, min: 0 },
    /** Enrôlements attendus aujourd'hui, le même chiffre pour chaque équipe. */
    jour: { type: Number, default: null, min: 0 },
}, { timestamps: true });

module.exports = mongoose.model('ObjectifCible', objectifCibleSchema);
