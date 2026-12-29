const mongoose = require('mongoose');

const catalogueEquipementSchema = new mongoose.Schema(
    {
        type: { type: String, enum: ['tablette', 'imprimante'], required: true },
        marque: { type: String, required: true, trim: true },
        modele: { type: String, required: true, trim: true },
    },
    { timestamps: true }
);

catalogueEquipementSchema.index({ type: 1, marque: 1, modele: 1 }, { unique: true });

module.exports = mongoose.model('CatalogueEquipement', catalogueEquipementSchema);
