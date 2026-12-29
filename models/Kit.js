const mongoose = require('mongoose');

const kitSchema = new mongoose.Schema(
    {
        nom: { type: String, required: true, unique: true, trim: true },
        materielIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Materiel' }],
        consommableId: { type: mongoose.Schema.Types.ObjectId, ref: 'Consommable', default: null },
        papierQuantite: { type: Number, default: 0, min: 0 },
        eamId: { type: mongoose.Schema.Types.ObjectId, ref: 'Eam', default: null },
        etat: { type: String, enum: ['pret', 'en_transit', 'affecte'], default: 'pret' },
    },
    { timestamps: true }
);

module.exports = mongoose.model('Kit', kitSchema);
