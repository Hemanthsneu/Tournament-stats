"use client";

import { useMemo, useState } from "react";
import { TeamLink, TeamLogo } from "@/components/team";
import { ordinal } from "@/lib/engine/league";
import {
  marginBands,
  pickFor,
  pickWinner,
  projectTable,
  raceOutlook,
  scoreOptions,
  type MarginBand,
  type RaceGame,
  type RaceInput,
  type RacePicks,
  type TargetOutlook,
  type TeamOutlook,
  type Verdict,
  type WinsBucket,
} from "@/lib/engine/scenarios";
import { signed } from "@/lib/format";
import { fmtDate } from "@/lib/time";
import type { Team } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface RaceLabProps {
  input: RaceInput;
  /** First-round match-ups by table position: [label, team A index, team B index or null]. */
  picture: [string, number, number | null][];
  /** "Playoffs · top 3" */
  qualifyLabel: string;
  /** "1st · straight to the Final" */
  edgeLabel: string | null;
  /** What the team at position `picture[i][1]` does while it waits, e.g. "waits for the Eliminator winner". */
  waitNote: string;
}

const score = ([w, l]: [number, number]) => `${w}–${l}`;

export function RaceLab({ input, picture, qualifyLabel, edgeLabel, waitNote }: RaceLabProps) {
  const [picks, setPicks] = useState<RacePicks>({});
  const team = useMemo(() => new Map(input.teams.map((t) => [t.id, t])), [input.teams]);
  const current = useMemo(() => projectTable(input, {}), [input]);
  const table = useMemo(() => projectTable(input, picks), [input, picks]);
  const outlook = useMemo(() => raceOutlook(input, picks), [input, picks]);
  const open = input.games.filter((g) => !g.done);
  const picked = Object.keys(picks).length;
  const nowPos = new Map(current.map((r) => [r.team.id, r.position]));

  const choose = (g: RaceGame, winner: string) =>
    setPicks((p) => {
      const next = { ...p };
      if (p[g.id] && pickWinner(g, p[g.id]) === winner) delete next[g.id];
      else next[g.id] = pickFor(g, winner);
      return next;
    });
  const setScore = (g: RaceGame, s: [number, number]) => setPicks((p) => ({ ...p, [g.id]: pickFor(g, pickWinner(g, p[g.id]), s) }));

  const targetName = (places: number) =>
    places === input.qualify || input.qualify === 0 ? qualifyLabel : (edgeLabel ?? `Top ${places}`);
  const lines = [input.qualify, input.edge].filter((x): x is number => !!x);

  return (
    <section id="what-if" className="mt-10 scroll-mt-20">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2.5 font-heading text-xl font-bold tracking-wide uppercase">
            <span className="h-5 w-1 bg-hot" aria-hidden />
            What if? Race to the playoffs
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-pretty text-muted-foreground">
            {open.length} league {open.length === 1 ? "game" : "games"} left. Tap the team you think wins, set the score, and the table, the chances and what each team needs all update straight away.
          </p>
        </div>
        {picked > 0 && (
          <button
            type="button"
            onClick={() => setPicks({})}
            className="h-8 rounded-md border bg-card px-3 text-xs font-semibold transition hover:bg-accent active:scale-[0.98]"
          >
            Clear {picked} {picked === 1 ? "pick" : "picks"}
          </button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {table.map((row) => {
          const o = outlook.teams.find((t) => t.teamId === row.team.id)!;
          return <OutlookCard key={row.team.id} teams={team} team={row.team} position={row.position} points={row.points} outlook={o} targetName={targetName} />;
        })}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border bg-card p-4 sm:p-5">
          <h3 className="mb-3 font-heading text-base font-bold tracking-wide uppercase">Remaining games</h3>
          <div className="space-y-2.5">
            {open.map((g) => (
              <GameRow key={g.id} g={g} team={team} input={input} picks={picks} onChoose={choose} onScore={setScore} />
            ))}
          </div>
        </div>

        <div className="space-y-6">
          <div className="rounded-xl border bg-card">
            <div className="flex items-baseline justify-between gap-2 px-4 pt-4 sm:px-5">
              <h3 className="font-heading text-base font-bold tracking-wide uppercase">{picked ? "Projected table" : "Table now"}</h3>
              <span className="text-xs text-muted-foreground">{picked ? `with your ${picked} ${picked === 1 ? "pick" : "picks"}` : "pick a result to project"}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="mt-2 w-full text-sm tabular">
                <thead>
                  <tr className="border-b text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                    <th className="py-2 pl-4 text-left sm:pl-5">#</th>
                    <th className="px-2 py-2 text-left">Team</th>
                    <th className="px-2 py-2 text-right">P</th>
                    <th className="px-2 py-2 text-right">W</th>
                    <th className="px-2 py-2 text-right">NRR</th>
                    <th className="py-2 pr-4 pl-2 text-right sm:pr-5">Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {table.map((row) => {
                    const delta = (nowPos.get(row.team.id) ?? row.position) - row.position;
                    const head = !!input.edge && row.position <= input.edge;
                    const into = input.qualify > 0 && row.position <= input.qualify;
                    return (
                      <tr
                        key={row.team.id}
                        className={cn(
                          "border-b last:border-0",
                          input.qualify > 0 && row.position === input.qualify && table.length > input.qualify && "border-b-2 border-b-hot",
                        )}
                      >
                        <td className="py-2.5 pl-4 sm:pl-5">
                          <span
                            className={cn(
                              "inline-grid size-6 place-items-center rounded-[5px] font-heading text-sm font-bold",
                              head ? "bg-brand text-white" : into ? "bg-info-soft text-info" : "text-muted-foreground",
                            )}
                          >
                            {row.position}
                          </span>
                          <span className="ml-1.5 text-[11px] font-semibold">
                            {delta > 0 ? <span className="text-win">▲{delta}</span> : delta < 0 ? <span className="text-loss">▼{-delta}</span> : null}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <div className="flex items-center gap-2">
                            <TeamLink team={row.team} short />
                            {row.mark && (
                              <span className={cn("rounded-[4px] px-1 text-[10px] leading-4 font-semibold", row.mark === "Q" ? "bg-win-soft text-win" : "bg-loss-soft text-loss")}>
                                {row.mark}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-right text-muted-foreground">{row.played}</td>
                        <td className="px-2 py-2.5 text-right text-muted-foreground">{row.won}</td>
                        <td className={cn("px-2 py-2.5 text-right", row.nrr > 0 ? "text-win" : row.nrr < 0 ? "text-loss" : "text-muted-foreground")}>{signed(row.nrr)}</td>
                        <td className="py-2.5 pr-4 pl-2 text-right font-heading text-lg font-bold sm:pr-5">{row.points}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TieNotes rows={table} lines={lines} />
          </div>

          {picture.length > 0 && (
            <div className="rounded-xl border bg-card p-4 text-sm sm:p-5">
              <h3 className="mb-3 font-heading text-base font-bold tracking-wide uppercase">{picked ? "Playoffs with these results" : "Playoffs if it ended today"}</h3>
              <div className="space-y-2.5">
                {picture.map(([label, a, b]) =>
                  table[a] ? (
                    <div key={label} className="flex flex-wrap items-center gap-2">
                      <span className="w-24 text-muted-foreground">{label}</span>
                      <TeamLink team={table[a].team} />
                      {b === null ? (
                        <span className="text-muted-foreground">{waitNote}</span>
                      ) : table[b] ? (
                        <>
                          <span className="text-muted-foreground">vs</span>
                          <TeamLink team={table[b].team} />
                        </>
                      ) : null}
                    </div>
                  ) : null,
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <p className="mt-4 text-xs text-pretty text-muted-foreground">
        {outlook.scenarios === 1 && open.length === picked
          ? "Every game is picked, so this is how the league would finish with those scores."
          : `Chances try ${outlook.exact ? `all ${outlook.scenarios.toLocaleString("en-IN")} possible results` : `${outlook.scenarios.toLocaleString("en-IN")} random results`} of the games you haven't picked, each a 50/50 with a close score.`}{" "}
        A picked game counts as level on kills, so NKR barely moves. Points and NRR follow the real table rules.
      </p>
    </section>
  );
}

function statusOf(o: TeamOutlook): { label: string; tone: string } {
  const [main, head] = o.targets;
  if (head?.clinched) return { label: "Clinched 1st", tone: "bg-gold-soft text-gold" };
  if (main?.clinched) return { label: main.places === 1 ? "Champions" : "Through", tone: "bg-win-soft text-win" };
  if (main?.out) return { label: "Out", tone: "bg-loss-soft text-loss" };
  return { label: "In the race", tone: "bg-info-soft text-info" };
}

/** 0% and 100% only when it's certain; otherwise 1–99. */
const chanceText = (t: TargetOutlook) => (t.clinched ? "100%" : t.out ? "0%" : `${Math.min(99, Math.max(1, Math.round(t.chance * 100)))}%`);

function OutlookCard({
  team,
  position,
  points,
  outlook,
  targetName,
  teams,
}: {
  teams: Map<string, Team>;
  team: Team;
  position: number;
  points: number;
  outlook: TeamOutlook;
  targetName: (places: number) => string;
}) {
  const status = statusOf(outlook);
  // What they need: for the playoffs, or for the head start once they're through.
  const need = outlook.targets.find((t) => !t.clinched && !t.out);
  const range = outlook.best === outlook.worst ? ordinal(outlook.best) : `${ordinal(outlook.best)}–${ordinal(outlook.worst)}`;
  return (
    <div className="flex flex-col rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2.5">
        <span className="font-heading text-2xl font-bold text-muted-foreground/60 tabular">{position}</span>
        <TeamLogo team={team} size="md" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold" title={team.name}>
            {team.name}
          </div>
          <div className="text-xs text-muted-foreground tabular">
            {points} pts · {outlook.open ? `${outlook.open} left` : "done"}
          </div>
        </div>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase", status.tone)}>{status.label}</span>
        <span>Can finish {range}</span>
      </div>

      <div className="mt-3 space-y-2">
        {outlook.targets.map((t) => (
          <div key={t.places}>
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">{targetName(t.places)}</span>
              <span className="font-semibold tabular">{chanceText(t)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={cn("h-full rounded-full transition-[width] duration-500", t.places === 1 ? "bg-gold" : t.clinched ? "bg-win" : t.out ? "bg-loss" : "bg-brand")}
                style={{ width: `${t.clinched ? 100 : t.out ? 0 : Math.round(t.chance * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {need && (
        <div className="mt-3 border-t pt-3">
          <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            Needs for {targetName(need.places).toLowerCase()}
          </div>
          <ul className="space-y-1 text-xs">
            {[...need.byWins].reverse().map((b) => (
              <li key={b.wins} className="flex gap-2">
                <span className="w-20 shrink-0 text-muted-foreground">{winsLabel(b.wins, b.of)}</span>
                <NeedText bucket={b} first={need.places === 1} teams={teams} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function winsLabel(wins: number, of: number): string {
  if (of === 0) return "Done";
  if (wins === of) return of === 1 ? "Win it" : `Win all ${of}`;
  if (wins === 0) return of === 1 ? "Lose it" : of === 2 ? "Lose both" : `Lose all ${of}`;
  return `Win ${wins} of ${of}`;
}

function rivalResult(from: number, to: number, of: number): string {
  const one = (k: number) => (of === 1 ? (k ? "win" : "lose") : k === 0 ? (of === 2 ? "lose both" : `lose all ${of}`) : k === of ? (of === 2 ? "win both" : `win all ${of}`) : `win ${k}`);
  if (from === to) return one(from);
  if (from === 0) return `win ${to} or fewer`;
  if (to === of) return `win ${from} or more`;
  return `win ${from}–${to}`;
}

function NeedText({ bucket: b, first, teams }: { bucket: WinsBucket; first: boolean; teams: Map<string, Team> }) {
  const total = b.sure + b.tie + b.out;
  const word = { sure: first ? "1st" : "through", tie: "level on points, NRR decides", out: first ? "not 1st" : "out" } as const;
  const tone = { sure: "text-win", tie: "text-foreground", out: "text-loss" } as const;
  const cap = (x: string) => x[0].toUpperCase() + x.slice(1);
  if (b.sure === total) return <span className={cn("font-semibold", tone.sure)}>{cap(word.sure)}</span>;
  if (b.out === total) return <span className={cn("font-semibold", tone.out)}>{cap(word.out)}</span>;
  if (b.tie === total) return <span>Level on points: NRR decides</span>;
  if (b.hinge) {
    const { teamId, of, opponents, verdicts } = b.hinge;
    const tag = teams.get(teamId)?.tag ?? "?";
    const vs = opponents.length === 1 ? ` v ${teams.get(opponents[0])?.tag ?? "?"}` : "";
    // Group neighbouring win counts with the same verdict.
    const parts: { from: number; to: number; v: Verdict }[] = [];
    verdicts.forEach((v, k) => {
      const last = parts[parts.length - 1];
      if (last && last.v === v) last.to = k;
      else parts.push({ from: k, to: k, v });
    });
    return (
      <span>
        {parts.map((p, i) => (
          <span key={i}>
            {i > 0 && "; "}
            <span className={cn("font-semibold", tone[p.v])}>{i === 0 ? cap(word[p.v]) : word[p.v]}</span> if {tag} {rivalResult(p.from, p.to, of)}
            {vs}
          </span>
        ))}
      </span>
    );
  }
  return (
    <span>
      Depends which games go whose way: {word.sure} in {b.sure} of {total}
      {b.tie > 0 && <span className="text-muted-foreground">, NRR decides {b.tie}</span>}
    </span>
  );
}

function GameRow({
  g,
  team,
  input,
  picks,
  onChoose,
  onScore,
}: {
  g: RaceGame;
  team: Map<string, Team>;
  input: RaceInput;
  picks: RacePicks;
  onChoose: (g: RaceGame, winner: string) => void;
  onScore: (g: RaceGame, s: [number, number]) => void;
}) {
  const pick = picks[g.id];
  const winner = pick ? pickWinner(g, pick) : null;
  const opts = scoreOptions(g.totalRounds);
  const cur: [number, number] | null = pick ? [Math.max(pick.ra, pick.rb), Math.min(pick.ra, pick.rb)] : null;
  const bands = useMemo(() => (pick ? marginBands(input, picks, g.id) : []), [input, picks, g.id, pick]);

  const side = (id: string) => {
    const t = team.get(id) ?? null;
    const on = winner === id;
    const off = winner !== null && !on;
    return (
      <button
        type="button"
        onClick={() => onChoose(g, id)}
        aria-pressed={on}
        className={cn(
          "flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-sm transition active:scale-[0.98]",
          on ? "border-win bg-win-soft font-semibold" : "hover:bg-accent",
          off && "opacity-45",
          id === g.b && "flex-row-reverse text-right",
        )}
      >
        <TeamLogo team={t} size="xs" />
        <span className="truncate sm:hidden">{t?.tag ?? "TBD"}</span>
        <span className="hidden truncate sm:inline">{t?.name ?? "TBD"}</span>
        {on && <span className={cn("shrink-0 text-[10px] font-bold text-win uppercase", id === g.b ? "mr-auto" : "ml-auto")}>Win</span>}
      </button>
    );
  };

  return (
    <div className={cn("rounded-lg border p-3 transition-colors", pick && "border-win/40")}>
      <div className="mb-2 flex justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {g.label}
          {g.scheduledAt && ` · ${fmtDate(g.scheduledAt)}`}
        </span>
        <span>{g.totalRounds} rounds</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
        {side(g.a)}
        <span className="text-xs font-semibold text-muted-foreground tabular">{pick ? `${pick.ra}–${pick.rb}` : "vs"}</span>
        {side(g.b)}
      </div>
      {pick && cur && (
        <div className="mt-2.5 space-y-1.5">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            Score
            <select
              value={score(cur)}
              onChange={(e) => onScore(g, opts.find((o) => score(o) === e.target.value)!)}
              className="h-7 rounded border bg-card px-1.5 text-foreground tabular"
            >
              {opts.map((o) => (
                <option key={score(o)} value={score(o)}>
                  {team.get(winner!)?.tag} {score(o)}
                </option>
              ))}
            </select>
          </label>
          <MarginNote bands={bands} cur={cur} opts={opts} team={team} />
        </div>
      )}
    </div>
  );
}

function MarginNote({ bands, cur, opts, team }: { bands: MarginBand[]; cur: [number, number]; opts: [number, number][]; team: Map<string, Team> }) {
  if (bands.length <= 1) return <p className="text-xs text-muted-foreground">The margin doesn&apos;t change the table here.</p>;
  // Only mention teams whose place depends on the margin.
  const movers = [...new Set(bands.flatMap((b) => b.order.filter((id, i) => bands.some((o) => o.order[i] !== id))))];
  const range = (b: MarginBand) => {
    const closest = b.from[0] === opts[0][0];
    const biggest = b.to[0] === opts[opts.length - 1][0];
    if (closest && biggest) return "Any score";
    if (b.from[0] === b.to[0]) return score(b.from);
    if (closest) return `${score(b.to)} or closer`;
    if (biggest) return `${score(b.from)} or bigger`;
    return `${score(b.from)} to ${score(b.to)}`;
  };
  return (
    <div className="rounded-md bg-muted/60 px-2.5 py-2 text-xs">
      <div className="mb-1 font-semibold">The margin matters</div>
      <ul className="space-y-0.5">
        {bands.map((b) => {
          const here = cur[0] >= b.from[0] && cur[0] <= b.to[0];
          return (
            <li key={score(b.from)} className={cn("flex gap-2", here ? "text-foreground" : "text-muted-foreground")}>
              <span className="w-28 shrink-0 tabular">{range(b)}</span>
              <span>
                {movers
                  .map((id) => `${team.get(id)?.tag ?? "?"} ${ordinal(b.order.indexOf(id) + 1)}`)
                  .join(", ")}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function TieNotes({ rows, lines }: { rows: { team: Team; points: number; nrr: number; position: number }[]; lines: number[] }) {
  const notes = lines
    .filter((n, i, all) => all.indexOf(n) === i && n < rows.length)
    .map((n) => [rows[n - 1], rows[n]] as const)
    .filter(([a, b]) => a.points === b.points && a.points > 0);
  if (!notes.length) return null;
  return (
    <div className="space-y-1 border-t px-4 py-3 text-xs text-muted-foreground sm:px-5">
      {notes.map(([a, b]) => (
        <p key={a.team.id}>
          <span className="font-semibold text-foreground">{a.team.tag}</span> and <span className="font-semibold text-foreground">{b.team.tag}</span> are level on{" "}
          {a.points} pts for {ordinal(a.position)}. NRR ({signed(a.nrr)} v {signed(b.nrr)}) splits them, so the score of their games matters.
        </p>
      ))}
    </div>
  );
}
