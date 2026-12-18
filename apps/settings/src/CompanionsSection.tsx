import { useEffect, useRef, useState } from "react";
import {
  type CompanionAlarm,
  type CompanionEntry,
  type CompanionProblem,
  type Config,
  type Personality,
  COMPANIONS,
  PERSONALITIES,
  addCompanion,
  companionsInstalled,
  listCompanions,
  logError,
  parsePersonality,
  personalityOf,
  removeCompanion,
} from "./config";
import { Card, Row, Select, Slider, SubRow, Toggle } from "./controls";
import type { Texts } from "./i18n";

const builtIn = (id: string, name: string, author: string, kind: CompanionEntry["kind"] = "vrm"): CompanionEntry => ({
  id, name, author, credit: null, license: "", redistribution: null, builtIn: true, kind, thumbnail: null, missing: false,
});

/** The characters that ship with Muelle, in `muelle_config::BUILT_IN_COMPANIONS`
 * order: shown at once, and replaced by what the files say once listed. */
const BUILT_IN: readonly CompanionEntry[] = [
  builtIn("cutegirl", "Lizzy", "Mijuuri"),
  builtIn("chloe", "Chloe", "C"),
  builtIn("plu", "Ashley", "Plu"),
  builtIn("kuro", "Kuro", "Muelle", "cat"),
];

/** Ashley's creator (Plu) lets Muelle ship her; the credit says so. */
const WITH_PERMISSION = new Set(["plu"]);

const PROBLEMS: readonly CompanionProblem[] = ["format", "size", "save"];
const PROBLEM_TEXTS = {
  format: "companionsAddFormat",
  size: "companionsAddSize",
  save: "companionsAddSave",
} as const satisfies Record<CompanionProblem, keyof Texts>;

/** As `muelle_config::CompanionAlarm::minutes` accepts it. */
export const ALARM_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The characters out after a check changes: never more than
 * `COMPANIONS.atOnce`. The last one can be put away too: with none out,
 * Desktop companions stays on and the desktop stays empty. */
export function chooseCompanion(out: readonly string[], id: string, on: boolean): string[] {
  if (on) return out.includes(id) || out.length >= COMPANIONS.atOnce ? [...out] : [...out, id];
  return out.filter((other) => other !== id);
}

/** An alarm's days with one flipped; the last day cannot be taken away,
 * since `muelle_config` drops an alarm that never goes off. */
export function toggleDay(days: number, day: number): number {
  const next = (days ^ (1 << day)) & COMPANIONS.everyDay;
  return next === 0 ? days : next;
}

export const newAlarm = (): CompanionAlarm => ({ time: "09:00", label: "", days: COMPANIONS.everyDay, enabled: true });

/** Each personality's name and its one-line description. */
const PERSONALITY_TEXTS = {
  sweet: ["companionsPersonalitySweet", "companionsPersonalitySweetHint"],
  spunky: ["companionsPersonalitySpunky", "companionsPersonalitySpunkyHint"],
  flirty: ["companionsPersonalityFlirty", "companionsPersonalityFlirtyHint"],
  tough: ["companionsPersonalityTough", "companionsPersonalityToughHint"],
  tsundere: ["companionsPersonalityTsundere", "companionsPersonalityTsundereHint"],
  yandere: ["companionsPersonalityYandere", "companionsPersonalityYandereHint"],
  shy: ["companionsPersonalityShy", "companionsPersonalityShyHint"],
  annoying: ["companionsPersonalityAnnoying", "companionsPersonalityAnnoyingHint"],
} as const satisfies Record<Personality, readonly [keyof Texts, keyof Texts]>;

/** The whole saved map once `id` takes `personality` (a save replaces the
 * map, so everyone else's choice goes along). Values this version doesn't
 * know and the cats (`cats`) are left out, as `muelle_config` drops them. */
export function choosePersonality(
  saved: Readonly<Record<string, string>> | undefined,
  id: string,
  personality: Personality,
  cats: readonly string[] = [],
): Record<string, Personality> {
  const next: Record<string, Personality> = {};
  for (const [other, value] of Object.entries(saved ?? {})) {
    const known = parsePersonality(value);
    if (known && !cats.includes(other)) next[other] = known;
  }
  next[id] = personality;
  return next;
}

/** The companions' on/off settings, each a row with a switch. */
type CompanionSwitch =
  | "companionHop" | "companionPlay" | "companionTuckForMaximized" | "companionSeeThrough" | "companionSmooth"
  | "companionTalk" | "companionAppAware" | "companionSocial" | "companionAvoidTyping";

interface CompanionsSectionProps {
  t: Texts;
  config: Config;
  onChange: (patch: Partial<Config>) => void;
}

export function CompanionsSection({ t, config, onChange }: CompanionsSectionProps) {
  // The settings as they are now, for work that finishes later (a removal):
  // a choice made meanwhile must not be undone by a patch built from old ones.
  const latest = useRef(config);
  latest.current = config;
  const [entries, setEntries] = useState<readonly CompanionEntry[]>(BUILT_IN);
  const [listed, setListed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<CompanionProblem | "remove" | null>(null);
  // Installed until Settings says otherwise, as in development and tests.
  const [installed, setInstalled] = useState(true);

  useEffect(() => {
    let alive = true;
    companionsInstalled()
      .then((yes) => { if (alive) setInstalled(yes !== false); })
      .catch(logError("companions installed"));
    listCompanions()
      .then((list) => {
        if (!alive) return;
        setEntries(list);
        setListed(true);
      })
      .catch(logError("companions list"));
    return () => { alive = false; };
  }, []);

  const enabled = config.companions ?? false;
  const saved = config.companionCharacters ?? [COMPANIONS.default];
  // A character whose file was deleted no longer counts once the list is in.
  const out = listed ? saved.filter((id) => entries.some((entry) => entry.id === id)) : saved;
  const alarms = config.companionAlarms ?? [];
  const nap = config.companionNapMinutes ?? COMPANIONS.nap.default;
  const seeThrough = config.companionSeeThrough ?? false;
  const talk = config.companionTalk ?? COMPANIONS.talk;
  const social = config.companionSocial ?? COMPANIONS.social;
  const personalities = config.companionPersonalities;
  const cats = entries.filter((entry) => entry.kind === "cat").map((entry) => entry.id);

  const turn = (companions: boolean) => {
    const first = entries.find((entry) => !entry.missing)?.id ?? COMPANIONS.default;
    onChange(companions && out.length === 0 ? { companions, companionCharacters: [first] } : { companions });
  };

  const add = () => {
    setAdding(true);
    setNotice(null);
    addCompanion(t.companionsModels)
      .then((entry) => {
        if (entry) setEntries((list) => [...list.filter((other) => other.id !== entry.id), entry]);
      })
      .catch((code) => setNotice(PROBLEMS.find((problem) => problem === code) ?? "save"))
      .finally(() => setAdding(false));
  };

  const remove = (entry: CompanionEntry) => {
    setNotice(null);
    removeCompanion(entry.id)
      .then(() => {
        setEntries((list) => list.filter((other) => other.id !== entry.id));
        const now = latest.current;
        const checked = now.companionCharacters ?? [COMPANIONS.default];
        const chosen = now.companionPersonalities;
        const patch: Partial<Config> = {};
        // Nobody else comes out in her place: the list may end up empty.
        if (checked.includes(entry.id)) patch.companionCharacters = checked.filter((id) => id !== entry.id);
        // Her personality goes with her.
        if (chosen && Object.hasOwn(chosen, entry.id)) {
          patch.companionPersonalities = Object.fromEntries(Object.entries(chosen).filter(([id]) => id !== entry.id));
        }
        if (Object.keys(patch).length > 0) onChange(patch);
      })
      .catch((error) => {
        setNotice("remove");
        logError("remove companion")(error);
      });
  };

  const setAlarms = (companionAlarms: CompanionAlarm[]) => onChange({ companionAlarms });
  const setAlarm = (index: number, patch: Partial<CompanionAlarm>) =>
    setAlarms(alarms.map((alarm, other) => (other === index ? { ...alarm, ...patch } : alarm)));

  const toggle = (key: CompanionSwitch, label: string, fallback: boolean, hint?: string) => (
    <Row label={label} hint={hint}>
      <Toggle label={label} checked={config[key] ?? fallback} disabled={!installed} onChange={(on) => onChange({ [key]: on })} />
    </Row>
  );

  const card = (entry: CompanionEntry) => {
    const isOut = out.includes(entry.id);
    const full = !isOut && out.length >= COMPANIONS.atOnce && !entry.missing;
    // Without the companion program no one comes out, and who is out stays.
    const blocked = !installed || (!isOut && (full || entry.missing));
    const byline = entry.author ? t.companionsBy.replace("{author}", entry.author) : "";
    return (
      <div className="companion-card" key={entry.id} data-out={isOut ? "" : undefined}>
        <label className="companion-pick" title={installed && full ? t.companionsCharactersHint : undefined}>
          <span className="companion-picture" data-missing={entry.missing ? "" : undefined} aria-hidden="true">
            {picture(entry)}
          </span>
          <input
            type="checkbox"
            className="companion-check"
            aria-label={t.companionsPutOut.replace("{name}", entry.name)}
            checked={isOut}
            disabled={blocked}
            onChange={(event) => onChange({ companionCharacters: chooseCompanion(out, entry.id, event.target.checked) })}
          />
          <span className="companion-name" dir="auto">{entry.name}</span>
        </label>
        {entry.builtIn ? <span className="companion-badge">{t.companionsBuiltIn}</span> : null}
        {byline ? <span className="companion-detail" dir="auto">{byline}</span> : null}
        {!entry.builtIn && entry.license ? <span className="companion-detail" dir="auto">{entry.license}</span> : null}
        {/* Left out at install, built-in models are not damaged: the notice says why. */}
        {entry.missing && (installed || !entry.builtIn)
          ? <span className="companion-detail companion-warning">{t.companionsMissing}</span> : null}
        {entry.redistribution === false ? <span className="companion-detail">{t.companionsNoSharing}</span> : null}
        {entry.builtIn ? null : (
          <button type="button" className="push companion-remove" aria-label={`${t.companionsRemove}: ${entry.name}`}
            onClick={() => remove(entry)}>
            {t.companionsRemove}
          </button>
        )}
      </div>
    );
  };

  const personalityOptions = PERSONALITIES.map((value) => ({ value, label: t[PERSONALITY_TEXTS[value][0]] }));
  const personalityRow = (entry: CompanionEntry) => {
    const avatar = (
      <span className="companion-avatar" data-missing={entry.missing ? "" : undefined} aria-hidden="true">
        {picture(entry)}
      </span>
    );
    // Kuro has no personality to pick: she is always a sweet, playful cat.
    if (entry.kind === "cat") {
      return <Row key={entry.id} icon={avatar} label={entry.name} hint={t.companionsPersonalityCat}>{null}</Row>;
    }
    const personality = personalityOf(personalities, entry.id);
    return (
      <Row key={entry.id} icon={avatar} label={entry.name} hint={t[PERSONALITY_TEXTS[personality][1]]}>
        <Select
          label={t.companionsPersonalityFor.replace("{name}", entry.name)}
          value={personality}
          options={personalityOptions}
          disabled={!installed}
          onChange={(chosen) => onChange({ companionPersonalities: choosePersonality(personalities, entry.id, chosen, cats) })}
        />
      </Row>
    );
  };

  const napChoices = [...new Set<number>([...COMPANIONS.nap.choices, nap])].sort((a, b) => a - b);

  return (
    <>
      {installed ? null : (
        <Card>
          <div className="companion-unavailable" role="status">
            <span className="companion-unavailable-icon" aria-hidden="true">!</span>
            <p>{t.companionsNotInstalled}</p>
          </div>
        </Card>
      )}
      <Card>
        <Row label={t.companionsEnabled} hint={t.companionsEnabledHint}>
          <Toggle label={t.companionsEnabled} checked={enabled} disabled={!installed} onChange={turn} />
        </Row>
      </Card>
      <Card title={t.companionsCharacters}>
        <p className="row-hint companion-intro">{t.companionsCharactersHint}</p>
        {installed && enabled && out.length === 0 ? (
          <p className="row-hint companion-intro companion-none" role="status">{t.companionsNoneOut}</p>
        ) : null}
        <div className="companion-grid">{entries.map(card)}</div>
        <Row label={t.companionsOwn} hint={t.companionsOwnHint}>
          <button type="button" className="push" disabled={adding} onClick={add}>{t.companionsAdd}</button>
        </Row>
        {notice ? (
          <p className="error companion-notice" role="alert">
            {notice === "remove" ? t.companionsRemoveError : t[PROBLEM_TEXTS[notice]]}
          </p>
        ) : null}
      </Card>
      <Card title={t.companionsPersonalities}>
        <p className="row-hint companion-intro">{t.companionsPersonalitiesHint}</p>
        {/* The women first, each with her picker; the cats after them. */}
        <div className="companion-personalities">
          {[...entries.filter((entry) => entry.kind !== "cat"), ...entries.filter((entry) => entry.kind === "cat")].map(personalityRow)}
        </div>
      </Card>
      <Card title={t.companionsBehavior}>
        <Row label={t.companionsSize} hint={t.companionsSizeHint}>
          <Slider
            label={t.companionsSize}
            value={config.companionSize ?? COMPANIONS.size.default}
            min={COMPANIONS.size.min}
            max={COMPANIONS.size.max}
            unit="%"
            disabled={!installed}
            onChange={(companionSize) => onChange({ companionSize })}
          />
        </Row>
        {toggle("companionSeeThrough", t.companionsSeeThrough, false, t.companionsSeeThroughHint)}
        <SubRow label={t.companionsOpacity} open={seeThrough}>
          <Slider
            label={t.companionsOpacity}
            value={config.companionOpacity ?? COMPANIONS.opacity.default}
            min={COMPANIONS.opacity.min}
            max={COMPANIONS.opacity.max}
            unit="%"
            disabled={!installed}
            onChange={(companionOpacity) => onChange({ companionOpacity })}
          />
        </SubRow>
        {toggle("companionHop", t.companionsHop, true)}
        {toggle("companionPlay", t.companionsPlay, true)}
        <Row label={t.companionsActivity} hint={t.companionsActivityHint}>
          <Slider
            label={t.companionsActivity}
            value={config.companionActivity ?? COMPANIONS.activity.default}
            min={COMPANIONS.activity.min}
            max={COMPANIONS.activity.max}
            unit="%"
            ends={[t.companionsLazy, t.companionsWild]}
            disabled={!installed}
            onChange={(companionActivity) => onChange({ companionActivity })}
          />
        </Row>
        <Row label={t.companionsTravel} hint={t.companionsTravelHint}>
          <Slider
            label={t.companionsTravel}
            value={config.companionTravel ?? COMPANIONS.travel.default}
            min={COMPANIONS.travel.min}
            max={COMPANIONS.travel.max}
            unit="%"
            ends={[t.companionsStaysPut, t.companionsRoams]}
            disabled={!installed}
            onChange={(companionTravel) => onChange({ companionTravel })}
          />
        </Row>
        {toggle("companionTuckForMaximized", t.companionsTuck, false)}
        {toggle("companionSmooth", t.companionsSmooth, false, t.companionsSmoothHint)}
        <Row label={t.companionsNap} hint={t.companionsNapHint}>
          <Select
            label={t.companionsNap}
            value={String(nap)}
            options={napChoices.map((minutes) => ({
              value: String(minutes),
              label: minutes === 0 ? t.companionsNapNever : t.companionsNapMinutes.replace("{minutes}", String(minutes)),
            }))}
            disabled={!installed}
            onChange={(minutes) => onChange({ companionNapMinutes: Number(minutes) })}
          />
        </Row>
      </Card>
      <Card title={t.companionsTalkPlay}>
        {toggle("companionTalk", t.companionsTalk, COMPANIONS.talk, t.companionsTalkHint)}
        <SubRow label={t.companionsChattiness} open={talk}>
          <Slider
            label={t.companionsChattiness}
            value={config.companionChattiness ?? COMPANIONS.chattiness.default}
            min={COMPANIONS.chattiness.min}
            max={COMPANIONS.chattiness.max}
            unit="%"
            ends={[t.companionsNowAndThen, t.companionsChatty]}
            disabled={!installed}
            onChange={(companionChattiness) => onChange({ companionChattiness })}
          />
        </SubRow>
        <SubRow label={t.companionsAppAware} hint={t.companionsAppAwareHint} open={talk}>
          <Toggle
            label={t.companionsAppAware}
            checked={config.companionAppAware ?? COMPANIONS.appAware}
            disabled={!installed}
            onChange={(companionAppAware) => onChange({ companionAppAware })}
          />
        </SubRow>
        {toggle("companionSocial", t.companionsSocial, COMPANIONS.social, t.companionsSocialHint)}
        <SubRow label={t.companionsPlayAmount} open={social}>
          <Slider
            label={t.companionsPlayAmount}
            value={config.companionPlayAmount ?? COMPANIONS.playAmount.default}
            min={COMPANIONS.playAmount.min}
            max={COMPANIONS.playAmount.max}
            unit="%"
            ends={[t.companionsOnceInAWhile, t.companionsAllTheTime]}
            disabled={!installed || !social}
            onChange={(companionPlayAmount) => onChange({ companionPlayAmount })}
          />
        </SubRow>
        {toggle("companionAvoidTyping", t.companionsAvoidTyping, COMPANIONS.avoidTyping, t.companionsAvoidTypingHint)}
      </Card>
      <Card>
        <Row label={t.companionsAlarms} hint={t.companionsAlarmsHint}>
          <button type="button" className="push" disabled={!installed || alarms.length >= COMPANIONS.alarms}
            onClick={() => setAlarms([...alarms, newAlarm()])}>
            {t.companionsAlarmAdd}
          </button>
        </Row>
        {alarms.map((alarm, index) => (
          // Alarms have no identity of their own; their place is it.
          <div className="list-item companion-alarm" key={index}>
            <input
              type="time"
              className="text-input companion-time"
              aria-label={t.companionsAlarmTime}
              step={60}
              required
              disabled={!installed}
              value={alarm.time}
              // A half-typed time reads as empty; the saved one stays.
              onChange={(event) => { if (ALARM_TIME.test(event.target.value)) setAlarm(index, { time: event.target.value }); }}
            />
            <input
              type="text"
              className="text-input companion-label"
              aria-label={t.companionsAlarmLabel}
              placeholder={t.companionsAlarmPlaceholder}
              maxLength={COMPANIONS.label}
              spellCheck={false}
              disabled={!installed}
              value={alarm.label}
              onChange={(event) => setAlarm(index, { label: event.target.value.slice(0, COMPANIONS.label) })}
            />
            <span className="day-chips" role="group" aria-label={t.companionsAlarmDays}>
              {t.companionsWeekdays.map((day, bit) => (
                <button type="button" key={bit} className="day-chip" aria-pressed={(alarm.days & (1 << bit)) !== 0}
                  disabled={!installed} onClick={() => setAlarm(index, { days: toggleDay(alarm.days, bit) })}>
                  {day}
                </button>
              ))}
            </span>
            <Toggle label={t.companionsAlarmOn} checked={alarm.enabled} disabled={!installed}
              onChange={(on) => setAlarm(index, { enabled: on })} />
            <button type="button" className="push" aria-label={`${t.companionsAlarmDelete}: ${alarm.time}`} disabled={!installed}
              onClick={() => setAlarms(alarms.filter((_, other) => other !== index))}>
              {t.companionsAlarmDelete}
            </button>
          </div>
        ))}
      </Card>
      <Card title={t.companionsHowTo}>
        <ul className="companion-list">
          {t.companionsTips.map((tip) => <li key={tip}>{tip}</li>)}
        </ul>
      </Card>
      <Card title={t.companionsCredits}>
        <ul className="companion-list companion-credits">
          {BUILT_IN.map(({ id, name, author }) => {
            const line = t.companionsCredit.replace("{name}", name).replace("{author}", author);
            return <li key={id} dir="auto">{WITH_PERMISSION.has(id) ? `${line}, ${t.companionsPermission}` : line}</li>;
          })}
        </ul>
      </Card>
    </>
  );
}

/** A character's picture: Kuro's face, the model's own, or a plain figure. */
const picture = (entry: CompanionEntry) =>
  entry.kind === "cat" ? KURO_FACE : entry.thumbnail ? <img src={entry.thumbnail} alt="" draggable={false} /> : FIGURE;

/** Kuro, drawn in code like her body on the desktop: a black cat's face. */
const KURO_FACE = (
  <svg className="companion-art" viewBox="0 0 64 64">
    <path d="M13 30 11 7l17 11z" fill="#1c1c1e" />
    <path d="M51 30 53 7 36 18z" fill="#1c1c1e" />
    <path d="M16 24 15 13l8 6z" fill="#ff8fab" opacity="0.55" />
    <path d="M48 24 49 13l-8 6z" fill="#ff8fab" opacity="0.55" />
    <ellipse cx="32" cy="37" rx="23" ry="19" fill="#1c1c1e" />
    <ellipse cx="23" cy="35" rx="5" ry="6" fill="#f5d547" />
    <ellipse cx="41" cy="35" rx="5" ry="6" fill="#f5d547" />
    <ellipse cx="23" cy="35.5" rx="1.7" ry="4.6" fill="#111" />
    <ellipse cx="41" cy="35.5" rx="1.7" ry="4.6" fill="#111" />
    <circle cx="24.6" cy="32.8" r="1.2" fill="#fff" />
    <circle cx="42.6" cy="32.8" r="1.2" fill="#fff" />
    <path d="M29.6 43h4.8L32 45.8z" fill="#ff8fab" />
    <g stroke="#8e8e93" strokeWidth="0.9" strokeLinecap="round">
      <path d="M20 44 7 42M20 46.5 8 48M44 44l13-2M44 46.5l12 1.5" />
    </g>
  </svg>
);

/** A model whose picture is not there: a plain figure. */
const FIGURE = (
  <svg className="companion-art companion-figure" viewBox="0 0 64 64">
    <circle cx="32" cy="24" r="11" fill="currentColor" />
    <path d="M12 58c1.5-12 9.5-19 20-19s18.5 7 20 19z" fill="currentColor" />
  </svg>
);
