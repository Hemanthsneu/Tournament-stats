// "What if" maths for the end of a league stage: project the table from picked results, count how
// every remaining outcome finishes, and show where a winning margin changes the order.
// Pure functions over plain data, so the table page can run them live in the browser.
import { computeStandings, type StandingGame, type StandingRow } from "./league";
import type { Season, Team } from "../types";

export interface RaceGame {
  id: string;
  /** "Match 19" */
  label: string;
  scheduledAt: string | null;
  a: string;
  b: string;
  totalRounds: number;
  done: boolean;
  ra: number | null;
  rb: number | null;
  killsA: number;
  killsB: number;
  revivesA: number;
  revivesB: number;
}

/** A picked result: rounds for side A and side B (never level). */
export interface RacePick {
  ra: number;
  rb: number;
}

export type RacePicks = Record<string, RacePick>;

export interface RaceInput {
  season: Season;
  teams: Team[];
  games: RaceGame[];
  /** Playoff places (0 = no playoffs, 1st is champion). */
  qualify: number;
  /** Places with a head start (top 2 in IPL style, 1st in top 3), if any. */
  edge: number | null;
}

/** Winning scores that use every round, closest first: 10–9 … 19–0 on a 19-round map. */
export function scoreOptions(total: number): [number, number][] {
  const out: [number, number][] = [];
  for (let w = Math.floor(total / 2) + 1; w <= total; w++) out.push([w, total - w]);
  return out.length ? out : [[1, 0]];
}

/** A typical, fairly close win: 11–8 on 19 rounds, 12–9 on 21. */
export function defaultScore(total: number): [number, number] {
  const opts = scoreOptions(total);
  return opts[Math.min(1, opts.length - 1)];
}

export function pickFor(g: RaceGame, winner: string, score?: [number, number]): RacePick {
  const [w, l] = score ?? defaultScore(g.totalRounds);
  return winner === g.a ? { ra: w, rb: l } : { ra: l, rb: w };
}

export const pickWinner = (g: RaceGame, p: RacePick) => (p.ra > p.rb ? g.a : g.b);

function toStanding(g: RaceGame, teams: Map<string, Team>, pick?: RacePick): StandingGame {
  const teamA = teams.get(g.a) ?? null;
  const teamB = teams.get(g.b) ?? null;
  const ra = g.done ? g.ra : (pick?.ra ?? null);
  const rb = g.done ? g.rb : (pick?.rb ?? null);
  const completed = ra != null && rb != null && ra !== rb;
  const aWon = completed && ra! > rb!;
  return {
    completed,
    teamA,
    teamB,
    winnerId: completed ? (aWon ? g.a : g.b) : null,
    loserId: completed ? (aWon ? g.b : g.a) : null,
    // Kills aren't known for an unplayed game: a picked result counts as level on kills.
    killsA: g.done ? g.killsA : 0,
    killsB: g.done ? g.killsB : 0,
    revivesA: g.done ? g.revivesA : 0,
    revivesB: g.done ? g.revivesB : 0,
    game: { team_a_rounds: ra, team_b_rounds: rb },
  };
}

/** The table with the picked results added; unpicked games still count as remaining. */
export function projectTable(input: RaceInput, picks: RacePicks): StandingRow[] {
  const teams = new Map(input.teams.map((t) => [t.id, t]));
  const games = input.games.map((g) => toStanding(g, teams, picks[g.id]));
  return computeStandings(input.season, input.teams, games, { playoffSpots: input.qualify });
}

export const openGames = (input: RaceInput, picks: RacePicks) => input.games.filter((g) => !g.done && !picks[g.id]);

export interface TargetOutlook {
  places: number;
  /** Share of outcomes (each open game a coin flip, close scores) that finish in the top `places`. */
  chance: number;
  /** In the top `places` whatever happens. */
  clinched: boolean;
  /** Can't reach the top `places` on points, whatever happens. */
  out: boolean;
  /** By number of wins in the team's own open games: how many outcomes are sure / need tie-breakers / are out. */
  byWins: WinsBucket[];
}

export type Verdict = "sure" | "tie" | "out";

export interface WinsBucket {
  wins: number;
  of: number;
  sure: number;
  tie: number;
  out: number;
  /** When it comes down to one other team: its results in its other open games decide it. */
  hinge?: { teamId: string; of: number; opponents: string[]; verdicts: Verdict[] };
}

export interface TeamOutlook {
  teamId: string;
  /** Best and worst possible finish on points (a tie can go either way). */
  best: number;
  worst: number;
  open: number;
  targets: TargetOutlook[];
}

export interface RaceOutlook {
  teams: TeamOutlook[];
  scenarios: number;
  /** false when there were too many open games to try every outcome and a sample was used. */
  exact: boolean;
}

const MAX_EXACT = 14;
const SAMPLES = 6000;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function raceTargets(input: Pick<RaceInput, "qualify" | "edge">): number[] {
  const out: number[] = [];
  if (input.qualify > 0) out.push(input.qualify);
  const head = input.edge ?? (input.qualify === 0 ? 1 : null);
  if (head && !out.includes(head)) out.push(head);
  return out;
}

/** Plays out every remaining result (or a large sample) and counts where each team finishes. */
export function raceOutlook(input: RaceInput, picks: RacePicks): RaceOutlook {
  const open = openGames(input, picks);
  const targets = raceTargets(input);
  const teams = new Map(input.teams.map((t) => [t.id, t]));
  const fixed = input.games.filter((g) => g.done || picks[g.id]).map((g) => toStanding(g, teams, picks[g.id]));
  const basePts = new Map(input.teams.map((t) => [t.id, 0]));
  for (const g of fixed) {
    if (!g.completed) continue;
    basePts.set(g.winnerId!, basePts.get(g.winnerId!)! + input.season.points_win);
    basePts.set(g.loserId!, basePts.get(g.loserId!)! + input.season.points_loss);
  }
  const openCount = new Map(input.teams.map((t) => [t.id, 0]));
  for (const g of open) {
    openCount.set(g.a, openCount.get(g.a)! + 1);
    openCount.set(g.b, openCount.get(g.b)! + 1);
  }

  const stats = new Map(
    input.teams.map((t) => [
      t.id,
      {
        best: Infinity,
        worst: 0,
        targets: targets.map((places) => ({
          places,
          hits: 0,
          sure: 0,
          reach: 0,
          byWins: Array.from({ length: openCount.get(t.id)! + 1 }, (_, wins) => ({ wins, of: openCount.get(t.id)!, sure: 0, tie: 0, out: 0 })),
        })),
      },
    ]),
  );

  // Per team: the open games each other team plays that don't involve it.
  const otherGames = new Map(
    input.teams.map((t) => [
      t.id,
      new Map(input.teams.filter((r) => r.id !== t.id).map((r) => [r.id, open.filter((g) => (g.a === r.id || g.b === r.id) && g.a !== t.id && g.b !== t.id)])),
    ]),
  );
  // seen[team][target][wins][rival][rivalWins] = verdicts seen
  const seen = new Map<string, Set<Verdict>>();
  const seenKey = (t: string, ti: number, k: number, r: string, rw: number) => `${t}|${ti}|${k}|${r}|${rw}`;

  const exact = open.length <= MAX_EXACT;
  const total = exact ? 2 ** open.length : SAMPLES;
  const rand = mulberry32(open.length * 7919 + Object.keys(picks).length * 104729 + input.games.length);

  for (let s = 0; s < total; s++) {
    const pts = new Map(basePts);
    const wins = new Map(input.teams.map((t) => [t.id, 0]));
    const scenario: RacePicks = {};
    open.forEach((g, i) => {
      const aWins = exact ? ((s >> i) & 1) === 0 : rand() < 0.5;
      const winner = aWins ? g.a : g.b;
      const loser = aWins ? g.b : g.a;
      pts.set(winner, pts.get(winner)! + input.season.points_win);
      pts.set(loser, pts.get(loser)! + input.season.points_loss);
      wins.set(winner, wins.get(winner)! + 1);
      scenario[g.id] = pickFor(g, winner);
    });
    const winnerOf = (g: RaceGame) => pickWinner(g, scenario[g.id]);
    // Tie-breakers as they'd stand with close results in the open games.
    const order = computeStandings(
      input.season,
      input.teams,
      [...fixed, ...open.map((g) => toStanding(g, teams, scenario[g.id]))],
    ).map((r) => r.team.id);

    for (const t of input.teams) {
      const st = stats.get(t.id)!;
      const mine = pts.get(t.id)!;
      let above = 0;
      let level = 0;
      for (const o of input.teams) {
        if (o.id === t.id) continue;
        const p = pts.get(o.id)!;
        if (p > mine) above++;
        else if (p === mine) level++;
      }
      const best = above + 1;
      const worst = above + level + 1;
      st.best = Math.min(st.best, best);
      st.worst = Math.max(st.worst, worst);
      const pos = order.indexOf(t.id) + 1;
      st.targets.forEach((tg, ti) => {
        if (pos <= tg.places) tg.hits++;
        if (worst <= tg.places) tg.sure++;
        if (best <= tg.places) tg.reach++;
        const k = wins.get(t.id)!;
        const bucket = tg.byWins[k];
        const verdict: Verdict = worst <= tg.places ? "sure" : best <= tg.places ? "tie" : "out";
        bucket[verdict]++;
        if (exact) {
          for (const [rival, games] of otherGames.get(t.id)!) {
            if (!games.length) continue;
            const rw = games.filter((g) => winnerOf(g) === rival).length;
            const key = seenKey(t.id, ti, k, rival, rw);
            const set = seen.get(key) ?? new Set<Verdict>();
            set.add(verdict);
            seen.set(key, set);
          }
        }
      });
    }
  }

  return {
    scenarios: total,
    exact,
    teams: input.teams.map((t) => {
      const st = stats.get(t.id)!;
      return {
        teamId: t.id,
        best: st.best,
        worst: st.worst,
        open: openCount.get(t.id)!,
        targets: st.targets.map((tg, ti) => ({
          places: tg.places,
          chance: tg.hits / total,
          // With every game picked the order is settled by the picked scores, tie-breakers included.
          clinched: open.length === 0 ? tg.hits === total : exact && tg.sure === total,
          out: open.length === 0 ? tg.hits === 0 : exact && tg.reach === 0,
          byWins: tg.byWins.map((b) => {
            const mixed = [b.sure, b.tie, b.out].filter((x) => x > 0).length > 1;
            if (!exact || !mixed) return b;
            // A rival whose own results alone decide this bucket.
            for (const [rival, games] of otherGames.get(t.id)!) {
              if (!games.length) continue;
              const verdicts: Verdict[] = [];
              let clean = true;
              for (let rw = 0; rw <= games.length && clean; rw++) {
                const set = seen.get(seenKey(t.id, ti, b.wins, rival, rw));
                if (!set || set.size !== 1) clean = false;
                else verdicts.push([...set][0]);
              }
              if (clean && new Set(verdicts).size > 1) {
                const opponents = [...new Set(games.map((g) => (g.a === rival ? g.b : g.a)))];
                return { ...b, hinge: { teamId: rival, of: games.length, opponents, verdicts } };
              }
            }
            return b;
          }),
        })),
      };
    }),
  };
}

export interface MarginBand {
  /** Closest and biggest winning score in the band, as [winner, loser] rounds. */
  from: [number, number];
  to: [number, number];
  /** Team ids, 1st first. */
  order: string[];
}

/** For a picked game: which winning margins give which table, closest win first. */
export function marginBands(input: RaceInput, picks: RacePicks, gameId: string): MarginBand[] {
  const g = input.games.find((x) => x.id === gameId);
  const pick = picks[gameId];
  if (!g || !pick) return [];
  const winner = pickWinner(g, pick);
  const bands: MarginBand[] = [];
  for (const score of scoreOptions(g.totalRounds)) {
    const order = projectTable(input, { ...picks, [gameId]: pickFor(g, winner, score) }).map((r) => r.team.id);
    const last = bands[bands.length - 1];
    if (last && last.order.join() === order.join()) last.to = score;
    else bands.push({ from: score, to: score, order });
  }
  return bands;
}
