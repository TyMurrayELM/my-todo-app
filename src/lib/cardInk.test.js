import { describe, it, expect } from 'vitest';
import { cardInk } from './cardInk';

const week = (theme) => Array.from({ length: 8 }, (_, i) => cardInk(theme, i));

describe('cardInk', () => {
  it('uses near-black on the two mid-tone cards of amber and green', () => {
    const expected = [...Array(4).fill('normal'), 'strong', 'strong', 'white', 'white'];
    expect(week('amber')).toEqual(expected);
    expect(week('green')).toEqual(expected);
  });
  it('keeps white from the fifth card on in the other themes', () => {
    const expected = [...Array(4).fill('normal'), ...Array(4).fill('white')];
    ['blue', 'purple', 'pink'].forEach((theme) => expect(week(theme)).toEqual(expected));
  });
});
