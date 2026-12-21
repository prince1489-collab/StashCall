import type { ItemMoment } from './types';

export interface PresetItem {
  id: string;
  name: string;
  moment: ItemMoment;
  /** Offered only when someone in the household is a child. */
  kids?: boolean;
}

/**
 * High-regret items offered on first run so a new user gets value
 * without typing or taking photos.
 */
export const PRESET_ITEMS: PresetItem[] = [
  { id: 'passport', name: 'Passports', moment: 'home' },
  { id: 'glasses', name: 'Glasses', moment: 'both' },
  { id: 'lenses', name: 'Contact lenses, case and solution', moment: 'both' },
  { id: 'medication', name: 'Medication', moment: 'both' },
  { id: 'phone-charger', name: 'Phone charger', moment: 'both' },
  { id: 'laptop-charger', name: 'Laptop charger', moment: 'both' },
  { id: 'adaptor', name: 'Plug adaptor', moment: 'both' },
  { id: 'comfort-toy', name: "Child's comfort toy", moment: 'both' },
  { id: 'wallet', name: 'Wallet and cards', moment: 'home' },
  { id: 'house-keys', name: 'House keys', moment: 'home' },
  // Travelling with children: offered once someone is marked as a child.
  { id: 'nappies', name: 'Nappies, wipes and changing mat', moment: 'both', kids: true },
  { id: 'baby-milk', name: 'Baby milk, bottles and steriliser', moment: 'both', kids: true },
  { id: 'flight-snacks', name: 'Snacks and baby food for the flight', moment: 'home', kids: true },
  { id: 'spare-clothes', name: 'Spare clothes in the hand luggage', moment: 'home', kids: true },
  { id: 'kids-medicine', name: "Children's medicine and thermometer", moment: 'both', kids: true },
  { id: 'pushchair', name: 'Pushchair or baby carrier', moment: 'both', kids: true },
  { id: 'car-seat', name: 'Car seat', moment: 'both', kids: true },
  { id: 'flight-toys', name: 'Tablet, headphones and toys for the flight', moment: 'both', kids: true },
];

/** The presets to offer: the children's ones only when someone is a child. */
export function presetsFor(withChildren: boolean): PresetItem[] {
  return PRESET_ITEMS.filter((p) => !p.kids || withChildren);
}
