import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInThisContext } from "node:vm";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformWithEsbuild } from "vite";

// Exercise the actual App and controls without WebView, registry, network or timers.
// Compilation alone cannot catch a conditional accidentally rendered as JSX text.
const source = fileURLToPath(new URL("../src/", import.meta.url));
const wallpaperCount = JSON.parse(readFileSync(new URL("../wallpapers/catalog.json", import.meta.url), "utf8")).length;
const require = createRequire(import.meta.url);
const compiled = new Map();
for (const file of readdirSync(source).filter((name) => /\.tsx?$/.test(name))) {
  const filename = path.join(source, file);
  const { code } = await transformWithEsbuild(readFileSync(filename, "utf8"), filename, {
    format: "cjs", jsx: "automatic",
  });
  compiled.set(filename, runInThisContext(`(function(require,module,exports){${code}\n})`, { filename }));
}
const texts = Object.fromEntries(["en", "es", "fr", "zh", "hi", "ar", "bn", "pt", "ru", "ko"].map((language) => [
  language, JSON.parse(readFileSync(path.join(source, "i18n", `${language}.json`), "utf8")),
]));
const base = {
  language: "en", menuBar: true, smartHide: false,
  iconSize: 48, magnifiedSize: 77,
  magnification: true, dockPosition: "bottom", genie: true, genieSpeed: "normal",
  dockDensity: "normal", dockAutoHideSpeed: "fast", showStart: true,
  showTrash: true, pinExplorer: true,
  showDownloads: true,
  showOtherWorkspaces: false,
  menuBarIslandStyle: "notch", checkUpdates: false, appearance: "auto",
  pinned: [], recent: [], shortcutsFolder: null,
  search: {
    enabled: true, hotkey: "Alt+Space", monitor: "mouse", keepQuery: true, closeOnBlur: true,
    width: 680, position: 17, maxRows: 10, compact: false, headers: false, theme: "dock", glass: true, opacity: 80, corners: 20,
    showApps: true, showSystemSettings: true, showFolders: true, showFiles: true, showContents: true,
    showDefinitions: true, showCalculator: true, showAddresses: true, showWebSearch: true,
    contentResults: 3, learn: true,
    standardFolders: { desktop: true, documents: true, downloads: true, pictures: true, music: true, videos: true },
    folders: [], excludedFolders: [], hiddenFiles: false, refreshMinutes: 2,
    engine: "google", customSearch: "", keywordsEnabled: true,
    keywords: [{ word: "yt", url: "https://www.youtube.com/results?search_query={query}" }],
  },
};
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function* elements(node) {
  if (Array.isArray(node)) { for (const child of node) yield* elements(child); }
  else if (React.isValidElement(node)) { yield node; yield* elements(node.props.children); }
}

function fixture(section = "menubar", config = {}, save = async () => {}, galleryNative = {}) {
  const states = [], refs = [], effects = [], timers = new Map(), calls = [], listeners = new Map(), nativeEvents = new Map();
  let settingsTarget = galleryNative.settingsTarget ?? null;
  let stateIndex = 0, refIndex = 0, nextTimer = 0, now = 0, close;
  const loaded = { ...base, ...config };
  const gallery = section === "gallery";
  const weather = section === "weather";
  const camera = section === "camera";
  const companionCards = section === "companionCards";
  const direct = gallery || weather || camera || companionCards;
  const weatherCalls = [], cameraCalls = [], companionCalls = [];
  const wallpaperCalls = [], wallpaperPreviews = [], slideshowCalls = [], clockPicks = [], mascotPreviews = [], iconPicks = [];
  const browser = {
    addEventListener(event, callback) { assert.ok(!listeners.has(event)); listeners.set(event, callback); },
    removeEventListener(event) { listeners.delete(event); },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay, due: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  };
  globalThis.window = browser;
  const hooks = {
    ...React,
    useState(initial) {
      const index = stateIndex++;
      if (!(index in states)) states[index] = !direct && index === 0 ? { ...loaded } : !direct && initial === "dock" ? section : initial;
      return [states[index], (value) => { states[index] = typeof value === "function" ? value(states[index]) : value; }];
    },
    useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial }; },
    useCallback(callback) { return callback; },
    useEffect(callback) { effects.push(callback); },
  };
  const nativeWindow = {
    themes: [],
    onCloseRequested(callback) { close = callback; return Promise.resolve(() => {}); },
    setTheme(theme) { this.themes.push(theme); return Promise.resolve(); },
  };
  const mocks = {
    "@tauri-apps/api/app": { getVersion: async () => "0.1.26" },
    "@tauri-apps/api/event": { listen: async (event, callback) => {
      nativeEvents.set(event, callback);
      return () => nativeEvents.delete(event);
    } },
    "@tauri-apps/api/window": { getCurrentWindow: () => nativeWindow },
    "@tauri-apps/api/core": { Channel: class { onmessage = () => {}; }, invoke: async (command, args) => {
      switch (command) {
        case "search_weather_cities": weatherCalls.push({ search: args.query, language: args.language }); return galleryNative.searchCities?.(args.query);
        case "locate_weather": weatherCalls.push("locate"); return galleryNative.locateWeather?.();
        case "cancel_weather_location": weatherCalls.push("cancel"); return;
        case "open_weather_location_settings": weatherCalls.push("privacy"); return;
        case "open_weather_attribution": weatherCalls.push("source"); return;
        case "camera_key_saved": cameraCalls.push("saved"); return galleryNative.cameraKeySaved ?? false;
        case "camera_connect": cameraCalls.push({ connect: { ...args } }); return galleryNative.connectCamera?.(args);
        case "camera_list": cameraCalls.push({ list: { ...args } }); return galleryNative.listCameras?.() ?? [];
        case "camera_forget": cameraCalls.push("forget"); return galleryNative.forgetCamera?.();
        case "camera_cloud_key_saved": cameraCalls.push("cloudSaved"); return galleryNative.cloudKeySaved ?? false;
        case "camera_cloud_connect": cameraCalls.push({ cloudConnect: { ...args } }); return galleryNative.connectCloud?.(args);
        case "camera_cloud_list": cameraCalls.push({ cloudList: { ...args } }); return galleryNative.listCloudCameras?.(args) ?? { version: "", cameras: [] };
        case "camera_cloud_forget": cameraCalls.push("cloudForget"); return galleryNative.forgetCloud?.();
        case "companions_installed": return typeof galleryNative.companionsInstalled === "function"
          ? galleryNative.companionsInstalled() : galleryNative.companionsInstalled ?? true;
        case "companions_list": companionCalls.push("list"); return galleryNative.companions ?? [];
        case "companions_add": companionCalls.push({ add: args.models }); if (galleryNative.addProblem) throw galleryNative.addProblem; return galleryNative.added ?? null;
        case "companions_remove": companionCalls.push({ remove: args.id }); return;
        case "get_config": {
          const snapshot = () => ({ ...loaded });
          return galleryNative.getConfig ? galleryNative.getConfig(snapshot) : snapshot();
        }
        case "settings_target": { const target = settingsTarget; settingsTarget = null; return target; }
        case "get_autostart": return false;
        case "windows_preferences": return { animations: true,
          displays: typeof galleryNative.displays === "function" ? galleryNative.displays() : galleryNative.displays ?? [] };
        case "wallpaper_preview": return galleryNative.preview?.() ?? null;
        case "initial_section": return galleryNative.section ?? null;
        case "menu_icon_preview": return null;
        case "pick_menu_icon": iconPicks.push({ ...args }); if (galleryNative.iconProblem) throw galleryNative.iconProblem; return galleryNative.icon ?? null;
        case "wallpaper_selection": return typeof galleryNative.selection === "function" ? galleryNative.selection() : galleryNative.selection ?? null;
        case "apply_wallpaper": wallpaperCalls.push({ ...args }); return galleryNative.apply?.(args.id);
        case "wallpaper_slideshow": return typeof galleryNative.slideshow === "function" ? galleryNative.slideshow() : galleryNative.slideshow ?? { enabled: false, intervalMinutes: 4 };
        case "set_wallpaper_slideshow": {
          const { progress, ...request } = args;
          slideshowCalls.push(request);
          return galleryNative.setSlideshow?.(request, (value) => progress.onmessage(value)) ?? { ...request };
        }
        case "pick_clock_target": clockPicks.push({ ...args }); return galleryNative.clockTarget ?? null;
        case "default_config": return { ...base, autoHide: false, smartHide: true };
        case "set_config": calls.push({ ...args.patch }); mascotPreviews.push(args.previewMascot ?? false); return save(args.patch);
        default: throw new Error(`Unexpected native call: ${command}`);
      }
    } },
  };
  const modules = new Map();
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    if (filename.endsWith(".json")) return JSON.parse(readFileSync(filename, "utf8"));
    if (/\.(jpg|webp|svg|png)$/.test(filename)) return `file:///${filename.replaceAll("\\", "/")}`;
    const module = { exports: {} };
    modules.set(filename, module);
    compiled.get(filename)((id) => {
      if (id === "react" && (filename === path.join(source, "App.tsx") || gallery && filename === path.join(source, "WallpaperGallery.tsx") || weather && filename === path.join(source, "WeatherSettings.tsx") || camera && filename === path.join(source, "CameraSettings.tsx") || companionCards && filename === path.join(source, "CompanionsSection.tsx"))) return hooks;
      if (id in mocks) return mocks[id];
      if (!id.startsWith(".")) return require(id);
      const resolved = path.resolve(path.dirname(filename), id);
      return load(compiled.has(`${resolved}.tsx`) ? `${resolved}.tsx` : compiled.has(`${resolved}.ts`) ? `${resolved}.ts` : resolved);
    }, module, module.exports);
    return module.exports;
  }
  const { App } = load(path.join(source, "App.tsx"));
  const { WallpaperGallery } = load(path.join(source, "WallpaperGallery.tsx"));
  const { WeatherSettings } = load(path.join(source, "WeatherSettings.tsx"));
  const { CameraSettings } = load(path.join(source, "CameraSettings.tsx"));
  const { CompanionsSection } = load(path.join(source, "CompanionsSection.tsx"));
  function render() {
    stateIndex = refIndex = 0; effects.length = 0;
    return gallery ? WallpaperGallery({ texts: texts[loaded.language], onApplied: (preview) => wallpaperPreviews.push(preview) })
      : weather ? WeatherSettings({ config: loaded, texts: texts[loaded.language], onChange: (patch) => { Object.assign(loaded, patch); calls.push(patch); } })
        : camera ? CameraSettings({ config: loaded, texts: texts[loaded.language], locale: loaded.language, onChange: (patch) => { Object.assign(loaded, patch); calls.push(patch); } })
          : companionCards ? CompanionsSection({ config: loaded, t: texts[loaded.language], onChange: (patch) => { Object.assign(loaded, patch); calls.push(patch); } }) : App();
  }
  function find(predicate) { const node = [...elements(render())].find(predicate); assert.ok(node); return node; }
  return {
    calls, timers, render, module: (name) => load(path.join(source, name)), themes: nativeWindow.themes, wallpaperCalls, wallpaperPreviews, slideshowCalls, clockPicks, mascotPreviews, iconPicks, weatherCalls, cameraCalls, companionCalls,
    external(patch) { Object.assign(loaded, patch); },
    async focus() { listeners.get("focus")?.(); await settle(); },
    async weatherTarget() { settingsTarget = "weather"; nativeEvents.get("settings-navigation")?.(); await settle(); },
    async showSection(payload) { nativeEvents.get("show-section")?.({ payload }); await settle(); },
    async mount() { render(); const cleanup = effects.map((effect) => effect()); await settle(); return () => cleanup.forEach((fn) => fn?.()); },
    change(label, value) { find((node) => node.props.label === label && typeof node.props.onChange === "function").props.onChange(value); },
    button(text) { find((node) => node.type === "button" && node.props.children === text).props.onClick(); },
    input(label, value) { find((node) => node.type === "input" && node.props["aria-label"] === label).props.onChange({ target: { value } }); },
    submit() { find((node) => node.type === "form").props.onSubmit({ preventDefault() {} }); },
    body() { return direct ? render() : find((node) => node.props.className === "content-body"); },
    fire(delay) { for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.callback(); } },
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...timers].filter(([, timer]) => timer.due <= until).sort((a, b) => a[1].due - b[1].due)[0];
        if (!next) break;
        const [id, timer] = next;
        now = timer.due; timers.delete(id); timer.callback(); await settle();
      }
      now = until;
    },
    async close() { let prevented = false; await close({ preventDefault() { prevented = true; } }); return prevented; },
  };
}

test("desktop previews retry on focus and follow a changed Windows wallpaper", async () => {
  let image = null;
  let reads = 0;
  const view = fixture("dock", {}, undefined, { preview: () => { reads++; return image; } });
  const cleanup = await view.mount();
  try {
    assert.equal(reads, 1);
    assert.ok(!renderToStaticMarkup(view.body()).includes("preview-wallpaper"));
    image = "data:image/png;base64,FIRST";
    await view.focus();
    assert.ok(renderToStaticMarkup(view.body()).includes(image));
    image = "data:image/png;base64,SECOND";
    await view.focus();
    const html = renderToStaticMarkup(view.body());
    assert.ok(html.includes(image));
    assert.ok(!html.includes("base64,FIRST"));
    assert.equal(reads, 3);
    assert.equal(view.timers.size, 0); // No polling while Settings is idle.
  } finally { cleanup(); }
});

test("each section renders only its own controls, in every language and visibility state", () => {
  const markers = { appearance: "themeHint", dock: "dockDensity", windows: "genie", menubar: "menuBarShow", companions: "companionsEnabledHint", search: "searchEnabledHint", system: "autostart" };
  for (const language of Object.keys(texts)) for (const menuBar of [true, false]) {
    for (const section of Object.keys(markers)) {
      const view = fixture(section, { language, menuBar });
      const body = view.body();
      const html = renderToStaticMarkup(body);
      assert.doesNotMatch(html, /section\s*===|\)\s*:\s*section/);
      for (const [other, key] of Object.entries(markers)) {
        const escaped = renderToStaticMarkup(React.createElement("span", null, texts[language][key])).slice(6, -7);
        // A translated control label can also occur inside another section's hint.
        assert.equal(html.includes(`>${escaped}<`), other === section, `${language}/${section}: ${other}`);
      }
      assert.equal(body.key, section, "navigation resets the scroll container");
    }
  }
});

// Address wallpaper choices by ID, independent of their visual column order.
const wallpaperButtons = (view) => [...elements(view.body())].filter((node) => node.type === "button" && "data-wallpaper-id" in node.props).sort((a, b) => a.props["data-wallpaper-id"] - b.props["data-wallpaper-id"]);

const rotationToggle = (view) => [...elements(view.body())].find((node) => node.props.label === texts.en.wallpaperAutomatic && typeof node.props.onChange === "function");

test("rotation offers exactly 1 through 10 minutes and does not silently change an older Windows interval", async () => {
  for (const language of Object.keys(texts)) {
    const view = fixture("gallery", { language }, undefined, { slideshow: { enabled: true, intervalMinutes: 60 } });
    await view.mount();
    const selector = [...elements(view.body())].find((node) => node.props.label === texts[language].wallpaperInterval && typeof node.props.onChange === "function");
    assert.deepEqual(selector.props.options.map((option) => option.value), Array.from({ length: 10 }, (_, index) => String(index + 1)));
    assert.equal(texts[language].wallpaperIntervalOptions.length, 10);
    assert.ok(selector.props.options.every((option) => option.label.length > 0));
    assert.equal(selector.props.value, "", "an older interval must not be displayed as a different active interval");
    assert.deepEqual(view.slideshowCalls, []);
    view.change(texts[language].wallpaperInterval, "10");
    await settle();
    assert.deepEqual(view.slideshowCalls, [{ enabled: true, intervalMinutes: 10 }]);
  }
});

test("gallery rotation reads Windows on entry and focus without starting timers or changing it", async () => {
  let state = { enabled: true, intervalMinutes: 3 };
  const view = fixture("gallery", {}, undefined, { slideshow: () => state });
  assert.equal(rotationToggle(view).props.checked, undefined);
  const cleanup = await view.mount();
  assert.equal(rotationToggle(view).props.checked, true);
  state = { enabled: false, intervalMinutes: 10 };
  await view.focus();
  assert.equal(rotationToggle(view).props.checked, false);
  assert.deepEqual(view.slideshowCalls, []);
  assert.deepEqual(view.wallpaperCalls, []);
  assert.equal(view.timers.size, 0);
  cleanup();
});

test("preparing rotation serializes rapid changes and only shows the confirmed system state", async () => {
  let finish;
  const view = fixture("gallery", {}, undefined, { setSlideshow: () => new Promise((resolve) => { finish = resolve; }) });
  await view.mount();
  view.change(texts.en.wallpaperAutomatic, true);
  view.change(texts.en.wallpaperAutomatic, true);
  await wallpaperButtons(view)[0].props.onClick();
  assert.deepEqual(view.slideshowCalls, [{ enabled: true, intervalMinutes: 4 }]);
  assert.deepEqual(view.wallpaperCalls, []);
  assert.equal(rotationToggle(view).props.checked, false);
  assert.equal(rotationToggle(view).props.disabled, true);
  assert.ok(wallpaperButtons(view).every((button) => button.props.disabled));
  finish({ enabled: true, intervalMinutes: 4 });
  await settle();
  assert.equal(rotationToggle(view).props.checked, true);
  assert.equal(rotationToggle(view).props.disabled, false);
  assert.equal(view.timers.size, 0);
});

test("rotation failure reads back Windows and offers retry without pretending it was enabled", async () => {
  let fail = true;
  const view = fixture("gallery", {}, undefined, { setSlideshow: () => {
    if (fail) throw new Error("offline");
    return { enabled: true, intervalMinutes: 4 };
  } });
  await view.mount();
  view.change(texts.en.wallpaperAutomatic, true);
  await settle();
  assert.equal(rotationToggle(view).props.checked, false);
  assert.equal(rotationToggle(view).props.disabled, false);
  assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.wallpaperSlideshowError));
  fail = false;
  view.button(texts.en.saveRetry);
  await settle();
  assert.equal(rotationToggle(view).props.checked, true);
  assert.equal(view.slideshowCalls.length, 2, "retry must repeat the failed operation");
});

test("a confirmed slideshow remains enabled when its auxiliary selection read fails", async () => {
  const view = fixture("gallery", {}, undefined, {
    selection: () => { throw new Error("selection unavailable during transition"); },
  });
  await view.mount();
  view.change(texts.en.wallpaperAutomatic, true);
  await settle();
  assert.equal(rotationToggle(view).props.checked, true);
  assert.ok(!renderToStaticMarkup(view.body()).includes(texts.en.wallpaperSlideshowError));
});

test("a failed command recovered by native readback shows the actual state without a false error", async () => {
  let state = { enabled: false, intervalMinutes: 10 };
  const view = fixture("gallery", {}, undefined, {
    slideshow: () => state,
    setSlideshow: () => { state = { enabled: true, intervalMinutes: 10 }; throw new Error("late verification"); },
  });
  await view.mount();
  view.change(texts.en.wallpaperAutomatic, true);
  await settle();
  assert.equal(rotationToggle(view).props.checked, true);
  assert.ok(!renderToStaticMarkup(view.body()).includes(texts.en.wallpaperSlideshowError));
  assert.equal(view.slideshowCalls.length, 1);
});

test("gallery preparation reports verified image progress and ignores a finished operation's channel", async () => {
  let finish, report;
  const view = fixture("gallery", {}, undefined, { setSlideshow: (_, progress) => {
    report = progress;
    return new Promise((resolve) => { finish = resolve; });
  } });
  const cleanup = await view.mount();
  view.change(texts.en.wallpaperAutomatic, true);
  report({ completed: 12, total: 24 });
  assert.ok(renderToStaticMarkup(view.body()).includes("12/24"));
  finish({ enabled: true, intervalMinutes: 10 });
  await settle();
  report({ completed: 13, total: 24 });
  assert.ok(!renderToStaticMarkup(view.body()).includes("13/24"));
  assert.equal(view.timers.size, 0);
  cleanup();
});

test("a manual gallery choice stops rotation and an interval change does not change the image", async () => {
  let state = { enabled: true, intervalMinutes: 10 };
  const view = fixture("gallery", {}, undefined, {
    slideshow: () => state,
    setSlideshow: (next) => state = next,
    apply: () => { state = { enabled: false, intervalMinutes: 10 }; },
  });
  await view.mount();
  view.change(texts.en.wallpaperInterval, "3");
  await settle();
  assert.deepEqual(view.slideshowCalls, [{ enabled: true, intervalMinutes: 3 }]);
  assert.deepEqual(view.wallpaperCalls, []);
  await wallpaperButtons(view)[2].props.onClick();
  assert.deepEqual(view.wallpaperCalls, [{ id: 3 }]);
  assert.equal(rotationToggle(view).props.checked, false);
});

test("an unavailable system read keeps rotation unknown and recovers with the retry button", async () => {
  let fail = true;
  const view = fixture("gallery", {}, undefined, { slideshow: () => {
    if (fail) throw new Error("COM unavailable");
    return { enabled: false, intervalMinutes: 3 };
  } });
  await view.mount();
  assert.equal(rotationToggle(view).props.checked, undefined);
  assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.wallpaperSlideshowError));
  fail = false;
  view.button(texts.en.saveRetry);
  await settle();
  assert.equal(rotationToggle(view).props.checked, false);
  assert.ok(!renderToStaticMarkup(view.body()).includes(texts.en.wallpaperSlideshowError));
  assert.deepEqual(view.slideshowCalls, []);
});

test("a late rotation snapshot cannot override a newer manual wallpaper choice", async () => {
  let finish;
  let reads = 0;
  const view = fixture("gallery", {}, undefined, { slideshow: () => ++reads === 1
    ? new Promise((resolve) => { finish = resolve; })
    : { enabled: false, intervalMinutes: 3 } });
  await view.mount();
  await wallpaperButtons(view)[2].props.onClick();
  finish({ enabled: true, intervalMinutes: 10 });
  await settle();
  assert.equal(rotationToggle(view).props.checked, false);
});

test("this build shows no wallpaper picker, updates, AI usage or GitHub link", () => {
  for (const language of Object.keys(texts)) {
    for (const section of ["appearance", "dock", "windows", "menubar", "system"]) {
      const view = fixture(section, { language });
      const html = renderToStaticMarkup(view.body());
      assert.equal((html.match(/class="wallpaper-choice"/g) ?? []).length, 0);
      assert.doesNotMatch(html, /class="project-link"/);
      const labels = [...elements(view.body())].filter((node) => "checked" in node.props).map((node) => node.props.label);
      for (const hidden of [texts[language].checkUpdates, texts[language].autoUpdate, texts[language].aiUsage]) {
        assert.ok(!labels.includes(hidden), `${section} must not offer ${hidden}`);
      }
      assert.deepEqual(view.wallpaperCalls, [], "rendering must never change the desktop");
    }
  }
});

test("wallpapers follow the Windows selection and serialize rapid clicks until success", async () => {
  let finish;
  const view = fixture("gallery", {}, undefined, {
    selection: 3, apply: () => new Promise((resolve) => { finish = resolve; }),
  });
  const unmount = await view.mount();
  try {
    assert.equal(wallpaperButtons(view).find((button) => button.props["aria-pressed"]).props["data-wallpaper-id"], 3);
    const buttons = wallpaperButtons(view);
    const operation = buttons[3].props.onClick();
    await buttons[4].props.onClick(); // Simulate a second click before React repaints.
    assert.deepEqual(view.wallpaperCalls, [{ id: 4 }]);
    assert.ok(wallpaperButtons(view).every((button) => button.props.disabled));
    assert.equal(view.wallpaperPreviews.length, 0);
    finish(); await operation; await settle();
    assert.equal(wallpaperButtons(view).find((button) => button.props["aria-pressed"]).props["data-wallpaper-id"], 4);
    assert.equal(view.wallpaperPreviews.length, 1);
    assert.ok(wallpaperButtons(view).every((button) => !button.props.disabled));
  } finally { unmount(); }
});

test("a rejected wallpaper change preserves the previous selection and can be retried", async () => {
  let reject = true;
  const view = fixture("gallery", {}, undefined, {
    selection: 2, apply: async () => { if (reject) throw new Error("Windows denied the change"); },
  });
  const unmount = await view.mount();
  try {
    await wallpaperButtons(view)[8].props.onClick();
    assert.equal(wallpaperButtons(view).find((button) => button.props["aria-pressed"]).props["data-wallpaper-id"], 2);
    assert.equal(view.wallpaperPreviews.length, 0);
    assert.match(renderToStaticMarkup(view.body()), /role="alert"/);
    assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.wallpaperApplyError));
    reject = false;
    await wallpaperButtons(view)[8].props.onClick();
    assert.doesNotMatch(renderToStaticMarkup(view.body()), /role="alert"/);
    assert.equal(wallpaperButtons(view).find((button) => button.props["aria-pressed"]).props["data-wallpaper-id"], 9);
    assert.deepEqual(view.wallpaperCalls, [{ id: 9 }, { id: 9 }]);
  } finally { unmount(); }
});

test("a late initial wallpaper read cannot overwrite an explicit successful choice", async () => {
  let read;
  const view = fixture("gallery", {}, undefined, { selection: () => new Promise((resolve) => { read = resolve; }) });
  const unmount = await view.mount();
  try {
    await wallpaperButtons(view)[11].props.onClick();
    read(1); await settle();
    assert.equal(wallpaperButtons(view).find((button) => button.props["aria-pressed"]).props["data-wallpaper-id"], 12);
    assert.deepEqual(view.wallpaperCalls, [{ id: 12 }]);
  } finally { unmount(); }
});

test("Bluetooth has no duplicate setting even with an old saved visibility override", () => {
  for (const language of Object.keys(texts)) for (const menuBarBluetooth of [false, true]) {
    const view = fixture("menubar", { language, menuBar: true, menuBarBluetooth });
    assert.doesNotMatch(renderToStaticMarkup(view.body()), /Bluetooth/i);
  }
});

test("retired Windows status-item overrides expose no controls and create no save", async () => {
  for (const language of Object.keys(texts)) for (const old of [null, false, true]) {
    const view = fixture("menubar", { language, menuBarSearch: old, menuBarTaskView: old,
      menuBarWidgets: old, menuBarBatteryPercent: old });
    const unmount = await view.mount();
    try {
      const controls = [...elements(view.body())].filter((node) => "checked" in node.props);
      assert.deepEqual(controls.map((node) => node.props.label), [texts[language].menuBarShow,
        texts[language].menuBarMusic,
        texts[language].accessoryBattery, texts[language].menuBarSystemMonitor,
        texts[language].menuBarNotifications, texts[language].menuBarAllDisplays,
        texts[language].menuBarDimInactive, texts[language].menuBarLiveTrayIcons,
        texts[language].islandHoverExpand, texts[language].musicVisualizer,
        texts[language].menuBarCircle, texts[language].menuBarIconAnimation,
        texts[language].menuBarCircleMenu, texts[language].menuBarAccent]);
      view.fire(32);
      await settle();
      assert.deepEqual(view.calls, []);
      assert.equal(await view.close(), false);
    } finally { unmount(); }
  }
});

test("menu bar extras start on and each saves only its own choice", async () => {
  const view = fixture("menubar");
  const unmount = await view.mount();
  try {
    const checked = (label) => [...elements(view.body())].find((node) =>
      node.props.label === label && "checked" in node.props).props.checked;
    for (const key of ["menuBarCircle", "menuBarIconAnimation", "menuBarCircleMenu", "menuBarLiveTrayIcons"]) {
      const text = texts.en[key];
      assert.equal(checked(text), true, key);
      view.change(text, false);
      view.fire(32);
      await settle();
      assert.deepEqual(view.calls.at(-1), { [key]: false });
    }
  } finally { unmount(); }
});

test("the color glow starts off as a soft rainbow sweep and each choice saves only itself", async () => {
  const view = fixture("menubar");
  const unmount = await view.mount();
  try {
    const control = (label, prop) => [...elements(view.body())].find((node) =>
      node.props.label === label && prop in node.props);
    const choose = async (label, value, saved) => {
      view.change(label, value);
      view.fire(32);
      await settle();
      assert.deepEqual(view.calls.at(-1), saved);
    };
    assert.equal(control(texts.en.menuBarAccent, "checked").props.checked, false);
    // Folded while off: no preview moves.
    assert.ok(!renderToStaticMarkup(view.body()).includes("accent-glow"));
    await choose(texts.en.menuBarAccent, true, { menuBarAccent: true });
    const color = control(texts.en.menuBarAccentColor, "options");
    assert.equal(color.props.value, "rainbow");
    assert.deepEqual(color.props.options.map((option) => option.value),
      ["rainbow", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"]);
    const animation = control(texts.en.menuBarAccentAnimation, "options");
    assert.equal(animation.props.value, "sweep");
    assert.deepEqual(animation.props.options.map((option) => option.value), ["sweep", "aura", "still"]);
    assert.ok(renderToStaticMarkup(view.body()).includes("accent-glow"));
    assert.equal(control(texts.en.menuBarAccentSpeed, "options").props.value, "normal");
    const brightness = control(texts.en.menuBarAccentBrightness, "min");
    assert.deepEqual([brightness.props.value, brightness.props.min, brightness.props.max], [40, 10, 100]);
    await choose(texts.en.menuBarAccentColor, "blue", { menuBarAccentColor: "blue" });
    await choose(texts.en.menuBarAccentAnimation, "aura", { menuBarAccentAnimation: "aura" });
    await choose(texts.en.menuBarAccentSpeed, "fast", { menuBarAccentSpeed: "fast" });
    await choose(texts.en.menuBarAccentBrightness, 75, { menuBarAccentBrightness: 75 });
  } finally { unmount(); }
});

test("the speed folds away while the glow holds still", async () => {
  for (const [animation, open] of [["sweep", true], ["aura", true], ["still", false]]) {
    const view = fixture("menubar", { menuBarAccent: true, menuBarAccentAnimation: animation });
    const unmount = await view.mount();
    try {
      const row = [...elements(view.body())].find((node) =>
        node.props.label === texts.en.menuBarAccentSpeed && "open" in node.props);
      assert.equal(row.props.open, open, animation);
    } finally { unmount(); }
  }
});

test("the glow previews draw each color the bar draws", async () => {
  const view = fixture("menubar", { menuBarAccent: true, menuBarAccentColor: "teal", menuBarAccentBrightness: 100 });
  const unmount = await view.mount();
  try {
    const html = renderToStaticMarkup(view.body());
    // Teal's band in the sweep, its color in the aura and the still glow.
    assert.ok(html.includes("rgb(64 200 224 / 1.000)"), "sweep band");
    assert.ok(html.includes("background-color:rgb(64 200 224)"), "aura and still");
    // At full brightness one color shows at most at 60%.
    assert.ok(html.includes("opacity:0.6"));
    assert.ok(!/opacity:(0\.[7-9]|1)\b/.test(html.replaceAll("opacity:0.8", "")));
  } finally { unmount(); }
});

test("the Dock glass starts as the theme's own with no effect and each choice saves only itself", async () => {
  const view = fixture("appearance");
  const unmount = await view.mount();
  try {
    const control = (label, prop) => [...elements(view.body())].find((node) =>
      node.props.label === label && prop in node.props);
    const choose = async (label, value, saved) => {
      view.change(label, value);
      view.fire(32);
      await settle();
      assert.deepEqual(view.calls.at(-1), saved);
    };
    const transparency = control(texts.en.dockTransparency, "min");
    assert.deepEqual([transparency.props.value, transparency.props.min, transparency.props.max], [50, 0, 100]);
    const effect = control(texts.en.dockEffect, "options");
    assert.equal(effect.props.value, "off");
    assert.deepEqual(effect.props.options.map((option) => option.value), ["off", "ripples", "wake", "glow", "shimmer", "aurora"]);
    for (const option of effect.props.options) {
      assert.ok(option.label && option.hint && option.preview, option.value);
    }
    // Color and strength fold away while there is no effect.
    for (const label of [texts.en.dockEffectColor, texts.en.dockEffectStrength]) {
      assert.equal(control(label, "open").props.open, false, label);
    }
    await choose(texts.en.dockTransparency, 80, { dockTransparency: 80 });
    await choose(texts.en.dockEffect, "ripples", { dockEffect: "ripples" });
    for (const label of [texts.en.dockEffectColor, texts.en.dockEffectStrength]) {
      assert.equal(control(label, "open").props.open, true, label);
    }
    const color = control(texts.en.dockEffectColor, "options");
    assert.equal(color.props.value, "white");
    assert.deepEqual(color.props.options.map((option) => option.value),
      ["white", "rainbow", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"]);
    const strength = control(texts.en.dockEffectStrength, "min");
    assert.deepEqual([strength.props.value, strength.props.min, strength.props.max], [60, 10, 100]);
    await choose(texts.en.dockEffectColor, "rainbow", { dockEffectColor: "rainbow" });
    await choose(texts.en.dockEffectStrength, 35, { dockEffectStrength: 35 });
  } finally { unmount(); }
});

test("the Dock glass previews draw the Dock's own light and glass", async () => {
  const draw = async (config) => {
    const view = fixture("appearance", config);
    const unmount = await view.mount();
    try { return renderToStaticMarkup(view.body()); } finally { unmount(); }
  };
  // Teal's ripple crest is lighter teal at the ripple's full 85%.
  const teal = await draw({ dockEffect: "ripples", dockEffectColor: "teal", dockEffectStrength: 100 });
  assert.ok(teal.includes("rgb(169 230 241 / 0.850)"), "ripple crest");
  assert.ok(teal.includes("glass-ring") && teal.includes("glass-dot") && teal.includes("glass-pool")
    && teal.includes("glass-gleam") && teal.includes("glass-cloud"), "every effect has its preview");
  // At the theme's transparency the tint is the dark theme's own 82 of 255;
  // fully clear there is neither tint nor blur; fully solid it is 235.
  assert.ok((await draw({})).includes("rgb(28 28 30 / 0.322)"));
  const clear = await draw({ dockTransparency: 100 });
  assert.ok(clear.includes("rgb(28 28 30 / 0.000)") && clear.includes("opacity:0"));
  assert.ok((await draw({ dockTransparency: 0 })).includes("rgb(28 28 30 / 0.922)"));
});

test("the aurora preview moves its colors as the menu bar's glow does", async () => {
  const draw = async (config) => {
    const view = fixture("appearance", config);
    const unmount = await view.mount();
    try { return renderToStaticMarkup(view.body()); } finally { unmount(); }
  };
  // The rainbow flows along at the glow's sweep speed.
  const sweep = await draw({ menuBarAccentAnimation: "sweep", menuBarAccentSpeed: "slow", dockEffectColor: "rainbow" });
  assert.ok(sweep.includes("glass-aurora-hue 18s linear infinite"));
  assert.ok(!sweep.includes("glass-aurora-breathe"));
  // One color: a band of it passes each cloud in turn.
  const band = await draw({ menuBarAccentAnimation: "sweep", dockEffectColor: "teal" });
  assert.equal(band.match(/glass-aurora-band 10s linear -?[\d.]+s infinite/g)?.length, 4);
  // It breathes at the glow's pace, the rainbow taking a color a breath.
  const aura = await draw({ menuBarAccentAnimation: "aura", menuBarAccentSpeed: "fast", dockEffectColor: "rainbow" });
  assert.ok(aura.includes("glass-aurora-breathe 3s infinite, glass-aurora-hue 24s linear infinite reverse"));
  // Held still with the glow.
  assert.ok(!(await draw({ menuBarAccentAnimation: "still" })).includes("glass-aurora-"));
});

test("the Dock glass ranges are the ones the Dock keeps", () => {
  const view = fixture("appearance");
  const { DOCK_TRANSPARENCY, DOCK_EFFECT_STRENGTH } = view.module("config.ts");
  const rust = readFileSync(new URL("../../../crates/muelle-config/src/dock_glass.rs", import.meta.url), "utf8");
  const pair = (name) => rust.match(new RegExp(`${name}: \\(u8, u8\\) = \\((\\d+), (\\d+)\\);`)).slice(1).map(Number);
  assert.deepEqual([DOCK_TRANSPARENCY.min, DOCK_TRANSPARENCY.max], pair("DOCK_TRANSPARENCY_RANGE"));
  assert.deepEqual([DOCK_EFFECT_STRENGTH.min, DOCK_EFFECT_STRENGTH.max], pair("DOCK_EFFECT_STRENGTH_RANGE"));
  assert.equal(DOCK_TRANSPARENCY.theme, Number(rust.match(/DOCK_TRANSPARENCY_THEME: u8 = (\d+);/)[1]));
});

test("the menu bar icon starts as Windows and a refused picture says why without saving", async () => {
  const native = { icon: "C:\\kept\\icon-1.png" };
  const view = fixture("menubar", {}, async () => {}, native);
  const unmount = await view.mount();
  try {
    const style = () => [...elements(view.body())].find((node) =>
      node.props.label === texts.en.menuBarIconStyle && "options" in node.props);
    // The clock has a button of the same name above it.
    const choose = () => [...elements(view.body())].filter((node) => node.type === "button"
      && node.props.children === texts.en.menuBarIconChoose).at(-1).props.onClick();
    assert.equal(style().props.value, "windows");
    assert.deepEqual(style().props.options.map((option) => option.value), ["ring", "windows", "custom"]);
    const rules = () => renderToStaticMarkup(view.body());
    assert.ok(rules().includes("up to 1 MB"), "the size and format rules are shown");
    view.change(texts.en.menuBarIconStyle, "custom");
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls.at(-1), { menuBarIcon: "custom" });
    choose();
    await settle();
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls.at(-1), { menuBarIconFile: native.icon });
    const saved = view.calls.length;
    for (const [code, key] of [["square", "menuBarIconNotSquare"], ["size", "menuBarIconTooBig"], ["unknown", "menuBarIconSaveFailed"]]) {
      native.iconProblem = code;
      choose();
      await settle();
      assert.ok(rules().includes(texts.en[key]), code);
    }
    view.fire(32);
    await settle();
    assert.equal(view.calls.length, saved);
    assert.equal(view.iconPicks.at(-1).current, native.icon);
  } finally { unmount(); }
});

test("the notifications button is opt-in and the clock target can be chosen and reset", async () => {
  const picked = "C:\\Apps\\Calendar.lnk";
  const native = { clockTarget: picked };
  const view = fixture("menubar", { menuBarNotifications: undefined, menuBarClockTarget: undefined }, async () => {}, native);
  const bell = () => [...elements(view.body())].find((node) =>
    node.props.label === texts.en.menuBarNotifications && "checked" in node.props).props.checked;
  const markup = () => renderToStaticMarkup(view.body());
  const unmount = await view.mount();
  try {
    assert.equal(bell(), false);
    assert.match(markup(), new RegExp(texts.en.clockTargetDefault));
    assert.doesNotMatch(markup(), new RegExp(texts.en.clockTargetReset));
    view.change(texts.en.menuBarNotifications, true);
    view.fire(32);
    await settle();
    assert.equal(bell(), true);
    assert.deepEqual(view.calls, [{ menuBarNotifications: true }]);

    view.button(texts.en.clockTargetChoose);
    await settle();
    view.fire(32);
    await settle();
    assert.deepEqual(view.clockPicks, [{ current: null, apps: texts.en.clockTargetApps, all: texts.en.clockTargetAllFiles }]);
    assert.deepEqual(view.calls.at(-1), { menuBarClockTarget: picked });
    assert.ok(markup().includes(picked));

    // Cancelling the dialog changes nothing.
    native.clockTarget = null;
    view.button(texts.en.clockTargetChoose);
    await settle();
    view.fire(32);
    await settle();
    assert.equal(view.calls.length, 2);
    assert.equal(view.clockPicks.at(-1).current, picked);

    view.button(texts.en.clockTargetReset);
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls.at(-1), { menuBarClockTarget: null });
    assert.match(markup(), new RegExp(texts.en.clockTargetDefault));
  } finally { unmount(); }
});

test("other workspaces are opt-in and save without changing other window preferences", async () => {
  const view = fixture("windows", { showOtherWorkspaces: undefined });
  const checked = () => [...elements(view.body())].find((node) =>
    node.props.label === texts.en.showOtherWorkspaces && "checked" in node.props).props.checked;
  const unmount = await view.mount();
  try {
    assert.equal(checked(), false);
    view.change(texts.en.showOtherWorkspaces, true);
    view.fire(32);
    await settle();
    assert.equal(checked(), true);
    assert.deepEqual(view.calls, [{ showOtherWorkspaces: true }]);
    view.change(texts.en.showOtherWorkspaces, false);
    view.fire(32);
    await settle();
    assert.equal(checked(), false);
    assert.deepEqual(view.calls.at(-1), { showOtherWorkspaces: false });
  } finally { unmount(); }
});

test("click shows the windows by default and saves the macOS choice", async () => {
  const view = fixture("windows", { clickShowsWindows: undefined });
  const checked = () => [...elements(view.body())].find((node) =>
    node.props.label === texts.en.clickShowsWindows && "checked" in node.props).props.checked;
  const unmount = await view.mount();
  try {
    assert.equal(checked(), true);
    view.change(texts.en.clickShowsWindows, false);
    view.fire(32);
    await settle();
    assert.equal(checked(), false);
    assert.deepEqual(view.calls, [{ clickShowsWindows: false }]);
  } finally { unmount(); }
});

test("one choice of three pictures preserves legacy modes and saves exclusive choices atomically", async () => {
  const modes = [
    [false, false, "visible"], [true, false, "automatic"],
    [false, true, "intelligent"], [true, true, "automatic"],
  ];
  for (const language of Object.keys(texts)) for (const [autoHide, smartHide, selected] of modes) {
    const view = fixture("dock", { language, autoHide, smartHide });
    const unmount = await view.mount();
    const selector = () => [...elements(view.body())].find((node) =>
      node.props.label === texts[language].dockHidingMode && "value" in node.props);
    try {
      assert.equal(selector().props.value, selected);
      assert.deepEqual(selector().props.options.map((option) => option.value), ["visible", "automatic", "intelligent"]);
      assert.deepEqual(view.calls, [], "opening Settings must not normalize saved preferences");
      const controls = [...elements(view.body())];
      assert.ok(!controls.some((node) => node.props.label === texts[language].dockHidingMode && "checked" in node.props));
      for (const mode of ["intelligent", "automatic", "visible"]) {
        view.change(texts[language].dockHidingMode, mode);
        view.fire(32);
        await settle();
        assert.equal(selector().props.value, mode);
        assert.deepEqual(view.calls.at(-1), { autoHide: mode === "automatic", smartHide: mode === "intelligent" });
        const html = renderToStaticMarkup(view.body());
        // One radio group, each mode drawn rather than described.
        assert.equal(html.match(/data-target="dock"/g)?.length, 3);
        assert.ok(html.includes(`checked="" value="${mode}"`));
      }
    } finally { unmount(); }
  }
});

test("reset selects the new intelligent default without changing pinned apps", async () => {
  const view = fixture("system", { autoHide: true, smartHide: false });
  const unmount = await view.mount();
  try {
    view.button(texts.en.resetButton);
    view.button(texts.en.resetConfirm);
    await settle();
    view.fire(32);
    await settle();
    assert.equal(view.calls.at(-1).autoHide, false);
    assert.equal(view.calls.at(-1).smartHide, true);
    assert.ok(!("pinned" in view.calls.at(-1)));
  } finally { unmount(); }
});

test("Santa is the default mascot, all saved choices stay available, and the picker follows visibility", async () => {
  const picker = (view) => [...elements(view.body())].find((node) =>
    node.props.label === texts.en.mascotCharacter && "value" in node.props);
  const off = fixture("dock", { mascot: false, mascotCharacter: undefined });
  const unmountOff = await off.mount();
  try {
    // Folded away (inert) while the mascot is off.
    const folded = [...elements(off.body())].find((node) =>
      node.props.label === texts.en.mascotCharacter && "open" in node.props);
    assert.equal(folded.props.open, false);
  } finally { unmountOff(); }
  const view = fixture("dock", { mascot: true, mascotCharacter: undefined });
  const unmount = await view.mount();
  try {
    assert.equal(picker(view).props.value, "santa");
    assert.deepEqual(picker(view).props.options.map((option) => option.value), ["santa", "crab", "cat", "fox", "capybara", "mochi", "girl"]);
    // The break reminder is off unless chosen.
    const reminder = [...elements(view.body())].find((node) =>
      node.props.label === texts.en.mascotBreak && "checked" in node.props);
    assert.equal(reminder.props.checked, false);
    const companion = [...elements(view.body())].find((node) =>
      node.props.label === texts.en.mascotAlwaysVisible && "checked" in node.props);
    // On by default, as in the dock.
    assert.equal(companion.props.checked, true);
    view.change(texts.en.mascotCharacter, "cat");
    view.change(texts.en.mascotAlwaysVisible, false);
    view.change(texts.en.mascotBreak, true);
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls, [{ mascotCharacter: "cat", mascotAlwaysVisible: false, mascotBreakReminder: true }]);
  } finally { unmount(); }
});

test("mascot selections and reselects request one preview of the latest choice only", async () => {
  const view = fixture("dock", { mascot: true, mascotCharacter: "crab" });
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.mascotPreviews, [], "opening Settings must not play a preview");
    view.change(texts.en.mascotCharacter, "cat");
    view.change(texts.en.mascotCharacter, "santa");
    view.fire(32); await settle();
    assert.deepEqual(view.calls, [{ mascotCharacter: "santa" }]);
    assert.deepEqual(view.mascotPreviews, [true]);
    const picker = [...elements(view.body())].find((node) =>
      node.props.label === texts.en.mascotCharacter && "onReselect" in node.props);
    picker.props.onReselect("santa");
    view.fire(32); await settle();
    assert.deepEqual(view.mascotPreviews, [true, true]);
    view.change(texts.en.mascotBreak, true);
    view.fire(32); await settle();
    assert.deepEqual(view.mascotPreviews, [true, true, false]);
  } finally { unmount(); }
});

test("a failed mascot save retries its preview with the newer selected character", async () => {
  let fail = true;
  const view = fixture("dock", { mascot: true, mascotCharacter: "crab" }, async () => {
    if (fail) throw new Error("fixture write failure");
  });
  const unmount = await view.mount();
  try {
    view.change(texts.en.mascotCharacter, "cat");
    view.fire(32); await settle();
    fail = false;
    view.change(texts.en.mascotCharacter, "girl");
    view.fire(32); await settle();
    assert.deepEqual(view.calls, [{ mascotCharacter: "cat" }, { mascotCharacter: "girl" }]);
    assert.deepEqual(view.mascotPreviews, [true, true]);
  } finally { unmount(); }
});

test("menu bar visibility is one choice of three, like the dock's", async () => {
  const view = fixture("menubar");
  const unmount = await view.mount();
  try {
    const select = [...elements(view.body())].find((node) =>
      node.props.label === texts.en.menuBarHidingMode && "value" in node.props);
    assert.equal(select.props.value, "visible");
    view.change(texts.en.menuBarHidingMode, "intelligent");
    view.change(texts.en.menuBarHidingMode, "automatic");
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls, [{ menuBarAutoHide: true, menuBarSmartHide: false }]);
  } finally { unmount(); }
});

test("continuous slider movement reaches the Dock before dragging stops", async () => {
  const view = fixture("dock");
  const unmount = await view.mount();
  try {
    for (let size = 49; size <= 80; size++) {
      view.change(texts.en.size, size);
      await view.advance(10);
      if (size === 60) assert.ok(view.calls.length >= 2, "continuous input must not postpone every save");
    }
    await view.advance(60);
    assert.equal(view.calls.at(-1).iconSize, 80);
    assert.ok(view.calls.length < 32, "coalesce intermediate values instead of writing every input");
    assert.equal(view.timers.size, 0, "no periodic work after dragging ends");
  } finally { unmount(); }
});

test("failed writes remain retryable and prevent closing until saved", async () => {
  let fail = true;
  const view = fixture("menubar", {}, async () => { if (fail) throw new Error("disk busy"); });
  const unmount = await view.mount();
  try {
    view.change(texts.en.menuBarMusic, false);
    view.fire(32);
    await settle();
    assert.equal(await view.close(), true);
    assert.equal(view.calls.length, 2);
    assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.saveError));
    assert.ok(renderToStaticMarkup(view.body()).includes("disk busy"));
    assert.ok(renderToStaticMarkup(view.body()).includes("<details>"), "technical details stay collapsed");
    fail = false;
    view.button(texts.en.saveRetry);
    await settle();
    assert.equal(await view.close(), false);
    assert.deepEqual(view.calls, Array(3).fill({ menuBarMusic: false }));
    assert.ok(!renderToStaticMarkup(view.body()).includes(texts.en.saveError));
  } finally { unmount(); }
});

test("a queued newer choice wins over an earlier failed write", async () => {
  let rejectFirst;
  const view = fixture("menubar", {}, () => view.calls.length === 1
    ? new Promise((_, reject) => { rejectFirst = reject; }) : Promise.resolve());
  const unmount = await view.mount();
  try {
    view.change(texts.en.menuBarMusic, false);
    view.fire(32);
    await settle();
    view.change(texts.en.menuBarMusic, true);
    view.change(texts.en.accessoryBattery, true);
    view.fire(32);
    rejectFirst(new Error("disk busy"));
    await settle();
    assert.deepEqual(view.calls, [{ menuBarMusic: false }, { menuBarMusic: true, accessoryBattery: true }]);
    assert.equal(await view.close(), false);
    assert.equal(view.calls.length, 2, "the obsolete value must not be replayed on close");
  } finally { unmount(); }
});

test("confirming reset cancels its old confirmation timer", async () => {
  const view = fixture("system");
  const unmount = await view.mount();
  try {
    view.button(texts.en.resetButton);
    assert.equal([...view.timers.values()].filter((timer) => timer.delay === 4000).length, 1);
    view.button(texts.en.resetConfirm);
    assert.equal([...view.timers.values()].filter((timer) => timer.delay === 4000).length, 0);
    await settle();
    view.button(texts.en.resetButton);
    assert.equal([...view.timers.values()].filter((timer) => timer.delay === 4000).length, 1);
  } finally { unmount(); }
});

test("Dock display, edge and window distance choices save independently and allow 24px icons", async () => {
  const displays = [
    { id: "monitor-a", name: "Panel", width: 1920, height: 1080, primary: true },
    { id: "monitor-b", name: "External", width: 2560, height: 1440, primary: false },
  ];
  const view = fixture("dock", { dockMonitor: null, dockEdgeGap: 8 }, undefined, { displays });
  const cleanup = await view.mount();
  try {
    const html = renderToStaticMarkup(view.body());
    assert.ok(html.includes("External"));
    assert.ok(html.includes('min="24"'));
    view.change(texts.en.dockMonitor, "monitor-b");
    view.change(texts.en.dockEdgeGap, 32);
    view.change(texts.en.dockWindowGap, 0);
    view.change(texts.en.size, 24);
    view.fire(32); await settle();
    assert.deepEqual(view.calls, [{ dockAllDisplays: false, dockMonitor: "monitor-b", dockEdgeGap: 32, dockWindowGap: 0, iconSize: 24 }]);
    view.change(texts.en.dockMonitor, "");
    view.fire(32); await settle();
    assert.deepEqual(view.calls.at(-1), { dockAllDisplays: false, dockMonitor: null });
  } finally { cleanup(); }
});

test("a disconnected Dock display stays selected and refreshes only on focus", async () => {
  let connected = [];
  let reads = 0;
  const view = fixture("dock", { dockMonitor: "monitor-b", dockEdgeGap: 8 }, undefined,
    { displays: () => { reads++; return connected; } });
  const cleanup = await view.mount();
  try {
    assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.dockMonitorDisconnected));
    connected = [{ id: "MONITOR-B", name: "External", width: 2560, height: 1440, primary: true }];
    await view.focus();
    const html = renderToStaticMarkup(view.body());
    assert.ok(!html.includes(texts.en.dockMonitorDisconnected));
    const select = [...elements(view.body())].find((node) => node.props.label === texts.en.dockMonitor && node.props.options);
    assert.equal(select?.props.value, "MONITOR-B");
    assert.deepEqual(view.calls, []);
    assert.equal(reads, 2);
    assert.equal(view.timers.size, 0);
  } finally { cleanup(); }
});

test("missing dock animation speed defaults to fast", async () => {
  const view = fixture("dock", { autoHide: true, dockAutoHideSpeed: undefined });
  const unmount = await view.mount();
  try {
    const speed = [...elements(view.body())].find((node) => node.props.label === texts.en.dockAutoHideSpeed && "value" in node.props);
    assert.equal(speed.props.value, "fast");
  } finally { unmount(); }
});

test("window previews default to multiple windows and preserve a saved choice", async () => {
  const previewChoice = (view) => [...elements(view.body())].find((node) =>
    node.type.name === "VisualChoices" && node.props.label === texts.en.windowPreviews)?.props.value;
  const fresh = fixture("windows", { windowPreviews: undefined });
  const unmountFresh = await fresh.mount();
  try { assert.equal(previewChoice(fresh), "multiple"); }
  finally { unmountFresh(); }

  const saved = fixture("windows", { windowPreviews: "always" });
  const unmountSaved = await saved.mount();
  try { assert.equal(previewChoice(saved), "always"); }
  finally { unmountSaved(); }
});

test("dock choices save only the selected preferences and preserve icon size", async () => {
  const view = fixture("dock", { autoHide: true, iconSize: 64 });
  const unmount = await view.mount();
  try {
    view.change(texts.en.showStart, false);
    view.change(texts.en.pinExplorer, false);
    view.change(texts.en.showTrash, false);
    view.change(texts.en.showDownloads, false);
    view.change(texts.en.dockDensity, "compact");
    view.change(texts.en.dockAutoHideSpeed, "fast");
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls, [{ showStart: false, pinExplorer: false, showTrash: false, showDownloads: false,
      dockDensity: "compact", dockAutoHideSpeed: "fast" }]);
    const controls = [...elements(view.body())];
    for (const label of [texts.en.showStart, texts.en.pinExplorer, texts.en.showTrash, texts.en.showDownloads]) {
      assert.equal(controls.find((node) => node.props.label === label && "checked" in node.props).props.checked, false);
    }
    assert.equal(controls.find((node) => node.props.label === texts.en.size && "value" in node.props).props.value, 64);
    const html = renderToStaticMarkup(view.body());
    assert.ok(html.includes('checked="" value="compact"'));
    assert.ok(html.includes('checked="" value="fast"'));
  } finally { unmount(); }
});

test("returning to Settings reflects dock removals without overwriting local edits", async () => {
  let finishSave;
  const view = fixture("dock", {}, () => new Promise((resolve) => { finishSave = resolve; }));
  const unmount = await view.mount();
  const checked = (label) => [...elements(view.body())]
    .find((node) => node.props.label === label && "checked" in node.props).props.checked;
  try {
    view.external({ showDownloads: false });
    assert.equal(checked(texts.en.showDownloads), true);
    await view.focus();
    assert.equal(checked(texts.en.showDownloads), false);
    view.change(texts.en.showDownloads, true);
    await view.focus(); // Flushes the unsaved change before requesting another snapshot.
    view.change(texts.en.showTrash, false);
    finishSave();
    await settle();
    assert.equal(checked(texts.en.showDownloads), true);
    assert.equal(checked(texts.en.showTrash), false);
    assert.deepEqual(view.calls, [{ showDownloads: true }]);
  } finally { unmount(); }
});

test("the theme picker offers every theme with a preview, saves only the choice and themes Settings", async () => {
  const themes = ["auto", "light", "dark", "frosted", "clear", "liquidGlass"];
  for (const language of Object.keys(texts)) {
    const view = fixture("appearance", { language });
    const picker = [...elements(view.body())].find((node) => node.props.label === texts[language].theme);
    assert.deepEqual(picker.props.options.map((option) => option.value), themes);
    assert.ok(picker.props.options.every((option) => option.preview && option.label));
    assert.equal(picker.props.value, "auto");
  }
  const view = fixture("appearance");
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.themes, [null], "automatic follows Windows");
    view.change(texts.en.theme, "frosted");
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls, [{ appearance: "frosted" }]);
    // An old file without the setting reads as automatic.
    const old = fixture("appearance", { appearance: undefined });
    const picker = [...elements(old.body())].find((node) => node.props.label === texts.en.theme);
    assert.equal(picker.props.value, "auto");
  } finally { unmount(); }
});

test("material presets follow the Windows app theme instead of forcing Settings light or dark", async () => {
  for (const appearance of ["auto", "frosted", "clear", "liquidGlass", "light", "dark"]) {
    const view = fixture("appearance", { appearance });
    const unmount = await view.mount();
    try {
      assert.deepEqual(view.themes, [appearance === "light" || appearance === "dark" ? appearance : null], appearance);
      assert.deepEqual(view.calls, [], "following Windows must not rewrite user preferences");
    } finally { unmount(); }
  }
});

test("the frosted preview explains its adaptive palette without adding another preference", () => {
  const view = fixture("appearance", { appearance: "frosted" });
  const picker = [...elements(view.body())].find((node) => node.props.label === texts.en.theme);
  const frosted = picker.props.options.find((option) => option.value === "frosted");
  assert.equal(frosted.detail, texts.en.themeAutoDetail);
  const html = renderToStaticMarkup(frosted.preview);
  assert.equal((html.match(/data-theme="frosted"/g) ?? []).length, 2);
  assert.match(html, /data-dark=""/);
  assert.match(html, /data-half=""/);
});

test("Liquid Glass replaces Aurora and previews both palettes for the dock and menu bar", async () => {
  const view = fixture("appearance");
  const picker = [...elements(view.body())].find((node) => node.props.label === texts.en.theme);
  assert.ok(!picker.props.options.some((option) => option.value === "aurora"));
  const liquid = picker.props.options.find((option) => option.value === "liquidGlass");
  assert.equal(liquid.detail, texts.en.themeAutoDetail);
  const html = renderToStaticMarkup(liquid.preview);
  assert.equal((html.match(/data-theme="liquidGlass"/g) ?? []).length, 2);
  assert.match(html, /data-dark=""/);
  const unmount = await view.mount();
  try {
    view.change(texts.en.theme, "liquidGlass");
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls, [{ appearance: "liquidGlass" }]);
    assert.ok(view.themes.every((theme) => theme === null));
  } finally { unmount(); }
});

test("the menu bar shares the dock theme until given its own, which saves on its own key", async () => {
  for (const language of Object.keys(texts)) {
    const view = fixture("appearance", { language, appearance: "liquidGlass", menuBarAppearance: undefined });
    const nodes = [...elements(view.body())];
    const same = nodes.find((node) => node.props.label === texts[language].menuBarThemeSame && "checked" in node.props);
    assert.equal(same.props.checked, true);
    const second = nodes.find((node) => node.props.label === texts[language].menuBarTheme && node.props.options);
    assert.equal(second.props.value, "liquidGlass", "the closed picker shows the dock's theme");
    const row = nodes.find((node) => node.props.label === texts[language].menuBarTheme && "open" in node.props);
    assert.equal(row.props.open, false);
  }

  const view = fixture("appearance", { appearance: "liquidGlass", menuBarAppearance: null });
  const unmount = await view.mount();
  try {
    view.change(texts.en.menuBarThemeSame, false);
    view.fire(32);
    await settle();
    // Starts from the dock's theme: nothing changes until another is picked.
    assert.deepEqual(view.calls, [{ menuBarAppearance: "liquidGlass" }]);
    const nodes = [...elements(view.body())];
    assert.ok(nodes.find((node) => node.props.label === texts.en.themeDock && node.props.options));
    assert.equal(nodes.find((node) => node.props.label === texts.en.menuBarTheme && "open" in node.props).props.open, true);
    view.change(texts.en.menuBarTheme, "dark");
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls.at(-1), { menuBarAppearance: "dark" });
    // The dock's picker still saves only the dock's theme.
    view.change(texts.en.themeDock, "light");
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls.at(-1), { appearance: "light" });
    view.change(texts.en.menuBarThemeSame, true);
    view.fire(32);
    await settle();
    assert.deepEqual(view.calls.at(-1), { menuBarAppearance: null });
  } finally { unmount(); }
});

test("the alert bounce and the preview close button are always on, with no switch left", () => {
  for (const section of ["dock", "windows"]) for (const old of [false, true]) {
    const html = renderToStaticMarkup(fixture(section, { notificationBounce: old, showPreviewCloseButton: old }).body());
    assert.doesNotMatch(html, /Bounce icon on alert|close button on previews/i);
  }
});


test("all translations have complete keys, wallpaper names and intact placeholders", () => {
  const placeholders = (text) => [...text.matchAll(/\{[^}]+\}/g)].map(([match]) => match).sort();
  for (const [language, catalog] of Object.entries(texts)) {
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(texts.en).sort(), language);
    for (const [key, original] of Object.entries(texts.en)) {
      const values = Array.isArray(original) ? catalog[key] : [catalog[key]];
      const originals = Array.isArray(original) ? original : [original];
      assert.equal(values.length, originals.length, `${language}/${key}`);
      values.forEach((value, index) => {
        assert.equal(typeof value, "string");
        assert.ok(value.trim(), `${language}/${key}`);
        assert.deepEqual(placeholders(value), placeholders(originals[index]), `${language}/${key}`);
      });
    }
  }
});

test("language uses one dropdown and changing it preserves other preferences", async () => {
  for (const language of Object.keys(texts)) {
    const view = fixture("system", { language });
    const control = [...elements(view.body())].find((node) => node.props.label === texts[language].language && typeof node.props.onChange === "function");
    const html = renderToStaticMarkup(control);
    assert.match(html, /<select /);
    assert.doesNotMatch(html, /radiogroup/);
    assert.equal((html.match(/<option /g) ?? []).length, Object.keys(texts).length + 1);
    for (const other of Object.keys(texts)) {
      view.change(texts[language].language, other);
      view.fire(32); await settle();
      assert.deepEqual(view.calls.at(-1), { language: other });
      const root = view.render();
      assert.equal(root.props.lang, other);
      assert.equal(root.props.dir, other === "ar" ? "rtl" : "ltr");
      // Return through the current locale's control, not a stale label.
      view.change(texts[other].language, language);
      view.fire(32); await settle();
    }
  }
});

test("search settings save the whole search group and leave the dock's alone", async () => {
  const view = fixture("search");
  const search = () => [...elements(view.body())].find((node) => node.props.search && node.props.onChange);
  search().props.onChange({ maxRows: 6 });
  view.fire(32); await settle();
  assert.deepEqual(view.calls.at(-1), { search: { ...base.search, maxRows: 6 } });
});

test("reset keeps the companions' alarms", async () => {
  const alarms = [{ time: "07:30", label: "Stretch", days: 31, enabled: true }];
  const view = fixture("system", { companionAlarms: alarms, companionSize: 50 });
  view.button(texts.en.resetButton);
  view.button(texts.en.resetConfirm);
  await settle(); view.fire(32); await settle();
  assert.deepEqual(view.calls.at(-1).companionAlarms, alarms);
});

test("reset keeps the folders and keywords the user added to search", async () => {
  const added = { ...base.search, width: 900, folders: ["D:\\Work"], excludedFolders: ["D:\\Old"], keywords: [] };
  const view = fixture("system", { search: added });
  view.button(texts.en.resetButton);
  view.button(texts.en.resetConfirm);
  await settle(); view.fire(32); await settle();
  const saved = view.calls.at(-1).search;
  assert.equal(saved.width, base.search.width);
  assert.deepEqual(saved.folders, added.folders);
  assert.deepEqual(saved.excludedFolders, added.excludedFolders);
  assert.deepEqual(saved.keywords, []);
});

test("Settings opens at the search or companions page only when asked to", async () => {
  for (const [wanted, title] of [["search", "search"], ["companions", "companions"], ["elsewhere", "dock"], [null, "dock"]]) {
    const view = fixture("dock", {}, async () => {}, { section: wanted });
    const cleanup = await view.mount();
    assert.equal(view.body().key, title, String(wanted));
    cleanup();
  }
  // An open window follows a second launch's --section.
  const view = fixture("dock");
  const cleanup = await view.mount();
  await view.showSection("companions");
  assert.equal(view.body().key, "companions");
  await view.showSection("elsewhere");
  assert.equal(view.body().key, "companions");
  cleanup();
});

test("a recorded shortcut needs Ctrl, Alt or Win and a nameable key", () => {
  const view = fixture("search");
  view.render();
  const { shortcutFrom, keywordFrom } = view.module("SearchSection.tsx");
  const press = (keyCode, ...held) => shortcutFrom({
    keyCode, ctrlKey: held.includes("ctrl"), altKey: held.includes("alt"),
    shiftKey: held.includes("shift"), metaKey: held.includes("win"),
  });
  assert.equal(press(32, "alt"), "Alt+Space");
  assert.equal(press(75, "shift", "ctrl"), "Ctrl+Shift+K");
  assert.equal(press(123, "win"), "Win+F12");
  assert.equal(press(18, "alt"), undefined);
  assert.equal(press(65, "shift"), null);
  assert.equal(press(188, "ctrl"), null);
  assert.equal(press(115, "alt"), null);
  assert.deepEqual(keywordFrom(" YT ", "https://a.com/{query}"), { word: "yt", url: "https://a.com/{query}" });
  assert.equal(keywordFrom("run", "C:\\x.exe {query}"), null);
  assert.equal(keywordFrom("in:", "https://a.com/{query}"), null);
});

test("weather navigation reaches its controls in new and already open Settings without enabling a disabled preference", async () => {
  for (const initial of [false, true]) {
    const view = fixture("appearance", { weather: false }, undefined, { settingsTarget: initial ? "weather" : null });
    const unmount = await view.mount();
    try {
      if (!initial) await view.weatherTarget();
      const html = renderToStaticMarkup(view.body());
      assert.ok(html.includes('id="weather-settings"'));
      assert.ok(html.includes(texts.en.weatherShow));
      assert.deepEqual(view.calls, []);
    } finally { unmount(); }
  }
});

test("camera navigation from the Dock opens the Dock section at the camera card", async () => {
  const view = fixture("appearance", { dockCamera: false }, undefined, { settingsTarget: "camera" });
  const unmount = await view.mount();
  try {
    const html = renderToStaticMarkup(view.body());
    assert.ok(html.includes('id="camera-settings"'));
    assert.ok(html.includes(texts.en.dockCameraHint.replaceAll("’", "’")));
    assert.deepEqual(view.calls, [], "opening the card changes nothing");
  } finally { unmount(); }
});

test("weather temperature dropdown saves only the unit without location or network calls", async () => {
  for (const language of Object.keys(texts)) {
    const view = fixture("weather", { language, weather: true, weatherLocationMode: "city" });
    const unmount = await view.mount();
    try {
      const picker = [...elements(view.body())].find((node) => node.props.label === texts[language].weatherTemperatureUnit && "options" in node.props);
      assert.equal(picker.props.value, "celsius");
      assert.deepEqual(picker.props.options.map((o) => o.value), ["celsius", "fahrenheit"]);
      assert.match(renderToStaticMarkup(picker), /<select /);
      view.change(texts[language].weatherTemperatureUnit, "fahrenheit");
      assert.deepEqual(view.calls, [{ weatherTemperatureUnit: "fahrenheit" }]);
      assert.equal([...elements(view.body())].find((node) => node.props.label === texts[language].weatherTemperatureUnit && "options" in node.props).props.value, "fahrenheit");
      assert.deepEqual(view.weatherCalls, []);
      assert.equal(view.timers.size, 0);
    } finally { unmount(); }
  }
});

test("enabled-by-default weather obtains its first automatic fix once without timers", async () => {
  const fix = { latitudeE2: -1363, longitudeE2: -7288, updatedAt: Math.floor(Date.now()/1000) };
  const city = { label: "Abancay", latitudeE2: fix.latitudeE2, longitudeE2: fix.longitudeE2 };
  const view = fixture("weather", { weather: true }, undefined, { locateWeather: async () => ({ ...fix, city }) });
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.weatherCalls, ["locate"]);
    assert.deepEqual(view.calls, [{ weatherLocation: fix, weatherAutoCity: city }]);
    assert.equal(view.timers.size, 0);
  } finally { unmount(); }
});

test("weather waits for a foreground window before requesting its first location", async () => {
  const previousDocument = globalThis.document;
  let focused = false;
  globalThis.document = { hasFocus: () => focused };
  const fix = { latitudeE2: -1363, longitudeE2: -7288, updatedAt: Math.floor(Date.now()/1000) };
  const view = fixture("weather", { weather: true }, undefined, { locateWeather: async () => fix });
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.weatherCalls, []);
    focused = true;
    await view.focus();
    await view.focus();
    assert.deepEqual(view.weatherCalls, ["locate"]);
    assert.deepEqual(view.calls, [{ weatherLocation: fix, weatherAutoCity: null }]);
    assert.equal(view.timers.size, 0);
  } finally {
    unmount();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test("a location read blocked by initial focus retries on focus but never repeats denied consent", async () => {
  let attempts = 0;
  const view = fixture("weather", { weather: true }, undefined, { locateWeather: async () => { throw ++attempts === 1 ? "focus" : "denied"; } });
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.weatherCalls, ["locate"]);
    await view.focus();
    assert.deepEqual(view.weatherCalls, ["locate", "locate"]);
    await view.focus();
    assert.equal(attempts, 2);
    assert.equal(view.timers.size, 0);
    assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.weatherDenied));
  } finally { unmount(); }
});

test("disabled weather ignores a late location after disabling", async () => {
  let resolve;
  const view = fixture("weather", {}, undefined, { locateWeather: () => new Promise((done) => { resolve = done; }) });
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.weatherCalls, []);
    assert.equal(view.timers.size, 0);
    view.change(texts.en.weatherShow, true);
    assert.deepEqual(view.weatherCalls, ["locate"]);
    view.change(texts.en.weatherShow, false);
    resolve({ latitudeE2: 3872, longitudeE2: -914, updatedAt: 123 });
    await settle();
    assert.deepEqual(view.calls, [{ weather: true }, { weather: false, weatherLocation: null, weatherAutoCity: null }]);
    assert.deepEqual(view.weatherCalls, ["locate", "cancel"]);
  } finally { unmount(); }
});

test("quick weather off/on serializes location prompts and keeps only the latest fix", async () => {
  const resolvers = [];
  const view = fixture("weather", {}, undefined, { locateWeather: () => new Promise((done) => resolvers.push(done)) });
  const unmount = await view.mount();
  try {
    view.change(texts.en.weatherShow, true);
    view.change(texts.en.weatherShow, false);
    view.change(texts.en.weatherShow, true);
    assert.equal(resolvers.length, 1);
    resolvers[0]({ latitudeE2: 100, longitudeE2: 100, updatedAt: 123 });
    await settle();
    assert.equal(resolvers.length, 2);
    const latest = { latitudeE2: 3872, longitudeE2: -914, updatedAt: Math.floor(Date.now()/1000) };
    resolvers[1](latest);
    await settle();
    assert.deepEqual(view.calls.at(-1), { weatherLocation: latest, weatherAutoCity: null });
    assert.ok(!view.calls.some((patch) => patch.weatherLocation?.latitudeE2 === 100));
  } finally { unmount(); }
});

test("weather permission denial has recovery controls and never invents a location", async () => {
  const view = fixture("weather", {}, undefined, { locateWeather: async () => { throw "denied"; } });
  const unmount = await view.mount();
  try {
    view.change(texts.en.weatherShow, true);
    await settle();
    assert.deepEqual(view.calls.at(-1), { weatherLocation: null, weatherAutoCity: null });
    const html = renderToStaticMarkup(view.body());
    assert.ok(html.includes(texts.en.weatherDenied));
    view.button(texts.en.weatherLocationPrivacy);
    await settle();
    assert.deepEqual(view.weatherCalls, ["locate", "privacy"]);
    assert.equal(view.timers.size, 0);
  } finally { unmount(); }
});

test("fresh weather locations are reused and old fixes refresh only while Settings is open", async () => {
  const now = Math.floor(Date.now()/1000);
  for (const age of [0, 7*3600]) {
    const location = { latitudeE2: 3872, longitudeE2: -914, updatedAt: now-age };
    const view = fixture("weather", { weather: true, weatherLocation: location,
      weatherAutoCity: { label: "Lisboa", latitudeE2: 3872, longitudeE2: -914 } }, undefined,
      { locateWeather: async () => ({ ...location, updatedAt: now }) });
    const unmount = await view.mount();
    try {
      assert.deepEqual(view.weatherCalls, age ? ["locate"] : []);
      assert.equal(view.timers.size, 0);
    } finally { unmount(); }
  }
});


test("manual weather searches only on submit, saves a city and reuses the automatic fix", async () => {
  const city = { label: "Lima, Perú", latitudeE2: -1205, longitudeE2: -7704 };
  const fix = { latitudeE2: 3872, longitudeE2: -914, updatedAt: Math.floor(Date.now()/1000) };
  let finish;
  const view = fixture("weather", { weather: true, weatherLocationMode: "city", weatherLocation: fix }, undefined,
    { searchCities: () => new Promise((done) => { finish = done; }) });
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.weatherCalls, []);
    view.input(texts.en.weatherCity, "Lima");
    assert.deepEqual(view.weatherCalls, [], "typing must never perform HTTP");
    view.submit(); view.submit();
    assert.deepEqual(view.weatherCalls, [{ search: "Lima", language: "en" }]);
    finish([city]); await settle();
    view.button(city.label);
    assert.deepEqual(view.calls.at(-1), { weatherCity: city });
    view.change(texts.en.weatherLocation, "auto");
    assert.deepEqual(view.calls.at(-1), { weatherLocationMode: "auto" });
    assert.equal(view.weatherCalls.length, 1, "fresh automatic fix needs no new permission request");
    assert.equal(view.timers.size, 0);
  } finally { unmount(); }
});

test("changing weather mode ignores late Windows fixes and city search responses", async () => {
  let locate, search;
  const view = fixture("weather", {}, undefined, {
    locateWeather: () => new Promise((done) => { locate = done; }),
    searchCities: () => new Promise((done) => { search = done; }),
  });
  const unmount = await view.mount();
  try {
    view.change(texts.en.weatherShow, true);
    view.change(texts.en.weatherLocation, "city");
    locate({ latitudeE2: 100, longitudeE2: 100, updatedAt: 123 });
    await settle();
    assert.ok(!view.calls.some((patch) => patch.weatherLocation));
    view.input(texts.en.weatherCity, "Paris"); view.submit();
    view.change(texts.en.weatherShow, false);
    search([{ label: "Paris, France", latitudeE2: 4886, longitudeE2: 235 }]);
    await settle();
    assert.ok(!renderToStaticMarkup(view.body()).includes("Paris, France"));
    assert.ok(!view.calls.some((patch) => patch.weatherCity));
    assert.equal(view.timers.size, 0);
  } finally { unmount(); }
});

test("city search shows empty results, ignores edited queries and stays off on mount", async () => {
  let resolve;
  const view = fixture("weather", { weather: true, weatherLocationMode: "city" }, undefined,
    { searchCities: () => new Promise((done) => { resolve = done; }) });
  const unmount = await view.mount();
  try {
    view.input(texts.en.weatherCity, "A"); view.submit();
    assert.deepEqual(view.weatherCalls, []);
    view.input(texts.en.weatherCity, "Paris"); view.submit();
    view.input(texts.en.weatherCity, "Lima");
    resolve([{ label: "Paris, France", latitudeE2: 4886, longitudeE2: 235 }]); await settle();
    assert.ok(!renderToStaticMarkup(view.body()).includes("Paris, France"));
    view.submit(); resolve([]); await settle();
    assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.weatherNoCities));
  } finally { unmount(); }
});


test("city search can retry after a network failure without changing the saved city", async () => {
  const saved = { label: "Lima, Perú", latitudeE2: -1205, longitudeE2: -7704 };
  let attempts = 0;
  const view = fixture("weather", { weather: true, weatherLocationMode: "city", weatherCity: saved }, undefined,
    { searchCities: async () => { if (++attempts === 1) throw "unavailable"; return []; } });
  const unmount = await view.mount();
  try {
    view.input(texts.en.weatherCity, "Paris"); view.submit(); await settle();
    assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.weatherSearchError));
    view.submit(); await settle();
    assert.equal(attempts, 2);
    assert.ok(renderToStaticMarkup(view.body()).includes(texts.en.weatherNoCities));
    assert.deepEqual(view.calls, []);
  } finally { unmount(); }
});


test("automatic weather saves and displays the resolved city without the removed helper/footer", async () => {
  const city = { label: "Lima", latitudeE2: -1205, longitudeE2: -7704 };
  const fix = { latitudeE2: city.latitudeE2, longitudeE2: city.longitudeE2, updatedAt: Math.floor(Date.now()/1000) };
  const view = fixture("weather", {}, undefined, { locateWeather: async () => ({ ...fix, city }) });
  const unmount = await view.mount();
  try {
    view.change(texts.en.weatherShow, true); await settle();
    assert.deepEqual(view.calls.at(-1), { weatherLocation: fix, weatherAutoCity: city });
    const html = renderToStaticMarkup(view.body());
    assert.ok(html.includes("Lima"));
    assert.ok(!html.includes(texts.en.weatherLocationSaved));
    assert.ok(!html.includes(texts.en.weatherAttribution));
    assert.equal(view.timers.size, 0);
  } finally { unmount(); }
});

test("old automatic fixes without city names are resolved once and failures keep valid weather", async () => {
  const fix = { latitudeE2: 3872, longitudeE2: -914, updatedAt: Math.floor(Date.now()/1000) };
  const view = fixture("weather", { weather: true, weatherLocation: fix }, undefined,
    { locateWeather: async () => ({ ...fix, city: null }) });
  const unmount = await view.mount();
  try {
    assert.deepEqual(view.weatherCalls, ["locate"]);
    assert.deepEqual(view.calls.at(-1), { weatherLocation: fix, weatherAutoCity: null });
    view.render();
    assert.equal(view.weatherCalls.length, 1);
    assert.equal(view.timers.size, 0);
  } finally { unmount(); }
});


test("display app scope is a Dock dropdown independent of mirror and workspace preferences", async () => {
  const view = fixture("dock", { dockApps: undefined, dockAllDisplays: true, showOtherWorkspaces: true });
  const cleanup = await view.mount();
  const selector = () => [...elements(view.body())].find((node) => node.props.label === texts.en.dockApps && "options" in node.props);
  try {
    assert.equal(selector().props.value, "all");
    assert.deepEqual(selector().props.options.map((option) => option.value), ["all", "display"]);
    const placement = [...elements(view.body())].find((node) => node.props.label === texts.en.dockMonitor && node.props.options);
    assert.equal(placement.props.options.find((option) => option.value === placement.props.value).label, texts.en.dockMonitorAll);
    for (const choice of ["display", "all"]) {
      view.change(texts.en.dockApps, choice);
      view.fire(32);
      await settle();
      assert.equal(selector().props.value, choice);
      assert.deepEqual(view.calls.at(-1), { dockApps: choice });
    }
    for (const section of ["appearance", "windows", "menubar", "system"]) {
      assert.ok(![...elements(fixture(section).body())].some((node) => node.props.label === texts.en.dockApps));
    }
  } finally { cleanup(); }
});


test("one placement dropdown replaces the mirror toggle and saves compatible choices atomically", async () => {
  const displays = [
    { id: "monitor-a", name: "Primary", width: 1920, height: 1080, primary: true },
    { id: "monitor-b", name: "External", width: 2560, height: 1440, primary: false },
  ];
  for (const language of Object.keys(texts)) {
    const t = texts[language];
    const view = fixture("dock", { language, dockMonitor: "monitor-b", dockAllDisplays: true,
      dockApps: "display", showOtherWorkspaces: true, menuBarAllDisplays: false }, undefined, { displays });
    const cleanup = await view.mount();
    const placement = () => [...elements(view.body())].filter((node) => node.props.label === t.dockMonitor && node.props.onChange);
    try {
      assert.equal(placement().length, 1);
      assert.ok(!("checked" in placement()[0].props), "one selector, no competing toggle");
      const all = placement()[0].props.options.find((option) => option.label === t.dockMonitorAll).value;
      assert.equal(placement()[0].props.value, all);
      assert.equal(view.calls.length, 0, "existing settings are never normalized on mount");
      view.change(t.dockMonitor, "monitor-a");
      view.fire(32); await settle();
      assert.deepEqual(view.calls.at(-1), { dockAllDisplays: false, dockMonitor: "monitor-a" });
      view.change(t.dockMonitor, all);
      view.fire(32); await settle();
      assert.deepEqual(view.calls.at(-1), { dockAllDisplays: true }, "all displays preserves the remembered monitor");
      assert.equal(placement()[0].props.value, all);
      view.change(t.dockMonitor, "");
      view.fire(32); await settle();
      assert.deepEqual(view.calls.at(-1), { dockAllDisplays: false, dockMonitor: null });
      const selectors = [...elements(view.body())].filter((node) => node.props.options);
      const locationIndex = selectors.findIndex((node) => node.props.label === t.dockMonitor);
      assert.equal(selectors[locationIndex + 1].props.label, t.dockApps, "related choices stay adjacent");
      assert.equal(selectors[locationIndex + 1].props.value, "display");
      assert.ok(view.calls.every((change) => Object.keys(change).every((key) => ["dockMonitor", "dockAllDisplays"].includes(key))));
    } finally { cleanup(); }
  }
});

test("the app display filter hides for one screen unless a saved local choice needs to stay editable", async () => {
  const one = [{ id: "a", name: "Panel", width: 1920, height: 1080, primary: true }];
  for (const [displays, dockApps, visible] of [[one, undefined, false], [one, "all", false], [one, "display", true],
    [[...one, { ...one[0], id: "b" }], "all", true], [[], "all", true]]) {
    const view = fixture("dock", { dockApps }, undefined, { displays });
    const cleanup = await view.mount();
    try {
      const selector = [...elements(view.body())].find((node) => node.props.label === texts.en.dockApps && node.props.onChange);
      assert.equal(Boolean(selector), visible);
      if (dockApps === "display") assert.equal(selector.props.value, "display");
      assert.deepEqual(view.calls, []);
      assert.equal(view.timers.size, 0, "no monitor polling introduced");
    } finally { cleanup(); }
  }
});

test("distance from windows shows only in always-visible mode and stays complementary to animation speed", async () => {
  for (const [autoHide, smartHide, showsGap] of [
    [false, false, true],
    [true, false, false],
    [false, true, false],
    [true, true, false],
  ]) {
    const view = fixture("dock", { autoHide, smartHide, dockWindowGap: 4 });
    const cleanup = await view.mount();
    const subRow = (label) => [...elements(view.body())].find((node) => node.props.label === label && "open" in node.props);
    try {
      assert.equal(subRow(texts.en.dockWindowGap).props.open, showsGap);
      assert.equal(subRow(texts.en.dockAutoHideSpeed).props.open, !showsGap);
      if (!showsGap) {
        view.change(texts.en.dockHidingMode, "visible");
        view.fire(32); await settle();
        assert.equal(subRow(texts.en.dockWindowGap).props.open, true);
        assert.equal(subRow(texts.en.dockAutoHideSpeed).props.open, false);
        assert.deepEqual(view.calls, [{ autoHide: false, smartHide: false }], "switching modes preserves dockWindowGap");
      }
    } finally { cleanup(); }
  }
});

test("sliders render the tactile pill track, ticks, vertical handle, and safe edge ratios", async () => {
  // Minimum, middle, maximum, and degenerate (min === max) slider states.
  const view = fixture("dock", { dockEdgeGap: 0, iconSize: 112, magnification: true, magnifiedSize: 112, dockWindowGap: 32 });
  const cleanup = await view.mount();
  try {
    const html = renderToStaticMarkup(view.body());
    assert.ok(html.includes('class="slider-track"'));
    assert.ok(html.includes('class="slider-fill"'));
    assert.ok(html.includes('class="slider-ticks"'));
    assert.ok(html.includes('class="slider-handle"'));
    assert.ok(html.includes('data-edge="min"'), "minimum value marks min edge cleanly");
    assert.ok(html.includes('data-edge="max"'), "maximum value marks max edge cleanly");
    assert.ok(!html.includes("NaN"), "equal min and max must never emit NaN ratios");
  } finally { cleanup(); }

  // Unitless sliders (like maxRows) omit trailing spaces in aria-valuetext and readout.
  const searchView = fixture("search", { search: { ...base.search, maxRows: 8 } });
  const cleanupSearch = await searchView.mount();
  try {
    const html = renderToStaticMarkup(searchView.body());
    assert.ok(html.includes('aria-valuetext="8"'));
    assert.ok(html.includes('<output class="slider-value" aria-hidden="true">8</output>'));
  } finally { cleanupSearch(); }
});

const cameraPin = "ab".repeat(32);
const cameraFound = (cameras) => async (args) => ({
  console: "192.168.1.1", certificate: cameraPin, fingerprint: "AB:AB", version: "6.1.79", cameras,
});
const cameraHtml = (view) => renderToStaticMarkup(view.body());

test("camera: connecting trusts the console, picks the first online camera and never shows the key again", async () => {
  const view = fixture("camera", { dockCamera: true }, undefined, {
    connectCamera: cameraFound([{ id: "door", name: "Door", online: false }, { id: "yard", name: "Yard", online: true }]),
  });
  const cleanup = await view.mount();
  try {
    assert.deepEqual(view.cameraCalls, ["saved"], "nothing reaches the console before Connect");
    view.input(texts.en.cameraAddress, " https://192.168.1.1/ ");
    view.input(texts.en.cameraKey, " secret-key ");
    view.submit();
    await settle();
    assert.deepEqual(view.cameraCalls.at(-1), { connect: { console: "https://192.168.1.1/", key: "secret-key" } });
    assert.deepEqual(view.calls, [{ cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: "yard", cameraName: "Yard" }]);
    const html = cameraHtml(view);
    assert.ok(html.includes("Connected to UniFi Protect 6.1.79."));
    assert.ok(!html.includes("secret-key"), "the key is not kept in the page");
    assert.ok(!html.includes(`aria-label="${texts.en.cameraKey}"`), "a saved key is replaced, not shown");
    assert.ok(html.includes(texts.en.cameraKeyReplace));
    assert.ok(html.includes(`Door (${texts.en.cameraOffline})`));
    assert.ok(html.includes("AB:AB:AB:AB…AB:AB:AB:AB"), "the trusted certificate is shown shortened");
    // Connecting brought the list: showing the card again doesn't ask the
    // console for it before the new address is even saved.
    const again = await view.mount();
    again();
    assert.ok(!view.cameraCalls.some((call) => call.list), "no second list");
  } finally { cleanup(); }
});

test("camera: a saved key and camera are kept when connecting again", async () => {
  const view = fixture("camera", { dockCamera: true, cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: "door", cameraName: "Door" }, undefined, {
    cameraKeySaved: true,
    listCameras: async () => [{ id: "door", name: "Door", online: false }, { id: "yard", name: "Yard", online: true }],
    connectCamera: cameraFound([{ id: "door", name: "Front door", online: false }, { id: "yard", name: "Yard", online: true }]),
  });
  const cleanup = await view.mount();
  try {
    assert.deepEqual(view.cameraCalls, ["saved", { list: { console: "192.168.1.1", certificate: cameraPin } }]);
    assert.ok(!cameraHtml(view).includes(`aria-label="${texts.en.cameraKey}"`));
    view.submit();
    await settle();
    assert.deepEqual(view.cameraCalls.at(-1), { connect: { console: "192.168.1.1", key: null } });
    assert.deepEqual(view.calls.at(-1), { cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: "door", cameraName: "Front door" });
  } finally { cleanup(); }
});

test("camera: a changed certificate is reported once it is trusted again", async () => {
  const view = fixture("camera", { dockCamera: true, cameraConsole: "192.168.1.1", cameraCertificate: "cd".repeat(32), cameraId: "yard" }, undefined, {
    cameraKeySaved: true, connectCamera: cameraFound([{ id: "yard", name: "Yard", online: true }]),
  });
  const cleanup = await view.mount();
  try {
    view.submit();
    await settle();
    assert.ok(cameraHtml(view).includes(texts.en.cameraCertificateRenewed));
  } finally { cleanup(); }
});

test("camera: every failure explains itself and nothing is saved", async () => {
  const expected = {
    offline: "cameraErrorOffline", unauthorized: "cameraErrorKey", key: "cameraErrorKeyFormat",
    keyNeeded: "cameraErrorKeyNeeded", notFound: "cameraErrorApi", certificate: "cameraErrorCertificate",
    address: "cameraErrorAddress", keyStore: "cameraErrorKeyStore", payload: "cameraErrorUnexpected",
    unexpected: "cameraErrorUnexpected",
  };
  for (const [code, key] of Object.entries(expected)) {
    const view = fixture("camera", { dockCamera: true }, undefined, { connectCamera: async () => { throw code; } });
    const cleanup = await view.mount();
    try {
      view.input(texts.en.cameraAddress, "192.168.1.1");
      view.input(texts.en.cameraKey, "secret");
      view.submit();
      await settle();
      const html = cameraHtml(view);
      const escaped = renderToStaticMarkup(React.createElement("span", null, texts.en[key])).slice(6, -7);
      assert.ok(html.includes(escaped), code);
      assert.deepEqual(view.calls, [], code);
      // Typing again clears the message.
      view.input(texts.en.cameraKey, "secret2");
      assert.ok(!cameraHtml(view).includes(escaped), code);
    } finally { cleanup(); }
  }
});

test("camera: Connect waits for an address and a key, and for the last attempt to finish", async () => {
  let finish;
  const view = fixture("camera", { dockCamera: true }, undefined, {
    connectCamera: () => new Promise((resolve) => { finish = resolve; }),
  });
  const cleanup = await view.mount();
  try {
    view.submit();
    view.input(texts.en.cameraAddress, "192.168.1.1");
    view.submit();
    assert.deepEqual(view.cameraCalls, ["saved"], "no key yet");
    view.input(texts.en.cameraKey, "secret");
    view.submit();
    view.submit();
    assert.equal(view.cameraCalls.filter((call) => typeof call === "object").length, 1, "one attempt at a time");
    assert.ok(cameraHtml(view).includes(texts.en.cameraConnecting));
    finish({ console: "192.168.1.1", certificate: cameraPin, fingerprint: "", version: "6.1.79", cameras: [] });
    await settle();
    assert.deepEqual(view.calls, [{ cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: null, cameraName: null }]);
  } finally { cleanup(); }
});

test("camera: forgetting the console wins over a connection still on its way", async () => {
  let finish;
  const view = fixture("camera", { dockCamera: true, cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: "yard", cameraName: "Yard" }, undefined, {
    cameraKeySaved: true,
    connectCamera: () => new Promise((resolve) => { finish = resolve; }),
    forgetCamera: async () => {},
  });
  const cleanup = await view.mount();
  try {
    view.submit();
    view.button(texts.en.cameraForget);
    await settle();
    assert.deepEqual(view.calls, [{ cameraConsole: null, cameraCertificate: null, cameraId: null, cameraName: null }]);
    finish({ console: "192.168.1.1", certificate: cameraPin, fingerprint: "", version: "6.1.79", cameras: [{ id: "yard", name: "Yard", online: true }] });
    await settle();
    assert.equal(view.calls.length, 1, "the late answer is dropped");
    const html = cameraHtml(view);
    assert.ok(html.includes(`aria-label="${texts.en.cameraKey}"`), "a new key is asked for");
    assert.ok(!html.includes(texts.en.cameraConnected.replace("{version}", "6.1.79")));
  } finally { cleanup(); }
});

test("camera: choosing a camera and how often it refreshes saves just that", async () => {
  const view = fixture("camera", { dockCamera: true, cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: "yard", cameraName: "Yard", cameraRefreshSeconds: 45 }, undefined, {
    cameraKeySaved: true,
    listCameras: async () => [{ id: "door", name: "Door", online: true }, { id: "yard", name: "Yard", online: true }],
  });
  const cleanup = await view.mount();
  try {
    const html = cameraHtml(view);
    for (const label of ["10 sec", "45 sec", "1 min", "10 min"]) assert.ok(html.includes(`>${label}<`), label);
    view.change(texts.en.cameraChoice, "door");
    view.change(texts.en.cameraRefresh, "60");
    assert.deepEqual(view.calls, [{ cameraId: "door", cameraName: "Door" }, { cameraRefreshSeconds: 60 }]);
  } finally { cleanup(); }
});

test("camera: the saved camera stays listed while the console can't be reached", async () => {
  const view = fixture("camera", { dockCamera: true, cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: "yard", cameraName: "Yard" }, undefined, {
    cameraKeySaved: true, listCameras: async () => { throw "offline"; },
  });
  const cleanup = await view.mount();
  try {
    const html = cameraHtml(view);
    assert.ok(html.includes(">Yard<"));
    assert.ok(html.includes(renderToStaticMarkup(React.createElement("span", null, texts.en.cameraErrorOffline)).slice(6, -7)));
  } finally { cleanup(); }
});

test("camera: while it is off, the card asks nothing of the console and folds its rows away", async () => {
  const view = fixture("camera", { dockCamera: false, cameraConsole: "192.168.1.1", cameraCertificate: cameraPin, cameraId: "yard" }, undefined, {
    cameraKeySaved: true,
  });
  const cleanup = await view.mount();
  try {
    assert.deepEqual(view.cameraCalls, ["saved"]);
    const html = cameraHtml(view);
    assert.equal(html.match(/data-open="true"/g), null);
    view.change(texts.en.dockCamera, true);
    assert.deepEqual(view.calls, [{ dockCamera: true }]);
  } finally { cleanup(); }
});

test("camera texts exist in every language, with the version placeholder kept", () => {
  const keys = Object.keys(texts.en).filter((key) => key === "camera" || key === "dockCamera" || key === "dockCameraHint" || key.startsWith("camera"));
  assert.equal(keys.length, 51);
  for (const [language, strings] of Object.entries(texts)) {
    for (const key of keys) assert.ok(typeof strings[key] === "string" && strings[key].trim() !== "", `${language}.${key}`);
    assert.ok(strings.cameraConnected.includes("{version}"), language);
    assert.ok(strings.cameraAnswerCloud.includes("{answer}") && strings.cameraAnswerConsole.includes("{answer}"), language);
    assert.ok(strings.cameraConsoleHint.includes("Settings › Control Plane › Integrations"), language);
    assert.ok(strings.cameraCloudHint.includes("unifi.ui.com › Settings › API Keys"), language);
  }
});

const cloudConsoles = [{ id: "nvr:1", name: "Gateway", protect: false }, { id: "home:2", name: "Home", protect: true }];
const cloudCameras = (cameras) => async () => ({ version: "6.1.79", cameras });

test("camera through ui.com: switching asks for the ui.com key and never the console's", async () => {
  const view = fixture("camera", { dockCamera: true }, undefined, { cameraKeySaved: true });
  const cleanup = await view.mount();
  try {
    assert.deepEqual(view.cameraCalls, ["saved"], "the ui.com key is not asked about on this network");
    view.change(texts.en.cameraRoute, "cloud");
    await settle();
    assert.deepEqual(view.calls, [{ cameraRoute: "cloud" }]);
    assert.deepEqual(view.cameraCalls, ["saved", "cloudSaved"]);
    const html = cameraHtml(view);
    assert.ok(html.includes(`aria-label="${texts.en.cameraCloudKey}"`), "a ui.com key is asked for");
    assert.ok(!html.includes(`aria-label="${texts.en.cameraAddress}"`), "no console address through ui.com");
    assert.ok(!html.includes(texts.en.cameraKeySaved), "the console's saved key is not the ui.com key");
    view.change(texts.en.cameraRoute, "cloud");
    assert.equal(view.calls.length, 1, "choosing the same route again changes nothing");
  } finally { cleanup(); }
});

test("camera through ui.com: Connect lists the consoles, takes the one with Protect and its first online camera", async () => {
  const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud" }, undefined, {
    connectCloud: async () => cloudConsoles,
    listCloudCameras: cloudCameras([{ id: "door", name: "Door", online: false }, { id: "yard", name: "Yard", online: true }]),
  });
  const cleanup = await view.mount();
  try {
    assert.deepEqual(view.cameraCalls, ["saved", "cloudSaved"], "nothing reaches ui.com before Connect");
    view.submit();
    assert.equal(view.cameraCalls.length, 2, "no key yet");
    view.input(texts.en.cameraCloudKey, " ui-key ");
    view.submit();
    await settle();
    assert.deepEqual(view.cameraCalls.slice(2), [{ cloudConnect: { key: "ui-key" } }, { cloudList: { host: "home:2" } }]);
    assert.deepEqual(view.calls, [
      { cameraHost: "home:2", cameraHostName: "Home", cameraId: null, cameraName: null },
      { cameraId: "yard", cameraName: "Yard" },
    ]);
    const html = cameraHtml(view);
    assert.ok(html.includes(`Gateway (${texts.en.cameraNoProtect})`));
    assert.ok(html.includes(texts.en.cameraConnected.replace("{version}", "6.1.79")));
    assert.ok(!html.includes(`aria-label="${texts.en.cameraCloudKey}"`), "a saved key is replaced, not shown");
    assert.ok(html.includes(texts.en.cameraCloudForget));
  } finally { cleanup(); }
});

test("camera through ui.com: the saved console and camera list again and are kept when connecting again", async () => {
  const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud", cameraHost: "home:2", cameraHostName: "Home", cameraId: "door", cameraName: "Door" }, undefined, {
    cloudKeySaved: true,
    connectCloud: async () => cloudConsoles,
    listCloudCameras: cloudCameras([{ id: "yard", name: "Yard", online: true }, { id: "door", name: "Front door", online: true }]),
  });
  const cleanup = await view.mount();
  try {
    assert.deepEqual(view.cameraCalls, ["saved", "cloudSaved", { cloudList: { host: "home:2" } }]);
    assert.ok(cameraHtml(view).includes(">Home<"));
    view.submit();
    await settle();
    assert.deepEqual(view.cameraCalls.slice(3), [{ cloudConnect: { key: null } }, { cloudList: { host: "home:2" } }]);
    assert.deepEqual(view.calls, [
      { cameraHost: "home:2", cameraHostName: "Home" },
      { cameraId: "door", cameraName: "Front door" },
    ]);
  } finally { cleanup(); }
});

test("camera through ui.com: choosing another console drops the camera from the last one", async () => {
  const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud", cameraHost: "home:2", cameraHostName: "Home", cameraId: "door", cameraName: "Door" }, undefined, {
    cloudKeySaved: true,
    connectCloud: async () => cloudConsoles,
    listCloudCameras: async ({ host }) => ({ version: "6.1.79", cameras: host === "nvr:1" ? [{ id: "gate", name: "Gate", online: true }] : [{ id: "door", name: "Door", online: true }] }),
  });
  const cleanup = await view.mount();
  try {
    view.submit();
    await settle();
    view.calls.length = 0;
    view.change(texts.en.cameraCloudConsole, "nvr:1");
    await settle();
    assert.deepEqual(view.calls, [
      { cameraHost: "nvr:1", cameraHostName: "Gateway", cameraId: null, cameraName: null },
      { cameraId: "gate", cameraName: "Gate" },
    ]);
  } finally { cleanup(); }
});

test("camera through ui.com: every failure explains itself in ui.com's terms", async () => {
  const expected = {
    offline: "cameraErrorCloudOffline", unauthorized: "cameraErrorCloudKey", key: "cameraErrorCloudKeyFormat",
    keyNeeded: "cameraErrorCloudKeyNeeded", notFound: "cameraErrorCloudNotFound", keyStore: "cameraErrorKeyStore",
    payload: "cameraErrorUnexpected", none: "cameraErrorNoConsoles",
  };
  for (const [code, key] of Object.entries(expected)) {
    const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud" }, undefined, {
      connectCloud: async () => { if (code === "none") return []; throw code; },
    });
    const cleanup = await view.mount();
    try {
      view.input(texts.en.cameraCloudKey, "secret");
      view.submit();
      await settle();
      const escaped = renderToStaticMarkup(React.createElement("span", null, texts.en[key])).slice(6, -7);
      assert.ok(cameraHtml(view).includes(escaped), code);
      assert.deepEqual(view.calls, [], code);
    } finally { cleanup(); }
  }
});

test("camera through ui.com: a refused key says so, with ui.com's own answer", async () => {
  const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud" }, undefined, {
    connectCloud: async () => { throw { code: "unauthorized", status: 403, said: "insufficient permissions" }; },
  });
  const cleanup = await view.mount();
  try {
    view.input(texts.en.cameraCloudKey, "secret");
    view.submit();
    await settle();
    const html = cameraHtml(view);
    const escape = (text) => renderToStaticMarkup(React.createElement("span", null, text)).slice(6, -7);
    assert.ok(html.includes(escape(texts.en.cameraErrorCloudKey)));
    assert.ok(html.includes(escape(texts.en.cameraAnswerCloud.replace("{answer}", "403 insufficient permissions"))));
    assert.ok(!html.includes(escape(texts.en.cameraErrorCloudConsoleKey)));
    assert.deepEqual(view.calls, []);
    // Typing again clears the message and the answer.
    view.input(texts.en.cameraCloudKey, "secret2");
    assert.ok(!cameraHtml(view).includes("insufficient permissions"));
  } finally { cleanup(); }
});

test("camera through ui.com: a key accepted but refused at the console blames the console, not the key", async () => {
  const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud" }, undefined, {
    connectCloud: async () => cloudConsoles,
    listCloudCameras: async () => { throw { code: "unauthorized", status: 403, said: "insufficient permissions" }; },
  });
  const cleanup = await view.mount();
  try {
    view.input(texts.en.cameraCloudKey, "secret");
    view.submit();
    await settle();
    const html = cameraHtml(view);
    const escape = (text) => renderToStaticMarkup(React.createElement("span", null, text)).slice(6, -7);
    assert.ok(html.includes(escape(texts.en.cameraErrorCloudConsoleKey)));
    assert.ok(html.includes(escape(texts.en.cameraAnswerCloud.replace("{answer}", "403 insufficient permissions"))));
    assert.ok(!html.includes(escape(texts.en.cameraErrorCloudKey)));
  } finally { cleanup(); }
});

test("camera: the console's own answer follows its failure, and a code alone adds nothing", async () => {
  for (const [thrown, answered] of [
    [{ code: "unexpected", status: 500, said: "Internal error" }, "500 Internal error"],
    [{ code: "unauthorized", status: 401, said: null }, "401"],
    [{ code: "offline", status: null, said: null }, null],
    ["offline", null],
  ]) {
    const view = fixture("camera", { dockCamera: true }, undefined, { connectCamera: async () => { throw thrown; } });
    const cleanup = await view.mount();
    try {
      view.input(texts.en.cameraAddress, "192.168.1.1");
      view.input(texts.en.cameraKey, "secret");
      view.submit();
      await settle();
      const html = cameraHtml(view);
      const escape = (text) => renderToStaticMarkup(React.createElement("span", null, text)).slice(6, -7);
      const said = escape(texts.en.cameraAnswerConsole.replace("{answer}", "")).trim();
      if (answered) assert.ok(html.includes(escape(texts.en.cameraAnswerConsole.replace("{answer}", answered))), answered);
      else assert.ok(!html.includes(said), JSON.stringify(thrown));
    } finally { cleanup(); }
  }
});

test("camera through ui.com: a console that can't be reached when listing says so", async () => {
  const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud" }, undefined, {
    connectCloud: async () => cloudConsoles,
    listCloudCameras: async () => { throw "offline"; },
  });
  const cleanup = await view.mount();
  try {
    view.input(texts.en.cameraCloudKey, "secret");
    view.submit();
    await settle();
    const escaped = renderToStaticMarkup(React.createElement("span", null, texts.en.cameraErrorCloudOffline)).slice(6, -7);
    assert.ok(cameraHtml(view).includes(escaped));
    // The console stays chosen, to be tried again.
    assert.deepEqual(view.calls, [{ cameraHost: "home:2", cameraHostName: "Home", cameraId: null, cameraName: null }]);
  } finally { cleanup(); }
});

test("camera through ui.com: forgetting the key clears the console and camera, and asks for a key again", async () => {
  const view = fixture("camera", { dockCamera: true, cameraRoute: "cloud", cameraHost: "home:2", cameraHostName: "Home", cameraId: "door", cameraName: "Door" }, undefined, {
    cloudKeySaved: true, forgetCloud: async () => {},
  });
  const cleanup = await view.mount();
  try {
    view.button(texts.en.cameraCloudForget);
    await settle();
    assert.ok(view.cameraCalls.includes("cloudForget"));
    assert.deepEqual(view.calls, [{ cameraHost: null, cameraHostName: null, cameraId: null, cameraName: null }]);
    assert.ok(cameraHtml(view).includes(`aria-label="${texts.en.cameraCloudKey}"`));
    assert.ok(!view.cameraCalls.includes("forget"), "the console's own key stays");
  } finally { cleanup(); }
});

const companionList = [
  { id: "cutegirl", name: "Lizzy", author: "Mijuuri", credit: "Lizzy: the \"Cute Girl\" model by Mijuuri", license: "VRoid Hub license", redistribution: true, builtIn: true, kind: "vrm", thumbnail: "data:image/png;base64,AAAA", missing: false },
  { id: "chloe", name: "Chloe", author: "C", credit: "Chloe by C", license: "", redistribution: true, builtIn: true, kind: "vrm", thumbnail: null, missing: true },
  { id: "plu", name: "Ashley", author: "Plu", credit: "Ashley: the \"Plu v2.0\" model by Plu, used with the creator's permission", license: "", redistribution: false, builtIn: true, kind: "vrm", thumbnail: null, missing: false },
  { id: "kuro", name: "Kuro", author: "Muelle", credit: "Kuro by Muelle", license: "", redistribution: null, builtIn: true, kind: "cat", thumbnail: null, missing: false },
  { id: "user-mika", name: "Mika", author: "Ana", credit: null, license: "CC BY", redistribution: false, builtIn: false, kind: "vrm", thumbnail: null, missing: false },
  { id: "user-robo", name: "Robo", author: "", credit: null, license: "", redistribution: null, builtIn: false, kind: "vrm", thumbnail: null, missing: false },
];
const companionCheck = (view, name) => [...elements(view.body())].find((node) =>
  node.type === "input" && node.props["aria-label"] === texts.en.companionsPutOut.replace("{name}", name));
// The list of characters is a set of tabs; the selected one's settings show below it.
const companionTabs = (view) => [...elements(view.body())].filter((node) => node.props.role === "tab");
const companionTab = (view, id) => companionTabs(view).find((node) => node.props.id === `companion-tab-${id}`);
const selectCompanion = (view, id) => companionTab(view, id).props.onClick();
const companionPanel = (view) => [...elements(view.body())].find((node) => node.props.role === "tabpanel");
const panelControl = (view, label, prop) => [...elements(companionPanel(view).props.children)].find((node) =>
  node.props.label === label && prop in node.props);
const pointerButton = (view, name) => [...elements(view.body())].find((node) =>
  node.props.className === "companion-pointer" && node.props["aria-label"] === texts.en.companionsPointerFor.replace("{name}", name));
const panelButton = (view, text) => [...elements(companionPanel(view).props.children)].find((node) =>
  node.type === "button" && node.props.children === text);
const keyOn = (key) => ({ key, prevented: false, preventDefault() { this.prevented = true; }, currentTarget: { closest: () => null } });

test("the character list puts characters out, at most four, and the last one can be put away too", async () => {
  const view = fixture("companionCards", { companions: true, companionCharacters: ["cutegirl"] }, undefined, { companions: companionList });
  // The built-in characters show before the list arrives.
  assert.ok(companionCheck(view, "Kuro"));
  await view.mount();
  assert.deepEqual(view.companionCalls, ["list"]);
  const html = renderToStaticMarkup(view.body());
  for (const text of ["Mika", "Robo", texts.en.companionsMissing, "data:image/png;base64,AAAA", texts.en.companionsAdd, texts.en.companionsOwnHint]) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(html.indexOf("Robo") < html.indexOf(texts.en.companionsAdd), "Add character comes after everyone");
  assert.equal(companionCheck(view, "Lizzy").props.disabled, false, "the last one out can be put away (0.1.61)");
  assert.equal(companionCheck(view, "Chloe").props.disabled, true, "a missing model cannot come out");
  for (const name of ["Ashley", "Kuro", "Mika"]) {
    assert.equal(companionCheck(view, name).props.disabled, false, name);
    companionCheck(view, name).props.onChange({ target: { checked: true } });
  }
  assert.deepEqual(view.calls.at(-1), { companionCharacters: ["cutegirl", "plu", "kuro", "user-mika"] });
  assert.equal(companionCheck(view, "Robo").props.disabled, true, "four at once");
  assert.equal(companionCheck(view, "Lizzy").props.disabled, false);
  companionCheck(view, "Lizzy").props.onChange({ target: { checked: false } });
  assert.deepEqual(view.calls.at(-1), { companionCharacters: ["plu", "kuro", "user-mika"] });
  for (const [name, left] of [["Ashley", ["kuro", "user-mika"]], ["Mika", ["kuro"]], ["Kuro", []]]) {
    assert.equal(companionCheck(view, name).props.disabled, false, name);
    companionCheck(view, name).props.onChange({ target: { checked: false } });
    assert.deepEqual(view.calls.at(-1), { companionCharacters: left }, name);
  }
  assert.equal(view.calls.filter((patch) => "companions" in patch).length, 0, "Desktop companions stays on");
  // Each check is named for its character and labelled "Out"; a click on it does not select her.
  const label = [...elements(view.body())].find((node) => node.type === "label" && node.props.className === "companion-out");
  let stopped = false;
  label.props.onClick({ stopPropagation() { stopped = true; } });
  assert.ok(stopped);
  assert.ok(renderToStaticMarkup(label).includes(`>${texts.en.companionsOut}<`));
  const { chooseCompanion, toggleDay } = view.module("CompanionsSection.tsx");
  assert.deepEqual(chooseCompanion(["kuro"], "kuro", false), []);
  assert.deepEqual(chooseCompanion([], "kuro", true), ["kuro"]);
  assert.deepEqual(chooseCompanion(["kuro"], "plu", false), ["kuro"]);
  assert.deepEqual(chooseCompanion(["a", "b", "c", "d"], "e", true), ["a", "b", "c", "d"]);
  assert.equal(toggleDay(0b1, 0), 0b1);
  assert.equal(toggleDay(0x7f, 6), 0x3f);
});

test("the page is three cards: Companions with its shared checks, Characters with the selected one's settings, and folded alarms", async () => {
  const view = fixture("companionCards", { companionAlarms: [{ time: "07:30", label: "Stretch", days: 31, enabled: true }] }, undefined, { companions: companionList });
  await view.mount();
  const en = texts.en;
  const html = renderToStaticMarkup(view.body());
  const at = (text) => html.indexOf(`>${renderToStaticMarkup(React.createElement("span", null, text)).slice(6, -7)}<`);
  // For everyone: under the main switch, before the characters.
  const shared = [en.companionsSmooth, en.companionsTuck, en.companionsAvoidTyping, en.companionsAppAware];
  assert.ok(at(en.companionsEnabled) < at(en.companionsForEveryone) && at(en.companionsForEveryone) < at(shared[0]));
  for (let i = 1; i < shared.length; i++) assert.ok(at(shared[i - 1]) < at(shared[i]), shared[i]);
  assert.ok(at(shared.at(-1)) < at(en.companionsCharacters));
  assert.match(html, new RegExp(`<section class="card-group" aria-label="${en.companionsCharacters}">`));
  // The selected character's settings sit inside the Characters card, after the list.
  assert.ok(html.indexOf('role="tablist"') < html.indexOf('role="tabpanel"'));
  assert.ok(at(en.companionsLook) < at(en.companionsMoves) && at(en.companionsMoves) < at(en.companionsTalkPlay));
  assert.ok(at(en.companionsTalkPlay) < at(en.companionsAlarms));
  // No card of its own for personalities or behavior any more.
  for (const gone of ["companionsPersonalities", "companionsBehavior", "companionsBuiltIn", "companionsOwn"]) {
    for (const t of Object.values(texts)) assert.equal(t[gone], undefined, gone);
  }
  // The alarms fold away until opened, saying how many there are.
  const alarms = [...elements(view.body())].find((node) => node.type === "details");
  assert.equal(alarms.props.open, undefined, "folded at first");
  const summary = renderToStaticMarkup(alarms.props.children[0]);
  assert.ok(summary.includes(en.companionsAlarms) && summary.includes(">1<"));
  assert.ok(renderToStaticMarkup(alarms).includes("Stretch"));
  // The shared checks save the globals, as before.
  for (const [label, value, saved] of [
    [en.companionsSmooth, true, { companionSmooth: true }],
    [en.companionsTuck, true, { companionTuckForMaximized: true }],
    [en.companionsAvoidTyping, false, { companionAvoidTyping: false }],
    [en.companionsAppAware, false, { companionAppAware: false }],
  ]) {
    view.change(label, value);
    assert.deepEqual(view.calls.at(-1), saved, label);
  }
});

test("one character is selected at a time, by click, arrow keys, Home and End", async () => {
  const view = fixture("companionCards", { companionCharacters: ["kuro", "cutegirl"] }, undefined, { companions: companionList });
  await view.mount();
  const selected = () => companionTabs(view).filter((node) => node.props["aria-selected"]).map((node) => node.props.id);
  // The first one out to begin with.
  assert.deepEqual(selected(), ["companion-tab-kuro"]);
  assert.deepEqual(companionTabs(view).map((node) => node.props.tabIndex), [-1, -1, -1, 0, -1, -1], "one tab stop");
  assert.equal(companionPanel(view).props["aria-labelledby"], "companion-tab-kuro");
  assert.ok(companionTabs(view).every((node) => node.props["aria-controls"] === companionPanel(view).props.id));
  for (const [key, id] of [["ArrowDown", "user-mika"], ["ArrowDown", "user-robo"], ["ArrowDown", "cutegirl"], ["ArrowUp", "user-robo"],
    ["Home", "cutegirl"], ["ArrowUp", "user-robo"], ["End", "user-robo"]]) {
    const index = companionTabs(view).findIndex((node) => node.props["aria-selected"]);
    const event = keyOn(key);
    companionTabs(view)[index].props.onKeyDown(event);
    assert.ok(event.prevented, key);
    assert.deepEqual(selected(), [`companion-tab-${id}`], key);
  }
  const other = keyOn("a");
  companionTabs(view)[0].props.onKeyDown(other);
  assert.equal(other.prevented, false, "other keys are left alone");
  // A click anywhere on her line selects her.
  const line = [...elements(view.body())].find((node) => node.key === "plu" && node.props.className === "companion-member");
  line.props.onClick();
  assert.deepEqual(selected(), ["companion-tab-plu"]);
  assert.equal(line.props["data-selected"], undefined, "drawn before the click");
  assert.equal([...elements(view.body())].find((node) => node.key === "plu").props["data-selected"], "");
  assert.deepEqual(view.calls, [], "selecting saves nothing");
});

test("a character's settings show hers, else everyone's, and a change is saved as hers alone", async () => {
  const view = fixture("companionCards", {
    companionSize: 30, companionTalk: false, companionChattiness: 20,
    companionCharacterSettings: { kuro: { play: false }, chloe: { size: 50, talk: true } },
  }, undefined, { companions: companionList });
  await view.mount();
  const en = texts.en;
  selectCompanion(view, "cutegirl");
  // Lizzy has nothing of her own: everyone's settings, and no marks.
  assert.equal(panelControl(view, en.companionsSize, "min").props.value, 30);
  assert.equal(panelControl(view, en.companionsTalk, "checked").props.checked, false);
  assert.equal(panelControl(view, en.companionsChattiness, "open").props.open, false, "How chatty folds away while she doesn't talk");
  assert.ok(![...elements(companionPanel(view).props.children)].some((node) => node.props.marked));
  view.change(en.companionsSize, 44);
  assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: { kuro: { play: false }, chloe: { size: 50, talk: true }, cutegirl: { size: 44 } } });
  assert.equal(panelControl(view, en.companionsSize, "min").props.value, 44);
  assert.equal(panelControl(view, en.companionsSize, "marked").props.marked, en.companionsOwnSetting.replace("{name}", "Lizzy"));
  view.change(en.companionsTalk, true);
  assert.equal(panelControl(view, en.companionsChattiness, "open").props.open, true);
  assert.equal(panelControl(view, en.companionsChattiness, "min").props.value, 20, "everyone's chattiness until she has her own");
  view.change(en.companionsChattiness, 75);
  assert.deepEqual(view.calls.at(-1).companionCharacterSettings.cutegirl, { size: 44, talk: true, chattiness: 75 });
  // Chloe keeps hers; Ashley still follows everyone's.
  selectCompanion(view, "chloe");
  assert.equal(panelControl(view, en.companionsSize, "min").props.value, 50);
  assert.equal(panelControl(view, en.companionsTalk, "checked").props.checked, true);
  selectCompanion(view, "plu");
  assert.equal(panelControl(view, en.companionsSize, "min").props.value, 30);
  assert.equal(panelControl(view, en.companionsTalk, "checked").props.checked, false);
  // Every one of her settings is saved under its own name.
  for (const [label, value, key] of [
    [en.companionsSeeThrough, true, "seeThrough"], [en.companionsOpacity, 35, "opacity"], [en.companionsActivity, 90, "activity"],
    [en.companionsTravel, 0, "travel"], [en.companionsHop, false, "hop"], [en.companionsPlay, false, "play"],
    [en.companionsNap, "15", "napMinutes"], [en.companionsSocial, false, "social"], [en.companionsPlayAmount, 80, "playAmount"],
  ]) {
    view.change(label, value);
    assert.deepEqual(view.calls.at(-1).companionCharacterSettings.plu[key], key === "napMinutes" ? 15 : value, label);
  }
  assert.deepEqual(Object.keys(view.calls.at(-1)), ["companionCharacterSettings"], "the globals stay everyone's defaults");
  assert.equal(panelControl(view, en.companionsPlayAmount, "open").props.open, false, "How often folds away with Play with each other");
  assert.equal(panelControl(view, en.companionsPlayAmount, "min").props.disabled, true);
  // The cat has the same settings, and a note instead of a personality.
  selectCompanion(view, "kuro");
  assert.equal(panelControl(view, en.companionsPlay, "checked").props.checked, false);
  assert.ok(renderToStaticMarkup(companionPanel(view)).includes(en.companionsPersonalityCat));
  assert.ok(renderToStaticMarkup(companionPanel(view)).includes(en.companionsAboutKuro));
});

test("Reset to defaults forgets only her own settings, and Use for everyone makes hers everyone's", async () => {
  const saved = {
    companionSize: 30, companionSeeThrough: false, companionOpacity: 60, companionActivity: 50, companionTravel: 30,
    companionHop: true, companionPlay: true, companionNapMinutes: 5, companionTalk: true, companionChattiness: 35,
    companionSocial: true, companionPlayAmount: 50,
    companionCharacterSettings: { cutegirl: { size: 44, seeThrough: true, opacity: 40, napMinutes: 0 }, kuro: { play: false } },
  };
  const view = fixture("companionCards", structuredClone(saved), undefined, { companions: companionList });
  await view.mount();
  const en = texts.en;
  selectCompanion(view, "plu");
  assert.equal(panelButton(view, en.companionsReset).props.disabled, true, "nothing of her own to forget");
  selectCompanion(view, "cutegirl");
  const reset = panelButton(view, en.companionsReset);
  assert.equal(reset.props.disabled, false);
  assert.equal(reset.props.title, en.companionsResetHint.replace("{name}", "Lizzy"));
  reset.props.onClick();
  assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: { kuro: { play: false } } });
  assert.equal(panelControl(view, en.companionsSize, "min").props.value, 30);
  assert.equal(panelButton(view, en.companionsReset).props.disabled, true);

  const everyone = fixture("companionCards", structuredClone(saved), undefined, { companions: companionList });
  await everyone.mount();
  selectCompanion(everyone, "cutegirl");
  const use = panelButton(everyone, en.companionsUseForEveryone);
  assert.equal(use.props.title, en.companionsUseForEveryoneHint.replace("{name}", "Lizzy"));
  use.props.onClick();
  assert.deepEqual(everyone.calls, [{
    companionSize: 44, companionSeeThrough: true, companionOpacity: 40, companionActivity: 50, companionTravel: 30,
    companionHop: true, companionPlay: true, companionNapMinutes: 0, companionTalk: true, companionChattiness: 35,
    companionSocial: true, companionPlayAmount: 50, companionCharacterSettings: {},
  }], "her values, hers or everyone's, become everyone's in one save");
  selectCompanion(everyone, "kuro");
  assert.equal(panelControl(everyone, en.companionsPlay, "checked").props.checked, true, "Kuro's own went too");
  assert.equal(panelControl(everyone, en.companionsSize, "min").props.value, 44);
});

test("the pointer button beside each character turns her Play with the pointer on and off at once", async () => {
  const view = fixture("companionCards", { companionPlay: true, companionCharacterSettings: { kuro: { play: false } } },
    undefined, { companions: companionList });
  await view.mount();
  const en = texts.en;
  assert.deepEqual(["Lizzy", "Chloe", "Ashley", "Kuro", "Mika", "Robo"].map((name) => pointerButton(view, name).props["aria-pressed"]),
    [true, true, true, false, true, true]);
  const kuro = pointerButton(view, "Kuro");
  assert.equal(kuro.props.title, en.companionsPointerFor.replace("{name}", "Kuro"));
  assert.equal(kuro.props.disabled, false);
  let stopped = false;
  kuro.props.onClick({ stopPropagation() { stopped = true; } });
  assert.ok(stopped, "it does not select her");
  assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: { kuro: { play: true } } });
  assert.equal(pointerButton(view, "Kuro").props["aria-pressed"], true);
  pointerButton(view, "Lizzy").props.onClick({ stopPropagation() {} });
  assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: { kuro: { play: true }, cutegirl: { play: false } } });
  assert.equal(pointerButton(view, "Lizzy").props["aria-pressed"], false);
  // The same setting as Play with the pointer below, for whoever is selected.
  selectCompanion(view, "cutegirl");
  assert.equal(panelControl(view, en.companionsPlay, "checked").props.checked, false);
  view.change(en.companionsPlay, true);
  assert.equal(pointerButton(view, "Lizzy").props["aria-pressed"], true);
  assert.equal(view.calls.length, 3, "one save per click");
  assert.ok(renderToStaticMarkup(pointerButton(view, "Kuro")).includes('aria-pressed="true"'));
});

test("Settings reads the config again when focused or shown, so a companion's menu choice is kept", async () => {
  const view = fixture("companions", { companions: true, companionCharacters: ["cutegirl", "kuro"] });
  const unmount = await view.mount();
  const section = () => [...elements(view.body())].find((node) => node.type?.name === "CompanionsSection");
  const kuroPointer = () => renderToStaticMarkup(view.body()).match(/aria-pressed="(\w+)" aria-label="Kuro plays with the pointer"/)?.[1];
  try {
    assert.equal(kuroPointer(), "true");
    // Kuro's menu turns her pointer play off while Settings is open.
    view.external({ companionCharacterSettings: { kuro: { play: false } } });
    await view.focus();
    assert.deepEqual(section().props.config.companionCharacterSettings, { kuro: { play: false } });
    assert.equal(kuroPointer(), "false");
    // A change made now starts from the copy just read.
    section().props.onChange({ companionCharacterSettings: { ...section().props.config.companionCharacterSettings, cutegirl: { size: 50 } } });
    view.fire(32); await settle();
    assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: { kuro: { play: false }, cutegirl: { size: 50 } } });
    // Opened again from a companion's menu: read again too.
    view.external({ companionCharacterSettings: { kuro: { play: true }, cutegirl: { size: 50 } }, companionSize: 40 });
    await view.showSection("companions");
    assert.deepEqual(section().props.config.companionCharacterSettings, { kuro: { play: true }, cutegirl: { size: 50 } });
    assert.equal(section().props.config.companionSize, 40);
    assert.equal(kuroPointer(), "true");
  } finally { unmount(); }
});

test("a character change made while Settings reads the config is redone on what it read", async () => {
  let gate = null;
  const view = fixture("companions", { companions: true, companionCharacterSettings: { plu: { hop: false } } }, undefined, {
    getConfig: (snapshot) => (gate ? gate.then(snapshot) : snapshot()),
  });
  const unmount = await view.mount();
  const section = () => [...elements(view.body())].find((node) => node.type?.name === "CompanionsSection");
  const { setCharacterSetting } = view.module("config.ts");
  try {
    let release;
    gate = new Promise((resolve) => { release = resolve; });
    await view.focus(); // The read is under way.
    // Meanwhile Kuro's menu turns her pointer play off, and Lizzy's size changes here.
    view.external({ companionCharacterSettings: { plu: { hop: false }, kuro: { play: false } } });
    const shown = section().props.config.companionCharacterSettings;
    section().props.onChange({ companionCharacterSettings: setCharacterSetting(shown, "cutegirl", "size", 50) });
    // Saved before the read comes back: what Settings had, for now.
    view.fire(32); await settle();
    assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: { plu: { hop: false }, cutegirl: { size: 50 } } });
    gate = null;
    release();
    await settle();
    const both = { plu: { hop: false }, kuro: { play: false }, cutegirl: { size: 50 } };
    assert.deepEqual(section().props.config.companionCharacterSettings, both);
    view.fire(32); await settle();
    assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: both }, "saved again with Kuro's choice");
    assert.equal(view.calls.length, 2);
  } finally { unmount(); }
});

test("a character's own settings are read, set, reset, shared and merged as muelle_config keeps them", () => {
  const view = fixture("companionCards");
  const { CHARACTER_GLOBALS, CHARACTER_SETTINGS, ownCharacterSettings, characterSettings, globalCharacterSettings,
    setCharacterSetting, resetCharacterSettings, settingsForEveryone, rebaseCharacterSettings, COMPANIONS } = view.module("config.ts");
  // The fields and the globals they override, as the Rust side names them.
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const rust = readFileSync(`${root}crates/muelle-config/src/companions.rs`, "utf8");
  const struct = rust.match(/pub struct CompanionCharacterSettings \{([\s\S]*?)\n\}/)?.[1] ?? "";
  const camel = (name) => name.replace(/_(\w)/g, (_, letter) => letter.toUpperCase());
  assert.deepEqual([...struct.matchAll(/pub (\w+): Option</g)].map(([, name]) => camel(name)), CHARACTER_SETTINGS);
  const lib = readFileSync(`${root}crates/muelle-config/src/lib.rs`, "utf8");
  for (const [key, global] of Object.entries(CHARACTER_GLOBALS)) {
    const field = global.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    assert.match(lib, new RegExp(String.raw`pub ${field}: `), `${key} → ${global}`);
  }
  assert.match(lib, /pub companion_character_settings: BTreeMap<String, CompanionCharacterSettings>/);
  // Read leniently: wrong types dropped, numbers rounded into range, other maps and ids ignored.
  assert.deepEqual(ownCharacterSettings({ companionCharacterSettings: { a: { size: 99.6, opacity: -5, napMinutes: 7.4, play: "no", talk: false, extra: 1 } } }, "a"),
    { size: COMPANIONS.size.max, opacity: COMPANIONS.opacity.min, napMinutes: 7, talk: false });
  for (const saved of [undefined, null, "x", [], { a: null }, { a: [1] }, { a: "x" }]) {
    assert.deepEqual(ownCharacterSettings({ companionCharacterSettings: saved }, "a"), {}, JSON.stringify(saved));
  }
  assert.deepEqual(ownCharacterSettings({ companionCharacterSettings: {} }, "constructor"), {});
  assert.deepEqual(globalCharacterSettings({}), {
    size: 36, seeThrough: false, opacity: 60, activity: 50, travel: 30, hop: true, play: true, napMinutes: 5,
    talk: true, chattiness: 35, social: true, playAmount: 50,
  });
  assert.equal(characterSettings({ companionPlay: false, companionCharacterSettings: { a: { play: true } } }, "a").play, true);
  assert.equal(characterSettings({ companionPlay: false, companionCharacterSettings: { a: { play: true } } }, "b").play, false);
  assert.deepEqual(setCharacterSetting(undefined, "a", "hop", false), { a: { hop: false } });
  assert.deepEqual(setCharacterSetting({ a: "bad", b: { size: 20 } }, "a", "size", 40), { a: { size: 40 }, b: { size: 20 } });
  assert.deepEqual(resetCharacterSettings({ a: { size: 40 }, b: { size: 20 } }, "a"), { b: { size: 20 } });
  assert.deepEqual(resetCharacterSettings(undefined, "a"), {});
  assert.deepEqual(settingsForEveryone({ companionCharacterSettings: { a: { talk: false }, b: { size: 20 } } }, "a").companionTalk, false);
  // Merged field by field: changes made here win, the rest of what was read stays.
  assert.deepEqual(rebaseCharacterSettings({ a: { size: 30 } }, { a: { size: 40 } }, { a: { size: 30, play: false }, b: { hop: false } }),
    { a: { size: 40, play: false }, b: { hop: false } });
  assert.deepEqual(rebaseCharacterSettings({ a: { size: 30, play: true } }, {}, { a: { size: 30, play: false }, b: { hop: false } }),
    { b: { hop: false } }, "a reset or Use for everyone clears what Settings saw");
  assert.deepEqual(rebaseCharacterSettings({ a: { size: 30 } }, {}, { a: { size: 30, play: false } }), { a: { play: false } },
    "but not what someone else set meanwhile");
  assert.deepEqual(rebaseCharacterSettings(undefined, { a: { size: 40 } }, undefined), { a: { size: 40 } });
});

test("removing a character deletes only that user model, with her own settings, and nobody comes out in her place", async () => {
  const view = fixture("companionCards", { companionCharacters: ["user-mika"], companionCharacterSettings: { "user-mika": { size: 40 }, kuro: { play: false } } },
    undefined, { companions: companionList });
  await view.mount();
  const removeButton = () => [...elements(view.body())].find((node) => node.type === "button" && node.props.children === texts.en.companionsRemove);
  // Selected first (the one out): her details and her Remove button show.
  assert.equal(companionPanel(view).props["aria-labelledby"], "companion-tab-user-mika");
  const html = renderToStaticMarkup(companionPanel(view));
  for (const text of [texts.en.companionsBy.replace("{author}", "Ana"), "CC BY", texts.en.companionsNoSharing]) assert.ok(html.includes(text), text);
  assert.equal(removeButton().props["aria-label"], `${texts.en.companionsRemove}: Mika`);
  selectCompanion(view, "cutegirl");
  assert.equal(removeButton(), undefined, "built-in characters can't be removed");
  assert.ok(!renderToStaticMarkup(companionPanel(view)).includes(texts.en.companionsBy.replace("{author}", "Mijuuri")));
  selectCompanion(view, "user-mika");
  removeButton().props.onClick();
  await settle();
  assert.deepEqual(view.companionCalls.at(-1), { remove: "user-mika" });
  assert.deepEqual(view.calls.at(-1), { companionCharacters: [], companionCharacterSettings: { kuro: { play: false } } });
  assert.ok(!renderToStaticMarkup(view.body()).includes("Mika"));
  assert.equal(companionPanel(view).props["aria-labelledby"], "companion-tab-cutegirl", "the first one shows in her place");
});

test("with Desktop companions on and nobody checked, the Characters card says how to put someone out", async () => {
  const hint = (view) => [...elements(view.body())].find((node) => node.props.className?.includes("companion-none"));
  const view = fixture("companionCards", { companions: true, companionCharacters: ["kuro"] }, undefined, { companions: companionList });
  await view.mount();
  assert.equal(hint(view), undefined, "someone is out");
  companionCheck(view, "Kuro").props.onChange({ target: { checked: false } });
  assert.deepEqual(view.calls.at(-1), { companionCharacters: [] });
  const shown = hint(view);
  assert.equal(shown.props.role, "status");
  assert.equal(shown.props.children, texts.en.companionsNoneOut);
  const html = renderToStaticMarkup(view.body());
  assert.ok(html.indexOf(texts.en.companionsCharactersHint) < html.indexOf(texts.en.companionsNoneOut), "under the card's own hint");
  assert.ok(html.indexOf(texts.en.companionsNoneOut) < html.indexOf("companion-roster"), "above the characters");
  for (const name of ["Lizzy", "Ashley", "Kuro", "Mika", "Robo"]) assert.equal(companionCheck(view, name).props.disabled, false, name);
  companionCheck(view, "Ashley").props.onChange({ target: { checked: true } });
  assert.equal(hint(view), undefined, "gone once someone is out");
  // Not while companions are off, and not without the companion program (nothing can be checked then).
  for (const [config, native] of [
    [{ companions: false, companionCharacters: [] }, {}],
    [{ companions: true, companionCharacters: [] }, { companionsInstalled: false }],
    // A saved character whose file is gone does not count.
    [{ companions: true, companionCharacters: ["user-gone"] }, {}],
  ]) {
    const other = fixture("companionCards", config, undefined, { companions: companionList, ...native });
    await other.mount();
    assert.equal(Boolean(hint(other)), config.companions && native.companionsInstalled !== false, JSON.stringify(config));
  }
});

test("adding a character asks Windows for a .vrm and explains a refusal", async () => {
  const added = { ...companionList[5], id: "user-new", name: "Newcomer" };
  const view = fixture("companionCards", {}, undefined, { companions: companionList, added });
  await view.mount();
  view.button(texts.en.companionsAdd);
  await settle();
  assert.deepEqual(view.companionCalls.at(-1), { add: texts.en.companionsModels });
  assert.ok(renderToStaticMarkup(view.body()).includes("Newcomer"));
  assert.ok(companionTab(view, "user-new"));
  assert.deepEqual(view.calls, [], "adding does not put a character out by itself");
  const refused = fixture("companionCards", {}, undefined, { companions: companionList, addProblem: "format" });
  await refused.mount();
  refused.button(texts.en.companionsAdd);
  await settle();
  assert.ok(renderToStaticMarkup(refused.body()).includes(texts.en.companionsAddFormat));
});

const PERSONALITY_NAMES = ["Sweet", "Spunky", "Flirty", "Tough", "Tsundere", "Yandere", "Shy", "Annoying"];
const personalityPicker = (view, name) => [...elements(view.body())].find((node) =>
  node.props.label === texts.en.companionsPersonalityFor.replace("{name}", name) && typeof node.props.onChange === "function");
const personalityHint = (view, id) => {
  selectCompanion(view, id);
  return [...elements(companionPanel(view).props.children)].find((node) => node.props.label === texts.en.companionsPersonality).props.hint;
};
const personalityChip = (view, id) => [...elements(companionTab(view, id).props.children)].find((node) => node.props.className === "companion-chip")?.props.children;

test("each woman has a personality picker that shows her default, and Kuro is just a cat (0.1.62)", async () => {
  const en = texts.en;
  const view = fixture("companionCards", {}, undefined, { companions: companionList });
  // The built-in women have theirs before the list arrives, on their chips too.
  assert.deepEqual(["cutegirl", "chloe", "plu"].map((id) => personalityChip(view, id)),
    [en.companionsPersonalitySpunky, en.companionsPersonalityTsundere, en.companionsPersonalitySweet]);
  assert.equal(personalityPicker(view, "Lizzy").props.value, "spunky");
  await view.mount();
  for (const [id, name, personality] of [["cutegirl", "Lizzy", "spunky"], ["chloe", "Chloe", "tsundere"], ["plu", "Ashley", "sweet"],
    ["user-mika", "Mika", "sweet"], ["user-robo", "Robo", "sweet"]]) {
    selectCompanion(view, id);
    const picker = personalityPicker(view, name);
    assert.equal(picker.props.value, personality, name);
    assert.equal(picker.props.disabled, false, `${name}: a missing model can still be given one`);
    assert.deepEqual(picker.props.options.map((option) => option.value),
      ["sweet", "spunky", "flirty", "tough", "tsundere", "yandere", "shy", "annoying"], name);
    assert.deepEqual(picker.props.options.map((option) => option.label), PERSONALITY_NAMES.map((key) => en[`companionsPersonality${key}`]), name);
    const key = PERSONALITY_NAMES.find((other) => other.toLowerCase() === personality);
    assert.equal(personalityHint(view, id), en[`companionsPersonality${key}Hint`], name);
    assert.equal(personalityChip(view, id), en[`companionsPersonality${key}`], name);
  }
  selectCompanion(view, "kuro");
  assert.equal(personalityPicker(view, "Kuro"), undefined, "Kuro has no personality to pick");
  assert.equal(personalityHint(view, "kuro"), en.companionsPersonalityCat);
  assert.equal(personalityChip(view, "kuro"), undefined, "and no chip");
  // Each built-in character says who she is; the user's own don't.
  for (const [id, key] of [["cutegirl", "companionsAboutLizzy"], ["chloe", "companionsAboutChloe"], ["plu", "companionsAboutAshley"], ["kuro", "companionsAboutKuro"]]) {
    selectCompanion(view, id);
    assert.ok(renderToStaticMarkup(companionPanel(view)).includes(renderToStaticMarkup(React.createElement("i", null, en[key])).slice(3, -4)), id);
  }
  selectCompanion(view, "user-robo");
  const robo = renderToStaticMarkup(companionPanel(view));
  assert.ok(["companionsAboutLizzy", "companionsAboutChloe", "companionsAboutAshley", "companionsAboutKuro"].every((key) => !robo.includes(en[key].slice(0, 20))));
  // The picker itself shows the default as chosen.
  selectCompanion(view, "cutegirl");
  const lizzy = renderToStaticMarkup(personalityPicker(view, "Lizzy"));
  assert.deepEqual([...lizzy.matchAll(/<option value="(\w+)"[^>]* selected=""/g)].map(([, value]) => value), ["spunky"]);
  assert.equal((lizzy.match(/<option /g) ?? []).length, 8);
  assert.deepEqual(view.calls, [], "showing the defaults saves nothing");
});

test("choosing a personality saves the whole map and describes the new choice", async () => {
  const view = fixture("companionCards", {}, undefined, { companions: companionList });
  await view.mount();
  selectCompanion(view, "cutegirl");
  personalityPicker(view, "Lizzy").props.onChange("yandere");
  assert.deepEqual(view.calls.at(-1), { companionPersonalities: { cutegirl: "yandere" } });
  assert.equal(personalityPicker(view, "Lizzy").props.value, "yandere");
  assert.equal(personalityHint(view, "cutegirl"), texts.en.companionsPersonalityYandereHint);
  assert.equal(personalityChip(view, "cutegirl"), texts.en.companionsPersonalityYandere);
  selectCompanion(view, "user-mika");
  personalityPicker(view, "Mika").props.onChange("shy");
  assert.deepEqual(view.calls.at(-1), { companionPersonalities: { cutegirl: "yandere", "user-mika": "shy" } });
  // Back to her default is a choice too, and stays saved.
  selectCompanion(view, "cutegirl");
  personalityPicker(view, "Lizzy").props.onChange("spunky");
  assert.deepEqual(view.calls.at(-1), { companionPersonalities: { cutegirl: "spunky", "user-mika": "shy" } });
  assert.equal(personalityHint(view, "user-mika"), texts.en.companionsPersonalityShyHint);
  assert.equal(personalityHint(view, "chloe"), texts.en.companionsPersonalityTsundereHint, "the others keep theirs");
  assert.equal(view.calls.length, 3, "one save per change, nothing else");
});

test("a personality this version doesn't know shows her default, and is dropped with any cat's on the next save", async () => {
  const saved = { cutegirl: "grumpy", chloe: "shy", kuro: "flirty", "user-mika": 7, plu: null };
  const view = fixture("companionCards", { companionPersonalities: saved }, undefined, { companions: companionList });
  assert.doesNotThrow(() => renderToStaticMarkup(view.body()));
  await view.mount();
  assert.deepEqual([["cutegirl", "Lizzy"], ["chloe", "Chloe"], ["plu", "Ashley"], ["user-mika", "Mika"]].map(([id, name]) => {
    selectCompanion(view, id);
    return personalityPicker(view, name).props.value;
  }), ["spunky", "shy", "sweet", "sweet"]);
  assert.equal(personalityHint(view, "cutegirl"), texts.en.companionsPersonalitySpunkyHint);
  assert.equal(personalityHint(view, "kuro"), texts.en.companionsPersonalityCat);
  assert.deepEqual(view.calls, [], "nothing is rewritten until the user picks");
  selectCompanion(view, "plu");
  personalityPicker(view, "Ashley").props.onChange("tough");
  assert.deepEqual(view.calls.at(-1), { companionPersonalities: { chloe: "shy", plu: "tough" } });

  const { choosePersonality } = view.module("CompanionsSection.tsx");
  const { personalityOf } = view.module("config.ts");
  assert.deepEqual(choosePersonality(undefined, "user-a", "annoying"), { "user-a": "annoying" });
  assert.deepEqual(choosePersonality({ a: "bogus", kuro: "shy", b: "tough" }, "c", "flirty", ["kuro"]), { b: "tough", c: "flirty" });
  assert.equal(personalityOf(undefined, "chloe"), "tsundere");
  assert.equal(personalityOf({ cutegirl: "grumpy" }, "cutegirl"), "spunky");
  assert.equal(personalityOf({}, "user-new"), "sweet");
  assert.equal(personalityOf({}, "constructor"), "sweet", "only the table's own entries count");
  assert.equal(personalityOf({ chloe: "toString" }, "chloe"), "tsundere");
  // Read as muelle_config reads it: any case, spaces around.
  assert.equal(personalityOf({ plu: " Yandere " }, "plu"), "yandere");
  assert.deepEqual(choosePersonality({ chloe: "SHY" }, "plu", "sweet"), { chloe: "shy", plu: "sweet" });
});

test("a character the user adds gets a picker, and her personality goes when she is removed", async () => {
  const added = { ...companionList[5], id: "user-new", name: "Newcomer" };
  const view = fixture("companionCards", { companionCharacters: [], companionPersonalities: { "user-mika": "annoying", chloe: "flirty" } },
    undefined, { companions: companionList, added });
  await view.mount();
  assert.equal(companionTab(view, "user-new"), undefined);
  view.button(texts.en.companionsAdd);
  await settle();
  selectCompanion(view, "user-new");
  assert.equal(personalityPicker(view, "Newcomer").props.value, "sweet");
  assert.equal(personalityHint(view, "user-new"), texts.en.companionsPersonalitySweetHint);
  selectCompanion(view, "user-mika");
  assert.equal(personalityPicker(view, "Mika").props.value, "annoying");
  assert.deepEqual(view.calls, []);
  selectCompanion(view, "user-new");
  personalityPicker(view, "Newcomer").props.onChange("tough");
  assert.deepEqual(view.calls.at(-1), { companionPersonalities: { "user-mika": "annoying", chloe: "flirty", "user-new": "tough" } });
  selectCompanion(view, "user-mika");
  [...elements(view.body())].find((node) => node.type === "button" && node.props["aria-label"] === `${texts.en.companionsRemove}: Mika`).props.onClick();
  await settle();
  assert.deepEqual(view.companionCalls.at(-1), { remove: "user-mika" });
  assert.deepEqual(view.calls.at(-1), { companionPersonalities: { chloe: "flirty", "user-new": "tough" } });
  assert.equal(companionTab(view, "user-mika"), undefined);

  // Out on the desktop too: both go in one save.
  const out = fixture("companionCards", { companionCharacters: ["user-mika", "kuro"], companionPersonalities: { "user-mika": "shy" } },
    undefined, { companions: companionList });
  await out.mount();
  [...elements(out.body())].find((node) => node.type === "button" && node.props["aria-label"] === `${texts.en.companionsRemove}: Mika`).props.onClick();
  await settle();
  assert.deepEqual(out.calls, [{ companionCharacters: ["kuro"], companionPersonalities: {} }]);
});

test("every language names and describes each personality, each its own, and Kuro's note", () => {
  for (const [language, t] of Object.entries(texts)) {
    const names = PERSONALITY_NAMES.map((name) => t[`companionsPersonality${name}`]);
    const hints = PERSONALITY_NAMES.map((name) => t[`companionsPersonality${name}Hint`]);
    for (const text of [...names, ...hints, t.companionsPersonality, t.companionsPersonalityCat]) {
      assert.ok(typeof text === "string" && text.trim(), language);
    }
    assert.equal(new Set(names).size, PERSONALITY_NAMES.length, `${language}: one name per personality`);
    assert.equal(new Set(hints).size, PERSONALITY_NAMES.length, `${language}: one description per personality`);
    assert.ok(t.companionsPersonalityFor.includes("{name}"), language);
    assert.ok(t.companionsPersonalityCat.includes("Kuro"), language);
    if (language === "en") continue;
    for (const key of ["companionsPersonality", "companionsPersonalityCat", ...PERSONALITY_NAMES.map((name) => `companionsPersonality${name}Hint`)]) {
      assert.notEqual(t[key], texts.en[key], `${language}.${key} is translated`);
    }
  }
});

test("every language has the 0.1.63 companion texts, each translated, with the names they need", () => {
  const keys = ["companionsForEveryone", "companionsCharactersHint", "companionsOut", "companionsPointerFor",
    "companionsAboutLizzy", "companionsAboutChloe", "companionsAboutAshley", "companionsAboutKuro",
    "companionsReset", "companionsResetHint", "companionsUseForEveryone", "companionsUseForEveryoneHint", "companionsOwnSetting",
    "companionsLook", "companionsMoves", "companionsTravel", "companionsHop", "companionsNap", "companionsTuck",
    "companionsAvoidTyping", "companionsAppAware", "companionsAppAwareHint"];
  for (const [language, t] of Object.entries(texts)) {
    assert.deepEqual(Object.keys(t).sort(), Object.keys(texts.en).sort(), `${language}: the same keys as English`);
    for (const key of keys) {
      assert.ok(typeof t[key] === "string" && t[key].trim(), `${language}.${key}`);
      if (language !== "en") assert.notEqual(t[key], texts.en[key], `${language}.${key} is translated`);
    }
    for (const key of ["companionsPointerFor", "companionsResetHint", "companionsUseForEveryoneHint", "companionsOwnSetting"]) {
      assert.ok(t[key].includes("{name}"), `${language}.${key}`);
    }
    assert.ok(t.companionsAboutChloe.includes("Grumble"), language);
    assert.notEqual(t.companionsReset, t.companionsUseForEveryone, language);
    assert.equal(new Set([t.companionsLook, t.companionsMoves, t.companionsTalkPlay, t.companionsForEveryone]).size, 4, language);
  }
});

test("companion alarms are added, edited and removed within the shared limits", async () => {
  const view = fixture("companionCards", { companionAlarms: [] }, undefined, { companions: companionList });
  await view.mount();
  view.button(texts.en.companionsAlarmAdd);
  assert.deepEqual(view.calls.at(-1), { companionAlarms: [{ time: "09:00", label: "", days: 127, enabled: true }] });
  view.input(texts.en.companionsAlarmTime, "07:45");
  view.input(texts.en.companionsAlarmTime, "");
  view.input(texts.en.companionsAlarmLabel, "x".repeat(60));
  const days = [...elements(view.body())].filter((node) => node.type === "button" && node.props.className === "day-chip");
  assert.deepEqual(days.map((node) => node.props.children), texts.en.companionsWeekdays);
  days[5].props.onClick();
  assert.deepEqual(view.calls.at(-1).companionAlarms, [{ time: "07:45", label: "x".repeat(40), days: 0b101_1111, enabled: true }]);
  view.change(texts.en.companionsAlarmOn, false);
  assert.equal(view.calls.at(-1).companionAlarms[0].enabled, false);
  view.button(texts.en.companionsAlarmDelete);
  assert.deepEqual(view.calls.at(-1), { companionAlarms: [] });
  const full = fixture("companionCards", { companionAlarms: Array.from({ length: 20 }, () => ({ time: "08:00", label: "", days: 1, enabled: true })) });
  const add = [...elements(full.body())].find((node) => node.type === "button" && node.props.children === texts.en.companionsAlarmAdd);
  assert.equal(add.props.disabled, true);
});

test("see-through starts off and unfolds its opacity slider; activity, travel and tucking start as the companions do", async () => {
  const view = fixture("companionCards", {}, undefined, { companions: companionList });
  await view.mount();
  const en = texts.en;
  const control = (label, prop) => panelControl(view, label, prop);
  assert.equal(control(en.companionsSeeThrough, "checked").props.checked, false);
  assert.equal(control(en.companionsOpacity, "open").props.open, false, "the slider folds away while see-through is off");
  assert.equal([...elements(view.body())].find((node) => node.props.label === en.companionsTuck && "checked" in node.props).props.checked,
    false, "they stay out over maximized windows");
  const activity = control(en.companionsActivity, "min");
  assert.deepEqual([activity.props.value, activity.props.min, activity.props.max, activity.props.unit], [50, 0, 100, "%"]);
  assert.deepEqual(activity.props.ends, [en.companionsLazy, en.companionsWild]);
  const travel = control(en.companionsTravel, "min");
  assert.deepEqual([travel.props.value, travel.props.min, travel.props.max, travel.props.unit], [30, 0, 100, "%"]);
  assert.deepEqual(travel.props.ends, [en.companionsStaysPut, en.companionsRoams]);
  const html = renderToStaticMarkup(view.body());
  for (const word of [en.companionsLazy, en.companionsWild, en.companionsStaysPut, en.companionsRoams]) {
    assert.ok(html.includes(`<span>${word}</span>`), word);
  }
  view.change(en.companionsSeeThrough, true);
  assert.deepEqual(view.calls.at(-1), { companionCharacterSettings: { cutegirl: { seeThrough: true } } });
  assert.equal(control(en.companionsOpacity, "open").props.open, true);
  const opacity = control(en.companionsOpacity, "min");
  assert.deepEqual([opacity.props.value, opacity.props.min, opacity.props.max, opacity.props.unit], [60, 20, 90, "%"]);
  const nap = control(en.companionsNap, "options");
  assert.deepEqual(nap.props.options.map((option) => option.label),
    [en.companionsNapNever, ...[1, 2, 5, 10, 15, 30, 60].map((minutes) => en.companionsNapMinutes.replace("{minutes}", String(minutes)))]);
  assert.equal(nap.props.value, "5");
  view.change(en.companionsSeeThrough, false);
  assert.equal(control(en.companionsOpacity, "open").props.open, false);
});

test("saved companion choices show as everyone's, and the old tuck switch no longer counts", async () => {
  const view = fixture("companionCards", {
    companionSeeThrough: true, companionOpacity: 25, companionActivity: 10, companionTravel: 80, companionTuckWhenMaximized: true,
    companionNapMinutes: 7,
  }, undefined, { companions: companionList });
  await view.mount();
  const en = texts.en;
  for (const id of ["cutegirl", "kuro", "user-robo"]) {
    selectCompanion(view, id);
    assert.equal(panelControl(view, en.companionsSeeThrough, "checked").props.checked, true, id);
    assert.equal(panelControl(view, en.companionsOpacity, "open").props.open, true, id);
    assert.equal(panelControl(view, en.companionsOpacity, "min").props.value, 25, id);
    assert.equal(panelControl(view, en.companionsActivity, "min").props.value, 10, id);
    assert.equal(panelControl(view, en.companionsTravel, "min").props.value, 80, id);
    assert.equal(panelControl(view, en.companionsNap, "options").props.value, "7", "a saved nap time outside the choices is offered too");
  }
  assert.equal([...elements(view.body())].find((node) => node.props.label === en.companionsTuck && "checked" in node.props).props.checked, false);
  const chosen = fixture("companionCards", { companionTuckForMaximized: true }, undefined, { companions: companionList });
  await chosen.mount();
  assert.equal([...elements(chosen.body())].find((node) =>
    node.props.label === texts.en.companionsTuck && "checked" in node.props).props.checked, true);
  assert.deepEqual(view.calls, []);
});

test("every language names the see-through, activity and travel controls", () => {
  const keys = ["companionsSeeThrough", "companionsSeeThroughHint", "companionsOpacity", "companionsActivity",
    "companionsLazy", "companionsWild", "companionsTravel", "companionsStaysPut", "companionsRoams"];
  for (const [language, t] of Object.entries(texts)) {
    for (const key of keys) assert.ok(typeof t[key] === "string" && t[key].trim(), `${language}.${key}`);
    assert.notEqual(t.companionsLazy, t.companionsWild, language);
    assert.notEqual(t.companionsStaysPut, t.companionsRoams, language);
    if (language !== "en") assert.notEqual(t.companionsSeeThroughHint, texts.en.companionsSeeThroughHint, language);
  }
});

test("talk & play follows Moves, starts all on, and folds each slider away with its switch", async () => {
  const view = fixture("companionCards", {}, undefined, { companions: companionList });
  await view.mount();
  const en = texts.en;
  const control = (label, prop) => panelControl(view, label, prop);
  const panel = renderToStaticMarkup(companionPanel(view));
  for (const hint of [en.companionsTalkHint, en.companionsSocialHint]) {
    assert.ok(panel.includes(renderToStaticMarkup(React.createElement("span", null, hint)).slice(6, -7)), hint);
  }
  for (const word of [en.companionsNowAndThen, en.companionsChatty, en.companionsOnceInAWhile, en.companionsAllTheTime]) {
    assert.ok(panel.includes(`<span>${word}</span>`), word);
  }
  // As muelle_config starts them: everything on, chattiness 35%.
  for (const label of [en.companionsTalk, en.companionsSocial]) {
    assert.equal(control(label, "checked").props.checked, true, label);
    assert.equal(control(label, "checked").props.disabled, false, label);
  }
  const chattiness = control(en.companionsChattiness, "min");
  assert.deepEqual([chattiness.props.value, chattiness.props.min, chattiness.props.max, chattiness.props.unit, chattiness.props.disabled],
    [35, 0, 100, "%", false]);
  assert.deepEqual(chattiness.props.ends, [en.companionsNowAndThen, en.companionsChatty]);
  const playAmount = control(en.companionsPlayAmount, "min");
  assert.deepEqual([playAmount.props.value, playAmount.props.min, playAmount.props.max, playAmount.props.unit, playAmount.props.disabled],
    [50, 0, 100, "%", false]);
  assert.deepEqual(playAmount.props.ends, [en.companionsOnceInAWhile, en.companionsAllTheTime]);
  for (const [label, value, key] of [
    [en.companionsChattiness, 80, "chattiness"], [en.companionsChattiness, 0, "chattiness"], [en.companionsPlayAmount, 15, "playAmount"],
    [en.companionsSocial, false, "social"], [en.companionsTalk, false, "talk"],
  ]) {
    view.change(label, value);
    assert.equal(view.calls.at(-1).companionCharacterSettings.cutegirl[key], value, label);
  }
  // Off: their sliders fold away, keeping their values, out of reach of the keyboard.
  for (const label of [en.companionsChattiness, en.companionsPlayAmount]) {
    assert.equal(control(label, "open").props.open, false, label);
    assert.match(renderToStaticMarkup(control(label, "open")), /^<div class="row-sub" data-open="false" inert="">/, label);
  }
  assert.deepEqual([control(en.companionsChattiness, "min").props.value, control(en.companionsPlayAmount, "min").props.value], [0, 15]);
  assert.equal(control(en.companionsPlayAmount, "min").props.disabled, true);
  view.change(en.companionsTalk, true);
  view.change(en.companionsSocial, true);
  assert.deepEqual([control(en.companionsChattiness, "open").props.open, control(en.companionsPlayAmount, "open").props.open], [true, true]);
  assert.equal(view.calls.length, 7, "one save per change, nothing else");
});

test("Settings starts the companions' limits and switches where muelle_config does", () => {
  const { COMPANIONS } = fixture("companionCards").module("config.ts");
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const companions = readFileSync(`${root}crates/muelle-config/src/companions.rs`, "utf8");
  const config = readFileSync(`${root}crates/muelle-config/src/lib.rs`, "utf8");
  const constant = (name) => companions.match(new RegExp(String.raw`pub const COMPANION_${name}: [^=]+= ([^;]+);`))?.[1];
  for (const name of ["size", "opacity", "activity", "travel", "chattiness", "playAmount"]) {
    const NAME = name.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
    assert.equal(constant(`${NAME}_RANGE`), `(${COMPANIONS[name].min}, ${COMPANIONS[name].max})`, name);
    assert.equal(constant(`${NAME}_DEFAULT`), String(COMPANIONS[name].default), name);
  }
  assert.equal(constant("NAP_DEFAULT"), String(COMPANIONS.nap.default));
  assert.equal(constant("NAP_RANGE"), "(0, 60)");
  const defaults = config.match(/impl Default for Config \{([\s\S]*?)\n\}/)?.[1] ?? "";
  for (const [field, value] of [
    ["companion_talk", COMPANIONS.talk], ["companion_app_aware", COMPANIONS.appAware],
    ["companion_social", COMPANIONS.social], ["companion_avoid_typing", COMPANIONS.avoidTyping],
  ]) assert.match(defaults, new RegExp(String.raw`^\s*${field}: ${value},$`, "m"), field);
  assert.match(defaults, /^\s*companion_chattiness: COMPANION_CHATTINESS_DEFAULT,$/m);
});

test("every language names the talk & play controls, each its own", () => {
  const labels = ["companionsTalk", "companionsChattiness", "companionsSocial", "companionsPlayAmount"];
  const shared = ["companionsSmooth", "companionsTuck", "companionsAvoidTyping", "companionsAppAware"];
  for (const [language, t] of Object.entries(texts)) {
    for (const key of ["companionsTalkPlay", ...labels, ...shared, "companionsTalkHint", "companionsAppAwareHint", "companionsSocialHint",
      "companionsAvoidTypingHint", "companionsNowAndThen", "companionsChatty", "companionsOnceInAWhile", "companionsAllTheTime", "companionsNoneOut"]) {
      assert.ok(typeof t[key] === "string" && t[key].trim(), `${language}.${key}`);
      if (language !== "en") assert.notEqual(t[key], texts.en[key], `${language}.${key} is translated`);
    }
    assert.equal(new Set(labels.map((key) => t[key])).size, labels.length, `${language}: one name per control`);
    assert.equal(new Set(shared.map((key) => t[key])).size, shared.length, `${language}: one name per shared check`);
    assert.notEqual(t.companionsNowAndThen, t.companionsChatty, language);
    assert.notEqual(t.companionsOnceInAWhile, t.companionsAllTheTime, language);
    assert.ok(t.companionsSocialHint.includes("Kuro"), `${language}: the hint names petting Kuro (0.1.61)`);
    assert.notEqual(t.companionsNoneOut, t.companionsCharactersHint, language);
    assert.ok(!labels.includes(t.companionsTalkPlay), language);
  }
});

// As Settings lists them without muelle-mate.exe: the installer left the
// built-in models out too, and no built-in character can come out.
const notInstalledList = companionList.map((entry) => entry.builtIn ? { ...entry, missing: true, thumbnail: null, license: "" }
  : entry.id === "user-robo" ? { ...entry, missing: true } : entry);

test("without the companion program the page says how to add it, and every saved choice shows but stays", async () => {
  const saved = {
    companions: true, companionCharacters: ["kuro", "user-mika"], companionSize: 44, companionSeeThrough: true, companionOpacity: 35,
    companionActivity: 80, companionTravel: 10, companionHop: false, companionPlay: true, companionTuckForMaximized: true,
    companionSmooth: true, companionNapMinutes: 15,
    companionTalk: true, companionChattiness: 70, companionAppAware: false, companionSocial: true, companionPlayAmount: 25, companionAvoidTyping: true,
    companionAlarms: [{ time: "07:30", label: "Stretch", days: 0b001_1111, enabled: true }],
    companionCharacterSettings: { "user-mika": { size: 20 } },
    companionPersonalities: { plu: "shy" },
  };
  const view = fixture("companionCards", structuredClone(saved), undefined, { companions: notInstalledList, companionsInstalled: false });
  const en = texts.en;
  assert.ok(!renderToStaticMarkup(view.body()).includes(en.companionsNotInstalled), "installed until Settings says otherwise");
  await view.mount();
  const body = [...elements(view.body())];
  const notice = body.find((node) => node.props.className === "companion-unavailable");
  assert.equal(notice.props.role, "status");
  assert.ok(renderToStaticMarkup(notice).includes(en.companionsNotInstalled));
  const html = renderToStaticMarkup(view.body());
  assert.ok(html.indexOf(en.companionsNotInstalled) < html.indexOf(en.companionsEnabledHint), "the notice comes first");

  const control = (label, prop) => body.find((node) => node.props.label === label && prop in node.props);
  const main = control(en.companionsEnabled, "checked");
  assert.equal(main.props.checked, true, "the saved choice still shows");
  assert.equal(main.props.disabled, true);
  const button = main.type(main.props);
  assert.equal(button.props.disabled, true);
  button.props.onClick();

  // Only choosing whose settings show, and adding and removing your own models, still work.
  const live = body.filter((node) => (typeof node.props.onChange === "function" || typeof node.props.onClick === "function")
    && !node.props.disabled && node.props.role !== "tab" && node.props.className !== "companion-member" && node.props.className !== "companion-out");
  assert.deepEqual(live.map((node) => node.props.children), [en.companionsAdd], "Kuro, out first, shows: she can't be removed");
  selectCompanion(view, "user-mika");
  const remove = [...elements(companionPanel(view).props.children)].find((node) => node.type === "button" && node.props.children === en.companionsRemove);
  assert.equal(remove.props.disabled, undefined, "the user's own can still be removed");
  selectCompanion(view, "kuro");

  const names = ["Lizzy", "Chloe", "Ashley", "Kuro", "Mika", "Robo"];
  assert.deepEqual(names.filter((name) => companionCheck(view, name).props.checked), ["Kuro", "Mika"]);
  for (const name of names) {
    assert.equal(companionCheck(view, name).props.disabled, true, name);
    assert.equal(pointerButton(view, name).props.disabled, true, name);
  }
  const flagged = body.filter((node) => node.props.className === "companion-member"
    && [...elements(node.props.children)].some((child) => child.props.children === en.companionsMissing)).map((node) => node.key);
  assert.deepEqual(flagged, ["user-robo"], "built-in models left out at install are not called damaged");

  for (const [label, prop, value] of [
    [en.companionsSize, "min", 44], [en.companionsOpacity, "min", 35], [en.companionsActivity, "min", 80], [en.companionsTravel, "min", 10],
    [en.companionsSeeThrough, "checked", true], [en.companionsHop, "checked", false], [en.companionsPlay, "checked", true],
    [en.companionsTuck, "checked", true], [en.companionsSmooth, "checked", true], [en.companionsNap, "options", "15"],
    [en.companionsTalk, "checked", true], [en.companionsChattiness, "min", 70], [en.companionsAppAware, "checked", false],
    [en.companionsSocial, "checked", true], [en.companionsPlayAmount, "min", 25], [en.companionsAvoidTyping, "checked", true],
    [en.companionsAlarmOn, "checked", true],
  ]) {
    const node = control(label, prop);
    assert.equal(node.props[prop === "min" || prop === "options" ? "value" : "checked"], value, label);
    assert.equal(node.props.disabled, true, label);
  }
  for (const text of [en.companionsReset, en.companionsUseForEveryone]) assert.equal(panelButton(view, text).props.disabled, true, text);
  assert.equal(control(en.companionsOpacity, "open").props.open, true);
  assert.equal(control(en.companionsChattiness, "open").props.open, true, "Talk stays on, so its slider shows, greyed");
  assert.equal(control(en.companionsPlayAmount, "open").props.open, true, "Play with each other stays on: its slider shows, greyed");
  selectCompanion(view, "user-mika");
  assert.deepEqual([panelControl(view, en.companionsSize, "min").props.value, panelControl(view, en.companionsSize, "min").props.disabled], [20, true],
    "her own size shows too");
  selectCompanion(view, "plu");
  assert.equal(personalityPicker(view, "Ashley").props.value, "shy");
  assert.equal(personalityPicker(view, "Ashley").props.disabled, true);
  const field = (label) => body.find((node) => node.type === "input" && node.props["aria-label"] === label);
  assert.deepEqual([field(en.companionsAlarmTime).props.value, field(en.companionsAlarmLabel).props.value], ["07:30", "Stretch"]);
  const chips = body.filter((node) => node.props.className === "day-chip");
  assert.deepEqual(chips.map((node) => node.props["aria-pressed"]), [true, true, true, true, true, false, false]);
  assert.ok(chips.every((node) => node.props.disabled));

  assert.deepEqual(view.calls, [], "nothing is saved or reset");
  view.button(en.companionsAdd);
  await settle();
  assert.deepEqual(view.companionCalls.at(-1), { add: en.companionsModels });
  assert.deepEqual(view.calls, []);
});

test("companions count as installed until Settings says they are not", async () => {
  for (const companionsInstalled of [undefined, true, () => { throw new Error("unknown command"); }]) {
    const view = fixture("companionCards", { companions: false }, undefined, { companions: companionList, companionsInstalled });
    await view.mount();
    assert.ok(!renderToStaticMarkup(view.body()).includes(texts.en.companionsNotInstalled));
    const main = [...elements(view.body())].find((node) => node.props.label === texts.en.companionsEnabled && "checked" in node.props);
    assert.equal(main.props.disabled, false);
    assert.equal(companionCheck(view, "Kuro").props.disabled, false);
    assert.equal(pointerButton(view, "Kuro").props.disabled, false);
    view.change(texts.en.companionsEnabled, true);
    assert.deepEqual(view.calls.at(-1), { companions: true });
  }
});

test("every language says the companions aren't installed, naming the option as Settings does", () => {
  for (const [language, t] of Object.entries(texts)) {
    assert.ok(t.companionsNotInstalled.includes("Muelle"), language);
    assert.ok(t.companionsNotInstalled.includes(t.companionsEnabled), language);
    if (language !== "en") assert.notEqual(t.companionsNotInstalled, texts.en.companionsNotInstalled, language);
  }
});

test("every language names the companions' weekdays and tips", () => {
  for (const [language, t] of Object.entries(texts)) {
    assert.equal(t.companionsWeekdays.length, 7, language);
    assert.equal(t.companionsTips.length, 5, language);
    assert.ok(t.companionsPutOut.includes("{name}") && t.companionsBy.includes("{author}"), language);
    assert.ok(t.companionsNapMinutes.includes("{minutes}"), language);
  }
});
