/**
 * Map pins for airport terminals, so Uber's "Where to?" fills in (its link
 * takes a point, not a place name) and drives there can be timed. One per
 * terminal where an airport has several, so a ride never goes to the wrong
 * one; a terminal not listed opens Uber without a destination.
 *
 * Mumbai T2, Pantnagar and Udaipur were checked by hand in Google Maps. The
 * rest are the terminal buildings on OpenStreetMap (December 2026), credited
 * in Settings.
 */
const PINS: Record<string, [number, number]> = {
  // United Kingdom and Ireland
  'LHR:T2': [51.4697, -0.4496],
  'LHR:T3': [51.4711, -0.4598],
  'LHR:T4': [51.4591, -0.446],
  'LHR:T5': [51.4722, -0.4877],
  'LGW:TN': [51.1597, -0.1778],
  'LGW:TS': [51.1561, -0.1647],
  STN: [51.8902, 0.2601],
  LTN: [51.8786, -0.3738],
  LCY: [51.5036, 0.0484],
  'MAN:T1': [53.3618, -2.2743],
  'MAN:T2': [53.3672, -2.28],
  'MAN:T3': [53.3607, -2.2702],
  EDI: [55.9485, -3.3635],
  GLA: [55.865, -4.4332],
  BRS: [51.3863, -2.711],
  NCL: [55.0373, -1.7098],
  ABZ: [57.2003, -2.2034],
  // India
  'BOM:T1': [19.0926, 72.8557],
  'BOM:T2': [19.097591, 72.874558],
  NMI: [18.9885, 73.0535],
  'DEL:T1': [28.5642, 77.1191],
  'DEL:T3': [28.5549, 77.0842],
  DXN: [28.1759, 77.5987],
  'BLR:T1': [13.2005, 77.71],
  'BLR:T2': [13.1989, 77.7176],
  HYD: [17.2355, 78.4295],
  'MAA:T1': [12.9838, 80.1667],
  'MAA:T2': [12.9828, 80.1642],
  'MAA:T4': [12.9813, 80.16],
  CCU: [22.6423, 88.4391],
  'AMD:T1': [23.0719, 72.6197],
  'AMD:T2': [23.0747, 72.6242],
  'COK:T1': [10.155, 76.3899],
  'COK:T2': [10.1551, 76.392],
  'COK:T3': [10.1573, 76.3949],
  'PNQ:T1': [18.5793, 73.909],
  'PNQ:T2': [18.579, 73.9109],
  'LKO:T1': [26.7647, 80.8846],
  'LKO:T2': [26.7645, 80.8815],
  'LKO:T3': [26.7648, 80.879],
  'TRV:T1': [8.4766, 76.9189],
  'TRV:T2': [8.4872, 76.9219],
  'BBI:T1': [20.2545, 85.8161],
  'BBI:T2': [20.2528, 85.8168],
  'GAU:T1': [26.1053, 91.588],
  'GAU:T2': [26.1212, 91.5991],
  GOI: [15.385, 73.837],
  GOX: [15.7319, 73.8685],
  IXC: [30.6685, 76.7863],
  ATQ: [31.7055, 74.8066],
  CCJ: [11.1395, 75.9518],
  CNN: [11.9141, 75.5486],
  IXJ: [32.6811, 74.8423],
  SXR: [34.0018, 74.7623],
  VTZ: [17.9773, 83.5063],
  PGH: [29.033755, 79.468833],
  UDR: [24.61835, 73.89845],
};

/**
 * Airports whose terminal door isn't pinned: a point among their gates or
 * car parks, near enough to time a drive but not to send a driver to.
 */
const NEAR: Record<string, [number, number]> = {
  BHX: [52.453, -1.7325],
  BFS: [54.6605, -6.2181],
  DUB: [53.4269, -6.244],
  LPL: [53.3349, -2.8496],
  JAI: [26.8271, 75.8064],
  IDR: [22.7278, 75.8045],
  NAG: [21.0911, 79.0542],
  PAT: [25.5954, 85.0932],
  IXB: [26.6852, 88.3257],
  VNS: [25.4492, 82.8567],
  IXR: [23.3165, 85.3249],
  RPR: [21.1854, 81.7405],
  CJB: [11.0303, 77.0396],
  IXM: [9.8382, 78.0895],
};

/** "T2", "2", "Terminal 2", "South", "S", "South Terminal" as the pin's own key. */
function terminalKey(terminal: string): string {
  const t = terminal.replace(/terminal/i, '').trim().replace(/^T\s*/i, '');
  return /^(north|south)$/i.test(t) ? t[0].toUpperCase() : t.replace(/^(\d)[A-Z]$/i, '$1').toUpperCase();
}

/** The drop-off pin for an airport terminal, if we have one. */
export function terminalPin(code: string | undefined, terminal?: string): { lat: number; lng: number } | undefined {
  if (!code) return undefined;
  const t = terminal && terminalKey(terminal);
  // Airports with several terminals are listed per terminal: no guessing which.
  const p = (t && PINS[`${code}:T${t}`]) || PINS[code];
  return p ? { lat: p[0], lng: p[1] } : undefined;
}

/**
 * Somewhere at the airport, for working out roughly how far away it is:
 * the terminal's pin, or any of its terminals' when we don't know which.
 */
export function airportPoint(code: string | undefined, terminal?: string): { lat: number; lng: number } | undefined {
  if (!code) return undefined;
  const p = terminalPin(code, terminal) ?? NEAR[code] ?? Object.entries(PINS).find(([k]) => k.split(':')[0] === code)?.[1];
  return Array.isArray(p) ? { lat: p[0], lng: p[1] } : p;
}
