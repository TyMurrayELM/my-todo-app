// Sports teams on a person (People screen). A person's teams are a list of
// keys on their row: "nfl:22" for a team on the built-in list (teamList.js,
// from ESPN), or "x:Name" for one typed by hand that the list doesn't have (a
// kid's club, a foreign side). Picking from one list is what makes "Cardinals"
// and "AZ Cards" the same team, so people can be found and filtered by it.
// The older free-text field (sports_teams) is still read: its pieces are
// offered as matches to confirm, never converted by guessing.
import { TEAM_ROWS } from './teamList';

export const MAX_TEAMS_PER_PERSON = 12;
export const MAX_CUSTOM_TEAM_LENGTH = 40;

// In the order suggestions are listed when two teams match equally well
const LEAGUES = [
  { id: 'nfl', label: 'NFL' },
  { id: 'nba', label: 'NBA' },
  { id: 'mlb', label: 'MLB' },
  { id: 'nhl', label: 'NHL' },
  { id: 'mls', label: 'MLS' },
  { id: 'ncaa', label: 'College' },
];
const leagueRank = Object.fromEntries(LEAGUES.map((l, i) => [l.id, i]));
const leagueLabel = Object.fromEntries(LEAGUES.map((l) => [l.id, l.label]));

// Lower case, accents off, anything that isn't a letter or digit a space:
// "CF Montréal" -> "cf montreal", "Texas A&M" -> "texas a m"
export const normalize = (text) =>
  (text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const logoUrl = (path) =>
  path ? `https://a.espncdn.com/combiner/i?img=/i/teamlogos/${path}.png&h=48&w=48` : null;

export const TEAMS = TEAM_ROWS.map(([key, name, nick, abbr, logo]) => {
  const league = key.split(':')[0];
  const n = normalize(name);
  return {
    key,
    name,
    league: leagueLabel[league] ?? league.toUpperCase(),
    logo: logoUrl(logo),
    custom: false,
    // for searching only
    n,
    words: n.split(' '),
    nick: normalize(nick),
    abbr: normalize(abbr),
    rank: leagueRank[league] ?? LEAGUES.length,
  };
});
const byKey = new Map(TEAMS.map((t) => [t.key, t]));

// ---- Keys -----------------------------------------------------------------
const CUSTOM = 'x:';
export const isCustomKey = (key) => typeof key === 'string' && key.startsWith(CUSTOM);

// Trimmed, inner spaces collapsed, cut to length. '' when nothing is left.
export const cleanTeamName = (text) =>
  (text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CUSTOM_TEAM_LENGTH).trim();

export const customKey = (text) => {
  const name = cleanTeamName(text);
  return name ? CUSTOM + name : '';
};

// Two hand-typed teams that differ only in capitals are the same team
const sameKey = (a, b) =>
  a === b || (isCustomKey(a) && isCustomKey(b) && a.toLowerCase() === b.toLowerCase());

// What to show for a key: { key, name, league, logo, custom }. A key the list
// no longer has (a team that folded) still shows, by its key.
export const describeTeam = (key) =>
  byKey.get(key) ??
  (isCustomKey(key)
    ? { key, name: key.slice(CUSTOM.length), league: '', logo: null, custom: true }
    : { key, name: String(key), league: '', logo: null, custom: false });

// ---- A person's teams -------------------------------------------------------
// False until the `teams` column exists (section 14 of supabase/people.sql):
// the screen keeps the old text box until then, so nothing fails to save.
export const hasTeamsColumn = (person) => Array.isArray(person?.teams);

export const teamsOf = (person) => (hasTeamsColumn(person) ? person.teams : []);

export const hasTeam = (person, key) => teamsOf(person).some((k) => sameKey(k, key));

// The list with one more, or the same list when the key is empty, already
// there, or the person is at the limit
export const addTeam = (keys, key) => {
  if (!key || keys.length >= MAX_TEAMS_PER_PERSON) return keys;
  if (keys.some((k) => sameKey(k, key))) return keys;
  return [...keys, key];
};

export const removeTeam = (keys, key) => keys.filter((k) => !sameKey(k, key));

// Every team in use with how many people have it, most followed first, then A-Z
export const teamCounts = (people) => {
  const counts = new Map();
  people.forEach((p) =>
    teamsOf(p).forEach((k) => {
      const id = isCustomKey(k) ? k.toLowerCase() : k;
      const cur = counts.get(id);
      if (cur) cur.count += 1;
      else counts.set(id, { key: k, count: 1, team: describeTeam(k) });
    })
  );
  return [...counts.values()].sort(
    (a, b) => b.count - a.count || a.team.name.localeCompare(b.team.name)
  );
};

// A person's teams as text for the search box: names plus abbreviations
export const teamSearchText = (person) =>
  teamsOf(person)
    .map((k) => {
      const t = describeTeam(k);
      return `${t.name} ${t.abbr ?? ''} ${t.league}`;
    })
    .join(' ');

// The teams to draw as logos beside a person's name: the first `limit` that
// have a logo, and how many of their other teams are left over (hand-typed
// teams have no logo, so they only ever count towards `more`)
export const teamLogosOf = (person, limit = 4) => {
  const all = teamsOf(person).map(describeTeam);
  const shown = all.filter((t) => t.logo).slice(0, limit);
  return { shown, more: shown.length ? all.length - shown.length : 0 };
};

// ---- Finding a team from typed text -----------------------------------------
// Short names people actually type, mapped to the word on the list
const SLANG = {
  cards: 'cardinals',
  niners: '49ers',
  dbacks: 'diamondbacks',
  bucs: 'buccaneers',
  pats: 'patriots',
  jags: 'jaguars',
  cavs: 'cavaliers',
  mavs: 'mavericks',
  sixers: '76ers',
  clips: 'clippers',
  wolves: 'timberwolves',
  phils: 'phillies',
  nats: 'nationals',
  yanks: 'yankees',
  habs: 'canadiens',
  pens: 'penguins',
  caps: 'capitals',
  bama: 'alabama',
  zags: 'gonzaga',
  noles: 'seminoles',
  canes: 'hurricanes',
  vols: 'volunteers',
};

// How well a team answers the typed text: lower is better, null is no match
const score = (team, q, qWords) => {
  if (team.abbr === q) return 0;
  if (team.nick === q || team.n === q) return 1;
  if (team.n.startsWith(q)) return 2;
  if (team.nick && team.nick.startsWith(q)) return 3;
  if (qWords.every((w) => team.words.some((tw) => tw.startsWith(w)))) return 4;
  if (q.length >= 3 && team.n.includes(q)) return 5;
  return null;
};

// Teams matching the typed text, best first: listed teams (pro leagues ahead
// of colleges on a tie), then hand-typed teams already in use (`knownCustom`
// keys). Leaves out what the person has. Nothing typed, nothing offered.
// `loosest` is the weakest kind of match allowed (see score).
export const searchTeams = (text, have = [], knownCustom = [], limit = 8, loosest = 5) => {
  const qWords = normalize(text)
    .split(' ')
    .filter(Boolean)
    .map((w) => SLANG[w] ?? w);
  const q = qWords.join(' ');
  if (!q) return [];
  const taken = (key) => have.some((k) => sameKey(k, key));
  const listed = TEAMS.map((team) => ({ team, s: score(team, q, qWords) }))
    .filter((x) => x.s !== null && x.s <= loosest && !taken(x.team.key))
    .sort(
      (a, b) => a.s - b.s || a.team.rank - b.team.rank || a.team.name.localeCompare(b.team.name)
    )
    .map((x) => x.team);
  const typed = knownCustom
    .filter((k) => isCustomKey(k) && !taken(k) && normalize(k.slice(CUSTOM.length)).includes(q))
    .map(describeTeam);
  return [...listed, ...typed].slice(0, limit);
};

// ---- The old free-text field -------------------------------------------------
// Words around a team name that say nothing about which team it is
const FILLER = new Set(
  'the a big huge die hard diehard fan fans go football basketball baseball hockey soccer'.split(
    ' '
  )
);

// "Cardinals, Suns and ASU" -> ["Cardinals", "Suns", "ASU"]
export const legacyPieces = (text) =>
  (text ?? '')
    .split(/[,;/\n]+|\s+&\s+|\s+and\s+/i)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

// The old text with one piece taken out, or null when that was the last
export const dropLegacyPiece = (text, piece) => {
  const left = legacyPieces(text);
  const at = left.indexOf(piece);
  if (at >= 0) left.splice(at, 1);
  return left.length ? left.join(', ') : null;
};

// For each piece of the old text, the listed teams it could mean (a few, best
// first; none when it reads like nothing on the list). A piece with several
// teams run together ("Cardinals Suns") is matched word by word, each word
// having to be a team's own name or the start of one ("his" is not Memphis).
export const legacyMatches = (text, have = [], limit = 4) =>
  legacyPieces(text).map((piece) => {
    const words = normalize(piece)
      .split(' ')
      .filter((w) => w && !FILLER.has(w));
    let matches = words.length ? searchTeams(words.join(' '), have, [], limit) : [];
    if (!matches.length && words.length > 1) {
      const seen = new Set();
      matches = words
        .flatMap((w) => (w.length >= 3 ? searchTeams(w, have, [], 2, 3) : []))
        .filter((t) => !seen.has(t.key) && seen.add(t.key))
        .slice(0, limit);
    }
    return { piece, matches };
  });
