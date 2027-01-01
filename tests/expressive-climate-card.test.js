const { JSDOM } = require("jsdom");
const fs = require("fs");
const dom = new JSDOM(`<!doctype html><body></body>`, { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.eval(`customElements.define("ha-card", class extends HTMLElement {});
customElements.define("ha-icon", class extends HTMLElement { set icon(v){this._i=v} get icon(){return this._i} });`);
w.eval(fs.readFileSync(process.argv[2] ?? `${__dirname}/../expressive-climate-card.js`, "utf8"));

const ok = (c, m) => { if (!c) { console.log("FAIL", m); process.exitCode = 1; } else console.log("ok  ", m); };
const later = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const CL = "climate.thermostat", ROOM = "sensor.room", BOOST = "binary_sensor.boost", AWAY = "input_boolean.away", DOOR = "input_text.door";
const climate = (state, attrs = {}) => ({ state, last_changed: new Date().toISOString(), attributes: {
  hvac_modes: ["auto", "heat", "off"], preset_modes: ["boost", "none"], min_temp: 5, max_temp: 32, target_temp_step: 0.5,
  temperature: 18.5, current_temperature: 19.1, hvac_action: "idle", preset_mode: "none", friendly_name: "Thermostat", ...attrs } });
const base = () => ({
  [CL]: climate("auto"),
  [ROOM]: { state: "19.2", attributes: {} },
  [BOOST]: { state: "off", last_changed: new Date().toISOString(), attributes: {} },
  [AWAY]: { state: "off", attributes: {} },
  [DOOR]: { state: "", attributes: {} },
});
let states = base();
let calls = [];
let hive = true;
let ws = [];
const history = { [ROOM]: [{ s: "18.8" }, { s: "19.4" }, { s: "19.9" }, { s: "unavailable" }],
  [CL]: [{ s: "auto", a: { temperature: 19 } }, { s: "off", a: { temperature: 7 } }, { s: "auto", a: { temperature: 7 } }] };
const hass = () => ({
  states: { ...states },
  locale: { language: "en-GB", time_format: "24" },
  services: hive ? { hive: { boost_heating_on: {}, boost_heating_off: {} } } : {},
  callService: (d, s, data) => calls.push([d, s, data]),
  callWS: (msg) => { ws.push(msg); return Promise.resolve(history); },
});
const cfg = {
  entity: CL, temperature_entity: ROOM, min: 12, max: 25,
  boost: { entity: BOOST, minutes: 60, temperature: 21 },
  off_reasons: [
    { entity: AWAY, state: "on", status: "Away", label: "Heating suspended", icon: "mdi:home-export-outline" },
    { entity: DOOR, not_state: "", status: "Paused", label: "Door open", icon: "mdi:door-open" },
  ],
};
const mk = (c = cfg) => {
  const el = w.document.createElement("expressive-climate-card");
  el.setConfig(c);
  el.hass = hass();
  w.document.body.append(el);
  el.shadowRoot.querySelector(".track").getBoundingClientRect = () => ({ left: 0, width: 130, top: 0, height: 56 });
  return el;
};
const $ = (el, s) => el.shadowRoot.querySelector(s);
const text = (el, s) => $(el, s).textContent.replace(/\s+/g, " ").trim();
const update = (el) => { el.hass = hass(); };
const ptr = (el, type, x) => $(el, ".track").dispatchEvent(new w.MouseEvent(type, { clientX: x, bubbles: true, button: 0 }));
const last = () => JSON.stringify(calls.at(-1));
const menuItems = (el) => [...el.shadowRoot.querySelectorAll(".menu [role^=menuitem]")];
const openMenu = (el) => $(el, ".val").dispatchEvent(new w.Event("click", { bubbles: true }));
const pick = (el, label) => menuItems(el).find((b) => b.firstChild.textContent === label).dispatchEvent(new w.Event("click", { bubbles: true }));

(async () => {
  try { w.document.createElement("expressive-climate-card").setConfig({ entity: "light.x" }); ok(false, "should throw"); }
  catch (e) { ok(/climate/.test(e.message), "rejects a non-climate entity"); }

  // Idle in auto
  let c = mk();
  ok(text(c, ".name") === "Thermostat", "name from the entity");
  ok(text(c, ".val") === "18.5°·Auto", "value reads target · mode");
  ok(!!$(c, ".val .arr svg"), "chevron after the mode");
  ok($(c, ".val .md").nextElementSibling.classList.contains("arr"), "the chevron follows the mode, not the temperature");
  ok(text(c, ".sub") === "Idle · 19.2°", "status: idle · room temperature from temperature_entity");
  ok($(c, ".pip").style.getPropertyValue("--es-pip-bg").includes(" 80%") && $(c, ".pip").style.getPropertyValue("--es-pip-fg") === "rgba(255,255,255,.7)", "pip coloured as the slider card");
  ok($(c, ".pip ha-icon").icon === "mdi:thermometer", "idle icon");
  ok($(c, ".track").style.getPropertyValue("--es-active").includes("state-climate-auto-color"), "idle fill uses the auto colour");
  ok(!$(c, ".track").classList.contains("lit"), "no glow while idle");
  ok(Math.abs(Number($(c, ".track").style.getPropertyValue("--ec-p")) - 6.5 / 13) < 1e-9, "handle at 18.5 on 12–25");
  ok(Math.abs(Number($(c, ".ghost").style.getPropertyValue("--es-g")) - 7.2 / 13) < 1e-9, "room mark at 19.2");
  ok(c.shadowRoot.querySelectorAll(".tick").length === 12, "a dot every 1° inside 12–25 (13…24)");
  ok(text(c, ".foot .mn") === "12°" && text(c, ".foot .mx") === "25°" && text(c, ".foot .bt") === "", "12° / 25° under the track, no boost text");

  // 24 h band from history, widened by live readings
  await later();
  ok(ws.length === 1 && ws[0].type === "history/history_during_period" && ws[0].entity_ids[0] === ROOM && ws[0].no_attributes, "fetches the room sensor's history once");
  ok(Math.abs(Date.now() - Date.parse(ws[0].start_time) - 24 * 3600000) < 5000, "24 hours back");
  ok(!$(c, ".range").hidden, "band shown");
  ok(Math.abs(Number($(c, ".range").style.getPropertyValue("--es-lo")) - 6.8 / 13) < 1e-9 &&
     Math.abs(Number($(c, ".range").style.getPropertyValue("--es-hi")) - 7.9 / 13) < 1e-9, "band spans 18.8–19.9");
  states[ROOM] = { state: "20.6", attributes: {} };
  update(c);
  ok(Math.abs(Number($(c, ".range").style.getPropertyValue("--es-hi")) - 8.6 / 13) < 1e-9, "a live reading widens the band");
  update(c);
  ok(ws.length === 1, "no refetch on a state update");

  // Heating
  states = base();
  states[CL] = climate("auto", { hvac_action: "heating", temperature: 19.5 });
  update(c);
  ok(text(c, ".sub") === "Heating · 19.2°", "status: heating");
  ok($(c, ".track").classList.contains("lit"), "glow while heating");
  ok($(c, ".track").style.getPropertyValue("--es-active").includes("state-climate-heat-color"), "heating fill uses the heat colour");
  ok($(c, ".pip ha-icon").icon === "mdi:fire", "heating icon");

  // Off, and why
  states = base();
  states[CL] = climate("off", { hvac_action: "off", temperature: 7 });
  update(c);
  ok(text(c, ".val") === "Off", "off: value reads Off");
  ok($(c, ".val .t").nextElementSibling.classList.contains("arr"), "off: chevron after Off");
  ok(text(c, ".sub") === "Off · 19.2°" && text(c, ".foot .bt") === "", "off by hand, nothing under the track");
  ok($(c, ".pip ha-icon").icon === "mdi:power", "off icon");
  states[DOOR] = { state: "auto", attributes: {} };
  update(c);
  ok(text(c, ".sub") === "Paused · 19.2°" && $(c, ".pip ha-icon").icon === "mdi:door-open", "off by the door pause: short status");
  ok(text(c, ".foot .bt") === "Door open", "the reason sits centred under the track");
  states[AWAY] = { state: "on", attributes: {} };
  update(c);
  ok(text(c, ".sub") === "Away · 19.2°" && text(c, ".foot .bt") === "Heating suspended", "the first matching reason wins");
  calls = [];
  ptr(c, "pointerdown", 10); ptr(c, "pointermove", 80); ptr(c, "pointerup", 80);
  ok(calls.length === 0, "no target changes while off");

  // A thermostat waking from off reports 7° until its next poll: keep the last good target
  states = base();
  update(c);
  states[CL] = climate("auto", { temperature: 7 });
  update(c);
  ok(text(c, ".val") === "18.5°·Auto", "an out-of-range target holds the last good one");
  // A card loaded during such a reading looks back in the recorder
  ws = [];
  let fresh = mk();
  ok(text(fresh, ".val") === "–·Auto", "unknown target shows a dash, not the bottom of the range");
  await later();
  ok(ws.some((m) => m.entity_ids[0] === CL && !m.no_attributes), "looks up the climate's history");
  ok(text(fresh, ".val") === "19.0°·Auto", "takes the last good target from the recorder");
  fresh.remove();

  // Drag: snaps to the step, sends on release, faded until reported
  states = base();
  update(c);
  calls = [];
  ptr(c, "pointerdown", 30); ptr(c, "pointermove", 40); ptr(c, "pointermove", 75.4);
  ok(calls.length === 0, "nothing sent mid-drag");
  ptr(c, "pointerup", 75.4);
  ok(last() === JSON.stringify(["climate", "set_temperature", { entity_id: CL, temperature: 19.5 }]), "release sends the snapped value (19.54 → 19.5)");
  ok($(c, ".val .t").classList.contains("pend") && text(c, ".sub") === "Updating…", "faded and Updating… until reported");
  update(c);
  ok(text(c, ".val").startsWith("19.5°"), "the request holds while the climate still reports the old target");
  states[CL] = climate("auto", { temperature: 19.5 });
  update(c);
  ok(!$(c, ".val .t").classList.contains("pend") && text(c, ".sub") === "Idle · 19.2°", "cleared once reported");

  // Tap on the track jumps there (double tap is none by default)
  calls = [];
  ptr(c, "pointerdown", 10); ptr(c, "pointerup", 10);
  ok(last() === JSON.stringify(["climate", "set_temperature", { entity_id: CL, temperature: 13 }]), "a tap sets the value straight away");

  // Hold: the pip opens more-info, the track does nothing
  const infos = [];
  c.addEventListener("hass-more-info", (e) => infos.push(e.detail.entityId));
  calls = [];
  ptr(c, "pointerdown", 40); await later(550);
  ptr(c, "pointerup", 40);
  ok(infos.length === 0 && calls.length === 0, "a long still press on the track neither opens more-info nor sets the value");
  const pip = $(c, ".pip");
  pip.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, button: 0 })); await later(550);
  pip.dispatchEvent(new w.MouseEvent("pointerup", { bubbles: true })); pip.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  ok(infos.length === 1 && infos[0] === CL, "holding the pip opens more-info once");
  pip.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  pip.dispatchEvent(new w.MouseEvent("pointerup", { bubbles: true })); pip.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await later(550);
  ok(infos.length === 2, "tapping the pip runs tap_action once");

  // Keys
  states = base();
  c.remove(); c = mk();
  calls = [];
  $(c, ".track").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  $(c, ".track").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  ok(calls.length === 0 && text(c, ".val").startsWith("19.5°"), "arrow keys step at once and wait to send");
  await later(700);
  ok(last() === JSON.stringify(["climate", "set_temperature", { entity_id: CL, temperature: 19.5 }]), "one send after the last key");

  // Menu
  states = base();
  c.remove(); c = mk();
  openMenu(c);
  ok(!$(c, ".menu").hidden && $(c, ".val").getAttribute("aria-expanded") === "true", "tapping the value opens the menu");
  ok(menuItems(c).map((b) => b.firstChild.textContent).join() === "Auto,Heat,Off,Boost", "modes only, plus boost");
  ok(menuItems(c)[0].classList.contains("cur"), "current mode marked");
  ok(text(c, ".menu .bst .set") === "1 h · 21.0°" && !$(c, ".menu .panel"), "boost shows its length and temperature");
  calls = [];
  pick(c, "Heat");
  ok($(c, ".menu").hidden, "picking closes the menu");
  ok(last() === JSON.stringify(["climate", "set_hvac_mode", { entity_id: CL, hvac_mode: "heat" }]), "Heat → set_hvac_mode");
  ok(text(c, ".val") === "18.5°·Heat" && $(c, ".val .md").classList.contains("pend"), "mode shows at once, faded");
  states[CL] = climate("heat");
  update(c);
  ok(!$(c, ".val .md").classList.contains("pend"), "mode confirmed");
  openMenu(c);
  w.document.body.dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }));
  ok($(c, ".menu").hidden, "a press outside closes the menu");
  $(c, "ha-card").getBoundingClientRect = () => ({ left: 0, top: 100, right: 380, bottom: 220, width: 380, height: 120 });
  $(c, ".val").getBoundingClientRect = () => ({ left: 250, top: 112, right: 364, bottom: 132, width: 114, height: 20 });
  openMenu(c);
  ok($(c, ".menu").style.top === "36px" && $(c, ".menu").style.right === "16px", "menu drops from the value, right edge under the arrow");
  openMenu(c);

  // Running early to be ready by a time
  {
    const READY = "sensor.ready_by";
    const at = new Date(Date.now() + 50 * 60000);
    const hhmm = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
    const withReady = (ms) => { states[READY] = { state: new Date(ms).toISOString(), attributes: {} }; };
    states = base();
    states[READY] = { state: "unknown", attributes: {} };
    const r = mk({ ...cfg, ready_by: READY });
    ok(text(r, ".foot .bt") === "", "nothing under the track while ready by isn't running");
    withReady(at.getTime());
    update(r);
    ok(text(r, ".foot .bt") === `Ready by ${hhmm}` && $(r, ".foot .bt b").textContent === hhmm, "ready by: the time under the track");
    states[CL] = climate("auto", { preset_mode: "boost", temperature: 21, hvac_action: "heating" });
    states[BOOST] = { state: "on", last_changed: new Date(Date.now() - 18 * 60000 - 5000).toISOString(), attributes: {} };
    update(r);
    ok(text(r, ".foot .bt") === "Boost · 42 min left", "a boost takes its place");
    states[CL] = climate("off", { hvac_action: "off", temperature: 7 });
    states[BOOST] = base()[BOOST];
    states[DOOR] = { state: "auto", attributes: {} };
    update(r);
    ok(text(r, ".foot .bt") === "Door open", "so does an off reason");
    states[DOOR] = base()[DOOR];
    update(r);
    ok(text(r, ".foot .bt") === "", "nothing while off by hand");
    states[CL] = climate("auto");
    update(r);
    ok(text(r, ".foot .bt") === `Ready by ${hhmm}`, "and it comes back");
    withReady(Date.now() - 1000);
    update(r);
    ok(text(r, ".foot .bt") === "", "gone once the time has come");
    r.remove();
    states = base();
  }

  // Boost on, Hive service
  calls = [];
  openMenu(c); pick(c, "Boost");
  ok(last() === JSON.stringify(["hive", "boost_heating_on", { entity_id: CL, time_period: "01:00:00", temperature: 21 }]), "Boost → hive.boost_heating_on 01:00:00 at 21°");
  // Boost running: the boost entity started 18 min ago
  states[CL] = climate("heat", { preset_mode: "boost", temperature: 21, hvac_action: "heating" });
  states[BOOST] = { state: "on", last_changed: new Date(Date.now() - 18 * 60000 - 5000).toISOString(), attributes: {} };
  update(c);
  ok(text(c, ".foot .bt") === "Boost · 42 min left", "time left under the track");
  ok(text(c, ".val") === "21.0°·Boost" && text(c, ".sub") === "Heating · 19.2°", "value shows the boost temperature, status stays plain");
  ok($(c, ".pip ha-icon").icon === "mdi:fire-alert", "boost icon");
  calls = [];
  ptr(c, "pointerdown", 30); ptr(c, "pointermove", 40); ptr(c, "pointermove", 100); ptr(c, "pointerup", 100);
  ok(last() === JSON.stringify(["climate", "set_temperature", { entity_id: CL, temperature: 22 }]), "while boosting, the slider sets the boost temperature");
  openMenu(c);
  ok(menuItems(c).at(-1).firstChild.textContent === "Stop boost" && text(c, ".menu button:last-child span") === "42 min left", "menu offers Stop boost");
  calls = [];
  pick(c, "Stop boost");
  ok(last() === JSON.stringify(["hive", "boost_heating_off", { entity_id: CL }]), "Stop boost → hive.boost_heating_off");
  // Picking another mode while boosting stops the boost first
  states[CL] = climate("heat", { preset_mode: "boost", temperature: 21, hvac_action: "heating" });
  c.remove(); c = mk();
  calls = [];
  openMenu(c); pick(c, "Auto");
  ok(calls.length === 2 && calls[0][1] === "boost_heating_off" && calls[1][1] === "set_hvac_mode", "another mode while boosting: boost off, then the mode");

  // Without Hive: the climate's boost preset
  hive = false;
  states = base();
  c.remove(); c = mk();
  calls = [];
  openMenu(c); pick(c, "Boost");
  ok(last() === JSON.stringify(["climate", "set_preset_mode", { entity_id: CL, preset_mode: "boost" }]), "no Hive: set_preset_mode boost");
  states[CL].attributes.preset_modes = ["none"];
  c.remove(); c = mk();
  openMenu(c);
  ok(!menuItems(c).some((b) => b.dataset.boost), "no boost row when there's no way to boost");
  hive = true;

  // ---- a Hive receiver on Zigbee2MQTT: one config before, during and after the move ----
  const RX = "sensor.receiver";
  const both = { ...cfg, boost: { ...cfg.boost, script: "script.rx_boost", sensor: RX } };
  let platform = "hive";
  const withPlatform = (el) => {
    const h = hass();
    h.entities = { [CL]: { entity_id: CL, platform } };
    h.services = { ...h.services, script: { rx_boost: {} } };
    el.hass = h;
  };
  const start = () => { const el = mk(both); withPlatform(el); calls = []; return el; };
  const rx = (state, attributes = {}) => { states[RX] = { state, attributes }; };
  states = base();
  c.remove(); c = start();
  openMenu(c); pick(c, "Boost");
  ok(last() === JSON.stringify(["hive", "boost_heating_on", { entity_id: CL, time_period: "01:00:00", temperature: 21 }]), "still on Hive, no receiver sensor yet: Hive's boost");
  rx("off");
  c.remove(); c = start();
  openMenu(c); pick(c, "Boost");
  ok(calls.length === 1 && calls[0][0] === "hive", "still on Hive with the receiver parts already installed: Hive's boost");
  states[CL] = climate("heat", { preset_mode: "boost", temperature: 21, hvac_action: "heating" });
  states[BOOST] = { state: "on", last_changed: new Date(Date.now() - 18 * 60000 - 5000).toISOString(), attributes: {} };
  c.remove(); c = start();
  ok(text(c, ".foot .bt") === "Boost · 42 min left" && text(c, ".val") === "21.0°·Boost", "and Hive's boost state and countdown");
  openMenu(c); pick(c, "Stop boost");
  ok(last() === JSON.stringify(["hive", "boost_heating_off", { entity_id: CL }]), "and Hive's stop");

  // The entity moves to Zigbee2MQTT while the card is up and the Hive integration is still loaded.
  states = base();
  states[CL] = climate("heat", { preset_modes: undefined, preset_mode: undefined });
  states[BOOST] = { state: "on", last_changed: new Date().toISOString(), attributes: {} };
  c.remove(); c = start();
  rx("schedule", { hold: false, duration: 0, ends: null });
  platform = "mqtt";
  withPlatform(c);
  ok(text(c, ".val") === "18.5°·Auto" && text(c, ".foot .bt") === "", "moved: the schedule reads as Auto and Hive's leftover boost sensor is ignored");
  openMenu(c); pick(c, "Boost");
  ok(calls.length === 1 && last() === JSON.stringify(["script", "rx_boost", { minutes: 60, temperature: 21 }]), "moved: the script boosts, not Hive");
  ok(text(c, ".sub") === "Updating…", "waits for the receiver");
  rx("boost", { hold: true, duration: 59, target: 21, ends: new Date(Date.now() + 42 * 60000 - 5000).toISOString() });
  states[CL] = climate("heat", { temperature: 21, hvac_action: "heating" });
  withPlatform(c);
  ok(text(c, ".val") === "21.0°·Boost" && text(c, ".foot .bt") === "Boost · 42 min left", "the countdown comes from the receiver");
  calls = [];
  ptr(c, "pointerdown", 30); ptr(c, "pointermove", 40); ptr(c, "pointermove", 100); ptr(c, "pointerup", 100);
  ok(last() === JSON.stringify(["climate", "set_temperature", { entity_id: CL, temperature: 22 }]), "the slider still sets the boost temperature");
  calls = [];
  openMenu(c); pick(c, "Stop boost");
  ok(calls.length === 1 && last() === JSON.stringify(["script", "rx_boost", { minutes: 0 }]), "Stop boost → 0 minutes");
  c.remove(); c = start();
  openMenu(c); pick(c, "Auto");
  ok(calls.length === 1 && last() === JSON.stringify(["script", "rx_boost", { minutes: 0 }]), "Auto during a boost only stops it");
  c.remove(); c = start();
  openMenu(c); pick(c, "Off");
  ok(calls.length === 1 && last() === JSON.stringify(["climate", "set_hvac_mode", { entity_id: CL, hvac_mode: "off" }]), "another mode during a boost replaces it");
  rx("off", { hold: false });
  withPlatform(c);
  ok(text(c, ".val") === "Off" && !$(c, ".val .t").classList.contains("pend"), "off confirmed by the receiver");
  openMenu(c);
  ok(!menuItems(c).some((b) => b.dataset.boost), "no boost from off on a receiver");
  rx("schedule", { hold: false });
  states[CL] = climate("auto", { temperature: 1, preset_modes: undefined });
  c.remove(); c = start();
  ok(text(c, ".val") === "❄︎·Auto", "a scheduled off shows as a snowflake, not the last target");
  openMenu(c); pick(c, "Heat");
  ok(calls.length === 1 && last() === JSON.stringify(["climate", "set_hvac_mode", { entity_id: CL, hvac_mode: "heat" }]), "Heat goes to the climate entity");
  rx("manual", { hold: true });
  states[CL] = climate("heat", { temperature: 19 });
  withPlatform(c);
  ok(text(c, ".val") === "19.0°·Heat" && text(c, ".sub") === "Idle · 19.2°", "manual reads as Heat");
  rx("schedule");
  states[CL] = climate("heat", { preset_modes: undefined });
  c.remove(); c = mk({ ...cfg });
  withPlatform(c);
  openMenu(c);
  ok(!menuItems(c).some((b) => b.dataset.boost), "moved without the script and sensor: no boost row, and never Hive's");
  platform = "hive";

  // Options
  states = base();
  c.remove();
  c = mk({ entity: CL, ticks: false, labels: false, history: false, styles: { card: { background: "transparent", padding: "12px 16px 16px" }, name: { size: 14 }, track: { heating: "#f00" } } });
  await later();
  ok(c.shadowRoot.querySelectorAll(".tick").length === 0, "ticks: false");
  ok($(c, ".foot").hidden, "labels: false hides the row when not boosting");
  ok($(c, ".range").hidden, "history: false, no band");
  ok($(c, "ha-card").classList.contains("transparent"), "styles.card.background transparent");
  ok(/:host ha-card \{ padding: 12px 16px 16px; \}/.test($(c, "#user").textContent), "a card padding in styles outranks the transparent padding");
  ok(/\.name \{ font-size: 14px; \}/.test($(c, "#user").textContent) && /--ec-heating: #f00/.test($(c, "#user").textContent), "styles blocks and track colours");
  ok(text(c, ".sub") === "Idle · 19.1°", "room temperature falls back to current_temperature");
  ok(Math.abs(Number($(c, ".track").style.getPropertyValue("--ec-p")) - 13.5 / 27) < 1e-9, "range falls back to min_temp / max_temp");

  // Unavailable
  states[CL] = { state: "unavailable", attributes: {} };
  update(c);
  ok(text(c, ".val") === "Unavailable" && text(c, ".sub") === "Unavailable", "unavailable");

  // Detaching clears timers
  states = base();
  states[CL] = climate("heat", { preset_mode: "boost", temperature: 21, hvac_action: "heating" });
  states[BOOST] = { state: "on", last_changed: new Date().toISOString(), attributes: {} };
  c.remove(); c = mk();
  ok(c._countdown && c._historyTimer, "countdown and history refresh running");
  c.remove();
  ok(!c._countdown && !c._historyTimer, "cleared when detached");

  ok(c.getGridOptions().rows === "auto", "grid rows auto");

  // extra menu rows
  const nav = [];
  w.addEventListener("location-changed", () => nav.push(w.location.hash));
  const mx = mk({ ...cfg, menu_items: [{ name: "Edit schedule", tap_action: { action: "navigate", navigation_path: "#heating-schedule" } }, { info: "no name" }] });
  openMenu(mx);
  ok(mx.shadowRoot.querySelectorAll(".menu .sep").length === 2 && menuItems(mx).at(-1).firstChild.textContent === "Edit schedule", "menu_items sit under a separator; rows without a name are skipped");
  calls = [];
  menuItems(mx).at(-1).dispatchEvent(new w.Event("click", { bubbles: true }));
  ok($(mx, ".menu").hidden && nav.at(-1) === "#heating-schedule" && !calls.length, "an extra row runs its tap_action and closes the menu");
  states["input_boolean.ready_by"] = { state: "on", attributes: {} };
  const rb = mk({ ...cfg, menu_items: [{ name: "Ready by", entity: "input_boolean.ready_by" }, { name: "Gone", entity: "input_boolean.gone" }] });
  openMenu(rb);
  const tick = () => menuItems(rb).at(-1).getAttribute("aria-checked");
  ok(tick() === "true" && !$(rb, ".menu").textContent.includes("Gone"), "an on/off row has a tick box; a row whose entity doesn't exist is left out");
  calls = [];
  menuItems(rb).at(-1).dispatchEvent(new w.Event("click", { bubbles: true }));
  ok(calls.length === 1 && JSON.stringify(calls).includes("toggle") && JSON.stringify(calls).includes("input_boolean.ready_by") && !JSON.stringify(calls).includes("climate."), "and a tap toggles that entity, not the thermostat");
  states["input_boolean.ready_by"] = { state: "off", attributes: {} };
  update(rb);
  ok(!$(rb, ".menu").hidden && tick() === "false", "the menu stays open and the tick box follows the entity");

  // Boost's time and temperature
  states = base();
  const bd = mk();
  const press = (sel) => $(bd, sel).dispatchEvent(new w.Event("click", { bubbles: true }));
  openMenu(bd);
  calls = [];
  press(".bst .more");
  ok($(bd, ".bst.open") && !calls.length && [...bd.shadowRoot.querySelectorAll(".step span")].map((e) => e.textContent).join() === "Time,Temp", "the arrow opens Time and Temp without starting a boost");
  press('[data-by="minutes:1"]'); press('[data-by="temperature:-1"]');
  ok(text(bd, ".bst .set") === "1 h 15 · 20.5°" && !$(bd, ".menu").hidden && !calls.length, "+ and − change the next boost only");
  ok((update(bd), !!$(bd, ".panel")), "an update keeps the panel open");
  pick(bd, "Boost");
  ok(calls.length === 1 && last() === JSON.stringify(["hive", "boost_heating_on", { entity_id: CL, time_period: "01:15:00", temperature: 20.5 }]), "Boost starts with the changed time and temperature");
  const again = mk();
  openMenu(again);
  $(again, ".bst .set").dispatchEvent(new w.Event("click", { bubbles: true }));
  $(again, '[data-by="minutes:-1"]').dispatchEvent(new w.Event("click", { bubbles: true }));
  openMenu(again); openMenu(again);
  ok(text(again, ".bst .set") === "1 h · 21.0°" && !$(again, ".panel"), "closing the menu goes back to the configured boost");
  $(again, ".bst .more").dispatchEvent(new w.Event("click", { bubbles: true }));
  for (let i = 0; i < 30; i++) for (const k of ["minutes:1", "temperature:1"]) $(again, `[data-by="${k}"]`).dispatchEvent(new w.Event("click", { bubbles: true }));
  ok(text(again, ".bst .set") === "6 h · 25.0°", "stops at 6 h and the card's max");
  for (let i = 0; i < 40; i++) for (const k of ["minutes:-1", "temperature:-1"]) $(again, `[data-by="${k}"]`).dispatchEvent(new w.Event("click", { bubbles: true }));
  ok(text(again, ".bst .set") === "15 min · 12.0°", "and at 15 min and the card's min");
  hive = false;
  const pre = mk();
  openMenu(pre);
  ok(!$(pre, ".bst") && menuItems(pre).some((b) => b.dataset.boost), "a preset boost has no time or temperature to set");
  hive = true;
  const kinds = (el) => [...$(el, ".menu").children].map((e) => e.dataset.mode ?? (e.matches(".sep") ? "|" : e.matches(".bst") || e.dataset.boost ? "boost" : "row")).join(" ");
  const plain = mk();
  openMenu(plain);
  ok(kinds(plain) === "auto heat off | boost", `Boost has its own section below the modes: ${kinds(plain)}`);
  const only = mk({ ...cfg, modes: ["auto", "heat", "off"], menu_items: [{ name: "Gone", entity: "input_boolean.gone" }] });
  openMenu(only);
  ok(kinds(only) === "auto heat off", "no separator when there is nothing else to show");
  process.exit();
})();
