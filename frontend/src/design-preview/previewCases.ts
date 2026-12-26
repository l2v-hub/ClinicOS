const names = [
  'Ada Verdi',
  'Bruno Riva',
  'Clara Moretti',
  'Diego Bassi',
  'Elena Costa',
  'Fabio Serra',
  'Giulia Gallo',
  'Ivo Fontana',
  'Lea Greco',
  'Marco Sala',
  'Nadia Ferri',
  'Omar Conti',
  'Paola Villa',
  'Renato Longo',
  'Sara Ricci',
  'Tito Marino',
  'Una Rossi',
  'Vera Marchetti',
  'Walter Fabbri',
  'Yara Barone',
  'Zeno Colombo',
  'Alba Martinelli',
  'Bianca Mancini',
  'Carlo Leone',
];

export const residents = names.map((name, index) => {
  const [firstName, lastName] = name.split(' ');
  return {
    id: `DEMO-${index + 1}`,
    firstName,
    lastName,
    dateOfBirth: `${1949 + (index % 12)}-05-14`,
    room: 204 + Math.floor(index / 2),
    bed: index % 2 === 0 ? 'A' : 'B',
    situation: [
      'Riconciliazione da verificare',
      'Controllo parametri',
      'Visita programmata',
      'Routine',
    ][index % 4],
    allergy: index % 5 === 0 ? 'Penicilline' : index % 5 === 1 ? 'Lattice' : null,
    scenario: index % 4,
  };
});

export const draftCases = [
  { patient: residents[0], stage: 'Revisione clinica · 2 verifiche' },
  { patient: residents[1], stage: 'Terapia da riconciliare · 2 verifiche' },
  { patient: residents[2], stage: 'Dati anagrafici e lettera acquisiti' },
  { patient: residents[3], stage: 'Controllo allergie e terapia' },
];

export const therapies = [
  {
    name: 'Collirio dimostrativo',
    dose: '1 goccia',
    route: 'Entrambi gli occhi',
    times: '21:00',
    note: 'Flacone da 5 mL',
  },
  {
    name: 'Farmaco dimostrativo A',
    dose: '1 compressa',
    route: 'Orale',
    times: '08:00, 21:00',
    note: 'Dosaggio confezione 2,5 mg',
  },
  {
    name: 'Cerotto dimostrativo',
    dose: '1 cerotto',
    route: 'Transdermica',
    times: 'Ogni 7 giorni',
    note: 'Ultimo cambio documentato alle 08:00',
  },
  {
    name: 'Sciroppo dimostrativo',
    dose: '2 misurini',
    route: 'Orale',
    times: '14:00',
    note: 'Confezione da 180 mL',
  },
  {
    name: 'Farmaco dimostrativo B',
    dose: '1 capsula',
    route: 'Orale',
    times: '08:00',
    note: 'A digiuno',
  },
];

export const intakeDetails = {
  diagnosi: [
    'Controllo dopo dimissione',
    'Deambulazione autonoma con ausilio',
    'Follow-up già programmato',
  ],
  parametri: ['Pressione 128/76 mmHg', 'Frequenza 74 bpm', 'SpO₂ 97%', 'Temperatura 36,7 °C'],
  moduli: [
    'Lettera di dimissione · 4 pagine',
    'Referto di laboratorio · 2 pagine',
    'Piano di follow-up · 1 pagina',
  ],
};
