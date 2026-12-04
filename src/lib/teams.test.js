import { describe, it, expect } from 'vitest';
import {
  TEAMS,
  MAX_TEAMS_PER_PERSON,
  MAX_CUSTOM_TEAM_LENGTH,
  normalize,
  customKey,
  isCustomKey,
  describeTeam,
  hasTeamsColumn,
  teamsOf,
  hasTeam,
  addTeam,
  removeTeam,
  teamCounts,
  teamSearchText,
  teamLogosOf,
  searchTeams,
  legacyPieces,
  dropLegacyPiece,
  legacyMatches,
} from './teams';

const names = (teams) => teams.map((t) => t.name);

describe('the built-in list', () => {
  it('has every league and no key twice', () => {
    const count = (prefix) => TEAMS.filter((t) => t.key.startsWith(`${prefix}:`)).length;
    expect(count('nfl')).toBe(32);
    expect(count('nba')).toBe(30);
    expect(count('mlb')).toBe(30);
    expect(count('nhl')).toBeGreaterThanOrEqual(32);
    expect(count('mls')).toBeGreaterThanOrEqual(29);
    expect(count('ncaa')).toBeGreaterThan(300);
    expect(new Set(TEAMS.map((t) => t.key)).size).toBe(TEAMS.length);
  });

  it('gives every team a name, a league and a logo', () => {
    TEAMS.forEach((t) => {
      expect(t.name).toBeTruthy();
      expect(t.league).toBeTruthy();
      expect(t.logo).toMatch(/^https:\/\/a\.espncdn\.com\//);
    });
  });
});

describe('normalize', () => {
  it('drops accents, capitals and punctuation', () => {
    expect(normalize('CF Montréal')).toBe('cf montreal');
    expect(normalize('  Texas A&M ')).toBe('texas a m');
    expect(normalize(null)).toBe('');
  });
});

describe('describeTeam', () => {
  it('reads a listed team', () => {
    expect(describeTeam('nfl:22')).toMatchObject({ name: 'Arizona Cardinals', league: 'NFL' });
  });
  it('reads a hand-typed team', () => {
    expect(describeTeam('x:Tucson Rattlers U12')).toEqual({
      key: 'x:Tucson Rattlers U12',
      name: 'Tucson Rattlers U12',
      league: '',
      logo: null,
      custom: true,
    });
  });
  it('still shows a key the list no longer has', () => {
    expect(describeTeam('nfl:999').name).toBe('nfl:999');
  });
});

describe('customKey', () => {
  it('cleans the name', () => {
    expect(customKey('  Real   Madrid ')).toBe('x:Real Madrid');
    expect(customKey('   ')).toBe('');
    expect(customKey('a'.repeat(80))).toHaveLength(2 + MAX_CUSTOM_TEAM_LENGTH);
    expect(isCustomKey('x:Real Madrid')).toBe(true);
    expect(isCustomKey('nfl:22')).toBe(false);
  });
});

describe("a person's teams", () => {
  it('knows whether the column is there yet', () => {
    expect(hasTeamsColumn({ name: 'A' })).toBe(false);
    expect(hasTeamsColumn({ teams: [] })).toBe(true);
    expect(teamsOf({ name: 'A' })).toEqual([]);
    expect(teamsOf(null)).toEqual([]);
  });

  it('adds once, up to the limit', () => {
    expect(addTeam([], 'nfl:22')).toEqual(['nfl:22']);
    const have = ['nfl:22'];
    expect(addTeam(have, 'nfl:22')).toBe(have);
    expect(addTeam(have, '')).toBe(have);
    const custom = ['x:Real Madrid'];
    expect(addTeam(custom, 'x:real madrid')).toBe(custom);
    const full = Array.from({ length: MAX_TEAMS_PER_PERSON }, (_, i) => `x:Team ${i}`);
    expect(addTeam(full, 'nfl:22')).toBe(full);
  });

  it('removes', () => {
    expect(removeTeam(['nfl:22', 'x:Real Madrid'], 'x:REAL MADRID')).toEqual(['nfl:22']);
    expect(hasTeam({ teams: ['nfl:22'] }, 'nfl:22')).toBe(true);
    expect(hasTeam({ teams: ['nfl:22'] }, 'mlb:24')).toBe(false);
  });

  it('counts who follows what, most followed first', () => {
    const people = [
      { teams: ['nfl:22', 'x:Real Madrid'] },
      { teams: ['nfl:22', 'nba:21'] },
      { teams: ['x:real madrid', 'nfl:22'] },
      { name: 'no column yet' },
    ];
    expect(teamCounts(people).map((x) => [x.team.name, x.count])).toEqual([
      ['Arizona Cardinals', 3],
      ['Real Madrid', 2],
      ['Phoenix Suns', 1],
    ]);
  });

  it('is searchable by name and abbreviation', () => {
    const text = teamSearchText({ teams: ['ncaa:9', 'x:Real Madrid'] }).toLowerCase();
    expect(text).toContain('arizona state sun devils');
    expect(text).toContain('asu');
    expect(text).toContain('real madrid');
  });
});

describe('teamLogosOf', () => {
  it('shows the first few logos and counts the rest', () => {
    const got = teamLogosOf({ teams: ['nfl:22', 'x:Real Madrid', 'nba:21', 'mlb:29'] }, 2);
    expect(got.shown.map((t) => t.name)).toEqual(['Arizona Cardinals', 'Phoenix Suns']);
    expect(got.more).toBe(2);
    expect(teamLogosOf({ teams: ['nfl:22'] })).toMatchObject({ more: 0 });
  });
  it('shows nothing for no teams, or only hand-typed ones', () => {
    expect(teamLogosOf({ teams: ['x:Real Madrid'] })).toEqual({ shown: [], more: 0 });
    expect(teamLogosOf({ name: 'no column yet' })).toEqual({ shown: [], more: 0 });
  });
});

describe('searchTeams', () => {
  it('offers nothing until something is typed', () => {
    expect(searchTeams('')).toEqual([]);
    expect(searchTeams('  ')).toEqual([]);
  });

  it('lists every Cardinals, pro teams first', () => {
    const got = names(searchTeams('card'));
    expect(got.slice(0, 2)).toEqual(['Arizona Cardinals', 'St. Louis Cardinals']);
    expect(got).toContain('Louisville Cardinals');
  });

  it('puts an exact abbreviation first', () => {
    expect(names(searchTeams('ASU'))[0]).toBe('Arizona State Sun Devils');
    expect(names(searchTeams('ucla'))[0]).toBe('UCLA Bruins');
  });

  it('matches by place, by word and without accents', () => {
    expect(names(searchTeams('phoenix'))).toContain('Phoenix Suns');
    expect(names(searchTeams('sun dev'))).toEqual(['Arizona State Sun Devils']);
    expect(names(searchTeams('montreal'))).toContain('CF Montréal');
    expect(names(searchTeams('texas a&m'))[0]).toBe('Texas A&M Aggies');
  });

  it('knows a few short names', () => {
    expect(names(searchTeams('niners'))[0]).toBe('San Francisco 49ers');
    expect(names(searchTeams('AZ Cards'))).toEqual([]);
    expect(names(searchTeams('Cards')).slice(0, 2)).toEqual([
      'Arizona Cardinals',
      'St. Louis Cardinals',
    ]);
  });

  it('leaves out teams the person has and keeps to the limit', () => {
    expect(names(searchTeams('card', ['nfl:22']))[0]).toBe('St. Louis Cardinals');
    expect(searchTeams('a', [], [], 5)).toHaveLength(5);
  });

  it('offers hand-typed teams already in use', () => {
    const known = ['x:Real Madrid', 'x:Tucson Rattlers'];
    expect(names(searchTeams('madrid', [], known))).toEqual(['Real Madrid']);
    expect(names(searchTeams('madrid', ['x:real madrid'], known))).toEqual([]);
  });
});

describe('the old free-text field', () => {
  it('splits into pieces', () => {
    expect(legacyPieces('Cardinals, Suns and ASU')).toEqual(['Cardinals', 'Suns', 'ASU']);
    expect(legacyPieces('Texas A&M / Dallas Cowboys')).toEqual(['Texas A&M', 'Dallas Cowboys']);
    expect(legacyPieces('Sun Devils & Dbacks\nSuns')).toEqual(['Sun Devils', 'Dbacks', 'Suns']);
    expect(legacyPieces('')).toEqual([]);
    expect(legacyPieces(null)).toEqual([]);
  });

  it('takes one piece out', () => {
    expect(dropLegacyPiece('Cardinals, Suns and ASU', 'Suns')).toBe('Cardinals, ASU');
    expect(dropLegacyPiece('Suns', 'Suns')).toBeNull();
    expect(dropLegacyPiece('Suns', 'Mercury')).toBe('Suns');
  });

  it('offers what each piece could mean', () => {
    const got = legacyMatches('Big Cardinals fan, Dbacks, his club team');
    expect(got.map((x) => x.piece)).toEqual(['Big Cardinals fan', 'Dbacks', 'his club team']);
    expect(names(got[0].matches).slice(0, 2)).toEqual(['Arizona Cardinals', 'St. Louis Cardinals']);
    expect(names(got[1].matches)).toEqual(['Arizona Diamondbacks']);
    expect(got[2].matches).toEqual([]);
  });

  it('matches teams run together word by word', () => {
    const got = legacyMatches('Suns Diamondbacks');
    expect(names(got[0].matches)).toEqual(['Phoenix Suns', 'Arizona Diamondbacks']);
  });

  it('skips teams the person already has', () => {
    expect(names(legacyMatches('Suns', ['nba:21'])[0].matches)).toEqual([]);
  });
});
