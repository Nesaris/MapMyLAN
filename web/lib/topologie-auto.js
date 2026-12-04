// Disposition « automatique » de la carte : des zones posées toutes seules.
//
// L'ossature (pare-feu, routeurs, commutateurs, bornes) forme le cœur du
// réseau, en haut. En dessous, une zone par VLAN — son nom, sa couleur —, où
// tombent les appareils de ce VLAN : celui que leur fiche déclare, sinon celui
// dont le sous-réseau contient leur adresse. Ce qui n'appartient à aucun VLAN
// connu est rangé par sous-réseau (/24), et ce qui n'a pas d'adresse, à part.
// Dans une zone, les serveurs d'abord, puis les postes, les mobiles, les objets
// connectés et l'inconnu, chaque fois dans l'ordre des adresses.
//
// Comme l'arborescence, le module ne dessine rien : il rend des coordonnées et
// des rectangles, se recalcule à chaque relevé, et se vérifie tout seul.
import { estInfra } from './topologie-arbre.js';
import { enEntier } from './adresses.js';

/** Un nœud est dessiné à 2,2× : 81 au-dessus de son centre (la plaque), 180
 *  en dessous (genre, nom, adresse), environ 300 de large avec un nom long. */
export const CELLULE_X = 330;
export const CELLULE_Y = 330;
export const TETE_ZONE = 96;        // le nom de la zone, au-dessus des plaques
export const BORD_ZONE = 28;
export const ECART_ZONES = 64;
export const LARGEUR_RANGEE = 3000; // au-delà, les zones passent à la ligne
const COLONNES_MAX = 6;
const HAUT_PLAQUE = 81;

const COULEUR_COEUR = '#94a3b8';
const COULEURS_RESEAU = ['#38bdf8', '#a78bfa', '#34d399', '#fb923c', '#f472b6', '#fbbf24', '#22d3ee', '#84cc16'];

/** Le VLAN d'un appareil : celui de sa fiche, sinon celui qui contient son adresse. */
export function vlanDe(d, vlans) {
  if (d.vlan != null) {
    const v = vlans.find(x => Number(x.id) === Number(d.vlan));
    if (v) return v;
  }
  const ip = enEntier(d.ip);
  if (ip === null) return null;
  for (const v of vlans) if (contient(v.subnet, ip)) return v;
  return null;
}

function contient(cidr, ip) {
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(String(cidr || '').trim());
  if (!m) return false;
  const base = enEntier(m[1]), bits = Number(m[2]);
  if (base === null || bits > 32) return false;
  const masque = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((ip & masque) >>> 0) === ((base & masque) >>> 0);
}

const segment = ip => { const m = /^(\d+\.\d+\.\d+)\.\d+$/.exec(String(ip || '')); return m ? `${m[1]}.0/24` : null; };
const octets = ip => enEntier(ip) ?? Number.MAX_SAFE_INTEGER;

/** Ordre dans une zone : serveurs, postes, mobiles, objets connectés, le reste. */
function rangFeuille(d) {
  const t = String(d.customType || d.type || '').toLowerCase();
  if (['server', 'nas', 'vm', 'docker', 'container', 'hypervisor'].includes(t)) return 0;
  if (['pc', 'desktop', 'laptop', 'workstation', 'computer'].includes(t)) return 1;
  if (['phone', 'tablet', 'mobile'].includes(t)) return 2;
  if (['iot', 'camera', 'printer', 'tv', 'media', 'speaker', 'console'].includes(t)) return 3;
  return 4;
}
function rangOssature(d) {
  if (d.isMainRouter) return 0;
  const t = String(d.customType || d.type || '').toLowerCase();
  return { firewall: 1, router: 2, gateway: 2, switch: 3, ap: 4, accesspoint: 4 }[t] ?? 5;
}

/**
 * appareils : la liste du parc ; vlans : ceux connus de MapMyLAN.
 * Rend { positions: { [id]: {x, y} }, zones: [{ id, name, color, x, y, width, height, compte }] }.
 */
export function disposerParZones(appareils, vlans = []) {
  const coeur = [], groupes = new Map();
  for (const d of appareils) {
    if (estInfra(d)) { coeur.push(d); continue; }
    const v = vlanDe(d, vlans);
    const seg = v ? null : segment(d.ip);
    const cle = v ? `vlan:${v.id}` : seg ? `reseau:${seg}` : 'sans-adresse';
    if (!groupes.has(cle)) {
      groupes.set(cle, v
        ? { cle, ordre: [0, Number(v.id)], nom: `VLAN ${v.id} · ${v.name}`, couleur: v.color || COULEURS_RESEAU[0], items: [] }
        : seg ? { cle, ordre: [1, octets(seg.split('/')[0])], nom: `Réseau ${seg}`, couleur: null, items: [] }
          : { cle, ordre: [2, 0], nom: 'Sans adresse', couleur: COULEUR_COEUR, items: [] });
    }
    groupes.get(cle).items.push(d);
  }
  const liste = [...groupes.values()].sort((a, b) => a.ordre[0] - b.ordre[0] || a.ordre[1] - b.ordre[1]);
  let iCouleur = 0;
  for (const g of liste) {
    if (!g.couleur) g.couleur = COULEURS_RESEAU[iCouleur++ % COULEURS_RESEAU.length];
    g.items.sort((a, b) => rangFeuille(a) - rangFeuille(b) || octets(a.ip) - octets(b.ip));
  }
  coeur.sort((a, b) => rangOssature(a) - rangOssature(b) || octets(a.ip) - octets(b.ip));

  const positions = {}, zones = [];
  // Taille d'une zone pour n appareils : plutôt large que haute.
  const forme = (n, max = COLONNES_MAX) => {
    const colonnes = Math.max(1, Math.min(n, max, Math.ceil(Math.sqrt(n * 2))));
    return { colonnes, rangees: Math.ceil(n / colonnes), largeur: colonnes * CELLULE_X + 2 * BORD_ZONE, hauteur: TETE_ZONE + Math.ceil(n / colonnes) * CELLULE_Y };
  };
  const poser = (g, x, y, f) => {
    zones.push({ id: `auto:${g.cle}`, name: g.nom, color: g.couleur, x, y, width: f.largeur, height: f.hauteur, compte: g.items.length, auto: true });
    g.items.forEach((d, i) => {
      const c = i % f.colonnes, r = Math.floor(i / f.colonnes);
      positions[d.id] = { x: x + BORD_ZONE + CELLULE_X / 2 + c * CELLULE_X, y: y + TETE_ZONE + HAUT_PLAQUE + r * CELLULE_Y };
    });
  };

  // Le cœur, en haut et centré ; les zones dessous, rangée par rangée, chaque rangée centrée.
  let y = 0;
  const centre = LARGEUR_RANGEE / 2;
  if (coeur.length) {
    const f = forme(coeur.length, 8);
    poser({ cle: 'coeur', nom: 'Cœur du réseau', couleur: COULEUR_COEUR, items: coeur }, centre - f.largeur / 2, y, f);
    y += f.hauteur + ECART_ZONES;
  }
  let rangee = [], largeurRangee = 0;
  const viderRangee = () => {
    if (!rangee.length) return;
    let x = centre - largeurRangee / 2;
    const haut = Math.max(...rangee.map(r => r.f.hauteur));
    for (const { g, f } of rangee) { poser(g, x, y, f); x += f.largeur + ECART_ZONES; }
    y += haut + ECART_ZONES;
    rangee = []; largeurRangee = 0;
  };
  for (const g of liste) {
    const f = forme(g.items.length);
    const ajout = (rangee.length ? ECART_ZONES : 0) + f.largeur;
    if (rangee.length && largeurRangee + ajout > LARGEUR_RANGEE) viderRangee();
    largeurRangee += (rangee.length ? ECART_ZONES : 0) + f.largeur;
    rangee.push({ g, f });
  }
  viderRangee();
  return { positions, zones };
}
