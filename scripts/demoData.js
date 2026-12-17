/**
 * Jeu de démonstration : un réseau fictif et douze mois d'enrôlements.
 *
 *   CONFIRM_DEMO=OUI node scripts/demoData.js charger
 *   CONFIRM_DEMO=OUI node scripts/demoData.js purger
 *
 * Options :
 *   DEMO_VOLUME        marchands sur l'année (défaut 4800)
 *   DEMO_MOT_DE_PASSE  mot de passe commun des comptes démo ; absent, ces comptes ne peuvent pas se connecter
 *
 * Tout ce qui est créé est inscrit dans la collection demo_manifeste et les matricules
 * commencent par DEMO-. La purge retire exactement ces données et les images demo_*.
 * Un dossier démo ne peut jamais partir chez Moov Money (voir utils/demo.js).
 */
require('dotenv').config();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const Agent = require('../models/Agent');
const Merchant = require('../models/Merchant');
const Pam = require('../models/Pam');
const Eam = require('../models/Eam');
const Log = require('../models/Log');
const AlerteFraude = require('../models/AlerteFraude');
const EmpreinteImage = require('../models/EmpreinteImage');
const Notification = require('../models/Notification');
const ObjectifCible = require('../models/ObjectifMois');
const geo = require('../services/geoReferentielService');
const kyc = require('../services/kycReferentielService');
const images = require('../services/imageStorage');
const { PREFIXE_DEMO } = require('../utils/demo');
const R = require('./demo/referentiel');

const MANIFESTE = 'demo_manifeste';
const AGENT_LOG = 'Jeu de démonstration';
const IMAGES_SOURCE = path.join(__dirname, 'demo', 'images');
const HEURE = 3600 * 1000;
const JOUR = 24 * HEURE;

let graine = 20261217;
function alea() {
    graine |= 0;
    graine = (graine + 0x6D2B79F5) | 0;
    let t = Math.imul(graine ^ (graine >>> 15), 1 | graine);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const entre = (min, max) => min + alea() * (max - min);
const entier = (min, max) => Math.floor(entre(min, max + 1));
const choix = (liste) => liste[Math.floor(alea() * liste.length)];
const chance = (p) => alea() < p;

function pondere(options) {
    const total = options.reduce((s, [, poids]) => s + poids, 0);
    let tirage = alea() * total;
    for (const [valeur, poids] of options) {
        tirage -= poids;
        if (tirage <= 0) return valeur;
    }
    return options[options.length - 1][0];
}

function poisson(lambda) {
    if (lambda <= 0) return 0;
    const limite = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
        k += 1;
        p *= alea();
    } while (p > limite);
    return k - 1;
}

/** Durée en heures, asymétrique : la plupart des dossiers passent vite, quelques-uns traînent. */
function duree(medianeHeures, dispersion = 0.8) {
    const u = Math.max(1e-6, alea());
    const v = alea();
    const normale = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return Math.max(0.4, medianeHeures * Math.exp(normale * dispersion)) * HEURE;
}

function heureOuvree(date) {
    const d = new Date(date);
    const h = d.getUTCHours();
    if (h < 8) d.setUTCHours(8 + entier(0, 2), entier(0, 59));
    if (h >= 20) {
        d.setUTCDate(d.getUTCDate() + 1);
        d.setUTCHours(8 + entier(0, 3), entier(0, 59));
    }
    return d;
}

function collectionManifeste() {
    return mongoose.connection.collection(MANIFESTE);
}

function lieuxDeRegion(territoires, region) {
    const wilaya = territoires.find((w) => w.region === region);
    if (!wilaya) return null;
    const lieux = [];
    (wilaya.moughataas || []).forEach((m) => {
        (m.communes || []).forEach((c) => {
            lieux.push({ moughataa: m.nom, commune: c.nom, localite: (c.localites || [])[0] || c.nom });
        });
    });
    return lieux.length ? lieux : null;
}

function naturesKyc(referentiel) {
    const lignes = [];
    (referentiel.secteurs || []).forEach((s) => {
        (s.categories || []).forEach((c) => {
            const natures = c.natures && c.natures.length ? c.natures : [c.nom];
            natures.forEach((n) => lignes.push({ secteur: s.nom, categorie: c.nom, typeCommerce: n }));
        });
    });
    return lignes.length ? lignes : [{ secteur: 'Commerce', categorie: 'Commerce de détail', typeCommerce: 'Boutique' }];
}

function personne() {
    return { prenom: choix(R.PRENOMS), nom: choix(R.NOMS) };
}

function copierImages() {
    const dossier = images.ensureUploadDir();
    const base = images.publicUploadBase();
    const fichiers = fs.readdirSync(IMAGES_SOURCE).filter((f) => f.endsWith('.jpg'));
    if (!fichiers.length) throw new Error('Aucune image dans scripts/demo/images. Lancez scripts/demo/genererImages.js.');
    fichiers.forEach((f) => fs.copyFileSync(path.join(IMAGES_SOURCE, f), path.join(dossier, `demo_${f}`)));
    const url = (f) => `${base}/demo_${f}`;
    const serie = (prefixe) => fichiers.filter((f) => f.startsWith(prefixe)).sort().map(url);
    return {
        fichiers: fichiers.map((f) => `demo_${f}`),
        enseignes: serie('enseigne_'),
        rectos: serie('cni_recto_'),
        versos: serie('cni_verso_'),
        qrs: serie('qr_'),
        paiements: serie('paiement_'),
    };
}

async function charger() {
    const volume = Math.max(200, Number(process.env.DEMO_VOLUME) || 4800);
    const existant = await collectionManifeste().findOne({ _id: 'demo' });
    if (existant) throw new Error('Un jeu de démonstration est déjà chargé. Lancez d’abord la purge.');
    const dejaLa = await Agent.countDocuments({ matricule: new RegExp(`^${PREFIXE_DEMO}`) });
    if (dejaLa) throw new Error(`${dejaLa} comptes ${PREFIXE_DEMO}* existent déjà. Lancez d’abord la purge.`);

    const territoires = await geo.listTerritoires();
    const kycDoc = await kyc.getReferentiel();
    const natures = naturesKyc(kycDoc);
    const img = copierImages();

    const secret = String(process.env.DEMO_MOT_DE_PASSE || '');
    const motDePasse = await bcrypt.hash(secret.length >= 8 ? secret : crypto.randomBytes(24).toString('hex'), 10);

    const maintenant = new Date();
    const debut = new Date(maintenant.getTime() - 365 * JOUR);
    debut.setUTCHours(0, 0, 0, 0);
    const avantDebut = new Date(debut.getTime() - 15 * JOUR);

    const agents = [];
    const pams = [];
    const eams = [];
    const equipes = [];
    let seqNni = 0;
    const nniDemo = () => `9${String(800000000 + (seqNni += 1)).padStart(9, '0')}`;
    const msisdnMembre = () => `22248${String(entier(0, 999999)).padStart(6, '0')}`;

    const compte = (matricule, role, extra = {}) => {
        const p = personne();
        const doc = {
            _id: new mongoose.Types.ObjectId(),
            matricule,
            motDePasse,
            nom: p.nom,
            prenom: p.prenom,
            role,
            affiliation: 'Démonstration',
            actif: true,
            habilitations: [],
            performance: { enrôlements: 0, validations: 0 },
            dateCreation: avantDebut,
            ...extra,
        };
        agents.push(doc);
        return doc;
    };

    const admin = { matricule: `${PREFIXE_DEMO}BACKOFFICE`, role: 'admin', prenom: 'Back-office', nom: 'Démo' };
    let lent = true;

    R.PAMS.forEach((def, i) => {
        const lieux = lieuxDeRegion(territoires, def.region);
        if (!lieux) {
            console.warn(`Wilaya « ${def.region} » absente du référentiel : ${def.nom} ignoré.`);
            return;
        }
        const n = String(i + 1).padStart(2, '0');
        const pam = {
            _id: new mongoose.Types.ObjectId(),
            nom: def.nom,
            zoneId: null,
            region: def.region,
            moughataa: def.moughataa,
            actif: true,
            createdAt: avantDebut,
            updatedAt: avantDebut,
        };
        pams.push(pam);
        const pamAgent = compte(`${PREFIXE_DEMO}PAM-${n}`, 'pam', { pamId: pam._id });
        const camAgent = compte(`${PREFIXE_DEMO}CAM-${n}`, 'cam', { pamId: pam._id });

        for (let s = 1; s <= 2; s += 1) {
            const samAgent = compte(`${PREFIXE_DEMO}SAM-${n}-${s}`, 'sam', { pamId: pam._id });
            const lenteur = lent ? 2.6 : entre(0.7, 1.3);
            lent = false;
            for (let e = 1; e <= 3; e += 1) {
                const lieu = lieux[(s * 3 + e) % lieux.length];
                const ouverture = chance(0.2) ? new Date(debut.getTime() + entier(30, 150) * JOUR) : debut;
                const eam = {
                    _id: new mongoose.Types.ObjectId(),
                    nom: `EAM ${lieu.commune} ${s}${e}`,
                    commune: lieu.commune,
                    pamId: pam._id,
                    samId: samAgent._id,
                    membres: [0, 1].map(() => {
                        const p = personne();
                        return { nom: p.nom, prenom: p.prenom, nni: nniDemo(), msisdn: msisdnMembre() };
                    }),
                    actif: true,
                    objectifJour: null,
                    createdAt: new Date(ouverture.getTime() - 3 * JOUR),
                    updatedAt: new Date(ouverture.getTime() - 3 * JOUR),
                };
                eams.push(eam);
                const agentEquipe = compte(`${PREFIXE_DEMO}EAM-${n}-${s}${e}`, 'aam', {
                    eamId: eam._id,
                    pamId: pam._id,
                    nom: eam.membres[0].nom,
                    prenom: eam.membres[0].prenom,
                    dateCreation: eam.createdAt,
                });
                equipes.push({
                    eam,
                    agent: agentEquipe,
                    sam: samAgent,
                    cam: camAgent,
                    pamAgent,
                    pam,
                    poids: def.poids * entre(0.45, 1.55),
                    lenteurSam: lenteur,
                    ouverture,
                    fin: null,
                    lieu,
                    centre: R.CENTRES[def.region] || [18.08, -15.97],
                });
            }
        }
    });

    if (!equipes.length) throw new Error('Aucun PAM de démonstration n’a pu être placé sur le référentiel géographique.');
    [equipes[4], equipes[equipes.length - 2]].filter(Boolean).forEach((eq) => {
        eq.fin = new Date(maintenant.getTime() - entier(35, 60) * JOUR);
    });

    const contactsPris = new Set(
        (await Merchant.find({ contact: /^22249/ }).select('contact').lean()).map((m) => m.contact)
    );
    let seqContact = 100000;
    const contact = () => {
        let c;
        do {
            seqContact += entier(1, 37);
            c = `22249${String(seqContact).slice(-6)}`;
        } while (contactsPris.has(c));
        contactsPris.add(c);
        return c;
    };

    const nniPris = new Set(await Merchant.distinct('operators.nni', { 'operators.nni': /^00/ }));
    let seqOperateur = 0;
    const nniOperateur = () => {
        let n;
        do {
            seqOperateur += 1;
            n = `00${String(seqOperateur).padStart(8, '0')}`;
        } while (nniPris.has(n));
        return n;
    };

    let seqCode = 0;
    const marchands = [];
    const evenements = [];
    const notifications = [];
    const recents = new Date(maintenant.getTime() - 4 * JOUR);

    const noter = (type, at, acteur, doc, detail) => {
        if (at >= recents && at <= maintenant) evenements.push({ type, at, acteur, doc, detail });
    };

    function simuler(eq, creeLe) {
        const taille = pondere([['Petit', 50], ['Moyen', 35], ['Gros', 15]]);
        const chaine = ['sam', ...(taille === 'Gros' ? ['cam'] : []), 'pam'];
        const validateur = { sam: eq.sam, cam: eq.cam, pam: eq.pamAgent };
        const indexEnseigne = entier(0, img.enseignes.length - 1);
        const nomEnseigne = (R.ENSEIGNES[indexEnseigne] || R.ENSEIGNES[0]).nom;
        const nature = choix(natures);
        const gerant = personne();
        const telephoneGerant = contact();
        const operateurs = [{ nom: gerant.nom, prenom: gerant.prenom, nni: nniOperateur(), telephone: telephoneGerant, createdAt: creeLe }];
        if (chance(0.25)) {
            const second = personne();
            operateurs.push({ nom: second.nom, prenom: second.prenom, nni: nniOperateur(), telephone: contact(), createdAt: creeLe });
        }
        const piece = entier(0, img.rectos.length - 1);
        const [lat, lng] = eq.centre;
        const ecart = eq.pam.region.startsWith('Nouakchott') ? 0.025 : 0.05;

        const doc = {
            _id: new mongoose.Types.ObjectId(),
            nom: nomEnseigne,
            secteur: nature.secteur,
            categorie: nature.categorie,
            typeCommerce: nature.typeCommerce,
            taille,
            region: eq.pam.region,
            ville: eq.lieu.moughataa,
            commune: eq.lieu.commune,
            localite: eq.lieu.localite,
            latitude: Number((lat + entre(-ecart, ecart)).toFixed(6)),
            longitude: Number((lng + entre(-ecart, ecart)).toFixed(6)),
            nomGerant: gerant.nom,
            prenomGerant: gerant.prenom,
            adresse: `Îlot ${choix(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])}, lot ${entier(1, 480)}, ${eq.lieu.commune}`,
            contact: telephoneGerant,
            pieceIdentite: { type: 'cni', cniRectoUrl: img.rectos[piece], cniVersoUrl: img.versos[piece] },
            photoEnseigneUrl: img.enseignes[indexEnseigne],
            agentRecruteurId: eq.agent._id,
            createdAt: creeLe,
            remuneration: { status: 'none' },
            operators: operateurs,
            validationHistorique: [{ etape: chaine[0], agentId: eq.agent._id, action: 'soumis', at: creeLe }],
        };
        if (taille !== 'Petit') {
            doc.nif = `DEMO-NIF-${String(marchands.length + 1).padStart(5, '0')}`;
            doc.rc = `DEMO-RC-${String(marchands.length + 1).padStart(5, '0')}`;
        }
        noter('Enrôlement', creeLe, eq.agent, doc, 'En validation terrain');

        const fige = (at, patch) => {
            Object.assign(doc, patch, { lastModifiedAt: at || creeLe });
            return doc;
        };

        let t = creeLe;
        let renvoiDeja = false;
        for (let i = 0; i < chaine.length; i += 1) {
            const etape = chaine[i];
            const mediane = { sam: 7, cam: 10, pam: 9 }[etape] * (etape === 'sam' ? eq.lenteurSam : 1);
            const suivant = heureOuvree(new Date(t.getTime() + duree(mediane)));
            if (suivant > maintenant) return fige(t, { statut: 'en attente', validationEtape: etape });
            const pRenvoi = ({ sam: 0.055, cam: 0.04, pam: 0.035 })[etape] * (renvoiDeja ? 0.4 : 1);
            if (chance(pRenvoi)) {
                const motif = choix(R.MOTIFS_RENVOI);
                doc.validationHistorique.push({ etape, agentId: validateur[etape]._id, action: 'rejete', at: suivant });
                noter('Renvoi à corriger (terrain)', suivant, validateur[etape], doc, `À corriger · ${motif}`);
                const correction = new Date(suivant.getTime() + duree(30, 0.6));
                if (chance(0.18) || correction > maintenant) {
                    notifications.push({
                        destinataireId: eq.agent._id,
                        sujet: 'correction',
                        merchantId: doc._id,
                        merchantNom: doc.nom,
                        motif,
                        lu: suivant < new Date(maintenant.getTime() - 5 * JOUR),
                        createdAt: suivant,
                        updatedAt: suivant,
                    });
                    return fige(suivant, { statut: 'rejeté', rejectionReason: `Rejeté, à corriger : ${motif}` });
                }
                renvoiDeja = true;
                t = heureOuvree(correction);
                doc.validationHistorique.push({ etape: chaine[0], agentId: eq.agent._id, action: 'soumis', at: t });
                noter('Correction du dossier', t, eq.agent, doc, 'En validation terrain');
                i = -1;
                continue;
            }
            doc.validationHistorique.push({ etape, agentId: validateur[etape]._id, action: 'valide', at: suivant });
            noter('Validation terrain', suivant, validateur[etape], doc, `Étape ${etape.toUpperCase()}`);
            t = suivant;
        }

        Object.assign(doc, {
            validatedBySupervisor: eq.pamAgent._id,
            validatedBySupervisorAt: t,
        });
        const finale = heureOuvree(new Date(t.getTime() + duree(16, 0.7)));
        if (finale > maintenant) return fige(t, { statut: 'validé_par_superviseur', validationEtape: 'admin' });

        if (chance(0.015)) {
            const motif = choix(R.MOTIFS_REJET_DEFINITIF);
            noter('Rejet définitif', finale, admin, doc, motif);
            return fige(finale, { statut: 'rejeté_définitivement', rejectionReason: motif, validationEtape: undefined });
        }
        if (chance(0.025)) {
            const motif = choix(R.MOTIFS_RENVOI);
            doc.validationHistorique.push({ etape: 'admin', action: 'rejete', at: finale });
            noter('Renvoi à corriger (back-office)', finale, admin, doc, motif);
            return fige(finale, { statut: 'rejeté', rejectionReason: `Rejeté, à corriger : ${motif}`, validationEtape: undefined });
        }

        seqCode += 1;
        Object.assign(doc, {
            statut: 'cree',
            validationEtape: 'admin',
            validatedAt: finale,
            shortCode: `DEMO${String(seqCode).padStart(5, '0')}`,
            cpsIntegration: { status: 'success', lastAttemptAt: finale, error: '' },
        });
        noter('Validation finale', finale, admin, doc, 'Créé');

        const livraison = heureOuvree(new Date(finale.getTime() + duree(20, 0.6)));
        if (livraison > maintenant || chance(0.02)) return fige(finale, {});
        noter('Livraison QR', livraison, eq.agent, doc, 'Livré');
        return fige(livraison, {
            statut: 'livré',
            deliveredAt: livraison,
            deliveredBy: eq.agent._id,
            qrCodePhotoUrl: choix(img.qrs),
            paymentTestPhotoUrl: choix(img.paiements),
        });
    }

    const parJour = volume / 365;
    for (let j = 0; j < 366; j += 1) {
        const jour = new Date(debut.getTime() + j * JOUR);
        if (jour > maintenant) break;
        const progression = j / 365;
        const croissance = 0.45 + 1.1 * progression;
        const semaine = { 5: 0.45, 6: 0.85 }[jour.getUTCDay()] || 1.08;
        const actives = equipes.filter((eq) => eq.ouverture <= jour && (!eq.fin || eq.fin > jour));
        const poidsTotal = equipes.reduce((s, eq) => s + eq.poids, 0);
        actives.forEach((eq) => {
            const lambda = parJour * croissance * semaine * (eq.poids / poidsTotal);
            const n = poisson(lambda);
            for (let k = 0; k < n; k += 1) {
                const creeLe = new Date(jour.getTime() + (8 + entre(0, 11)) * HEURE);
                if (creeLe > maintenant) continue;
                marchands.push(simuler(eq, creeLe));
            }
        });
    }

    const docsMarchands = marchands.map((m) => {
        const modele = new Merchant(m);
        const erreur = modele.validateSync();
        if (erreur) throw new Error(`Marchand démo invalide : ${erreur.message}`);
        return modele.toObject({ transform: false, virtuals: false });
    });

    await collectionManifeste().insertOne({
        _id: 'demo',
        chargeLe: maintenant,
        volume,
        pams: pams.map((p) => p._id),
        agents: agents.map((a) => a._id),
        eams: eams.map((e) => e._id),
        fichiers: img.fichiers,
        objectif: { cree: false },
    });

    await Pam.collection.insertMany(pams);
    await Agent.collection.insertMany(agents);
    await Eam.collection.insertMany(eams);
    for (let i = 0; i < docsMarchands.length; i += 1000) {
        await Merchant.collection.insertMany(docsMarchands.slice(i, i + 1000), { ordered: false });
    }
    if (notifications.length) await Notification.collection.insertMany(notifications);

    const recentsCrees = marchands
        .filter((m) => m.createdAt >= new Date(maintenant.getTime() - 25 * JOUR))
        .sort((a, b) => b.createdAt - a.createdAt);
    const alertes = [];
    for (let i = 0; i + 1 < recentsCrees.length && alertes.length < 6; i += 1) {
        const a = recentsCrees[i];
        const b = recentsCrees.find((m) => m !== a && m.photoEnseigneUrl === a.photoEnseigneUrl
            && !alertes.some((x) => [String(x.merchantId), String(x.autreMerchantId)].includes(String(m._id))));
        if (!b) continue;
        const ouverte = alertes.length < 4;
        const quand = new Date(Math.max(a.createdAt, b.createdAt) + 2 * HEURE);
        alertes.push({
            merchantId: a._id,
            autreMerchantId: b._id,
            kind: 'enseigne',
            score: Number(entre(0.9, 0.99).toFixed(3)),
            statut: ouverte ? 'ouverte' : 'ecartee',
            bitsA: '',
            bitsB: '',
            ecarteeAt: ouverte ? null : new Date(quand.getTime() + 20 * HEURE),
            createdAt: quand,
            updatedAt: quand,
        });
    }
    if (alertes.length) await AlerteFraude.collection.insertMany(alertes);

    const logs = evenements
        .sort((a, b) => a.at - b.at)
        .map((ev) => ({
            matricule: ev.acteur.matricule,
            role: ev.acteur.role,
            acteur: [ev.acteur.prenom, ev.acteur.nom].filter(Boolean).join(' '),
            action: ev.type,
            outcome: 'succes',
            statusCode: 200,
            cible: ev.doc.nom,
            cibleId: String(ev.doc._id),
            detail: ev.detail,
            ipAddress: '0.0.0.0',
            userAgent: AGENT_LOG,
            createdAt: ev.at,
        }));
    if (logs.length) await Log.collection.insertMany(logs);

    const objectif = await poserObjectif(marchands, equipes.length, pams.length, maintenant);

    await collectionManifeste().updateOne({ _id: 'demo' }, { $set: { objectif } });

    const parStatut = {};
    marchands.forEach((m) => { parStatut[m.statut] = (parStatut[m.statut] || 0) + 1; });
    console.log('Jeu de démonstration chargé.');
    console.log(`  ${pams.length} PAM, ${agents.length} comptes ${PREFIXE_DEMO}*, ${eams.length} équipes`);
    console.log(`  ${marchands.length} marchands du ${debut.toISOString().slice(0, 10)} au ${maintenant.toISOString().slice(0, 10)}`);
    Object.entries(parStatut).forEach(([statut, n]) => console.log(`    ${statut.padEnd(24)} ${n}`));
    console.log(`  ${alertes.length} alertes anti-fraude, ${notifications.length} notifications, ${logs.length} lignes d’activité`);
    console.log(`  Objectif : ${objectif.cree ? 'posé pour la démonstration' : 'objectif existant conservé'}`);
    if (secret.length < 8) console.log('  Comptes démo non connectables (DEMO_MOT_DE_PASSE absent).');
}

/** La cible du back-office vaut pour chaque PAM ; le pilotage la multiplie par le nombre de PAM. */
async function poserObjectif(marchands, nbEquipes, nbPams, maintenant) {
    const actuel = await ObjectifCible.findOne({ cle: 'principal' }).lean();
    const vide = !actuel || [actuel.mois, actuel.semestre, actuel.annee].every((v) => v === null || v === undefined);
    if (!vide) return { cree: false };

    const depuis = new Date(maintenant.getTime() - 90 * JOUR);
    const crees = marchands.filter((m) => m.validatedAt && m.validatedAt >= depuis).length;
    const enroles = marchands.filter((m) => m.createdAt >= new Date(maintenant.getTime() - 30 * JOUR)).length;
    const arrondi = (n) => Math.max(10, Math.round(n / 10) * 10);
    const pamsActifs = await Pam.countDocuments({ actif: { $ne: false } });
    const mois = arrondi((crees / 3 / Math.max(1, pamsActifs, nbPams)) * 1.1);
    const jour = Math.max(1, Math.round((enroles / 26 / Math.max(1, nbEquipes)) * 1.3));
    await ObjectifCible.findOneAndUpdate(
        { cle: 'principal' },
        { $set: { indicateur: 'crees', mois, semestre: mois * 6, annee: mois * 12, jour } },
        { upsert: true }
    );
    await Eam.updateMany({}, { $set: { objectifJour: jour } });
    return { cree: true, precedent: actuel || null };
}

async function purger() {
    const manifeste = await collectionManifeste().findOne({ _id: 'demo' });
    const parPrefixe = await Agent.find({ matricule: new RegExp(`^${PREFIXE_DEMO}`) }).select('_id').lean();
    const agentIds = [...new Map(
        [...((manifeste && manifeste.agents) || []), ...parPrefixe.map((a) => a._id)].map((id) => [String(id), id])
    ).values()];
    const merchantIds = await Merchant.find({ agentRecruteurId: { $in: agentIds } }).distinct('_id');

    const bilan = {
        alertes: (await AlerteFraude.deleteMany({
            $or: [{ merchantId: { $in: merchantIds } }, { autreMerchantId: { $in: merchantIds } }],
        })).deletedCount,
        empreintes: (await EmpreinteImage.deleteMany({ merchantId: { $in: merchantIds } })).deletedCount,
        notifications: (await Notification.deleteMany({
            $or: [{ merchantId: { $in: merchantIds } }, { destinataireId: { $in: agentIds } }],
        })).deletedCount,
        marchands: (await Merchant.deleteMany({ _id: { $in: merchantIds } })).deletedCount,
        equipes: (await Eam.deleteMany({ _id: { $in: (manifeste && manifeste.eams) || [] } })).deletedCount,
        pams: (await Pam.deleteMany({ _id: { $in: (manifeste && manifeste.pams) || [] } })).deletedCount,
        comptes: (await Agent.deleteMany({ _id: { $in: agentIds } })).deletedCount,
        activite: (await Log.deleteMany({
            $or: [{ userAgent: AGENT_LOG }, { matricule: new RegExp(`^${PREFIXE_DEMO}`) }],
        })).deletedCount,
    };

    if (manifeste && manifeste.objectif && manifeste.objectif.cree) {
        const precedent = manifeste.objectif.precedent;
        if (precedent) {
            const { _id, __v, createdAt, updatedAt, ...valeurs } = precedent;
            await ObjectifCible.updateOne({ cle: 'principal' }, { $set: valeurs });
            await Eam.updateMany({}, { $set: { objectifJour: valeurs.jour ?? null } });
        } else {
            await ObjectifCible.deleteOne({ cle: 'principal' });
            await Eam.updateMany({}, { $set: { objectifJour: null } });
        }
        bilan.objectif = 'remis comme avant';
    }

    let fichiers = 0;
    try {
        const dossier = images.uploadDirectory();
        fs.readdirSync(dossier).filter((f) => f.startsWith('demo_')).forEach((f) => {
            fs.unlinkSync(path.join(dossier, f));
            fichiers += 1;
        });
    } catch (err) {
        console.warn(`Images non supprimées : ${err.message}`);
    }
    bilan.images = fichiers;

    await collectionManifeste().deleteOne({ _id: 'demo' });
    console.log('Jeu de démonstration retiré.');
    Object.entries(bilan).forEach(([cle, n]) => console.log(`  ${cle.padEnd(14)} ${n}`));
}

async function main() {
    const action = process.argv[2];
    if (!['charger', 'purger'].includes(action)) {
        throw new Error('Usage : node scripts/demoData.js charger | purger');
    }
    if (process.env.CONFIRM_DEMO !== 'OUI') {
        throw new Error('Confirmez avec CONFIRM_DEMO=OUI.');
    }
    if (!process.env.MONGO_URI) throw new Error('MONGO_URI est requis.');
    await mongoose.connect(process.env.MONGO_URI);
    try {
        if (action === 'charger') await charger();
        else await purger();
    } finally {
        await mongoose.disconnect();
    }
}

main().catch((err) => {
    console.error(`Échec : ${err.message}`);
    process.exitCode = 1;
});
