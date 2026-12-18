import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  type CharacterSetting,
  type CharacterSettings,
  type CompanionAlarm,
  type CompanionEntry,
  type CompanionProblem,
  type Config,
  type Personality,
  COMPANIONS,
  PERSONALITIES,
  addCompanion,
  characterSettings,
  companionsInstalled,
  listCompanions,
  logError,
  ownCharacterSettings,
  parsePersonality,
  personalityOf,
  removeCompanion,
  resetCharacterSettings,
  setCharacterSetting,
  settingsForEveryone,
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

/** Who each built-in character is, in a line under her name. */
const ABOUT: Readonly<Record<string, keyof Texts>> = {
  cutegirl: "companionsAboutLizzy",
  chloe: "companionsAboutChloe",
  plu: "companionsAboutAshley",
  kuro: "companionsAboutKuro",
};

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

/** The settings every character shares, each a check in "For everyone". */
type SharedSwitch = "companionSmooth" | "companionTuckForMaximized" | "companionAvoidTyping" | "companionAppAware";
/** A character's own on/off settings. */
type CharacterSwitch = "seeThrough" | "hop" | "play" | "talk" | "social";

/** The list of characters and the panel of the one selected, as tabs. */
const tabId = (id: string) => `companion-tab-${id}`;
const PANEL_ID = "companion-options";

interface CompanionsSectionProps {
  t: Texts;
  config: Config;
  onChange: (patch: Partial<Config>) => void;
}

export function CompanionsSection({ t, config, onChange }: CompanionsSectionProps) {
  // The settings as they are now, for work that finishes later (a removal)
  // and for changes made before Settings draws again: a patch is always
  // built from the freshest copy, so it never undoes a choice made meanwhile,
  // here or (read back in on focus) in a companion's own menu.
  const latest = useRef(config);
  latest.current = config;
  const [entries, setEntries] = useState<readonly CompanionEntry[]>(BUILT_IN);
  const [listed, setListed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<CompanionProblem | "remove" | null>(null);
  // Installed until Settings says otherwise, as in development and tests.
  const [installed, setInstalled] = useState(true);
  // The character whose settings show: the first one out, to begin with.
  const [selected, setSelected] = useState<string>(config.companionCharacters?.[0] ?? COMPANIONS.default);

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

  const change = (patch: Partial<Config>) => {
    latest.current = { ...latest.current, ...patch };
    onChange(patch);
  };
  /** Sets one of character `id`'s own settings, on the freshest map. */
  const setOwn = <K extends CharacterSetting>(id: string, key: K, value: CharacterSettings[K]) =>
    change({ companionCharacterSettings: setCharacterSetting(latest.current.companionCharacterSettings, id, key, value) });

  const enabled = config.companions ?? false;
  const saved = config.companionCharacters ?? [COMPANIONS.default];
  // A character whose file was deleted no longer counts once the list is in.
  const out = listed ? saved.filter((id) => entries.some((entry) => entry.id === id)) : saved;
  const alarms = config.companionAlarms ?? [];
  const personalities = config.companionPersonalities;
  const cats = entries.filter((entry) => entry.kind === "cat").map((entry) => entry.id);
  const chosen = entries.find((entry) => entry.id === selected) ?? entries[0];

  const turn = (companions: boolean) => {
    const first = entries.find((entry) => !entry.missing)?.id ?? COMPANIONS.default;
    change(companions && out.length === 0 ? { companions, companionCharacters: [first] } : { companions });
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
        const chosenPersonalities = now.companionPersonalities;
        const own = now.companionCharacterSettings;
        const patch: Partial<Config> = {};
        // Nobody else comes out in her place: the list may end up empty.
        if (checked.includes(entry.id)) patch.companionCharacters = checked.filter((id) => id !== entry.id);
        // Her personality and her own settings go with her.
        if (chosenPersonalities && Object.hasOwn(chosenPersonalities, entry.id)) {
          patch.companionPersonalities = Object.fromEntries(Object.entries(chosenPersonalities).filter(([id]) => id !== entry.id));
        }
        if (own && Object.hasOwn(own, entry.id)) patch.companionCharacterSettings = resetCharacterSettings(own, entry.id);
        if (Object.keys(patch).length > 0) change(patch);
      })
      .catch((error) => {
        setNotice("remove");
        logError("remove companion")(error);
      });
  };

  const setAlarms = (companionAlarms: CompanionAlarm[]) => change({ companionAlarms });
  const setAlarm = (index: number, patch: Partial<CompanionAlarm>) =>
    setAlarms(alarms.map((alarm, other) => (other === index ? { ...alarm, ...patch } : alarm)));

  const shared = (key: SharedSwitch, label: string, fallback: boolean, hint?: string) => (
    <Check key={key} label={label} hint={hint} checked={config[key] ?? fallback} disabled={!installed}
      onChange={(on) => change({ [key]: on })} />
  );

  /** Moves the selection along the list with the arrow keys, Home and End. */
  const step = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = entries.length - 1;
    const to = event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : -1;
    if (to < 0) return;
    event.preventDefault();
    setSelected(entries[to].id);
    const tabs = event.currentTarget.closest("[role=tablist]")?.querySelectorAll<HTMLElement>("[role=tab]");
    tabs?.[to]?.focus();
  };

  const member = (entry: CompanionEntry, index: number) => {
    const isOut = out.includes(entry.id);
    const full = !isOut && out.length >= COMPANIONS.atOnce && !entry.missing;
    // Without the companion program no one comes out, and who is out stays.
    const blocked = !installed || (!isOut && (full || entry.missing));
    const current = entry.id === chosen?.id;
    const play = characterSettings(config, entry.id).play;
    const pointer = t.companionsPointerFor.replace("{name}", entry.name);
    return (
      // A click anywhere on her line selects her; the tab inside is what the
      // keyboard and screen readers use.
      <div className="companion-member" key={entry.id} data-selected={current ? "" : undefined} data-out={isOut ? "" : undefined}
        onClick={() => setSelected(entry.id)}>
        <button type="button" role="tab" id={tabId(entry.id)} className="companion-tab" aria-selected={current}
          aria-controls={PANEL_ID} tabIndex={current ? 0 : -1} onKeyDown={(event) => step(event, index)}
          onClick={() => setSelected(entry.id)}>
          <span className="companion-avatar" data-missing={entry.missing ? "" : undefined} aria-hidden="true">
            {picture(entry)}
          </span>
          <span className="companion-tab-text">
            <span className="companion-tab-name">
              <span className="companion-name" dir="auto">{entry.name}</span>
              {entry.kind === "cat" ? null : (
                <span className="companion-chip">{t[PERSONALITY_TEXTS[personalityOf(personalities, entry.id)][0]]}</span>
              )}
            </span>
            {/* Left out at install, built-in models are not damaged: the notice says why. */}
            {entry.missing && (installed || !entry.builtIn)
              ? <span className="companion-detail companion-warning">{t.companionsMissing}</span> : null}
          </span>
        </button>
        <button type="button" className="companion-pointer" aria-pressed={play} aria-label={pointer} title={pointer}
          disabled={!installed} onClick={(event) => { event.stopPropagation(); setOwn(entry.id, "play", !play); }}>
          {POINTER}
        </button>
        <label className="companion-out" title={installed && full ? t.companionsCharactersHint : undefined}
          onClick={(event) => event.stopPropagation()}>
          <input
            type="checkbox"
            aria-label={t.companionsPutOut.replace("{name}", entry.name)}
            checked={isOut}
            disabled={blocked}
            onChange={(event) => change({ companionCharacters: chooseCompanion(out, entry.id, event.target.checked) })}
          />
          <span aria-hidden="true">{t.companionsOut}</span>
        </label>
      </div>
    );
  };

  const personalityOptions = PERSONALITIES.map((value) => ({ value, label: t[PERSONALITY_TEXTS[value][0]] }));

  /** The selected character's settings: each shows hers, else everyone's,
   * and a change is saved as hers. */
  const options = (entry: CompanionEntry) => {
    const id = entry.id;
    const own = ownCharacterSettings(config, id);
    const hers = characterSettings(config, id);
    const ownText = t.companionsOwnSetting.replace("{name}", entry.name);
    const mark = (key: CharacterSetting) => (Object.hasOwn(own, key) ? ownText : undefined);
    const flag = (key: CharacterSwitch, label: string, hint?: string) => (
      <Row label={label} hint={hint} marked={mark(key)}>
        <Toggle label={label} checked={hers[key]} disabled={!installed} onChange={(on) => setOwn(id, key, on)} />
      </Row>
    );
    const about = Object.hasOwn(ABOUT, id) && entry.builtIn ? t[ABOUT[id]] as string : null;
    const byline = entry.author ? t.companionsBy.replace("{author}", entry.author) : "";
    const details = entry.builtIn ? [] : [byline, entry.license, entry.redistribution === false ? t.companionsNoSharing : ""]
      .filter(Boolean);
    const personality = personalityOf(personalities, id);
    const napChoices = [...new Set<number>([...COMPANIONS.nap.choices, hers.napMinutes])].sort((a, b) => a - b);
    return (
      <div className="companion-options" role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(id)}>
        <div className="companion-head">
          <span className="companion-avatar companion-avatar-large" data-missing={entry.missing ? "" : undefined} aria-hidden="true">
            {picture(entry)}
          </span>
          <span className="companion-head-name" dir="auto">{entry.name}</span>
          <div className="push-group companion-head-actions">
            <button type="button" className="push" disabled={!installed || Object.keys(own).length === 0}
              title={t.companionsResetHint.replace("{name}", entry.name)}
              onClick={() => change({ companionCharacterSettings: resetCharacterSettings(latest.current.companionCharacterSettings, id) })}>
              {t.companionsReset}
            </button>
            <button type="button" className="push" disabled={!installed}
              title={t.companionsUseForEveryoneHint.replace("{name}", entry.name)}
              onClick={() => change(settingsForEveryone(latest.current, id))}>
              {t.companionsUseForEveryone}
            </button>
            {entry.builtIn ? null : (
              <button type="button" className="push" aria-label={`${t.companionsRemove}: ${entry.name}`} onClick={() => remove(entry)}>
                {t.companionsRemove}
              </button>
            )}
          </div>
          {about || details.length > 0 ? (
            <div className="companion-head-text">
              {about ? <span className="row-hint">{about}</span> : null}
              {details.length > 0 ? <span className="row-hint" dir="auto">{details.join(" · ")}</span> : null}
            </div>
          ) : null}
        </div>
        {/* Kuro has no personality to pick: she is always a playful, loving cat. */}
        {entry.kind === "cat" ? (
          <Row label={t.companionsPersonality} hint={t.companionsPersonalityCat}>{null}</Row>
        ) : (
          <Row label={t.companionsPersonality} hint={t[PERSONALITY_TEXTS[personality][1]]}>
            <Select
              label={t.companionsPersonalityFor.replace("{name}", entry.name)}
              value={personality}
              options={personalityOptions}
              disabled={!installed}
              onChange={(value) => change({ companionPersonalities: choosePersonality(latest.current.companionPersonalities, id, value, cats) })}
            />
          </Row>
        )}
        <h3 className="companion-heading">{t.companionsLook}</h3>
        <Row label={t.companionsSize} hint={t.companionsSizeHint} marked={mark("size")}>
          <Slider label={t.companionsSize} value={hers.size} min={COMPANIONS.size.min} max={COMPANIONS.size.max} unit="%"
            disabled={!installed} onChange={(value) => setOwn(id, "size", value)} />
        </Row>
        {flag("seeThrough", t.companionsSeeThrough, t.companionsSeeThroughHint)}
        <SubRow label={t.companionsOpacity} open={hers.seeThrough} marked={mark("opacity")}>
          <Slider label={t.companionsOpacity} value={hers.opacity} min={COMPANIONS.opacity.min} max={COMPANIONS.opacity.max} unit="%"
            disabled={!installed} onChange={(value) => setOwn(id, "opacity", value)} />
        </SubRow>
        <h3 className="companion-heading">{t.companionsMoves}</h3>
        <Row label={t.companionsActivity} marked={mark("activity")}>
          <Slider label={t.companionsActivity} value={hers.activity} min={COMPANIONS.activity.min} max={COMPANIONS.activity.max}
            unit="%" ends={[t.companionsLazy, t.companionsWild]} disabled={!installed} onChange={(value) => setOwn(id, "activity", value)} />
        </Row>
        <Row label={t.companionsTravel} marked={mark("travel")}>
          <Slider label={t.companionsTravel} value={hers.travel} min={COMPANIONS.travel.min} max={COMPANIONS.travel.max}
            unit="%" ends={[t.companionsStaysPut, t.companionsRoams]} disabled={!installed} onChange={(value) => setOwn(id, "travel", value)} />
        </Row>
        {flag("hop", t.companionsHop)}
        {flag("play", t.companionsPlay)}
        <Row label={t.companionsNap} hint={t.companionsNapHint} marked={mark("napMinutes")}>
          <Select
            label={t.companionsNap}
            value={String(hers.napMinutes)}
            options={napChoices.map((minutes) => ({
              value: String(minutes),
              label: minutes === 0 ? t.companionsNapNever : t.companionsNapMinutes.replace("{minutes}", String(minutes)),
            }))}
            disabled={!installed}
            onChange={(minutes) => setOwn(id, "napMinutes", Number(minutes))}
          />
        </Row>
        <h3 className="companion-heading">{t.companionsTalkPlay}</h3>
        {flag("talk", t.companionsTalk, t.companionsTalkHint)}
        <SubRow label={t.companionsChattiness} open={hers.talk} marked={mark("chattiness")}>
          <Slider label={t.companionsChattiness} value={hers.chattiness} min={COMPANIONS.chattiness.min} max={COMPANIONS.chattiness.max}
            unit="%" ends={[t.companionsNowAndThen, t.companionsChatty]} disabled={!installed}
            onChange={(value) => setOwn(id, "chattiness", value)} />
        </SubRow>
        {flag("social", t.companionsSocial, t.companionsSocialHint)}
        <SubRow label={t.companionsPlayAmount} open={hers.social} marked={mark("playAmount")}>
          <Slider label={t.companionsPlayAmount} value={hers.playAmount} min={COMPANIONS.playAmount.min} max={COMPANIONS.playAmount.max}
            unit="%" ends={[t.companionsOnceInAWhile, t.companionsAllTheTime]} disabled={!installed || !hers.social}
            onChange={(value) => setOwn(id, "playAmount", value)} />
        </SubRow>
      </div>
    );
  };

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
        <div className="companion-everyone" role="group" aria-labelledby="companion-everyone">
          <h3 className="companion-heading" id="companion-everyone">{t.companionsForEveryone}</h3>
          <div className="companion-checks">
            {shared("companionSmooth", t.companionsSmooth, false, t.companionsSmoothHint)}
            {shared("companionTuckForMaximized", t.companionsTuck, false)}
            {shared("companionAvoidTyping", t.companionsAvoidTyping, COMPANIONS.avoidTyping, t.companionsAvoidTypingHint)}
            {shared("companionAppAware", t.companionsAppAware, COMPANIONS.appAware, t.companionsAppAwareHint)}
          </div>
        </div>
      </Card>
      <Card title={t.companionsCharacters}>
        <p className="row-hint companion-intro">{t.companionsCharactersHint}</p>
        {installed && enabled && out.length === 0 ? (
          <p className="row-hint companion-intro companion-none" role="status">{t.companionsNoneOut}</p>
        ) : null}
        <div className="companion-roster" role="tablist" aria-orientation="vertical" aria-label={t.companionsCharacters}>
          {entries.map(member)}
        </div>
        <div className="companion-add">
          <button type="button" className="push" disabled={adding} onClick={add}>{t.companionsAdd}</button>
          <span className="row-hint">{t.companionsOwnHint}</span>
        </div>
        {notice ? (
          <p className="error companion-notice" role="alert">
            {notice === "remove" ? t.companionsRemoveError : t[PROBLEM_TEXTS[notice]]}
          </p>
        ) : null}
        {chosen ? options(chosen) : null}
      </Card>
      <details className="card companion-disclosure">
        <summary className="row">
          <span className="row-text">
            <span className="row-label">{t.companionsAlarms}</span>
            <span className="row-hint">{t.companionsAlarmsHint}</span>
          </span>
          {alarms.length > 0 ? <span className="companion-count">{alarms.length}</span> : null}
          {CHEVRON}
        </summary>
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
        <div className="list-item companion-alarm-add">
          <button type="button" className="push" disabled={!installed || alarms.length >= COMPANIONS.alarms}
            onClick={() => setAlarms([...alarms, newAlarm()])}>
            {t.companionsAlarmAdd}
          </button>
        </div>
      </details>
      <details className="card companion-disclosure">
        <summary className="row">
          <span className="row-text"><span className="row-label">{t.companionsHowTo}</span></span>
          {CHEVRON}
        </summary>
        <ul className="companion-list">
          {t.companionsTips.map((tip) => <li key={tip}>{tip}</li>)}
        </ul>
      </details>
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

interface CheckProps {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

/** A setting as a check with its name beside it: several share a line. */
function Check({ label, hint, checked, disabled, onChange }: CheckProps): ReactNode {
  return (
    <label className="companion-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="companion-check-text">
        <span className="companion-check-label">{label}</span>
        {hint ? <span className="row-hint">{hint}</span> : null}
      </span>
    </label>
  );
}

/** A character's picture: Kuro's face, the model's own, or a plain figure. */
const picture = (entry: CompanionEntry) =>
  entry.kind === "cat" ? KURO_FACE : entry.thumbnail ? <img src={entry.thumbnail} alt="" draggable={false} /> : FIGURE;

/** The pointer, struck through while she leaves it alone. */
const POINTER = (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d="M4 2.2v10.3l2.7-2.5 1.8 4.1 1.9-.85-1.8-4H12.4z" fill="currentColor" />
    <path className="companion-pointer-off" d="M2.2 2.2 13.8 13.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

const CHEVRON = (
  <svg className="companion-chevron" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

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
