import { describe, it, expect } from 'vitest';
import { withoutRows, withRowsBack } from './heldDelete';

const plant = (date) => ({
  id: `r_${date}`,
  originalId: 'r',
  text: 'Water plants',
  subItems: [{ id: 's1' }, { id: 's2' }],
});
const week = () => ({
  MONDAY: [{ id: 'a', text: 'A', subItems: [] }, { id: 'b', text: 'B' }, plant('1')],
  TUESDAY: [plant('2')],
  TASK_BANK: [{ id: 'c', text: 'C', subItems: [] }],
});
const ids = (list) => list.map((t) => t.id);

describe('withoutRows', () => {
  it('removes several tasks, and every day of a repeating one', () => {
    const left = withoutRows(week(), ['a', 'r']);
    expect(ids(left.MONDAY)).toEqual(['b']);
    expect(left.TUESDAY).toEqual([]);
    expect(ids(left.TASK_BANK)).toEqual(['c']);
  });
  it('removes a sub-item under every day of its parent', () => {
    const left = withoutRows(week(), ['s1']);
    expect(ids(left.MONDAY[2].subItems)).toEqual(['s2']);
    expect(ids(left.TUESDAY[0].subItems)).toEqual(['s2']);
  });
});

describe('withRowsBack', () => {
  it('undoes the removal of tasks and sub-items', () => {
    ['a', 'r', 's1'].forEach((id) => {
      const back = withRowsBack(withoutRows(week(), [id]), week(), [id]);
      Object.keys(week()).forEach((day) =>
        expect(ids(back[day]).sort()).toEqual(ids(week()[day]).sort())
      );
      expect(ids(back.TUESDAY[0].subItems).sort()).toEqual(['s1', 's2']);
    });
  });
  it('keeps changes made since, and never doubles a row', () => {
    const now = withoutRows(week(), ['a']);
    now.MONDAY[0] = { ...now.MONDAY[0], text: 'B edited' };
    const once = withRowsBack(now, week(), ['a']);
    expect(once.MONDAY.find((t) => t.id === 'b').text).toBe('B edited');
    expect(withRowsBack(once, week(), ['a'])).toEqual(once);
  });
  it('leaves days that are no longer on screen alone', () => {
    const { TASK_BANK } = week();
    const now = withoutRows(week(), ['a', 'c']);
    const back = withRowsBack(now, { TASK_BANK }, ['a', 'c']);
    expect(ids(back.TASK_BANK)).toEqual(['c']);
    expect(ids(back.MONDAY)).toEqual(['b', 'r_1']);
  });
});
