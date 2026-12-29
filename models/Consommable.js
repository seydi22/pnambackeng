const mongoose = require('mongoose');

const consommableSchema = new mongoose.Schema(
    {
        reference: { type: String, required: true, unique: true, trim: true, uppercase: true },
        nom: { type: String, required: true, trim: true },
        unite: { type: String, default: 'rouleau', trim: true },
        quantite: { type: Number, default: 0, min: 0 },
        seuilAlerte: { type: Number, default: 20, min: 0 },
    },
    { timestamps: true }
);

module.exports = mongoose.model('Consommable', consommableSchema);
