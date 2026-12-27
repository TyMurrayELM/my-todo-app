import { DARK_FROM } from './constants';

// Which text a card takes, by theme and position in the week:
//   'normal' - the usual greys, on the pale cards
//   'strong' - near-black, on mid-tone cards where white can't be read
//   'white'  - white, on the deep cards and the black Task Bank (index 7)
export const STRONG_FROM = 4;
export const cardInk = (theme, index) => {
  if (index >= (DARK_FROM[theme] ?? DARK_FROM.amber)) return 'white';
  return index >= STRONG_FROM ? 'strong' : 'normal';
};
