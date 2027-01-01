// Where everything sits. +Z is south (the border, high in the mountains),
// -Z is north (the coastal plain and the village). The wadi runs north.
export const WORLD = { minX: -320, maxX: 320, minZ: -440, maxZ: 440, cell: 2.5 };

// Centre line of the wadi as a function of z.
export const wadiX = (z) => 55 * Math.sin(z * 0.0105 + 0.4) + 22 * Math.sin(z * 0.027 + 1.7);
// A point offset sideways from the wadi centre.
export const P = (z, off = 0) => ({ x: wadiX(z) + off, z });

export const ROAD = { z0: -150, height: 3.4, halfWidth: 4.6 };
export const roadZ = (x) => ROAD.z0 + 10 * Math.sin(x * 0.012 + 1);
export const BRIDGE = { x: wadiX(ROAD.z0), half: 19 };

export const VILLAGE = { x: -122, z: -345, r: 82 };
export const CAMP = { ...P(42, 44), r: 15 };
export const START = { ...P(372, 0), yaw: Math.PI };
export const BORDER_Z = 389;

export const DEALER = { x: VILLAGE.x - 63, z: VILLAGE.z - 34 };
// The door is on the south wall, so it faces the way the player arrives.
export const DEALER_DOOR = { x: DEALER.x, z: DEALER.z + 5.4 };

export const CHECKPOST = { x: BRIDGE.x + 62, z: roadZ(BRIDGE.x + 62) };

// Save points the player respawns at after being caught.
export const SAVES = [
  { ...START, name: 'الحد' },
  { ...P(150, -4), yaw: Math.PI, name: 'سفح الجبل' },
  { ...P(-178, -30), yaw: Math.PI, name: 'ورا الخط' },
];

export const TOWERS = [
  { ...P(322, 31), aim: Math.PI * 1.1, arc: 0.75, reach: 30, speed: 0.33 },
  { ...P(214, -35), aim: Math.PI * 0.55, arc: 0.8, reach: 32, speed: 0.28 },
  { ...P(-250, 58), aim: Math.PI * 1.5, arc: 0.9, reach: 38, speed: 0.3 },
];

export const FAYFA_HOUSES = [P(292, -50), P(252, 56), P(196, 62), P(166, -60)];

// Foot patrols. kind: 'border' (khaki) or 'police' (dark). A one-point route
// is a sentry that stands and scans.
export const PATROLS = [
  { kind: 'border', route: [P(346, -7), P(300, 9)] },
  { kind: 'border', route: [P(272, -13), P(226, 14), P(243, -18)] },
  { kind: 'border', route: [P(178, 10), P(134, -18)] },
  { kind: 'border', route: [P(96, -24), P(62, 18), P(28, -12)] },
  { kind: 'border', route: [{ x: CAMP.x - 9, z: CAMP.z + 4 }], face: -Math.PI / 2, scan: 1.0 },
  { kind: 'border', route: [{ x: CAMP.x + 4, z: CAMP.z - 12 }, { x: CAMP.x - 13, z: CAMP.z - 10 }, { x: CAMP.x - 14, z: CAMP.z + 13 }, { x: CAMP.x + 5, z: CAMP.z + 13 }] },
  { kind: 'border', route: [P(-12, 22), P(-62, -24), P(-96, 10)] },
  { kind: 'police', route: [P(-172, -22), P(-170, 24)] },
  { kind: 'police', route: [{ x: CHECKPOST.x - 5, z: CHECKPOST.z + 7 }], face: Math.PI * 0.85, scan: 0.9 },
  { kind: 'police', route: [{ x: CHECKPOST.x + 6, z: CHECKPOST.z - 7 }], face: -Math.PI * 0.25, scan: 0.9 },
  { kind: 'police', route: [P(-205, -62), P(-238, 36), P(-272, -34)] },
  { kind: 'police', route: [{ x: VILLAGE.x + 44, z: VILLAGE.z + 24 }, { x: VILLAGE.x - 28, z: VILLAGE.z + 24 }, { x: VILLAGE.x - 28, z: VILLAGE.z - 24 }, { x: VILLAGE.x + 44, z: VILLAGE.z - 24 }] },
  { kind: 'police', route: [{ x: VILLAGE.x + 8, z: VILLAGE.z + 0 }, { x: VILLAGE.x - 46, z: VILLAGE.z - 0 }] },
];
