/**
 * Ìtura's made-up people (docs/demo/plan.md). Every address is on a
 * reserved example domain (RFC 2606), so mail to them is dropped even
 * outside the demo context (isDemoAddress), and the phone numbers are in
 * a block no network issues.
 */

export type DemoTeamMember = {
  name: string;
  email: string;
  /** A default role's name (company_roles.name). */
  role: string;
  /** Where they work day to day, if one place. */
  home: 'ikeja' | 'lekki' | null;
};

export const DEMO_TEAM: DemoTeamMember[] = [
  {
    name: 'Tunde Bakare',
    email: 'tunde@itura.example',
    role: 'manager',
    home: 'ikeja',
  },
  {
    name: 'Ada Okafor',
    email: 'ada@itura.example',
    role: 'sales',
    home: 'lekki',
  },
  {
    name: 'Ifeoma Nwosu',
    email: 'ifeoma@itura.example',
    role: 'inventory_manager',
    home: 'ikeja',
  },
  {
    name: 'Bisi Adebayo',
    email: 'bisi@itura.example',
    role: 'accountant',
    home: null,
  },
];

export type DemoCustomer = {
  firstName: string;
  lastName: string;
  companyName?: string;
  city: string;
  state: string;
  line1: string;
};

/** Phone numbers from a block no Nigerian network has issued. */
export function demoPhone(index: number): string {
  return `+23470000001${String(index).padStart(2, '0')}`;
}

export function demoEmail(c: DemoCustomer): string {
  const local = `${c.firstName}.${c.lastName}`
    .normalize('NFD')
    .replace(/[^A-Za-z.]/g, '')
    .toLowerCase();
  return `${local}@example.com`;
}

export const DEMO_CUSTOMERS: DemoCustomer[] = [
  {
    firstName: 'Folake',
    lastName: 'Adeyinka',
    city: 'Lekki',
    state: 'Lagos',
    line1: '7 Fola Osibo Road',
  },
  {
    firstName: 'Chiamaka',
    lastName: 'Obi',
    city: 'Ikoyi',
    state: 'Lagos',
    line1: '15 Bourdillon Road',
  },
  {
    firstName: 'Emeka',
    lastName: 'Nwankwo',
    city: 'Yaba',
    state: 'Lagos',
    line1: '3 Herbert Macaulay Way',
  },
  {
    firstName: 'Zainab',
    lastName: 'Bello',
    city: 'Wuse 2',
    state: 'FCT',
    line1: '12 Aminu Kano Crescent',
  },
  {
    firstName: 'Tolu',
    lastName: 'Ogunleye',
    city: 'Surulere',
    state: 'Lagos',
    line1: '21 Adeniran Ogunsanya Street',
  },
  {
    firstName: 'Ngozi',
    lastName: 'Eze',
    city: 'Enugu',
    state: 'Enugu',
    line1: '9 Ogui Road',
  },
  {
    firstName: 'Kunle',
    lastName: 'Alabi',
    city: 'Ikeja GRA',
    state: 'Lagos',
    line1: '4 Isaac John Street',
  },
  {
    firstName: 'Amina',
    lastName: 'Yusuf',
    city: 'Maitama',
    state: 'FCT',
    line1: '30 Gana Street',
  },
  {
    firstName: 'Ifeanyi',
    lastName: 'Okoro',
    city: 'Port Harcourt',
    state: 'Rivers',
    line1: '18 Aba Road',
  },
  {
    firstName: 'Yetunde',
    lastName: 'Bankole',
    city: 'Victoria Island',
    state: 'Lagos',
    line1: '2 Ajose Adeogun Street',
  },
  {
    firstName: 'Seun',
    lastName: 'Adebayo',
    city: 'Ibadan',
    state: 'Oyo',
    line1: '11 Ring Road',
  },
  {
    firstName: 'Halima',
    lastName: 'Sani',
    city: 'Kano',
    state: 'Kano',
    line1: '6 Zoo Road',
  },
  {
    firstName: 'Obinna',
    lastName: 'Chukwu',
    city: 'Lekki',
    state: 'Lagos',
    line1: '40 Admiralty Way',
  },
  {
    firstName: 'Bukola',
    lastName: 'Fashola',
    city: 'Magodo',
    state: 'Lagos',
    line1: '8 CMD Road',
  },
  {
    firstName: 'Tobi',
    lastName: 'Akinola',
    city: 'Ajah',
    state: 'Lagos',
    line1: '5 Addo Road',
  },
  {
    firstName: 'Nkechi',
    lastName: 'Umeh',
    city: 'Gbagada',
    state: 'Lagos',
    line1: '14 Diya Street',
  },
  {
    firstName: 'Damilola',
    lastName: 'Ojo',
    city: 'Lekki',
    state: 'Lagos',
    line1: '26 Admiralty Road',
  },
  {
    firstName: 'Musa',
    lastName: 'Garba',
    city: 'Garki',
    state: 'FCT',
    line1: '3 Ahmadu Bello Way',
  },
  {
    firstName: 'Ebele',
    lastName: 'Nwosu',
    city: 'Asaba',
    state: 'Delta',
    line1: '17 Nnebisi Road',
  },
  {
    firstName: 'Femi',
    lastName: 'Oladipo',
    city: 'Ikoyi',
    state: 'Lagos',
    line1: '9 Glover Road',
  },
  {
    firstName: 'Sade',
    lastName: 'Lawal',
    city: 'Victoria Island',
    state: 'Lagos',
    line1: '1 Akin Adesola Street',
  },
  {
    firstName: 'Chidi',
    lastName: 'Okafor',
    city: 'Owerri',
    state: 'Imo',
    line1: '22 Wetheral Road',
  },
  {
    firstName: 'Rukayat',
    lastName: 'Balogun',
    city: 'Ikeja',
    state: 'Lagos',
    line1: '10 Allen Avenue',
  },
  {
    firstName: 'Uche',
    lastName: 'Madu',
    city: 'Lekki',
    state: 'Lagos',
    line1: '33 Freedom Way',
  },
  {
    firstName: 'Lola',
    lastName: 'Martins',
    city: 'Yaba',
    state: 'Lagos',
    line1: '6 Commercial Avenue',
  },
  {
    firstName: 'Ibrahim',
    lastName: 'Lawal',
    city: 'Kaduna',
    state: 'Kaduna',
    line1: '4 Ahmadu Bello Way',
  },
  // Businesses that buy by quote.
  {
    firstName: 'Adaeze',
    lastName: 'Okeke',
    companyName: 'Coral Lane Suites',
    city: 'Ikoyi',
    state: 'Lagos',
    line1: '12 Thompson Avenue',
  },
  {
    firstName: 'Kola',
    lastName: 'Adewale',
    companyName: 'Ìmọ́lẹ̀ Interiors',
    city: 'Victoria Island',
    state: 'Lagos',
    line1: '5 Karimu Kotun Street',
  },
];
