const mongoose = require('mongoose');

const conversationSchema = new mongoose.Schema({
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', required: true, unique: true },
    matricule: { type: String, required: true },
    nom: { type: String, default: '' },
    prenom: { type: String, default: '' },
    role: { type: String, default: '' },
    statut: { type: String, enum: ['ouverte', 'traitee'], default: 'ouverte' },
    dernierExtrait: { type: String, default: '' },
    dernierAuteur: { type: String, enum: ['agent', 'backoffice', ''], default: '' },
    dernierMessageAt: { type: Date, default: null },
    nonLuAgent: { type: Number, default: 0 },
    nonLuPortail: { type: Number, default: 0 },
}, { timestamps: true });

conversationSchema.index({ nonLuPortail: -1, dernierMessageAt: -1 });

const messageSchema = new mongoose.Schema({
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AssistanceConversation', required: true, index: true },
    auteur: { type: String, enum: ['agent', 'backoffice'], required: true },
    auteurId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent' },
    texte: { type: String, default: '' },
    image: { type: String, default: '' },
    vocal: { type: String, default: '' },
    vocalSecondes: { type: Number, default: 0 },
}, { timestamps: true });

module.exports = {
    AssistanceConversation: mongoose.model('AssistanceConversation', conversationSchema),
    AssistanceMessage: mongoose.model('AssistanceMessage', messageSchema),
};
