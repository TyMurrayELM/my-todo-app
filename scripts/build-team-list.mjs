// Rebuilds src/lib/teamList.js, the list of teams the People screen offers,
// from ESPN's public team lists. The list is saved in the app so picking a
// team never waits on (or breaks with) ESPN. Run it when a league adds, moves
// or renames a team:
//
//   node scripts/build-team-list.mjs
//
// A team's key is "<league>:<ESPN id>" and is what gets stored on a person, so
// a rename upstream changes the name shown without touching anyone's data.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// [key prefix, ESPN path]. College is one entry per school: the Division I
// basketball list, which every major football school is also on.
const SOURCES = [
  ['nfl', 'football/nfl'],
  ['nba', 'basketball/nba'],
  ['mlb', 'baseball/mlb'],
  ['nhl', 'hockey/nhl'],
  ['mls', 'soccer/usa.1'],
  ['ncaa', 'basketball/mens-college-basketball'],
];

const teamsOf = async (path) => {
  const url = `https://site.api.espn.com/apis/site/v2/sports/${path}/teams?limit=1000`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${path}: ESPN answered ${res.status}`);
  const body = await res.json();
  return body.sports[0].leagues[0].teams.map((t) => t.team);
};

const rows = [];
for (const [league, path] of SOURCES) {
  const teams = (await teamsOf(path)).filter((t) => t.isActive !== false && !t.isAllStar);
  if (teams.length < 20) throw new Error(`${path}: only ${teams.length} teams, not saving`);
  teams
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .forEach((t) => {
      const logo = t.logos?.[0]?.href?.match(/teamlogos\/(.+)\.png$/)?.[1] ?? '';
      // the nickname is whatever follows the place ("Arizona" + "Cardinals");
      // a club named as one piece ("Austin FC", "Athletics") has none
      const nick =
        t.location && t.displayName.startsWith(`${t.location} `)
          ? t.displayName.slice(t.location.length + 1)
          : '';
      rows.push([`${league}:${t.id}`, t.displayName, nick, t.abbreviation ?? '', logo]);
    });
  console.log(`${league}: ${teams.length}`);
}

const out = `// Built by scripts/build-team-list.mjs from ESPN's team lists. Do not edit by
// hand: run the script again. Each row is
// [key, full name, nickname, abbreviation, logo path].
export const TEAM_ROWS = [
${rows.map((r) => `  ${JSON.stringify(r)},`).join('\n')}
];
`;
writeFileSync(fileURLToPath(new URL('../src/lib/teamList.js', import.meta.url)), out);
console.log(`${rows.length} teams saved`);
