/** Listes fixes du jeu de démonstration. Aucun nom ni numéro réel. */

const ENSEIGNES = [
    { nom: 'Boutique El Baraka', couleur: '#0063a8', fond: '#f8f1e4' },
    { nom: 'Alimentation Nour', couleur: '#16a34a', fond: '#f4efe6' },
    { nom: 'Quincaillerie Essalam', couleur: '#b45309', fond: '#efe8dc' },
    { nom: 'Pharmacie Rahma', couleur: '#059669', fond: '#f5f5f0' },
    { nom: 'Télécom Chinguetti', couleur: '#f36b21', fond: '#fbf3ea' },
    { nom: 'Boulangerie Sahel', couleur: '#92400e', fond: '#f7eedf' },
    { nom: 'Mercerie El Amane', couleur: '#7c3aed', fond: '#f3eef8' },
    { nom: 'Restaurant Dar Salam', couleur: '#dc2626', fond: '#f8ede8' },
    { nom: 'Cosmétiques Atlas', couleur: '#db2777', fond: '#fbeef3' },
    { nom: 'Superette Al Wafa', couleur: '#0891b2', fond: '#eef6f8' },
    { nom: 'Station Essadaga', couleur: '#1d4ed8', fond: '#eef2f8' },
    { nom: 'Librairie El Ilm', couleur: '#4338ca', fond: '#f0f0f8' },
    { nom: 'Boucherie Tijaniya', couleur: '#991b1b', fond: '#f6ebe8' },
    { nom: 'Tissus Mauritanie', couleur: '#0f766e', fond: '#ecf5f3' },
    { nom: 'Électroménager Atar', couleur: '#334155', fond: '#eef0f3' },
    { nom: 'Kiosque Ennour', couleur: '#ca8a04', fond: '#f8f4e3' },
    { nom: 'Pièces Auto Sahara', couleur: '#57534e', fond: '#f0eeeb' },
    { nom: 'Cafétéria Oasis', couleur: '#c2410c', fond: '#f9efe7' },
    { nom: 'Épicerie Ould Sidi', couleur: '#15803d', fond: '#eff5ee' },
    { nom: 'Couture Mint Ahmed', couleur: '#9d174d', fond: '#f8edf2' },
    { nom: 'Matériaux El Khair', couleur: '#78350f', fond: '#f3ece3' },
    { nom: 'Cyber Espace Teyaret', couleur: '#0369a1', fond: '#ecf3f8' },
    { nom: 'Poissonnerie Nouadhibou', couleur: '#0e7490', fond: '#ebf5f7' },
    { nom: 'Glacier Le Fleuve', couleur: '#2563eb', fond: '#edf2fb' },
];

const PRENOMS = [
    'Mohamed', 'Ahmed', 'Sidi', 'Cheikh', 'Mariem', 'Fatimetou', 'Aminetou', 'Khadijetou', 'Moussa',
    'Oumar', 'Abdallahi', 'Brahim', 'Yahya', 'Mamadou', 'Aïssata', 'Coumba', 'Zeinebou', 'El Hacen',
    'Vatma', 'Lemine', 'Salem', 'Hawa', 'Ousmane', 'Mohamedou', 'Selma', 'Ely',
];

const NOMS = [
    'Ould Ahmed', 'Mint Sidi', 'Ba', 'Diallo', 'Sow', 'Kane', 'Ould Cheikh', 'Ould Mohamed', 'Mint Ahmed',
    'Fall', 'Ould Brahim', 'Sy', 'Ould Salem', 'Mint Moussa', 'Ndiaye', 'Ould Ely', 'Camara', 'Ould Yahya',
];

/** PAM de démonstration. poids = part relative de l'activité, pour avoir des classements lisibles. */
const PAMS = [
    { nom: 'PAM Tevragh Zeina', region: 'Nouakchott-Ouest', moughataa: 'Tevragh Zeina', poids: 1.35 },
    { nom: 'PAM Arafat', region: 'Nouakchott-Sud', moughataa: 'Arafat', poids: 1.25 },
    { nom: 'PAM Dar Naim', region: 'Nouakchott-Nord', moughataa: 'Dar Naim', poids: 1.1 },
    { nom: 'PAM Nouadhibou', region: 'Dakhlet Nouadhibou', moughataa: 'Nouadhibou', poids: 0.9 },
    { nom: 'PAM Rosso', region: 'Trarza', moughataa: 'Rosso', poids: 0.65 },
    { nom: 'PAM Kiffa', region: 'Assaba', moughataa: 'Kiffa', poids: 0.5 },
];

/** Centre approximatif de chaque wilaya, pour placer les marchands sur la carte. */
const CENTRES = {
    'Adrar': [20.52, -13.05],
    'Assaba': [16.62, -11.40],
    'Brakna': [17.05, -13.92],
    'Dakhlet Nouadhibou': [20.94, -17.04],
    'Gorgol': [16.15, -13.50],
    'Guidimakha': [15.16, -12.18],
    'Hodh Chargui': [16.61, -7.26],
    'Hodh El Gharbi': [16.66, -9.61],
    'Inchiri': [19.75, -14.39],
    'Nouakchott-Nord': [18.12, -15.93],
    'Nouakchott-Ouest': [18.10, -15.99],
    'Nouakchott-Sud': [18.03, -15.95],
    'Tagant': [18.56, -11.43],
    'Tiris Zemmour': [22.68, -12.70],
    'Trarza': [16.51, -15.81],
};

const MOTIFS_RENVOI = [
    'Photo de l’enseigne floue',
    'Pièce d’identité illisible',
    'Numéro du gérant incorrect',
    'Adresse incomplète',
    'Verso de la pièce manquant',
];

const MOTIFS_REJET_DEFINITIF = [
    'Commerce déjà enrôlé',
    'Activité non éligible',
    'Pièce d’identité non conforme',
];

module.exports = { ENSEIGNES, PRENOMS, NOMS, PAMS, CENTRES, MOTIFS_RENVOI, MOTIFS_REJET_DEFINITIF };
