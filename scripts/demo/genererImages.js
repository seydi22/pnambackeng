/**
 * Produit les images fictives du jeu de démonstration dans scripts/demo/images.
 * À lancer une fois sur un poste qui a des polices (Windows, macOS) :
 *   node scripts/demo/genererImages.js
 * Les images portent toutes la mention SPÉCIMEN FICTIF.
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { ENSEIGNES } = require('./referentiel');

const SORTIE = path.join(__dirname, 'images');

function echapper(texte) {
    return String(texte).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function filigrane(largeur, hauteur, taille = 64) {
    return `<text x="${largeur / 2}" y="${hauteur / 2}" text-anchor="middle" dominant-baseline="middle"
      transform="rotate(-24 ${largeur / 2} ${hauteur / 2})" font-family="Arial, Helvetica, sans-serif"
      font-size="${taille}" font-weight="800" fill="#dc2626" fill-opacity="0.28" letter-spacing="6">SPÉCIMEN FICTIF</text>`;
}

function enseigne({ nom, couleur, fond }, index) {
    const l = 960;
    const h = 720;
    const rayures = Array.from({ length: 12 }, (_, i) => (
        `<rect x="${i * 80}" y="250" width="40" height="70" fill="${i % 2 ? '#ffffff' : couleur}"/>`
    )).join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${l}" height="${h}">
      <defs>
        <linearGradient id="ciel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#bfdcf3"/><stop offset="1" stop-color="#eaf3fb"/>
        </linearGradient>
        <linearGradient id="sol" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#e9d3a8"/><stop offset="1" stop-color="#d4b483"/>
        </linearGradient>
      </defs>
      <rect width="${l}" height="${h}" fill="url(#ciel)"/>
      <rect y="600" width="${l}" height="120" fill="url(#sol)"/>
      <rect x="40" y="120" width="${l - 80}" height="490" fill="${fond}" stroke="#9a8a70" stroke-width="4"/>
      <rect x="40" y="120" width="${l - 80}" height="130" fill="${couleur}"/>
      <text x="${l / 2}" y="200" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="58"
        font-weight="800" fill="#ffffff">${echapper(nom)}</text>
      ${rayures}
      <rect x="110" y="360" width="250" height="240" fill="#5b4636" stroke="#3b2d22" stroke-width="6"/>
      <rect x="420" y="360" width="440" height="170" fill="#cfe6f5" stroke="#6b7c8c" stroke-width="6"/>
      <line x1="640" y1="360" x2="640" y2="530" stroke="#6b7c8c" stroke-width="6"/>
      <rect x="440" y="440" width="70" height="80" fill="${couleur}" fill-opacity="0.7"/>
      <rect x="530" y="460" width="60" height="60" fill="#f59e0b" fill-opacity="0.8"/>
      <rect x="660" y="430" width="80" height="90" fill="#16a34a" fill-opacity="0.6"/>
      <rect x="760" y="455" width="80" height="65" fill="#0063a8" fill-opacity="0.6"/>
      <rect x="600" y="545" width="220" height="40" rx="6" fill="#f36b21"/>
      <text x="710" y="573" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22"
        font-weight="700" fill="#fff">Moov Money ici</text>
      <text x="30" y="${h - 24}" font-family="Arial, Helvetica, sans-serif" font-size="20" fill="#5b4636">Photo démo n° ${index + 1}</text>
      ${filigrane(l, h, 70)}
    </svg>`;
}

function cniRecto(index) {
    const l = 1012;
    const h = 638;
    const teinte = ['#dbeafe', '#dcfce7', '#fef3c7', '#ede9fe'][index % 4];
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${l}" height="${h}">
      <rect width="${l}" height="${h}" rx="36" fill="${teinte}" stroke="#64748b" stroke-width="4"/>
      <rect x="0" y="0" width="${l}" height="110" rx="36" fill="#0f5132"/>
      <rect x="0" y="70" width="${l}" height="40" fill="#0f5132"/>
      <text x="${l / 2}" y="52" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="30"
        font-weight="800" fill="#facc15">RÉPUBLIQUE FICTIVE DE DÉMONSTRATION</text>
      <text x="${l / 2}" y="92" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="22"
        fill="#ffffff">Carte d’identité de test · sans valeur</text>
      <rect x="50" y="150" width="250" height="310" rx="14" fill="#cbd5e1"/>
      <circle cx="175" cy="255" r="70" fill="#94a3b8"/>
      <path d="M70 460 C80 360 270 360 280 460 Z" fill="#94a3b8"/>
      <g font-family="Arial, Helvetica, sans-serif" fill="#1f2937">
        <text x="340" y="190" font-size="22" fill="#64748b">Nom</text>
        <text x="340" y="225" font-size="34" font-weight="700">SPÉCIMEN</text>
        <text x="340" y="275" font-size="22" fill="#64748b">Prénom</text>
        <text x="340" y="310" font-size="34" font-weight="700">FICTIF ${index + 1}</text>
        <text x="340" y="360" font-size="22" fill="#64748b">Né le</text>
        <text x="340" y="392" font-size="28">01/01/1990</text>
        <text x="640" y="360" font-size="22" fill="#64748b">N° de test</text>
        <text x="640" y="392" font-size="28">0000-${String(index + 1).padStart(4, '0')}</text>
        <text x="340" y="442" font-size="22" fill="#64748b">Lieu</text>
        <text x="340" y="474" font-size="28">Ville de démonstration</text>
      </g>
      <rect x="50" y="520" width="${l - 100}" height="70" rx="10" fill="#ffffff" fill-opacity="0.6"/>
      <text x="${l / 2}" y="565" text-anchor="middle" font-family="Courier New, monospace" font-size="26"
        fill="#334155">DOCUMENT FICTIF · NE PAS UTILISER</text>
      ${filigrane(l, h, 76)}
    </svg>`;
}

function cniVerso(index) {
    const l = 1012;
    const h = 638;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${l}" height="${h}">
      <rect width="${l}" height="${h}" rx="36" fill="#f1f5f9" stroke="#64748b" stroke-width="4"/>
      <g font-family="Arial, Helvetica, sans-serif" fill="#1f2937">
        <text x="60" y="90" font-size="22" fill="#64748b">Adresse</text>
        <text x="60" y="125" font-size="30">Quartier de démonstration, lot ${index + 10}</text>
        <text x="60" y="185" font-size="22" fill="#64748b">Délivrée le</text>
        <text x="60" y="220" font-size="30">01/01/2024</text>
        <text x="520" y="185" font-size="22" fill="#64748b">Expire le</text>
        <text x="520" y="220" font-size="30">01/01/2034</text>
      </g>
      <rect x="60" y="260" width="180" height="120" rx="8" fill="#e2e8f0" stroke="#94a3b8"/>
      <text x="150" y="328" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="18" fill="#64748b">empreinte</text>
      <rect x="40" y="430" width="${l - 80}" height="170" rx="8" fill="#ffffff"/>
      <g font-family="Courier New, monospace" font-size="34" fill="#0f172a" letter-spacing="2">
        <text x="60" y="485">IDDEMO&lt;&lt;SPECIMEN&lt;&lt;FICTIF&lt;&lt;&lt;&lt;&lt;&lt;</text>
        <text x="60" y="530">0000${String(index + 1).padStart(4, '0')}&lt;&lt;DEMO&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</text>
        <text x="60" y="575">&lt;&lt;&lt;SANS&lt;VALEUR&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</text>
      </g>
      ${filigrane(l, h, 76)}
    </svg>`;
}

function qr(index) {
    const n = 25;
    const c = 22;
    const marge = 60;
    const taille = n * c + marge * 2;
    let graine = 97 + index * 31;
    const alea = () => {
        graine = (graine * 1103515245 + 12345) % 2147483648;
        return graine / 2147483648;
    };
    const cases = [];
    const coin = (x, y) => x < 7 && y < 7;
    for (let y = 0; y < n; y += 1) {
        for (let x = 0; x < n; x += 1) {
            if (coin(x, y) || coin(n - 1 - x, y) || coin(x, n - 1 - y)) continue;
            if (alea() > 0.52) cases.push(`<rect x="${marge + x * c}" y="${marge + y * c}" width="${c}" height="${c}"/>`);
        }
    }
    const repere = (x, y) => `
      <rect x="${marge + x * c}" y="${marge + y * c}" width="${7 * c}" height="${7 * c}" fill="#000"/>
      <rect x="${marge + (x + 1) * c}" y="${marge + (y + 1) * c}" width="${5 * c}" height="${5 * c}" fill="#fff"/>
      <rect x="${marge + (x + 2) * c}" y="${marge + (y + 2) * c}" width="${3 * c}" height="${3 * c}" fill="#000"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${taille}" height="${taille + 90}">
      <rect width="${taille}" height="${taille + 90}" fill="#ffffff"/>
      <g fill="#000">${cases.join('')}</g>
      ${repere(0, 0)}${repere(n - 7, 0)}${repere(0, n - 7)}
      <text x="${taille / 2}" y="${taille + 55}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif"
        font-size="30" font-weight="700" fill="#f36b21">QR marchand de démonstration</text>
      ${filigrane(taille, taille, 56)}
    </svg>`;
}

function recu(index) {
    const l = 720;
    const h = 1100;
    const montant = [100, 200, 500, 50, 150, 300][index % 6];
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${l}" height="${h}">
      <rect width="${l}" height="${h}" fill="#f8fafc"/>
      <rect x="0" y="0" width="${l}" height="160" fill="#0063a8"/>
      <text x="${l / 2}" y="95" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="40"
        font-weight="800" fill="#ffffff">Moov Money · test</text>
      <circle cx="${l / 2}" cy="300" r="80" fill="#16a34a"/>
      <path d="M${l / 2 - 38} 300 l26 28 l52 -58" stroke="#fff" stroke-width="16" fill="none" stroke-linecap="round"/>
      <g font-family="Arial, Helvetica, sans-serif" text-anchor="middle">
        <text x="${l / 2}" y="440" font-size="34" font-weight="700" fill="#0f172a">Paiement de test réussi</text>
        <text x="${l / 2}" y="520" font-size="64" font-weight="800" fill="#0f172a">${montant} MRU</text>
        <text x="${l / 2}" y="600" font-size="26" fill="#64748b">Transaction DEMO-${String(index + 1).padStart(6, '0')}</text>
        <text x="${l / 2}" y="650" font-size="26" fill="#64748b">Opération fictive, aucun débit</text>
      </g>
      ${filigrane(l, h, 58)}
    </svg>`;
}

async function ecrire(nom, svg) {
    await sharp(Buffer.from(svg)).jpeg({ quality: 78, mozjpeg: true }).toFile(path.join(SORTIE, nom));
}

async function main() {
    fs.mkdirSync(SORTIE, { recursive: true });
    for (let i = 0; i < ENSEIGNES.length; i += 1) {
        await ecrire(`enseigne_${String(i + 1).padStart(2, '0')}.jpg`, enseigne(ENSEIGNES[i], i));
    }
    for (let i = 0; i < 12; i += 1) {
        await ecrire(`cni_recto_${String(i + 1).padStart(2, '0')}.jpg`, cniRecto(i));
        await ecrire(`cni_verso_${String(i + 1).padStart(2, '0')}.jpg`, cniVerso(i));
    }
    for (let i = 0; i < 6; i += 1) {
        await ecrire(`qr_${String(i + 1).padStart(2, '0')}.jpg`, qr(i));
        await ecrire(`paiement_${String(i + 1).padStart(2, '0')}.jpg`, recu(i));
    }
    console.log(`Images écrites dans ${SORTIE}`);
}

main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
});
