import { describe, expect, it } from "vitest";
import { generateSchedule, playoffMapOrder, roundRobinMatchdays } from "./schedule";
import {
  buildIndex,
  computeStandings,
  filterGames,
  isCalendarSeason,
  leagueStandings,
  planPlayoffs,
  playoffSeries,
  seasonPodium,
  standingsMovement,
  teamFinish,
  upNext,
} from "./league";
import { playerCareer, playerLeaderboard, rankBy, suggestPotm } from "./players";
import { carryJobs, clutchPlayers, matchStories, teamStories } from "./insights";
import { playerHonoursMap, seasonHonours } from "./honours";
import { scoutReport } from "./profile";
import { defaultScore, marginBands, pickFor, projectTable, raceOutlook, scoreOptions, type RaceGame, type RaceInput } from "./scenarios";
import { dateShare, squadCoverage } from "../availability";
import { buildSampleData } from "../sample-data";
import { PLAYOFF_FORMATS, type PlayoffFormat } from "../playoff-formats";
import type { Fixture, Game, LeagueData, PlayerGameStat, Season, Team } from "../types";

const season: Season = {
  id: "s1",
  number: 1,
  name: "Season 1",
  status: "active",
  round_robins: 1,
  points_win: 2,
  points_loss: 0,
  tiebreak_order: ["nrr", "nkr", "h2h", "kills"],
  mvp_kill_weight: 1,
  mvp_revive_weight: 1,
};

function league(teamNames: string[]) {
  const data: LeagueData = {
    seasons: [season],
    teams: teamNames.map((n) => ({ id: n, name: n, tag: n, logo_url: null })),
    seasonTeams: teamNames.map((n) => ({ season_id: "s1", team_id: n })),
    players: [],
    aliases: [],
    rosters: [],
    maps: [{ id: "m21", name: "M21", wow_map_id: null, total_rounds: 21 }],
    seasonMaps: [{ season_id: "s1", map_id: "m21", sort_order: 0 }],
    fixtures: [],
    games: [],
    stats: [],
  };
  let n = 0;
  const game = (a: string, b: string, ra: number | null, rb: number | null, kills: [number, number] = [0, 0]) => {
    const f: Fixture = {
      id: `f${++n}`,
      season_id: "s1",
      type: "official",
      stage: "league",
      round_robin: 1,
      matchday: n,
      sort_order: n,
      team_a_id: a,
      team_b_id: b,
    };
    const g: Game = {
      id: `g${n}`,
      fixture_id: f.id,
      game_no: 1,
      map_id: "m21",
      scheduled_at: null,
      squad_size: 4,
      team_a_rounds: ra,
      team_b_rounds: rb,
      status: ra == null ? "scheduled" : "completed",
      potm_player_id: null,
    };
    data.fixtures.push(f);
    data.games.push(g);
    const stat = (team: string, k: number): PlayerGameStat => ({
      game_id: g.id,
      player_id: `${team}-p`,
      team_id: team,
      kills: k,
      revives: 0,
    });
    if (ra != null) data.stats.push(stat(a, kills[0]), stat(b, kills[1]));
  };
  return { data, game };
}

describe("roundRobinMatchdays", () => {
  it.each([4, 5, 6, 7, 8])("every pair meets exactly once with %i teams", (count) => {
    const teams = Array.from({ length: count }, (_, i) => `t${i}`);
    const days = roundRobinMatchdays(teams);
    const pairs = days.flat().map(([a, b]) => [a, b].sort().join("-"));
    expect(new Set(pairs).size).toBe((count * (count - 1)) / 2);
    expect(pairs.length).toBe((count * (count - 1)) / 2);
    for (const day of days) {
      const ids = day.flat();
      expect(new Set(ids).size).toBe(ids.length); // nobody plays twice on a matchday
    }
  });
});

describe("generateSchedule", () => {
  it("5 teams × 2 maps × 2 round robins = 40 league games + 4 playoff series", () => {
    const fixtures = generateSchedule({
      teamIds: ["a", "b", "c", "d", "e"],
      mapIds: ["m1", "m2"],
      roundRobins: 2,
    });
    const leagueFixtures = fixtures.filter((f) => f.stage === "league");
    expect(leagueFixtures.length).toBe(20);
    expect(leagueFixtures.flatMap((f) => f.games).length).toBe(40);
    expect(new Set(leagueFixtures.map((f) => f.matchday)).size).toBe(10);
    // each pairing plays both maps in every round robin
    for (const f of leagueFixtures) expect(f.games.map((g) => g.map_id).sort()).toEqual(["m1", "m2"]);
    expect(fixtures.filter((f) => f.stage !== "league").map((f) => f.stage)).toEqual([
      "qualifier_1",
      "eliminator",
      "qualifier_2",
      "final",
    ]);
  });

  it("swaps sides in the second round robin", () => {
    const fixtures = generateSchedule({ teamIds: ["a", "b", "c", "d"], mapIds: ["m1"], roundRobins: 2 });
    const rr1 = fixtures.filter((f) => f.round_robin === 1).map((f) => `${f.team_a_id}-${f.team_b_id}`);
    const rr2 = fixtures.filter((f) => f.round_robin === 2).map((f) => `${f.team_b_id}-${f.team_a_id}`);
    expect(rr2).toEqual(rr1);
  });

  it("skips playoffs with fewer than 4 teams", () => {
    const fixtures = generateSchedule({ teamIds: ["a", "b", "c"], mapIds: ["m1"], roundRobins: 1 });
    expect(fixtures.every((f) => f.stage === "league")).toBe(true);
  });
});

describe("computeStandings", () => {
  it("computes points, NRR, NKR and form", () => {
    const { data, game } = league(["A", "B"]);
    game("A", "B", 12, 9, [60, 40]);
    game("B", "A", 13, 10, [55, 50]);
    const idx = buildIndex(data);
    const table = leagueStandings(idx, season);
    const a = table.find((r) => r.team.id === "A")!;
    expect(a.played).toBe(2);
    expect(a.points).toBe(2);
    expect(a.roundsWon).toBe(22);
    expect(a.roundsLost).toBe(22);
    expect(a.nrr).toBeCloseTo(0);
    expect(a.kills).toBe(110);
    expect(a.killsConceded).toBe(95);
    expect(a.nkr).toBeCloseTo(15 / 44);
    expect(a.form).toEqual(["W", "L"]);
  });

  it("breaks points ties with NRR", () => {
    const { data, game } = league(["A", "B", "C"]);
    game("A", "B", 11, 10); // A +1
    game("B", "C", 15, 6); // B +9
    game("C", "A", 12, 9); // C +3
    const table = leagueStandings(buildIndex(data), season);
    // all on 2 pts; NRR: B (9+(-1))/40... compute order only
    expect(table.map((r) => r.points)).toEqual([2, 2, 2]);
    expect(table[0].team.id).toBe("B");
  });

  it("uses head-to-head only among the teams still tied", () => {
    const { data, game } = league(["A", "B"]);
    game("A", "B", 11, 10);
    game("B", "A", 11, 10);
    const custom = { ...season, tiebreak_order: ["h2h" as const, "kills" as const] };
    const idx = buildIndex(data);
    const teams: Team[] = data.teams;
    const table = computeStandings(custom, teams, filterGames(idx, { seasonId: "s1" }));
    // h2h equal (2 each), kills equal (0) → alphabetical fallback
    expect(table.map((r) => r.team.id)).toEqual(["A", "B"]);
  });

  it("marks qualified and eliminated teams conservatively", () => {
    const { data, game } = league(["A", "B", "C", "D", "E"]);
    // E has lost 3 and has 1 game left; four teams already have more than E can reach.
    game("A", "E", 12, 9);
    game("B", "E", 12, 9);
    game("C", "E", 12, 9);
    game("D", "B", 12, 9);
    game("A", "C", 12, 9);
    game("C", "D", 12, 9);
    game("B", "A", 12, 9);
    game("D", "A", 12, 9);
    game("D", "E", null, null);
    const table = leagueStandings(buildIndex(data), season);
    const e = table.find((r) => r.team.id === "E")!;
    expect(e.mark).toBe("E");
    expect(table.filter((r) => r.mark === "Q").length).toBeLessThanOrEqual(4);
  });
});

describe("playoffs", () => {
  it("seeds Q1/Eliminator, keeps game 3 for every series (needed only at 1–1), and advances winners", () => {
    const { data, game } = league(["A", "B", "C", "D", "E"]);
    // A > B > C > D > E by points
    const results: [string, string][] = [
      ["A", "B"], ["A", "C"], ["A", "D"], ["A", "E"],
      ["B", "C"], ["B", "D"], ["B", "E"],
      ["C", "D"], ["C", "E"],
      ["D", "E"],
    ];
    for (const [w, l] of results) game(w, l, 12, 9);
    const stages = ["qualifier_1", "eliminator", "qualifier_2", "final"] as const;
    stages.forEach((stage, i) => {
      data.fixtures.push({
        id: `p${i}`,
        season_id: "s1",
        type: "official",
        stage,
        round_robin: null,
        matchday: null,
        sort_order: 100 + i,
        team_a_id: null,
        team_b_id: null,
      });
      for (const no of [1, 2]) {
        data.games.push({
          id: `p${i}g${no}`,
          fixture_id: `p${i}`,
          game_no: no,
          map_id: "m21",
          scheduled_at: null,
          squad_size: null,
          team_a_rounds: null,
          team_b_rounds: null,
          status: "scheduled",
          potm_player_id: null,
        });
      }
    });

    const apply = () => {
      const plan = planPlayoffs(buildIndex(data), "s1");
      for (const ft of plan.fixtureTeams) {
        const f = data.fixtures.find((x) => x.id === ft.fixture_id)!;
        f.team_a_id = ft.team_a_id;
        f.team_b_id = ft.team_b_id;
      }
      for (const cg of plan.createGames) {
        data.games.push({
          id: `${cg.fixture_id}g3`,
          fixture_id: cg.fixture_id,
          game_no: 3,
          map_id: cg.map_id,
          scheduled_at: null,
          squad_size: null,
          team_a_rounds: null,
          team_b_rounds: null,
          status: "scheduled",
          potm_player_id: null,
        });
      }
      return plan;
    };
    const result = (id: string, a: number, b: number) => {
      const g = data.games.find((x) => x.id === id)!;
      g.team_a_rounds = a;
      g.team_b_rounds = b;
      g.status = "completed";
    };

    // Older schedules have only games 1–2: game 3 is added to every series.
    expect(apply().createGames).toHaveLength(4);
    expect(apply().createGames).toHaveLength(0);
    expect(buildIndex(data).viewById.get("p0g3")!.playoffNote).toBe("if_needed");
    expect(data.fixtures.find((f) => f.id === "p0")).toMatchObject({ team_a_id: "A", team_b_id: "B" });
    expect(data.fixtures.find((f) => f.id === "p1")).toMatchObject({ team_a_id: "C", team_b_id: "D" });

    // Q1: A wins game 1, B wins game 2 → game 3 is the decider
    result("p0g1", 12, 9);
    result("p0g2", 9, 12);
    expect(buildIndex(data).viewById.get("p0g3")!.playoffNote).toBeNull();
    result("p0g3", 9, 12); // B wins Q1 2–1
    // Eliminator: C wins 2–0, so game 3 isn't needed (and isn't up next)
    result("p1g1", 12, 9);
    result("p1g2", 12, 9);
    apply();
    const mid = buildIndex(data);
    expect(mid.viewById.get("p1g3")!.playoffNote).toBe("not_needed");
    expect(upNext(filterGames(mid, { seasonId: "s1" }), 10).map((v) => v.game.id)).not.toContain("p1g3");
    expect(data.fixtures.find((f) => f.id === "p2")).toMatchObject({ team_a_id: "A", team_b_id: "C" });
    expect(data.fixtures.find((f) => f.id === "p3")).toMatchObject({ team_a_id: "B", team_b_id: null });

    result("p2g1", 9, 12);
    result("p2g2", 9, 12); // C wins Q2
    apply();
    expect(data.fixtures.find((f) => f.id === "p3")).toMatchObject({ team_a_id: "B", team_b_id: "C" });
    result("p3g1", 12, 9);
    result("p3g2", 12, 9);
    apply();

    const idx = buildIndex(data);
    expect(playoffSeries(idx, "s1").get("final")!.winnerId).toBe("B");
    expect(teamFinish(idx, "s1", "B")).toBe("Champion");
    expect(teamFinish(idx, "s1", "C")).toBe("Runner-up");
    expect(teamFinish(idx, "s1", "A")).toBe("3rd");
    expect(teamFinish(idx, "s1", "D")).toBe("4th");
    expect(teamFinish(idx, "s1", "E")).toBe("5th");
  });
});

describe("players", () => {
  it("suggests the top MVP score on the winning side", () => {
    expect(
      suggestPotm(season, [
        { player_id: "x", kills: 10, revives: 0 },
        { player_id: "y", kills: 8, revives: 4 },
      ]),
    ).toBe("y");
  });

  it("sample data: careers follow players across teams and seasons", () => {
    const data = buildSampleData();
    const idx = buildIndex(data);
    // "Kairo" (index 4 in the IGN list) stayed at CV; "Blitz" (index 3) moved CV → BLZ in S2.
    const blitz = data.players.find((p) => p.ign === "Blitz")!;
    const career = playerCareer(idx, blitz.id, "official")!;
    const teamsBySeason = career.seasons.map((s) => [s.season.number, s.teams.map((t) => t.tag)]);
    expect(teamsBySeason).toEqual([
      [2, ["BLZ"]],
      [1, ["CV"]],
    ]);
    // every logged stat belongs to the team recorded for that game
    for (const row of career.log) expect(row.team?.id).toBe(row.stat.team_id);

    const s1 = data.seasons.find((s) => s.number === 1)!;
    const s1Final = playoffSeries(idx, s1.id).get("final")!;
    expect(s1Final.winnerId).not.toBeNull();

    const board = playerLeaderboard(idx, filterGames(idx, { seasonId: s1.id, type: "official" }));
    expect(rankBy(board, "kills")[0].kills).toBeGreaterThan(0);
  });
});

describe("calendar-planned seasons", () => {
  it("generates fixtures without matchdays but keeps the balanced order", () => {
    const fx = generateSchedule({ teamIds: ["A", "B", "C", "D"], mapIds: ["m1", "m2"], roundRobins: 1, matchdays: false });
    const league = fx.filter((f) => f.stage === "league");
    expect(league).toHaveLength(6);
    expect(league.every((f) => f.matchday === null)).toBe(true);
    expect(league.map((f) => f.sort_order)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(league.flatMap((f) => f.games)).toHaveLength(12);
  });

  it("orders games by date (unscheduled last) and numbers matches in that order", () => {
    const { data, game } = league(["A", "B", "C"]);
    game("A", "B", null, null);
    game("A", "C", null, null);
    game("B", "C", null, null);
    for (const f of data.fixtures) f.matchday = null;
    data.games[0].scheduled_at = null;
    data.games[1].scheduled_at = "2026-11-08T14:00:00Z";
    data.games[2].scheduled_at = "2026-11-07T14:00:00Z";
    const idx = buildIndex(data);
    expect(isCalendarSeason(idx, "s1")).toBe(true);
    expect(filterGames(idx, { seasonId: "s1" }).map((v) => `${v.label}:${v.game.id}`)).toEqual(["Match 1:g3", "Match 2:g2", "Match 3:g1"]);
  });

  it("movement compares with the table before the latest match date", () => {
    const { data, game } = league(["A", "B", "C"]);
    game("B", "C", 11, 5); // day 1: B top
    game("A", "C", 11, 3); // day 2
    game("A", "B", 11, 2); // day 2: A goes top
    for (const f of data.fixtures) f.matchday = null;
    data.games[0].scheduled_at = "2026-11-07T14:00:00Z";
    data.games[1].scheduled_at = "2026-11-08T14:00:00Z";
    data.games[2].scheduled_at = "2026-11-08T15:00:00Z";
    const move = standingsMovement(buildIndex(data), season);
    expect(move.get("A")).toBeGreaterThan(0);
    expect(move.get("B")).toBeLessThan(0);
  });

  it("matchday seasons are not calendar seasons", () => {
    const { data, game } = league(["A", "B"]);
    game("A", "B", null, null);
    expect(isCalendarSeason(buildIndex(data), "s1")).toBe(false);
  });
});

describe("playoff maps", () => {
  it("defaults to the longest maps first: 23, 21, then 19 rounds", () => {
    const pool = [
      { id: "cr21", total_rounds: 21 },
      { id: "rr19a", total_rounds: 19 },
      { id: "cr23", total_rounds: 23 },
      { id: "rr19b", total_rounds: 19 },
    ];
    expect(playoffMapOrder(pool)).toEqual(["cr23", "cr21", "rr19a"]);
    expect(playoffMapOrder([{ id: "only", total_rounds: 21 }])).toEqual(["only", "only", "only"]);
    const fx = generateSchedule({ teamIds: ["A", "B", "C", "D"], mapIds: ["cr21", "rr19a"], roundRobins: 1, playoffMapIds: playoffMapOrder(pool) });
    const q1 = fx.find((f) => f.stage === "qualifier_1")!;
    expect(q1.games.map((g) => `${g.game_no}:${g.map_id}`)).toEqual(["1:cr23", "2:cr21", "3:rr19a"]);
  });
});

describe("playoff formats", () => {
  // A > B > C > D by points, league finished, then the format's playoff series (games 1–3 each).
  function finished(format: PlayoffFormat) {
    const { data, game } = league(["A", "B", "C", "D"]);
    data.seasons[0] = { ...data.seasons[0], playoff_format: format };
    const results: [string, string][] = [["A", "B"], ["A", "C"], ["A", "D"], ["B", "C"], ["B", "D"], ["C", "D"]];
    for (const [w, l] of results) game(w, l, 12, 9);
    const fx = generateSchedule({ teamIds: ["A", "B", "C", "D"], mapIds: ["m21"], roundRobins: 1, playoffStages: PLAYOFF_FORMATS[format].stages });
    fx.filter((f) => f.stage !== "league").forEach((f, i) => {
      data.fixtures.push({ id: f.stage, season_id: "s1", type: "official", stage: f.stage, round_robin: null, matchday: null, sort_order: 100 + i, team_a_id: null, team_b_id: null });
      for (const g of f.games)
        data.games.push({ id: `${f.stage}-${g.game_no}`, fixture_id: f.stage, game_no: g.game_no, map_id: "m21", scheduled_at: null, squad_size: null, team_a_rounds: null, team_b_rounds: null, status: "scheduled", potm_player_id: null });
    });
    const apply = () => {
      for (const ft of planPlayoffs(buildIndex(data), "s1").fixtureTeams) Object.assign(data.fixtures.find((f) => f.id === ft.fixture_id)!, ft);
    };
    const win = (stage: string, aWins: boolean) => {
      for (const no of [1, 2]) Object.assign(data.games.find((g) => g.id === `${stage}-${no}`)!, { team_a_rounds: aWins ? 12 : 9, team_b_rounds: aWins ? 9 : 12, status: "completed" });
      apply();
    };
    apply();
    const teams = (id: string) => {
      const f = data.fixtures.find((x) => x.id === id)!;
      return [f.team_a_id, f.team_b_id];
    };
    return { data, apply, win, teams };
  }

  it("top 3: 1st waits in the Final, 2nd v 3rd in the Eliminator", () => {
    const t = finished("top3");
    expect(t.data.fixtures.filter((f) => f.stage !== "league").map((f) => f.stage)).toEqual(["eliminator", "final"]);
    expect(t.teams("eliminator")).toEqual(["B", "C"]);
    expect(t.teams("final")).toEqual(["A", null]);
    t.win("eliminator", false); // C beats B
    expect(t.teams("final")).toEqual(["A", "C"]);
    t.win("final", true);
    const idx = buildIndex(t.data);
    expect(seasonPodium(idx, "s1").champion?.id).toBe("A");
    expect(teamFinish(idx, "s1", "C")).toBe("Runner-up");
    expect(teamFinish(idx, "s1", "B")).toBe("3rd");
    expect(teamFinish(idx, "s1", "D")).toBe("4th");
    expect(leagueStandings(idx, idx.data.seasons[0]).filter((r) => r.mark === "Q").map((r) => r.team.id)).toEqual(["A", "B", "C"]);
  });

  it("semi-finals: 1st v 4th and 2nd v 3rd, winners in the Final", () => {
    const t = finished("semis4");
    expect(t.teams("semi_final_1")).toEqual(["A", "D"]);
    expect(t.teams("semi_final_2")).toEqual(["B", "C"]);
    t.win("semi_final_1", false); // D upsets A
    t.win("semi_final_2", true);
    expect(t.teams("final")).toEqual(["D", "B"]);
    t.win("final", true);
    const idx = buildIndex(t.data);
    expect(seasonPodium(idx, "s1").champion?.id).toBe("D");
    expect(teamFinish(idx, "s1", "A")).toBe("Semi-finalist");
  });

  it("top 2: a single Final between 1st and 2nd", () => {
    const t = finished("final2");
    expect(t.teams("final")).toEqual(["A", "B"]);
    t.win("final", false);
    expect(seasonPodium(buildIndex(t.data), "s1")).toMatchObject({ champion: { id: "B" }, runnerUp: { id: "A" } });
  });

  it("no playoffs: the league winner is champion", () => {
    const t = finished("none");
    expect(t.data.fixtures.some((f) => f.stage !== "league")).toBe(false);
    const idx = buildIndex(t.data);
    expect(seasonPodium(idx, "s1").champion?.id).toBe("A");
    expect(teamFinish(idx, "s1", "A")).toBe("Champion");
    expect(teamFinish(idx, "s1", "B")).toBe("Runner-up");
  });

  it("honours: both squads, the Final score, its star and each player's tags", () => {
    const t = finished("final2");
    for (const id of ["a1", "a2", "b1", "bench"]) t.data.players.push({ id, ign: id, bgmi_uid: null, real_name: null, photo_url: null });
    const roster = (player_id: string, team_id: string) => ({ id: `r-${player_id}`, season_id: "s1", team_id, player_id, joined_on: "2026-01-01", left_on: null });
    t.data.rosters.push(roster("a1", "A"), roster("a2", "A"), roster("b1", "B"), roster("bench", "B"));
    expect(seasonHonours(buildIndex(t.data), "s1")).toBeNull(); // Final not played yet
    t.win("final", false); // B beats A 2–0
    const st = (game_id: string, player_id: string, team_id: string, kills: number) => ({ game_id, player_id, team_id, kills, revives: 0 });
    t.data.stats.push(st("final-1", "b1", "B", 9), st("final-2", "b1", "B", 7), st("final-1", "a1", "A", 5), st("final-1", "a2", "A", 6));
    const idx = buildIndex(t.data);
    const h = seasonHonours(idx, "s1")!;
    expect(h).toMatchObject({ champion: { id: "B" }, runnerUp: { id: "A" }, final: { won: 2, lost: 0 }, finalStar: { player: { id: "b1" }, kills: 16 } });
    // Roster members count even without games; most kills first.
    expect(h.championSquad.map((m) => [m.player.id, m.games, m.kills])).toEqual([["b1", 2, 16], ["bench", 0, 0]]);
    expect(h.runnerUpSquad.map((m) => m.player.id)).toEqual(["a2", "a1"]);
    const tags = playerHonoursMap(idx);
    expect(tags.get("bench")).toMatchObject([{ kind: "champion", team: { id: "B" }, season: { number: 1 } }]);
    expect(tags.get("a1")).toMatchObject([{ kind: "runner-up", team: { id: "A" } }]);
  });

  it("honours: with no playoffs the top two of the table, no Final line", () => {
    const h = seasonHonours(buildIndex(finished("none").data), "s1")!;
    expect(h).toMatchObject({ champion: { id: "A" }, runnerUp: { id: "B" }, final: null, finalStar: null });
  });
});

describe("contribution and match stories", () => {
  // Three games between A and B; A has two players (a1 carries), B one.
  function data() {
    const { data, game } = league(["A", "B"]);
    game("A", "B", 11, 10, [0, 0]); // g1: A wins by one round
    game("B", "A", 12, 9, [0, 0]); // g2: B wins by three
    game("A", "B", 11, 10, [0, 0]); // g3: A wins by one round, with fewer kills (an upset)
    data.stats = [];
    const st = (game_id: string, player_id: string, team_id: string, kills: number) => data.stats.push({ game_id, player_id, team_id, kills, revives: 0 });
    for (const p of ["a1", "a2", "b1"]) data.players.push({ id: p, ign: p.toUpperCase(), bgmi_uid: null, real_name: null, photo_url: null });
    st("g1", "a1", "A", 12); st("g1", "a2", "A", 8); st("g1", "b1", "B", 15);
    st("g2", "a1", "A", 6); st("g2", "a2", "A", 14); st("g2", "b1", "B", 25);
    st("g3", "a1", "A", 10); st("g3", "a2", "A", 5); st("g3", "b1", "B", 22);
    data.games.forEach((g, i) => (g.scheduled_at = `2026-11-0${i + 1}T14:00:00Z`));
    return buildIndex(data);
  }

  it("works out each player's share of the team's kills, in all games and in wins", () => {
    const idx = data();
    const a1 = playerLeaderboard(idx, filterGames(idx, { seasonId: "s1" })).find((r) => r.player.id === "a1")!;
    expect(a1.teamKills).toBe(55); // 20 + 20 + 15
    expect(a1.share).toBeCloseTo(28 / 55);
    expect(a1.winShare).toBeCloseTo(22 / 35); // g1 + g3
    expect(a1.wins).toBe(2);
    expect(a1.rounds).toBe(63);
    expect(a1.kpr).toBeCloseTo(28 / 63);
    expect(a1.carries).toBe(2); // 60% in g1, 67% in g3
    expect(a1.best).toBe(12);
    expect(rankBy(playerLeaderboard(idx, filterGames(idx, { seasonId: "s1" })), "share")[0].player.id).toBe("b1");
  });

  it("finds thrillers, upsets, carries, clutch players and streaks", () => {
    const idx = data();
    const games = filterGames(idx, { seasonId: "s1" });
    const m = matchStories(games);
    expect(m.thrillers.map((t) => t.view.game.id)).toEqual(["g3", "g1"]);
    expect(m.upsets.map((u) => u.view.game.id)).toEqual(["g3"]); // A won g3 with 15 kills to 22
    expect(m.blowouts[0].view.game.id).toBe("g2");
    expect(m.bloodbaths[0].totalKills).toBe(45);
    const carries = carryJobs(idx, games);
    expect(carries[0]).toMatchObject({ player: { id: "a2" }, kills: 14, teamKills: 20, won: false }); // 70% in a loss
    expect(carries[1]).toMatchObject({ player: { id: "a1" }, kills: 10, teamKills: 15, won: true });
    expect(carries.some((c) => c.player.id === "b1")).toBe(false); // alone on the scoresheet: not a carry
    expect(clutchPlayers(idx, games)[0]).toMatchObject({ player: { id: "a1" }, kills: 22, games: 2 });
    const [a, b] = teamStories(games);
    expect(a).toMatchObject({ team: { id: "A" }, closeWins: 2, closeLosses: 0, upsetWins: 1, longestStreak: 1, current: 1 });
    expect(b).toMatchObject({ team: { id: "B" }, closeWins: 0, closeLosses: 2, current: -1 });
  });
});

describe("scouting report", () => {
  // Six games, A v B. a1 is the steady top fragger, a2 swings, b1 plays every game for B.
  function data(games = 6) {
    const { data, game } = league(["A", "B"]);
    const aWins = [true, true, false, true, true, true];
    for (let i = 0; i < games; i++) game(aWins[i] ? "A" : "B", aWins[i] ? "B" : "A", 12, 9);
    data.stats = [];
    for (const p of ["a1", "a2", "b1"]) data.players.push({ id: p, ign: p.toUpperCase(), bgmi_uid: null, real_name: null, photo_url: null });
    const a2Kills = [2, 20, 4, 18, 3, 15];
    data.games.forEach((g, i) => {
      g.scheduled_at = `2026-11-0${i + 1}T14:00:00Z`;
      data.stats.push({ game_id: g.id, player_id: "a1", team_id: "A", kills: 14, revives: 0 });
      data.stats.push({ game_id: g.id, player_id: "a2", team_id: "A", kills: a2Kills[i], revives: 0 });
      data.stats.push({ game_id: g.id, player_id: "b1", team_id: "B", kills: 8, revives: 0 });
    });
    return buildIndex(data);
  }

  it("rates players 40–99 against the league, with an overall", () => {
    const idx = data();
    const a1 = scoutReport(idx, "a1")!;
    const a2 = scoutReport(idx, "a2")!;
    expect(a1.ratings).toHaveLength(6);
    for (const r of a1.ratings) {
      expect(r.value).toBeGreaterThanOrEqual(40);
      expect(r.value).toBeLessThanOrEqual(99);
    }
    const val = (rep: typeof a1, key: string) => rep.ratings.find((r) => r.key === key)!.value;
    expect(val(a1, "fragging")).toBeGreaterThan(val(a2, "fragging")); // 14 a game vs 10.3
    expect(val(a1, "consistency")).toBeGreaterThan(val(a2, "consistency")); // same every game vs swingy
    expect(a1.overall).toBeGreaterThan(a2.overall!);
  });

  it("form is oldest first; highlights find the best duo and the win streak", () => {
    const r = scoutReport(data(), "a2")!;
    expect(r.form.map((f) => f.kills)).toEqual([2, 20, 4, 18, 3, 15]);
    expect(r.form.map((f) => f.won)).toEqual([true, true, false, true, true, true]);
    expect(r.bestGame).toMatchObject({ kills: 20 });
    expect(r.bestPartner).toMatchObject({ player: { id: "a1" }, games: 6, wins: 5 });
    expect(r.longestWinStreak).toBe(3);
    expect(r.favouriteOpponent).toMatchObject({ team: { id: "B" }, games: 6 });
  });

  it("no ratings before the minimum number of games", () => {
    const r = scoutReport(data(3), "a1")!;
    expect(r.overall).toBeNull();
    expect(r.ratings).toEqual([]);
    expect(r.form).toHaveLength(3);
  });
});

describe("availability cover", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03"];
  it("share of match days (maybe counts half), null when unanswered", () => {
    expect(dateShare(days, { "2026-12-01": "yes", "2026-12-02": "maybe", "2026-12-03": "no" })).toBeCloseTo(0.5);
    expect(dateShare(days, {})).toBeNull();
  });
  it("a day is covered when enough players said yes", () => {
    const squad = [
      { "2026-12-01": "yes", "2026-12-02": "yes" },
      { "2026-12-01": "yes", "2026-12-02": "maybe" },
      { "2026-12-01": "no" },
    ] as Record<string, "yes" | "maybe" | "no">[];
    expect(squadCoverage(days, squad, 2).map((d) => [d.ok, d.risky])).toEqual([
      [true, false],
      [false, true],
      [false, false],
    ]);
  });
});

describe("what-if scenarios", () => {
  const teams: Team[] = ["A", "B", "C", "D"].map((n) => ({ id: n, name: n, tag: n, logo_url: null }));
  let n = 0;
  const rg = (a: string, b: string, ra: number | null = null, rb: number | null = null, total = 19): RaceGame => ({
    id: `r${++n}`,
    label: `Match ${n}`,
    scheduledAt: null,
    a,
    b,
    totalRounds: total,
    done: ra != null,
    ra,
    rb,
    killsA: 0,
    killsB: 0,
    revivesA: 0,
    revivesB: 0,
  });
  // A 4 pts, B 2, C 2, D 0 with A–D and B–C still to play. Top 3 qualify, 1st straight to the Final.
  const input: RaceInput = {
    season,
    teams,
    qualify: 3,
    edge: 1,
    games: [rg("A", "B", 11, 8), rg("A", "C", 11, 8), rg("B", "D", 11, 8), rg("C", "D", 11, 8), rg("A", "D"), rg("B", "C")],
  };
  const ad = input.games[4];
  const bc = input.games[5];

  it("score options use every round, closest first", () => {
    expect(scoreOptions(19)[0]).toEqual([10, 9]);
    expect(scoreOptions(19).at(-1)).toEqual([19, 0]);
    expect(defaultScore(19)).toEqual([11, 8]);
    expect(defaultScore(21)).toEqual([12, 9]);
    expect(pickFor(bc, "C")).toEqual({ ra: 8, rb: 11 });
  });

  it("projects the table from picked results and keeps the rest as remaining", () => {
    const table = projectTable(input, { [bc.id]: pickFor(bc, "B") });
    expect(table.map((r) => [r.team.id, r.points])).toEqual([["A", 4], ["B", 4], ["C", 2], ["D", 0]]);
    expect(table.find((r) => r.team.id === "A")!.remaining).toBe(1);
  });

  it("tries every outcome: clinched, alive only on a tie-breaker, out", () => {
    const o = raceOutlook(input, {});
    expect(o.exact).toBe(true);
    expect(o.scenarios).toBe(4);
    const a = o.teams.find((t) => t.teamId === "A")!;
    expect([a.best, a.worst]).toEqual([1, 2]);
    expect(a.targets[0]).toMatchObject({ places: 3, clinched: true, chance: 1 });
    expect(a.targets[1].clinched).toBe(false);
    const d = o.teams.find((t) => t.teamId === "D")!;
    expect(d.targets[0].out).toBe(false);
    expect(d.targets[0].byWins).toEqual([
      { wins: 0, of: 1, sure: 0, tie: 0, out: 2 },
      { wins: 1, of: 1, sure: 0, tie: 2, out: 0 },
    ]);
    // If C loses to B, C is through when A beats D, and level with D on points when D wins.
    const c = o.teams.find((t) => t.teamId === "C")!;
    expect(c.targets[0].byWins[0].hinge).toEqual({ teamId: "A", of: 1, opponents: ["D"], verdicts: ["tie", "sure"] });
    expect(c.targets[0].byWins[1]).toMatchObject({ sure: 2, tie: 0, out: 0 });
    // Once D's loss is picked, D is out.
    const after = raceOutlook(input, { [ad.id]: pickFor(ad, "A") });
    expect(after.teams.find((t) => t.teamId === "D")!.targets[0].out).toBe(true);
    expect(after.teams.find((t) => t.teamId === "A")!.targets[1].clinched).toBe(true);
  });

  it("finds the winning margin where the order flips", () => {
    // A beat B 15–4 (+11). If B wins the return game, B needs to win by more than 11 rounds to finish above A.
    const two: RaceInput = { season, teams: teams.slice(0, 2), qualify: 0, edge: null, games: [rg("A", "B", 15, 4), rg("B", "A")] };
    const g = two.games[1];
    const bands = marginBands(two, { [g.id]: pickFor(g, "B") }, g.id);
    expect(bands).toEqual([
      { from: [10, 9], to: [15, 4], order: ["A", "B"] },
      { from: [16, 3], to: [19, 0], order: ["B", "A"] },
    ]);
  });
});
