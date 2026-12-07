// Testmodell mit allen Formen und Materialien (nach Modell-JSON v1)
export const ALLE_FORMEN = {
  version: 1, name: 'Testflieger', beschreibung: 'Alle Formen', groesse: 0.4,
  teile: [
    { name: 'Rumpf', gruppe: 'Rumpf', form: 'zylinder', pos: [0, 0.1, 0], rot: [0, 0, 90], radius: 0.04, hoehe: 0.4, radius_oben: 0.03, farbe: '#d0d4dc', material: 'metall' },
    { name: 'Nase', gruppe: 'Rumpf', form: 'kegel', pos: [0.24, 0.1, 0], rot: [0, 0, -90], radius: 0.03, hoehe: 0.08, farbe: '#ff7a6b', material: 'glanz' },
    { name: 'Cockpit', form: 'kugel', pos: [0.1, 0.14, 0], radius: 0.03, farbe: '#9cdcff', material: 'glas' },
    { name: 'Flügel', gruppe: 'Flügel', form: 'box', pos: [0, 0.1, 0], groesse: [0.1, 0.01, 0.5], farbe: '#c8ccd4', material: 'matt', explosion: [0, -1, 0] },
    { name: 'Propellerring', form: 'torus', pos: [0.28, 0.1, 0], rot: [0, 90, 0], radius: 0.05, rohr: 0.005, farbe: '#ffbf5e', material: 'leuchtend' },
    { name: 'Rad', form: 'kapsel', pos: [0, 0.02, 0.05], rot: [90, 0, 0], radius: 0.015, hoehe: 0.05, farbe: '#222222', material: 'gummi' },
    { name: 'Leitwerk', form: 'extrusion', pos: [-0.18, 0.12, 0], punkte: [[0, 0], [0.06, 0], [0.02, 0.08], [0, 0.08]], tiefe: 0.006, farbe: '#c8ccd4', material: 'matt' },
  ],
};
