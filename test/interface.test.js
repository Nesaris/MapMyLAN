// Calculs de l'interface qui se vérifient sans navigateur : les créneaux du
// graphe « Appareils vus » et le tracé des liaisons de l'arborescence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { creneaux, plafond } from '../web/lib/creneaux.js';
import { disposerEnArbre, courbeArbre } from '../web/lib/topologie-arbre.js';
import { disposerParZones, vlanDe } from '../web/lib/topologie-auto.js';

const H = 3_600_000;
const iso = ms => new Date(ms).toISOString();

test('créneaux : vus par plage puis additionnés, nouveaux à leur première apparition, créneau sans balayage vide', () => {
  const maintenant = Date.UTC(2026, 0, 2, 12);
  const balayages = [
    { subnet: '198.51.100.0/24', hostsFound: 6, startedAt: iso(maintenant - 2.5 * H) },
    { subnet: '198.51.100.0/24', hostsFound: 8, startedAt: iso(maintenant - 2.2 * H) },
    { subnet: '203.0.113.0/24', hostsFound: 3, startedAt: iso(maintenant - 2.1 * H) },
    { subnet: '198.51.100.0/24', hostsFound: 9, startedAt: iso(maintenant - 30 * H) },
  ];
  const appareils = [{ firstSeen: iso(maintenant - 2.4 * H) }, { firstSeen: iso(maintenant - 2.3 * H) }, { firstSeen: iso(maintenant - 50 * H) }];
  const c = creneaux(balayages, appareils, '24h', maintenant);
  assert.equal(c.length, 24);
  const plein = c[21];
  assert.equal(plein.vus, 11, '8 sur la première plage, 3 sur la seconde');
  assert.equal(plein.nouveaux, 2);
  assert.equal(plein.connus, 9);
  assert.equal(c.filter(x => x.vus !== null).length, 1, 'le balayage d’il y a 30 h est hors période');
  assert.equal(c[22].vus, null);
  assert.equal(c[22].connus, 0);
  assert.equal(creneaux([], [], '7d', maintenant).length, 28);
  assert.equal(creneaux([], [], '30d', maintenant).length, 30);
});

test('plafond : rond, divisible en quatre, jamais sous 4', () => {
  assert.equal(plafond(0), 4);
  assert.equal(plafond(4), 4);
  assert.equal(plafond(11), 12);
  assert.equal(plafond(13), 16);
});

test('arborescence : racine rendue, courbe horizontale aux deux bouts, du père vers le fils', () => {
  const appareils = [
    { id: 'r', type: 'router', isMainRouter: true, ip: '192.0.2.1' },
    { id: 'c', type: 'switch', ip: '192.0.2.2' },
    { id: 'p', type: 'computer', ip: '192.0.2.10' },
  ];
  const { positions, rattachements, racine } = disposerEnArbre(appareils, []);
  assert.equal(racine, 'r');
  assert.equal(rattachements.c, 'r');
  assert.ok(positions.c.x > positions.r.x);
  assert.equal(courbeArbre({ x: 0, y: 0 }, { x: 100, y: 50 }, 10), 'M10 0C50 0 50 50 90 50');
  assert.equal(courbeArbre({ x: 100, y: 50 }, { x: 0, y: 0 }, 10), 'M10 0C50 0 50 50 90 50', 'le tracé part toujours de la gauche');
  assert.deepEqual(disposerEnArbre([]), { positions: {}, rattachements: {}, racine: null });
});

test('automatique : cœur du réseau en haut, une zone par VLAN, le reste par sous-réseau, sans chevauchement', () => {
  const vlans = [{ id: 10, name: 'LAN', subnet: '192.168.10.0/24', color: '#1B2AFF' }, { id: 20, name: 'IoT', subnet: '192.168.20.0/24', color: '#10B981' }];
  const d = (id, type, ip, extra = {}) => ({ id, type, ip, ...extra });
  const parc = [
    d('r', 'router', '192.168.10.1', { isMainRouter: true }), d('sw', 'switch', '192.168.10.2'), d('ap', 'ap', '192.168.10.3'),
    d('nas', 'nas', '192.168.10.20'), d('pc', 'laptop', '192.168.10.40'), d('tel', 'phone', '192.168.10.41'),
    d('cam', 'camera', '192.168.20.60'), d('lampe', 'iot', '192.168.20.61'), d('fiche', 'iot', '198.51.100.5', { vlan: 20 }),
    d('autre', 'unknown', '172.16.4.9'), d('nu', 'unknown', ''),
  ];
  const { positions, zones } = disposerParZones(parc, vlans);
  assert.deepEqual(zones.map(z => z.name), ['Cœur du réseau', 'VLAN 10 · LAN', 'VLAN 20 · IoT', 'Réseau 172.16.4.0/24', 'Sans adresse']);
  assert.equal(Object.keys(positions).length, parc.length, 'chaque appareil a sa place');
  const zoneDe = id => zones.find(z => { const q = positions[id]; return q.x > z.x && q.x < z.x + z.width && q.y > z.y && q.y < z.y + z.height; })?.name;
  assert.equal(zoneDe('r'), 'Cœur du réseau'); assert.equal(zoneDe('ap'), 'Cœur du réseau');
  assert.equal(zoneDe('nas'), 'VLAN 10 · LAN'); assert.equal(zoneDe('cam'), 'VLAN 20 · IoT');
  assert.equal(zoneDe('fiche'), 'VLAN 20 · IoT', 'le VLAN de la fiche prime sur l’adresse');
  assert.equal(vlanDe({ ip: '192.168.20.9' }, vlans).id, 20);
  // Le serveur avant le poste, le poste avant le mobile.
  assert.ok(positions.nas.x < positions.pc.x && positions.pc.x < positions.tel.x);
  // Le cœur au-dessus de tout le reste ; aucune zone n'en chevauche une autre.
  const coeur = zones[0];
  for (const z of zones.slice(1)) assert.ok(z.y >= coeur.y + coeur.height);
  for (const a of zones) for (const b of zones) if (a !== b) assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.name} / ${b.name}`);
  assert.deepEqual(disposerParZones([], vlans), { positions: {}, zones: [] });
});
