/**
 * Customers name a city or an area ("Osogbo", "Lekki phase 1", "Gwarinpa"),
 * but delivery options cover states. Without this, "Osogbo" matched no
 * state and got the nationwide fee instead of the South-West one.
 */
const PLACES: Record<string, string> = {
  // Lagos
  lekki: 'Lagos',
  ikeja: 'Lagos',
  ajah: 'Lagos',
  ikorodu: 'Lagos',
  'victoria island': 'Lagos',
  vi: 'Lagos',
  yaba: 'Lagos',
  surulere: 'Lagos',
  festac: 'Lagos',
  ikoyi: 'Lagos',
  magodo: 'Lagos',
  gbagada: 'Lagos',
  maryland: 'Lagos',
  ojota: 'Lagos',
  ogba: 'Lagos',
  agege: 'Lagos',
  badagry: 'Lagos',
  epe: 'Lagos',
  apapa: 'Lagos',
  oshodi: 'Lagos',
  isolo: 'Lagos',
  ojo: 'Lagos',
  alimosho: 'Lagos',
  egbeda: 'Lagos',
  ipaja: 'Lagos',
  ketu: 'Lagos',
  mushin: 'Lagos',
  sangotedo: 'Lagos',
  chevron: 'Lagos',
  'mile 12': 'Lagos',
  'lagos island': 'Lagos',
  // FCT
  abuja: 'FCT',
  gwarinpa: 'FCT',
  wuse: 'FCT',
  maitama: 'FCT',
  garki: 'FCT',
  asokoro: 'FCT',
  kubwa: 'FCT',
  lugbe: 'FCT',
  jabi: 'FCT',
  utako: 'FCT',
  // South-West
  ibadan: 'Oyo',
  ogbomosho: 'Oyo',
  abeokuta: 'Ogun',
  ota: 'Ogun',
  'ijebu ode': 'Ogun',
  sagamu: 'Ogun',
  shagamu: 'Ogun',
  mowe: 'Ogun',
  ibafo: 'Ogun',
  osogbo: 'Osun',
  oshogbo: 'Osun',
  ife: 'Osun',
  'ile ife': 'Osun',
  ilesa: 'Osun',
  akure: 'Ondo',
  'ado ekiti': 'Ekiti',
  // Elsewhere
  ilorin: 'Kwara',
  'port harcourt': 'Rivers',
  ph: 'Rivers',
  benin: 'Edo',
  'benin city': 'Edo',
  warri: 'Delta',
  asaba: 'Delta',
  calabar: 'Cross River',
  uyo: 'Akwa Ibom',
  nsukka: 'Enugu',
  owerri: 'Imo',
  aba: 'Abia',
  umuahia: 'Abia',
  onitsha: 'Anambra',
  awka: 'Anambra',
  nnewi: 'Anambra',
  abakaliki: 'Ebonyi',
  jos: 'Plateau',
  zaria: 'Kaduna',
  maiduguri: 'Borno',
  yola: 'Adamawa',
  makurdi: 'Benue',
  lokoja: 'Kogi',
  minna: 'Niger',
  lafia: 'Nasarawa',
  yenagoa: 'Bayelsa',
};

// Longest first, so "benin city" wins over "benin" and "ado ekiti" over
// any shorter match.
const KEYS = Object.keys(PLACES).sort((a, b) => b.length - a.length);

/**
 * The state a customer means: the place itself when it's already a state
 * (or isn't one we know), else the state the city or area is in.
 */
export function stateFor(place: string): string {
  const words = ` ${place
    .toLowerCase()
    .replace(/\bstate\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
  const key = KEYS.find((k) => words.includes(` ${k} `));
  return key ? PLACES[key] : place;
}
