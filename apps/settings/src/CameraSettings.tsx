import { useEffect, useRef, useState } from "react";
import {
  type CameraChoice, type CameraRoute, type Config, type ConsoleChoice, CAMERA_REFRESH, cameraCloudKeySaved,
  cameraKeySaved, connectCamera, connectCloud, forgetCamera, forgetCloud, listCameras, listCloudCameras,
} from "./config";
import { Card, Row, Segmented, Select, SubRow, Toggle } from "./controls";
import type { Texts } from "./i18n";

/** What connecting or listing ended with: a code from the native side. */
type Status = "" | "connecting" | "connected" | string;
/** What the console or ui.com answered when it refused: its status and its
 * own short reason. */
interface Answer { status: number; said: string | null }

/** A failure's code and the answer behind it, from a string (a code alone)
 * or a `CameraFailure`. Through ui.com, a refusal while reaching a console
 * the key was already accepted for is that console's, not the key's. */
function failureOf(reason: unknown, reaching = false): { code: string; answer: Answer | null } {
  const failure = typeof reason === "string" ? { code: reason, status: null, said: null }
    : reason && typeof reason === "object" && typeof (reason as { code?: unknown }).code === "string"
      ? reason as { code: string; status?: unknown; said?: unknown }
      : { code: "unexpected", status: null, said: null };
  const code = reaching && failure.code === "unauthorized" ? "consoleRefused" : failure.code;
  const answer = typeof failure.status === "number" && failure.status > 0
    ? { status: failure.status, said: typeof failure.said === "string" && failure.said.trim() !== "" ? failure.said.trim() : null }
    : null;
  return { code, answer };
}

/** The camera card in the Dock, from a UniFi Protect console, reached on this
 * network or through ui.com. Each route's API key is typed here and handed to
 * Windows Credential Manager; it never comes back. */
export function CameraSettings({ config, texts: t, locale, onChange }: {
  config: Config; texts: Texts; locale: string; onChange: (patch: Partial<Config>) => void;
}) {
  const on = !!config.dockCamera;
  const cloud = config.cameraRoute === "cloud";
  const [address, setAddress] = useState(config.cameraConsole ?? "");
  const [key, setKey] = useState("");
  const [keySaved, setKeySaved] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [status, setStatus] = useState<Status>("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [version, setVersion] = useState("");
  const [renewed, setRenewed] = useState(false);
  const [cameras, setCameras] = useState<CameraChoice[]>([]);
  const [cloudKey, setCloudKey] = useState("");
  const [cloudKeySaved, setCloudKeySaved] = useState(false);
  const [cloudReplacing, setCloudReplacing] = useState(false);
  const [consoles, setConsoles] = useState<ConsoleChoice[]>([]);
  const mounted = useRef(true);
  const generation = useRef(0);
  /** Where the shown list of cameras came from: the console and its
   * certificate, or the console at ui.com. */
  const listedFrom = useRef("");
  const change = useRef(onChange);
  change.current = onChange;

  /** Shows a new state, forgetting the answer behind the last failure. */
  function show(next: Status) {
    setStatus(next);
    setAnswer(null);
  }

  /** Shows a failure, if it is still the latest thing asked. */
  function fail(reason: unknown, expected: number, reaching = false) {
    if (!mounted.current || generation.current !== expected) return;
    const failure = failureOf(reason, reaching);
    setStatus(failure.code);
    setAnswer(failure.answer);
  }

  useEffect(() => {
    mounted.current = true;
    void cameraKeySaved().then((saved) => { if (mounted.current) setKeySaved(saved); }).catch(() => { });
    if (config.cameraRoute === "cloud") askCloudKeySaved();
    return () => { mounted.current = false; };
  }, []);

  function askCloudKeySaved() {
    void cameraCloudKeySaved().then((saved) => { if (mounted.current) setCloudKeySaved(saved); }).catch(() => { });
  }

  // The list of cameras, from the console as trusted or through ui.com, each
  // time the card shows; not again right after Connect, which brought it.
  const listFrom = !on ? ""
    : cloud ? (config.cameraHost ? `cloud ${config.cameraHost}` : "")
      : config.cameraConsole && config.cameraCertificate ? `${config.cameraConsole} ${config.cameraCertificate}` : "";
  useEffect(() => {
    if (!listFrom || listedFrom.current === listFrom) return;
    listedFrom.current = listFrom;
    const expected = ++generation.current;
    const listing = cloud && config.cameraHost
      ? listCloudCameras(config.cameraHost).then((found) => {
        if (mounted.current && generation.current === expected) setVersion(found.version);
        return found.cameras;
      })
      : listCameras(config.cameraConsole ?? "", config.cameraCertificate ?? "");
    void listing.then((list) => {
      if (mounted.current && generation.current === expected) setCameras(list);
    }).catch((reason: unknown) => fail(reason, expected, cloud));
  }, [listFrom]);

  /** Switches between this network and ui.com. Answers still on their way
   * for the other route are dropped. */
  function route(next: CameraRoute) {
    if (next === (cloud ? "cloud" : "local")) return;
    ++generation.current;
    listedFrom.current = "";
    show("");
    setVersion("");
    setRenewed(false);
    setCameras([]);
    if (next === "cloud") askCloudKeySaved();
    onChange({ cameraRoute: next });
  }

  const typing = !keySaved || replacing;
  const ready = address.trim() !== "" && (!typing || key.trim() !== "") && status !== "connecting";
  function connect() {
    if (!ready) return;
    const expected = ++generation.current;
    show("connecting");
    setRenewed(false);
    connectCamera(address.trim(), typing ? key.trim() : null).then((found) => {
      if (!mounted.current || generation.current !== expected) return;
      setRenewed(!!config.cameraCertificate && config.cameraConsole === found.console
        && config.cameraCertificate !== found.certificate);
      setCameras(found.cameras);
      setVersion(found.version);
      show("connected");
      setKeySaved(true);
      setReplacing(false);
      setKey("");
      setAddress(found.console);
      listedFrom.current = `${found.console} ${found.certificate}`;
      // Keep the camera chosen before, or take the first one that is on.
      const kept = found.cameras.find((camera) => camera.id === config.cameraId)
        ?? found.cameras.find((camera) => camera.online) ?? found.cameras[0];
      change.current({
        cameraConsole: found.console,
        cameraCertificate: found.certificate,
        cameraId: kept?.id ?? null,
        cameraName: kept?.name ?? null,
      });
    }).catch((reason: unknown) => fail(reason, expected));
  }

  const cloudTyping = !cloudKeySaved || cloudReplacing;
  const cloudReady = (!cloudTyping || cloudKey.trim() !== "") && status !== "connecting";
  function connectThroughCloud() {
    if (!cloudReady) return;
    const expected = ++generation.current;
    show("connecting");
    connectCloud(cloudTyping ? cloudKey.trim() : null).then((found) => {
      if (!mounted.current || generation.current !== expected) return;
      setCloudKeySaved(true);
      setCloudReplacing(false);
      setCloudKey("");
      setConsoles(found);
      if (found.length === 0) {
        show("noConsoles");
        return;
      }
      // Keep the console chosen before, or take the first with Protect.
      const kept = found.find((choice) => choice.id === config.cameraHost)
        ?? found.find((choice) => choice.protect === true) ?? found[0];
      pickConsole(kept, expected);
    }).catch((reason: unknown) => fail(reason, expected));
  }

  /** Chooses `console` at ui.com and lists its cameras, keeping the camera
   * chosen before when it is the same console. */
  function pickConsole(host: ConsoleChoice, expected = ++generation.current) {
    const same = host.id === config.cameraHost;
    const before = same ? config.cameraId : null;
    listedFrom.current = `cloud ${host.id}`;
    show("connecting");
    setCameras([]);
    change.current({
      cameraHost: host.id,
      cameraHostName: host.name,
      ...(same ? {} : { cameraId: null, cameraName: null }),
    });
    listCloudCameras(host.id).then((found) => {
      if (!mounted.current || generation.current !== expected) return;
      setCameras(found.cameras);
      setVersion(found.version);
      show("connected");
      const kept = found.cameras.find((camera) => camera.id === before)
        ?? found.cameras.find((camera) => camera.online) ?? found.cameras[0];
      change.current({ cameraId: kept?.id ?? null, cameraName: kept?.name ?? null });
    }).catch((reason: unknown) => fail(reason, expected, true));
  }

  function forget() {
    const expected = ++generation.current;
    void forgetCamera().then(() => {
      if (!mounted.current || generation.current !== expected) return;
      setKeySaved(false);
      setReplacing(false);
      setCameras([]);
      show("");
      setVersion("");
      setRenewed(false);
      listedFrom.current = "";
      change.current({ cameraConsole: null, cameraCertificate: null, cameraId: null, cameraName: null });
    }).catch(() => { if (mounted.current) show("keyStore"); });
  }

  function forgetThroughCloud() {
    const expected = ++generation.current;
    void forgetCloud().then(() => {
      if (!mounted.current || generation.current !== expected) return;
      setCloudKeySaved(false);
      setCloudReplacing(false);
      setConsoles([]);
      setCameras([]);
      show("");
      setVersion("");
      listedFrom.current = "";
      change.current({ cameraHost: null, cameraHostName: null, cameraId: null, cameraName: null });
    }).catch(() => { if (mounted.current) show("keyStore"); });
  }

  const errors: Record<string, string> = cloud ? {
    offline: t.cameraErrorCloudOffline,
    unauthorized: t.cameraErrorCloudKey,
    consoleRefused: t.cameraErrorCloudConsoleKey,
    key: t.cameraErrorCloudKeyFormat,
    keyNeeded: t.cameraErrorCloudKeyNeeded,
    notFound: t.cameraErrorCloudNotFound,
    keyStore: t.cameraErrorKeyStore,
    noConsoles: t.cameraErrorNoConsoles,
  } : {
    offline: t.cameraErrorOffline,
    unauthorized: t.cameraErrorKey,
    key: t.cameraErrorKeyFormat,
    keyNeeded: t.cameraErrorKeyNeeded,
    notFound: t.cameraErrorApi,
    certificate: t.cameraErrorCertificate,
    address: t.cameraErrorAddress,
    keyStore: t.cameraErrorKeyStore,
  };
  // A refusal says, after what it means, what was answered: ui.com's or the
  // console's own words.
  const answered = answer
    ? (cloud ? t.cameraAnswerCloud : t.cameraAnswerConsole)
      .replace("{answer}", answer.said ? `${answer.status} ${answer.said}` : `${answer.status}`)
    : "";
  const message = status === "connecting" ? t.cameraConnecting
    : status === "connected" ? [t.cameraConnected.replace("{version}", version), renewed ? t.cameraCertificateRenewed : ""].filter(Boolean).join(" ")
      : status === "" ? ""
        : [errors[status] ?? t.cameraErrorUnexpected, answered].filter(Boolean).join(" ");
  const saved = cloud ? cloudKeySaved && !cloudReplacing : keySaved && !replacing;

  // The camera and console chosen before stay listed while the lists load.
  const listed = config.cameraId && !cameras.some((camera) => camera.id === config.cameraId)
    ? [...cameras, { id: config.cameraId, name: config.cameraName ?? config.cameraId, online: true }]
    : cameras;
  const hosts = config.cameraHost && !consoles.some((choice) => choice.id === config.cameraHost)
    ? [...consoles, { id: config.cameraHost, name: config.cameraHostName ?? config.cameraHost, protect: null }]
    : consoles;
  const seconds = config.cameraRefreshSeconds ?? 30;
  const offered: readonly number[] = CAMERA_REFRESH.choices;
  const choices = offered.includes(seconds) ? offered : [...offered, seconds].sort((a, b) => a - b);
  const certificate = config.cameraCertificate?.toUpperCase().match(/../g) ?? [];

  return <Card title={t.camera}>
    <Row label={t.dockCamera} hint={t.dockCameraHint}>
      <Toggle label={t.dockCamera} checked={on} onChange={(dockCamera) => onChange({ dockCamera })} />
    </Row>
    <SubRow label={t.cameraRoute} hint={t.cameraRouteHint} open={on}>
      <Segmented label={t.cameraRoute} value={cloud ? "cloud" : "local"}
        options={[{ value: "local", label: t.cameraRouteLocal }, { value: "cloud", label: t.cameraRouteCloud }] as const}
        onChange={route} />
    </SubRow>
    {cloud
      ? <SubRow label={t.cameraCloud} hint={t.cameraCloudHint} open={on} stacked>
        <form className="camera-connect" onSubmit={(event) => { event.preventDefault(); connectThroughCloud(); }}>
          {cloudTyping
            ? <input className="text-input" type="password" dir="ltr" spellCheck={false} autoComplete="off" maxLength={512}
              aria-label={t.cameraCloudKey} placeholder={t.cameraCloudKey} value={cloudKey}
              onChange={(event) => { setCloudKey(event.target.value); show(""); }} />
            : <button type="button" className="push" onClick={() => setCloudReplacing(true)}>{t.cameraKeyReplace}</button>}
          <button type="submit" className="push" disabled={!cloudReady}>
            {status === "connecting" ? t.cameraConnecting : t.cameraConnect}
          </button>
        </form>
        <div role="status" className="row-hint" aria-live="polite">
          {message || (saved ? t.cameraKeySaved : "")}
        </div>
      </SubRow>
      : <SubRow label={t.cameraConsole} hint={t.cameraConsoleHint} open={on} stacked>
        <form className="camera-connect" onSubmit={(event) => { event.preventDefault(); connect(); }}>
          <input className="text-input" dir="ltr" spellCheck={false} autoComplete="off" maxLength={260}
            aria-label={t.cameraAddress} placeholder="192.168.1.1" value={address}
            onChange={(event) => { setAddress(event.target.value); show(""); }} />
          {typing
            ? <input className="text-input" type="password" dir="ltr" spellCheck={false} autoComplete="off" maxLength={512}
              aria-label={t.cameraKey} placeholder={t.cameraKey} value={key}
              onChange={(event) => { setKey(event.target.value); show(""); }} />
            : <button type="button" className="push" onClick={() => setReplacing(true)}>{t.cameraKeyReplace}</button>}
          <button type="submit" className="push" disabled={!ready}>
            {status === "connecting" ? t.cameraConnecting : t.cameraConnect}
          </button>
        </form>
        <div role="status" className="row-hint" aria-live="polite">
          {message || (saved ? t.cameraKeySaved : "")}
        </div>
      </SubRow>}
    <SubRow label={t.cameraCloudConsole} hint={t.cameraCloudConsoleHint} open={on && cloud && hosts.length > 0}>
      <Select label={t.cameraCloudConsole} value={config.cameraHost ?? ""} placeholder={t.cameraCloudChoose}
        options={hosts.map((host) => ({
          value: host.id,
          label: host.protect === false ? `${host.name} (${t.cameraNoProtect})` : host.name,
        }))}
        onChange={(id) => {
          const host = hosts.find((choice) => choice.id === id);
          if (host && id !== config.cameraHost) pickConsole(host);
        }} />
    </SubRow>
    <SubRow label={t.cameraChoice} hint={t.cameraChoiceHint} open={on && listed.length > 0}>
      <Select label={t.cameraChoice} value={config.cameraId ?? ""} placeholder={t.cameraChoose}
        options={listed.map((camera) => ({
          value: camera.id,
          label: camera.online ? camera.name : `${camera.name} (${t.cameraOffline})`,
        }))}
        onChange={(id) => onChange({ cameraId: id, cameraName: listed.find((camera) => camera.id === id)?.name ?? null })} />
    </SubRow>
    <SubRow label={t.cameraRefresh} hint={t.cameraRefreshHint} open={on}>
      <Select label={t.cameraRefresh} value={String(seconds)}
        options={choices.map((value) => ({ value: String(value), label: duration(value, locale) }))}
        onChange={(value) => onChange({ cameraRefreshSeconds: Number(value) })} />
    </SubRow>
    {cloud
      ? <SubRow label={t.cameraCloudForget} open={on && (cloudKeySaved || !!config.cameraHost)}>
        <button type="button" className="push" onClick={forgetThroughCloud}>{t.cameraCloudForget}</button>
      </SubRow>
      : <SubRow label={t.cameraForget}
        hint={certificate.length === 32
          ? `${t.cameraCertificate}: ${certificate.slice(0, 4).join(":")}…${certificate.slice(-4).join(":")}` : undefined}
        open={on && (keySaved || !!config.cameraConsole)}>
        <button type="button" className="push" onClick={forget}>{t.cameraForget}</button>
      </SubRow>}
  </Card>;
}

/** "30 s" or "2 min", in the reader's language. */
function duration(seconds: number, locale: string) {
  const minutes = seconds >= 60 && seconds % 60 === 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: "unit", unit: minutes ? "minute" : "second", unitDisplay: "short",
    }).format(minutes ? seconds / 60 : seconds);
  } catch {
    return minutes ? `${seconds / 60} min` : `${seconds} s`;
  }
}
