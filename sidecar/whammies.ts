// The Whammy Store menu — draft-night redemptions, priced as the balance
// sink (cheapest item > the 100 everyone starts with, so brains must be WON).
// Matt hand-tunes names/prices/copy here; ids are what the ledger records,
// so once real redemptions exist, retire an item rather than reusing its id.
import type { WhammyItem } from '../src/sim/protocol.ts';

export const WHAMMIES: WhammyItem[] = [
  { id: 'double',   name: 'THE DOUBLE-UP',  price: 150,
    fx: 'A called shot becomes a double. Point across the table.' },
  { id: 'chaser',   name: 'THE CHASER',     price: 200,
    fx: 'Downgrade your own shot: half pour, chaser rights.' },
  { id: 'deflect',  name: 'THE DEFLECTOR',  price: 250,
    fx: 'A shot called on you? Redirect it to anyone.' },
  { id: 'usurper',  name: 'THE USURPER',    price: 300,
    fx: 'Call one whammy yourself. ADAM’s power, borrowed once.' },
  { id: 'vaccine',  name: 'THE VACCINE',    price: 400,
    fx: 'Full immunity — skip one whammy outright.' },
  { id: 'pzero',    name: 'PATIENT ZERO',   price: 600,
    fx: 'The whole league drinks. You pour.' },
];

export const whammy = (id: string): WhammyItem | undefined => WHAMMIES.find(w => w.id === id);
