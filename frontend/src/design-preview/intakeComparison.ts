import letterUrl from './lettera-dimissione-test.pdf?url';

export { letterUrl };

export const comparisonPatient = {
  id: 'DEMO-INTAKE-COMPARISON',
  firstName: 'Alma',
  lastName: 'Collaudo',
  dateOfBirth: '1957-05-14',
  codiceFiscale: 'CLLLMA57E54H501I',
  room: 216,
  bed: 'A',
  situation: 'Riconciliazione da verificare',
  allergy: 'Amoxicillina · orticaria',
  scenario: 0,
};

export const comparisonTherapies = [
  {
    name: 'Cosopt 20 mg/mL + 5 mg/mL',
    dose: '1 goccia',
    route: 'Entrambi gli occhi',
    times: '08:00 e 20:00',
    note: 'Flacone da 5 mL',
  },
  {
    name: 'Metformina 500 mg',
    dose: '1 compressa',
    route: 'Orale',
    times: '08:00 e 20:00',
    note: 'Durante i pasti',
  },
  {
    name: 'Amlodipina 5 mg',
    dose: '1 compressa',
    route: 'Orale',
    times: '08:00',
    note: 'Ogni giorno',
  },
];

export const comparisonHistory =
  'Metformina 850 mg, una compressa alle 08:00, in uso prima del ricovero.';
export const comparisonAsNeeded =
  'Paracetamolo 500 mg, una compressa per bocca al bisogno per dolore, massimo 2 compresse in 24 ore.';
export const comparisonInsulin = {
  context:
    'Insulina lispro U-100 per via sottocutanea in base alla glicemia capillare immediatamente prima dei pasti.',
  rows: [
    ['< 70', 'Nessuna dose. Avvisare il medico.'],
    ['70–149', '0 unità'],
    ['150–199', '1 unità'],
    ['200–249', '2 unità'],
    ['250–299', '3 unità'],
    ['≥ 300', 'Avvisare il medico prima della somministrazione.'],
  ],
};
