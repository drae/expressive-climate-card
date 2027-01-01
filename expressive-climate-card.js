/*
 * expressive-climate-card
 * Copyright (c) 2026 Paul Owen
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * A thermostat card in the style of expressive-slider-card: the same split track for the
 * target temperature, a mark at the room temperature, a faint band for the room's lowest
 * and highest reading over the last day, and the mode in a menu on the value.
 *
 *   type: custom:expressive-climate-card
 *   entity: climate.thermostat
 *   name: Thermostat           # optional
 *   temperature_entity: sensor.thermostat_current_temperature
 *                              # optional room temperature; default the climate's current_temperature
 *   min: 12                    # optional range; default the climate's min_temp / max_temp
 *   max: 25
 *   step: 0.5                  # default the climate's target_temp_step, else 0.5
 *   ticks: 1                   # a dot every N degrees; false = none
 *   history: 24                # hours of room temperature behind the band; false = no band
 *   labels: true               # min and max under the track
 *   modes:                     # the menu; default the climate's hvac_modes, plus boost when it has one
 *     - auto
 *     - heat
 *     - "off"
 *     - boost
 *   boost:
 *     entity: binary_sensor.thermostat_boost   # optional; its last change is when the boost started
 *     minutes: 60
 *     temperature: 21
 *     script: script.heating_receiver_boost    # optional; for a Hive receiver on Zigbee2MQTT (see the README)
 *     sensor: sensor.heating_receiver
 *   off_reasons:               # optional; the first match says why the climate is off
 *     - entity: input_boolean.heating_away_suspended
 *       state: "on"            # or not_state: ""
 *       status: Away           # in the header instead of "Off"
 *       label: Heating suspended   # centred under the track
 *       icon: mdi:home-export-outline
 *   ready_by: sensor.heating_ready_by_time   # optional; a timestamp while the heating runs early to be warm by then
 *   icons:                     # pip icons
 *     heating: mdi:fire
 *     idle: mdi:thermometer
 *     boost: mdi:fire-alert
 *     off: mdi:power
 *   glow: true                 # the soft light round the fill while heating
 *   menu_items:                # extra rows under a line at the foot of the menu
 *     - name: Edit schedule
 *       info: ""               # optional grey text on the right
 *       entity: ""             # optional: shows its state there instead, and a tap toggles it; no such entity, no row
 *       tap_action:
 *         action: navigate
 *         navigation_path: "#heating-schedule"
 *   tap_action:                # tapping the name or the pip (the value opens the mode menu)
 *     action: more-info
 *   hold_action:               # holding the pip
 *     action: more-info
 *   double_tap_action:         # double tapping the slider; a single tap then waits 250 ms
 *     action: none
 *   styles:                    # one block per element, as in expressive-slider-card
 *     card:
 *       background: transparent  # no background, border or shadow; padding 4px 0 8px unless set here
 *       padding: 12px 16px 16px
 *     name:
 *       size: 14
 *     track:
 *       heating: "#ff4500"     # fill while heating; default --state-climate-heat-color
 *       idle: "#75985d"        # fill while idle; default --state-climate-auto-color
 *       height: 56
 *     pip:
 *       background: 80         # number = % of the fill colour mixed with black; or a fixed colour
 *     glow:
 *       softness: 32
 *       strength: 75
 *
 * Elements: card, header, name, status, value, track, fill, empty, handle, bubble, pip, icon, band,
 * mark (the room temperature), labels, boost (the text under the track), menu, glow.
 *
 * Changes are held, faded, until the climate reports them (cloud thermostats can take minutes).
 * Boost follows the integration the climate belongs to: hive.boost_heating_on / boost_heating_off for Hive,
 * boost.script and boost.sensor for a receiver on Zigbee2MQTT, else the climate's boost preset.
 * While a boost runs, the slider sets the boost temperature.
 */

const VERSION = "0.8.0";
const HOLD_MS = 500;
const DOUBLE_TAP_MS = 250;
const KEY_MS = 600;
const DRAG_THRESHOLD_PX = 6;
const REQUEST_MAX_MS = 180000; // a requested change is dropped after this long without the climate reporting it
const HISTORY_REFRESH_MS = 3600000;
const COUNTDOWN_MS = 30000;
const GLOW_DEFAULTS = { gap: 0, softness: 32, strength: 75, drag: 10, edge: 55, edge_width: 12 };
const PIP_TINT = 80; // as expressive-slider-card
const ICONS = { heating: "mdi:fire", idle: "mdi:thermometer", boost: "mdi:fire-alert", off: "mdi:power" };
const MODE_NAMES = { auto: "Auto", heat: "Heat", cool: "Cool", heat_cool: "Heat/cool", dry: "Dry", fan_only: "Fan", off: "Off" };
const RECEIVER_MODES = { schedule: "auto", manual: "heat", off: "off", boost: "auto" }; // a boost ends in the schedule
const RECEIVER_OFF = 1;
const BOOST_STEP = 15; // minutes
const BOOST_MAX = 360;
const MODE_HINTS = { auto: "schedule", heat: "hold target" };

try {
  CSS.registerProperty({ name: "--ec-p", syntax: "<number>", inherits: true, initialValue: "0" });
} catch (_) {
  /* already registered */
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const px = (v) => (typeof v === "number" ? `${v}px` : v);
const setVar = (el, name, value) => (value == null ? el.style.removeProperty(name) : el.style.setProperty(name, value));
const flat = (b) => (Array.isArray(b) ? Object.assign({}, ...b) : b && typeof b === "object" ? b : {});
const num = (v) => (v == null || v === "" ? NaN : Number(v));
const hhmmss = (min) => {
  const m = Math.max(1, Math.round(min));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
};

const duration = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60}` : ""}`);

const HEAT = "var(--ec-heating, var(--state-climate-heat-color, #ff4500))";
const IDLE = "var(--ec-idle, var(--state-climate-auto-color, #75985d))";
// The empty part of the track uses Bubble Card's button background, so it matches Bubble rows.
const TILE = "var(--es-tile, var(--bubble-main-background-color, var(--background-color-2, var(--secondary-background-color, #2a2b2f))))";
const OFF_FILL = `color-mix(in srgb, var(--secondary-text-color, #939496) 45%, ${TILE})`;

const STYLE_TARGETS = {
  // :host raises card rules above ha-card.transparent, so e.g. a padding set in styles wins.
  card: ":host ha-card", header: ".head", name: ".name", status: ".sub", value: ".val", track: ".track", fill: ".active",
  empty: ".inactive", handle: ".handle", bubble: ".bubble", pip: ".pip", icon: ".pip ha-icon", band: ".range", mark: ".ghost",
  labels: ".foot", boost: ".foot .bt", menu: ".menu",
};
const STYLE_ALIASES = { size: "font-size", weight: "font-weight", colour: "color" };
// Properties that set a card-wide variable instead of a CSS rule.
const STYLE_VARS = {
  track: { height: "--es-height", radius: "--es-radius", "inner-radius": "--es-inner-radius", gap: "--es-gap",
    "handle-width": "--es-handle-width", tile: "--es-tile", heating: "--ec-heating", idle: "--ec-idle" },
  pip: { size: "--es-pip-size" },
  icon: { size: "--es-icon-size" },
};
const UNITLESS = new Set(["font-weight", "opacity", "z-index", "line-height", "flex", "flex-grow", "flex-shrink", "order"]);

// One style block ({ size: 13 } or [{ size: 13 }]) as [property, value] pairs.
const toDecls = (props, vars = {}) =>
  Object.entries(flat(props)).map(([k, v]) => {
    const name = STYLE_ALIASES[k] ?? k;
    const prop = vars[k] ?? vars[name] ?? name;
    return [prop, typeof v === "number" && !UNITLESS.has(prop) ? `${v}px` : String(v).replace(/[{};]/g, "")];
  });

const css = (decls) => decls.map(([p, v]) => `${p}: ${v};`).join(" ");

// `styles:` as CSS, plus the settings the card reads itself.
const parseStyles = (styles) => {
  const out = { css: "", transparent: false, pipBg: undefined, glow: undefined };
  if (!styles) return out;
  if (typeof styles === "string") return { ...out, css: styles };
  const rules = [];
  const host = [];
  for (const [el, props] of Object.entries(styles)) {
    if (el === "glow") {
      out.glow = props;
      continue;
    }
    if (!STYLE_TARGETS[el]) continue;
    const { ...block } = flat(props);
    if (el === "card" && ["transparent", "none"].includes(block.background)) {
      out.transparent = true;
      delete block.background;
    }
    if (el === "pip" && "background" in block) {
      out.pipBg = block.background;
      delete block.background;
    }
    const decls = toDecls(block, STYLE_VARS[el]);
    host.push(...decls.filter(([p]) => p.startsWith("--es-") || p.startsWith("--ec-")));
    const own = decls.filter(([p]) => !p.startsWith("--es-") && !p.startsWith("--ec-"));
    if (own.length) rules.push(`${STYLE_TARGETS[el]} { ${css(own)} }`);
  }
  if (host.length) rules.unshift(`:host { ${css(host)} }`);
  out.css = rules.join("\n");
  return out;
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const CHEVRON = `<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none"
  stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const TICK = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none"
  stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Secondary text (subtitle, off value, mode, menu values): 70% of the text colour; the theme grey stays on the min/max foot.
const SECONDARY = "color-mix(in srgb, var(--primary-text-color) 70%, transparent)";
const ON = "var(--expressive-on, rgb(90, 125, 77))";
const CSS_TEXT = `
  :host { display: block; }
  /* block: the menu is placed from the card's box */
  ha-card { display: block; position: relative; padding: 12px 16px 16px; overflow: visible; --pip: var(--es-pip-size, 40px); }
  ha-card.transparent { background: none; border: none; box-shadow: none; padding: 4px 0 8px; }
  [hidden] { display: none !important; }
  .head { display: flex; align-items: center; gap: 8px; min-height: 24px; margin-bottom: 8px; min-width: 0; }
  .name { font-weight: 600; font-size: 16px; color: var(--primary-text-color); cursor: pointer; white-space: nowrap; }
  .sub { flex: 1; min-width: 0; font-size: 12px; font-weight: 500; color: ${SECONDARY};
         white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
  .val { display: inline-flex; align-items: center; margin-left: auto; white-space: nowrap; cursor: pointer;
         font-size: 14px; font-weight: 400; color: var(--primary-text-color); font-variant-numeric: tabular-nums; outline: none; }
  .val:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: 4px; }
  .val .t.off { color: ${SECONDARY}; }
  .val .sep { color: ${SECONDARY}; font-weight: 500; font-size: 12px; margin: 0 4px; }
  .val .md { color: ${SECONDARY}; font-weight: 500; }
  .val .arr { display: inline-grid; place-items: center; margin-left: 2px; color: ${SECONDARY}; transition: transform 150ms; }
  .val[aria-expanded="true"] .arr { transform: rotate(180deg); }
  .pend { opacity: .55; }
  .track { --hw: var(--es-handle-width, 4px); --gap: var(--es-gap, 6px); --r: var(--es-radius, 16px); --ir: var(--es-inner-radius, 6px);
           --pc: clamp(0, var(--ec-p), 1); /* the settle overshoots slightly; keep the shape inside the track */
           position: relative; height: var(--es-height, 56px); container-type: inline-size;
           touch-action: pan-y; cursor: pointer; outline: none; user-select: none; -webkit-user-select: none;
           transition: --ec-p 420ms cubic-bezier(.3,1.4,.6,1); }
  .track.dragging { transition: none; --es-glow-lift: var(--es-glow-drag, 10%); --es-glow-blur-lift: 5px; }
  .track.off { cursor: default; }
  .seg { position: absolute; top: 0; bottom: 0; transition: background-color 250ms; }
  .active { left: 0; background: var(--es-active); border-radius: var(--r) var(--ir) var(--ir) var(--r);
            width: max(0px, calc(var(--pc) * (100% - var(--hw)) - var(--gap))); }
  .inactive { right: 0; background: var(--es-inactive); border-radius: var(--ir) var(--r) var(--r) var(--ir);
              width: max(0px, calc(100% - var(--pc) * (100% - var(--hw)) - var(--hw) - var(--gap))); }
  /* Glow: a pseudo-element set out by the gap with only an outer shadow, so the gap stays see-through. */
  .active::before { --gg: var(--es-glow-gap, 0px); content: ""; position: absolute; pointer-events: none; opacity: 0;
                    transition: opacity 250ms, box-shadow 250ms; inset: calc(-1 * var(--gg));
                    border-radius: calc(var(--r) + var(--gg)) calc(var(--ir) + var(--gg)) calc(var(--ir) + var(--gg)) calc(var(--r) + var(--gg));
                    box-shadow: 0 0 var(--es-glow-edge-w, 12px) 0 rgb(0 0 0 / var(--es-glow-edge, 55%)),
                                0 0 calc(var(--es-glow-blur, 32px) + var(--es-glow-blur-lift, 0px)) 0
                                color-mix(in srgb, var(--es-active) calc(var(--es-glow-a, 75%) + var(--es-glow-lift, 0%)), transparent); }
  .track.lit .active::before { opacity: 1; }
  .handle { position: absolute; z-index: 2; top: -6px; bottom: -6px; width: var(--hw); border-radius: 2px;
            left: calc(var(--pc) * (100% - var(--hw))); background: var(--es-handle); }
  .track:focus-visible .handle { outline: 2px solid var(--primary-color); outline-offset: 3px; }
  .stop { position: absolute; z-index: 1; right: 10px; top: 50%; width: 4px; height: 4px; margin-top: -2px; border-radius: 50%;
          background: var(--es-handle); transition: opacity 150ms; }
  .stop.hide { opacity: 0; }
  /* Icon pip at the start of the slider; the handle is drawn over it, cut by the same gap that splits the track. */
  .pip { position: absolute; z-index: 1; top: 50%; left: calc(var(--hw) + var(--gap) + 6px);
         width: var(--pip); height: var(--pip); margin-top: calc(var(--pip) / -2);
         border-radius: 50%; display: grid; place-items: center; cursor: pointer;
         background: var(--es-pip-bg); color: var(--es-pip-fg); transition: background-color 250ms, color 250ms;
         --mdc-icon-size: var(--es-icon-size, 22px);
         --hx: calc(var(--pc) * (100cqw - var(--hw)) - var(--hw) - var(--gap) - 6px);
         --cut: linear-gradient(90deg, #000 calc(var(--hx) - var(--gap)), transparent calc(var(--hx) - var(--gap)),
                transparent calc(var(--hx) + var(--hw) + var(--gap)), #000 calc(var(--hx) + var(--hw) + var(--gap)));
         -webkit-mask-image: var(--cut); mask-image: var(--cut); }
  .ticks { position: absolute; inset: 0; pointer-events: none; }
  /* Same layer as the pip but before it, so the pip covers any dot under it. */
  .tick { position: absolute; z-index: 1; top: 50%; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 50%;
          left: calc(var(--t) * (100% - var(--hw)) + var(--hw) / 2); background: var(--primary-text-color); opacity: .55; }
  .ghost { position: absolute; z-index: 2; top: 8px; bottom: 8px; width: 2px; border-radius: 1px; pointer-events: none;
           left: calc(var(--es-g) * (100% - var(--hw)) + 1px); background: var(--primary-text-color); opacity: .45; transition: left 420ms; }
  .range { position: absolute; z-index: 1; top: 50%; height: 6px; margin-top: -3px; border-radius: 3px; pointer-events: none;
           left: calc(var(--es-lo) * (100% - var(--hw))); width: calc((var(--es-hi) - var(--es-lo)) * (100% - var(--hw)));
           background: var(--primary-text-color); opacity: .22; }
  .bubble { position: absolute; z-index: 3; bottom: calc(100% + 10px); min-width: 40px; height: 40px; padding: 0 8px; border-radius: 20px;
            left: calc(var(--pc) * (100% - var(--hw)) + var(--hw) / 2); transform: translateX(-50%) scale(0); box-sizing: border-box;
            transform-origin: 50% 100%; display: grid; place-items: center; pointer-events: none;
            background: var(--es-active); color: #fff;
            font: 600 14px/1 var(--ha-font-family-body, inherit); font-variant-numeric: tabular-nums;
            transition: transform 150ms cubic-bezier(.2,0,0,1); }
  .bubble.show { transform: translateX(-50%) scale(1); }
  /* A fixed row height, so the boost time or an off reason appearing never moves anything. */
  .foot { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; height: 16px; line-height: 16px; margin-top: 4px;
          font-size: 12px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
  .foot .mx { text-align: right; }
  .foot .bt { font-size: 12px; font-weight: 500; }
  .foot .bt b { color: ${HEAT}; font-weight: 600; }
  .menu { position: absolute; z-index: 10; right: 16px; top: 36px; min-width: 176px; padding: 6px; border-radius: 16px; display: grid; gap: 2px;
          background: ${TILE}; box-shadow: 0 8px 24px rgba(0, 0, 0, .5); }
  ha-card.transparent .menu { right: 0; top: 28px; }
  .menu button { border: 0; background: none; color: var(--primary-text-color); text-align: left; padding: 8px 10px; border-radius: 10px; cursor: pointer;
                 display: flex; justify-content: space-between; gap: 12px; font: 500 14px var(--ha-font-family-body, inherit); }
  .menu button { align-items: center; min-height: 40px; }
  .menu.wide { width: min(272px, calc(100vw - 32px)); }
  .menu button:hover, .menu button.cur { background: var(--card-background-color, #3a3b3d); }
  .menu button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .menu button span { color: ${SECONDARY}; font-variant-numeric: tabular-nums; }
  .menu .box { width: 24px; height: 24px; box-sizing: border-box; border: 2px solid ${SECONDARY}; border-radius: 8px; display: grid; place-items: center; }
  .menu .box svg { visibility: hidden; }
  .menu [aria-checked="true"] .box { background: ${ON}; border-color: ${ON}; color: #fff; }
  .menu [aria-checked="true"] .box svg { visibility: visible; }
  /* Boost's time and temperature: expressive-select-card's field and arrow, with the panel joined on */
  .menu .bst { display: flex; }
  .menu .bst button { background: var(--card-background-color, #3a3b3d); }
  .menu .bst .go { flex: 1; background: none; }
  .menu .bst .go:hover { background: var(--card-background-color, #3a3b3d); }
  .menu .bst .set { padding: 0 12px; border-radius: 16px 4px 4px 16px; font-weight: 400; font-variant-numeric: tabular-nums; }
  .menu .bst .more { width: 40px; margin-left: 2px; padding: 0; justify-content: center; border-radius: 4px 16px 16px 4px; color: ${SECONDARY}; }
  .menu .bst .more svg { transition: transform 150ms; }
  .menu .bst.open .more svg { transform: rotate(180deg); }
  .menu .bst.open .set { border-bottom-left-radius: 0; }
  .menu .bst.open .more { border-bottom-right-radius: 0; }
  .menu .panel { margin-top: -2px; padding: 4px; border-radius: 16px 0 16px 16px; background: var(--card-background-color, #3a3b3d); }
  .menu .step { display: flex; align-items: center; height: 48px; padding-left: 8px; font: 400 14px var(--ha-font-family-body, inherit); color: ${SECONDARY}; }
  .menu .step span { flex: 1; }
  .menu .step output { width: 72px; text-align: center; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .menu .step button { width: 40px; height: 40px; padding: 0; justify-content: center; border-radius: 50%; background: ${TILE}; font-size: 18px; }
  /* the All-lights separator: modes, boost and extra rows are different kinds of thing */
  .menu .sep { height: 2px; margin: 4px 10px; background: color-mix(in srgb, var(--primary-text-color) 10%, transparent); }
  @media (prefers-reduced-motion: reduce) { .track, .ghost, .bubble, .val .arr, .menu .more svg { transition: none; } }
`;

const HTML = `
  <style>${CSS_TEXT}</style>
  <style id="user"></style>
  <ha-card>
    <div class="head">
      <span class="name"></span><span class="sub"></span>
      <span class="val" role="button" tabindex="0" aria-haspopup="menu" aria-expanded="false"></span>
    </div>
    <div class="track" tabindex="0" role="slider">
      <div class="seg active"></div><div class="seg inactive"></div><div class="range" hidden></div><div class="ticks"></div>
      <div class="stop"></div><div class="pip"><ha-icon></ha-icon></div><div class="ghost" hidden></div>
      <div class="handle"></div><div class="bubble"></div>
    </div>
    <div class="foot"><span class="mn"></span><span class="bt"></span><span class="mx"></span></div>
    <div class="menu" role="menu" hidden></div>
  </ha-card>`;

class ExpressiveClimateCard extends HTMLElement {
  static getStubConfig(hass) {
    const entity = Object.keys(hass.states).find((e) => e.startsWith("climate.")) ?? "";
    return { entity };
  }

  setConfig(config) {
    if (!config.entity) throw new Error("entity is required");
    if (!config.entity.startsWith("climate.")) throw new Error("entity must be a climate entity");
    this._config = { ticks: 1, history: 24, labels: true, ...config };
    const action = (a, fallback) => (typeof a === "string" ? { action: a } : a ?? { action: fallback });
    this._actions = {
      tap: action(config.tap_action, "more-info"),
      hold: action(config.hold_action, "more-info"),
      double_tap: action(config.double_tap_action, "none"),
    };
    this._extras = (config.menu_items ?? []).filter((i) => i?.name).map((i) => ({ ...i, action: { entity: i.entity, ...action(i.tap_action, i.entity ? "toggle" : "none") } }));
    this._boostCfg = { minutes: 60, temperature: 21, ...flat(config.boost) };
    this._icons = { ...ICONS, ...flat(config.icons) };
    this._reasons = (config.off_reasons ?? []).filter((r) => r?.entity);
    this._style = parseStyles(config.styles);
    const g = this._style.glow;
    this._glow = config.glow === false || g === false ? null : { ...GLOW_DEFAULTS, ...flat(g) };
    this._history = null;
    this._historyKey = null;
    this._lastGood = null;
    this._lookedBack = false;
    if (!this.shadowRoot) this._build();
    this._applyConfig();
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const watched = [this._config.entity, this._config.temperature_entity, this._boostCfg.entity, this._boostCfg.sensor, this._config.ready_by,
      ...this._reasons.map((r) => r.entity), ...this._extras.map((x) => x.entity)].map((id) => id && hass.states[id]);
    watched.push(this._via());
    if (this._watched && watched.every((s, i) => s === this._watched[i])) return;
    this._watched = watched;
    this._stateObj = hass.states[this._config.entity];
    this._trackRequests();
    this._loadHistory();
    if (this._dragging) return;
    this._render();
  }

  getCardSize() {
    return 2;
  }

  getGridOptions() {
    // "auto" lets the content set the height; a fixed row count leaves a gap below in grids and Bubble pop-ups.
    return { columns: 12, rows: "auto", min_columns: 4 };
  }

  connectedCallback() {
    if (this._hass && this._config) this._loadHistory();
  }

  disconnectedCallback() {
    // Pop-ups and view changes detach cards; don't leave anything to fire later.
    clearTimeout(this._holdTimer);
    clearTimeout(this._tapTimer);
    clearTimeout(this._keyTimer);
    clearInterval(this._countdown);
    clearTimeout(this._historyTimer);
    this._press = this._tapTimer = this._pending = this._countdown = this._historyTimer = null;
    this._historyKey = null;
    if (this._dragging) this._end();
    this._clearRequests();
    this._closeMenu();
  }

  _build() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = HTML;
    const $ = (sel) => root.querySelector(sel);
    this._card = $("ha-card");
    this._userStyle = $("#user");
    this._nameEl = $(".name");
    this._subEl = $(".sub");
    this._valEl = $(".val");
    this._track = $(".track");
    this._bubble = $(".bubble");
    this._pip = $(".pip");
    this._icon = $(".pip ha-icon");
    this._stop = $(".stop");
    this._ticks = $(".ticks");
    this._ghost = $(".ghost");
    this._rangeEl = $(".range");
    this._foot = $(".foot");
    this._menu = $(".menu");

    this._track.addEventListener("pointerdown", (e) => this._down(e));
    this._track.addEventListener("pointermove", (e) => this._move(e));
    this._track.addEventListener("pointerup", (e) => this._up(e));
    this._track.addEventListener("pointercancel", () => this._cancel());
    this._track.addEventListener("keydown", (e) => this._key(e));
    const tap = () => this._run(this._actions.tap);
    this._nameEl.addEventListener("click", tap);
    this._valEl.addEventListener("click", () => this._toggleMenu());
    this._valEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this._toggleMenu(); }
      if (e.key === "Escape") this._closeMenu();
    });
    this._menu.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.more || b.dataset.by) {
        if (b.dataset.more) this._boostOpen = !this._boostOpen;
        else this._stepBoost(...b.dataset.by.split(":"));
        return this._fillMenu();
      }
      // A tick box stays in view, to show the change.
      if (b.dataset.extra && b.hasAttribute("aria-checked")) return this._run(this._extras[Number(b.dataset.extra)].action);
      const boost = this._boostNow();
      this._closeMenu();
      if (b.dataset.extra) this._run(this._extras[Number(b.dataset.extra)].action);
      else if (b.dataset.boost) this._setBoost(b.dataset.boost === "on", true, boost);
      else this._setMode(b.dataset.mode);
    });
    this._menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { this._closeMenu(); this._valEl.focus(); }
    });
    this._outside = (e) => { if (!e.composedPath().includes(this)) this._closeMenu(); };
    // The pip sits on the track, so keep its presses from starting a drag. Holding it runs hold_action.
    this._pip.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (this._unavailable || e.button > 0) return;
      this._pipHeld = false;
      this._pipTimer = setTimeout(() => {
        this._pipHeld = true;
        this._fire("haptic", "medium");
        this._run(this._actions.hold);
      }, HOLD_MS);
    });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) {
      this._pip.addEventListener(ev, () => clearTimeout(this._pipTimer));
    }
    this._pip.addEventListener("click", () => {
      if (!this._pipHeld) tap();
      this._pipHeld = false;
    });
  }

  // Everything that depends only on the config.
  _applyConfig() {
    this._card.classList.toggle("transparent", this._style.transparent);
    this._userStyle.textContent = this._style.css;
    const g = this._glow;
    setVar(this._track, "--es-glow-gap", g && px(g.gap));
    setVar(this._track, "--es-glow-blur", g && px(g.softness));
    setVar(this._track, "--es-glow-a", g && `${g.strength}%`);
    setVar(this._track, "--es-glow-drag", g && `${g.drag}%`);
    setVar(this._track, "--es-glow-edge", g && `${g.edge}%`);
    setVar(this._track, "--es-glow-edge-w", g && px(g.edge_width));
    this._ticksKey = null;
    this._closeMenu();
  }

  // ---- State helpers ----

  _range() {
    const a = this._stateObj?.attributes ?? {};
    const min = num(this._config.min ?? a.min_temp ?? 7);
    const max = num(this._config.max ?? a.max_temp ?? 35);
    const step = num(this._config.step ?? a.target_temp_step ?? 0.5) || 0.5;
    return { min, max, step };
  }

  _snapValue(v) {
    const { min, max, step } = this._r;
    return clamp(Math.round(v / step) * step, min, max);
  }

  // How to boost: hive | receiver | preset, from the integration the climate belongs to. Another thermostat's
  // Hive integration doesn't count; without registry data, Hive's services do.
  _via() {
    const { services, entities, states } = this._hass ?? {};
    const platform = entities?.[this._config.entity]?.platform;
    if (services?.hive?.boost_heating_on && (!platform || platform === "hive")) return "hive";
    const { script, sensor } = this._boostCfg;
    if (platform && platform !== "hive" && states?.[sensor] && services?.script?.[script?.split(".")[1]]) return "receiver";
    return "preset";
  }

  _receiver() {
    return this._via() === "receiver" ? this._hass.states[this._boostCfg.sensor] : null;
  }

  _reportedMode() {
    return RECEIVER_MODES[this._receiver()?.state] ?? this._stateObj?.state;
  }

  _reportedBoost() {
    const r = this._receiver();
    return r ? r.state === "boost" : this._stateObj?.attributes.preset_mode === "boost";
  }

  _mode() {
    return this._req?.mode?.value ?? this._reportedMode();
  }

  _boosting() {
    return this._req?.boost ? this._req.boost.value : this._reportedBoost();
  }

  _boostAvailable() {
    const via = this._via();
    // A receiver goes from a boost to its schedule, so a boost from off would leave the heating on.
    if (via === "receiver") return this._mode() !== "off";
    return via === "hive" || (this._stateObj?.attributes.preset_modes ?? []).includes("boost");
  }

  // The reported target, or the last one inside the range while it reads something odd (a thermostat
  // waking from off can report a frost-protection 7° until its next poll).
  _reportedTarget() {
    const t = num(this._stateObj?.attributes.temperature);
    const { min, max } = this._r;
    if (t === RECEIVER_OFF && this._receiver() && this._mode() !== "off") return t; // a scheduled off
    if (Number.isFinite(t) && t >= min && t <= max) {
      if (this._stateObj.state !== "off") this._lastGood = t;
      return t;
    }
    if (this._lastGood == null) this._findLastGood();
    return this._lastGood ?? null;
  }

  // A card loaded while the climate reads an odd target looks back in the recorder for the last good one.
  async _findLastGood() {
    if (this._lookedBack || !this._hass?.callWS) return;
    this._lookedBack = true;
    const id = this._config.entity;
    try {
      const res = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(Date.now() - 48 * 3600000).toISOString(),
        entity_ids: [id],
        minimal_response: false,
        no_attributes: false,
        significant_changes_only: false,
      });
      const { min, max } = this._r;
      const good = (res?.[id] ?? []).filter((e) => (e.s ?? e.state) !== "off")
        .map((e) => num((e.a ?? e.attributes)?.temperature)).filter((t) => Number.isFinite(t) && t >= min && t <= max);
      if (good.length && this._lastGood == null) {
        this._lastGood = good.at(-1);
        if (!this._dragging) this._render();
      }
    } catch (_) {
      /* stays unknown until the climate reports a good target */
    }
  }

  _target() {
    return this._req?.target?.value ?? this._reportedTarget();
  }

  _roomTemp() {
    const id = this._config.temperature_entity;
    const v = id ? num(this._hass?.states[id]?.state) : num(this._stateObj?.attributes.current_temperature);
    return Number.isFinite(v) ? v : null;
  }

  // heating | idle | off: off when the mode is off, else the climate's hvac_action.
  _action() {
    if (this._mode() === "off") return "off";
    const a = this._stateObj?.attributes.hvac_action;
    if (a === "heating" || a === "preheating") return "heating";
    if (a === "off" && this._stateObj?.state === "off") return "off";
    return "idle";
  }

  _offReason() {
    for (const r of this._reasons) {
      const s = this._hass?.states[r.entity]?.state;
      if (s == null) continue;
      if ("state" in r && String(s) === String(r.state)) return r;
      if ("not_state" in r && !["unknown", "unavailable"].includes(s) && String(s) !== String(r.not_state)) return r;
    }
    return null;
  }

  // The time the heating is running early for, or null.
  _readyBy() {
    const t = Date.parse(this._hass?.states[this._config.ready_by]?.state);
    return t > Date.now() ? new Date(t) : null;
  }

  _time(d) {
    const { language, time_format: f } = this._hass?.locale ?? {};
    const hourCycle = { 12: "h12", 24: "h23" }[f];
    return d.toLocaleTimeString(f === "system" ? undefined : language, {
      hour: "2-digit", minute: "2-digit", hourCycle, timeZone: this._hass?.locale?.time_zone === "server" ? this._hass.config?.time_zone : undefined });
  }

  // The time and temperature the next boost starts with. Changes last until the menu closes.
  _boostNow() {
    const { minutes, temperature } = this._boostCfg;
    return { minutes: Number(minutes), temperature: Number(temperature), ...this._boostEdit };
  }

  _stepBoost(key, dir) {
    const d = Number(dir);
    const b = this._boostNow();
    if (key === "minutes") {
      b.minutes = clamp((d > 0 ? Math.floor(b.minutes / BOOST_STEP) + 1 : Math.ceil(b.minutes / BOOST_STEP) - 1) * BOOST_STEP, BOOST_STEP, BOOST_MAX);
    } else {
      b.temperature = this._snapValue(b.temperature + d * this._r.step);
    }
    this._boostEdit = b;
  }

  // Minutes left on a boost: from the boost entity's last change, else from when this card started it.
  _boostLeft() {
    const r = this._receiver();
    if (r) {
      const ends = Date.parse(r.attributes.ends);
      return Number.isFinite(ends) ? Math.max(0, Math.ceil((ends - Date.now()) / 60000)) : null;
    }
    const be = this._boostCfg.entity && this._hass?.states[this._boostCfg.entity];
    const start = be?.state === "on" ? Date.parse(be.last_changed) : this._boostStartedAt;
    if (!start) return null;
    const left = (this._boostMinutes ?? Number(this._boostCfg.minutes)) * 60000 - (Date.now() - start);
    return Math.max(0, Math.ceil(left / 60000));
  }

  _modes() {
    const own = this._stateObj?.attributes.hvac_modes ?? [];
    const list = this._config.modes ?? [...own, ...(this._boostAvailable() ? ["boost"] : [])];
    return list.map(String).filter((m) => m === "boost" ? this._boostAvailable() : own.length === 0 || own.includes(m));
  }

  _fmt(v) {
    const dp = (String(this._r.step).split(".")[1] ?? "").length || 1;
    return Number(v).toFixed(dp);
  }

  _deg(v) {
    if (v === RECEIVER_OFF && this._receiver()) return "❄︎";
    return `${(Math.round(v * 10) / 10).toFixed(1)}°`;
  }

  _name() {
    return this._config.name ?? this._stateObj?.attributes.friendly_name ?? this._config.entity;
  }

  // ---- Requests held until the climate reports them ----

  _request(key, value) {
    this._req ??= {};
    clearTimeout(this._req[key]?.timer);
    const timer = setTimeout(() => {
      delete this._req[key];
      if (!this._dragging) this._render();
    }, REQUEST_MAX_MS);
    this._req[key] = { value, timer };
  }

  _trackRequests() {
    const r = this._req;
    const s = this._stateObj;
    if (!r || !s) return;
    const done = (key) => { clearTimeout(r[key].timer); delete r[key]; };
    if (r.target && Math.abs(num(s.attributes.temperature) - r.target.value) < 0.05) done("target");
    if (r.boost && this._reportedBoost() === r.boost.value) done("boost");
    if (r.mode && !r.boost && this._reportedMode() === r.mode.value) done("mode");
  }

  _clearRequests() {
    for (const k of Object.keys(this._req ?? {})) clearTimeout(this._req[k].timer);
    this._req = null;
  }

  _pendingAny() {
    return !!this._req && Object.keys(this._req).length > 0;
  }

  // ---- 24 h band ----

  _loadHistory() {
    const hours = Number(this._config.history);
    const id = this._config.temperature_entity ?? this._config.entity;
    if (!this._hass?.callWS || !hours || !this.isConnected) return;
    const key = `${id}|${hours}`;
    if (this._historyKey === key) return;
    this._historyKey = key;
    this._fetchHistory(id, hours);
  }

  async _fetchHistory(id, hours) {
    clearTimeout(this._historyTimer);
    this._historyTimer = setTimeout(() => {
      this._historyKey = null;
      this._loadHistory();
    }, HISTORY_REFRESH_MS);
    const attr = id === this._config.entity;
    try {
      const res = await this._hass.callWS({
        type: "history/history_during_period",
        start_time: new Date(Date.now() - hours * 3600000).toISOString(),
        entity_ids: [id],
        minimal_response: !attr,
        no_attributes: !attr,
        significant_changes_only: false,
      });
      const vals = (res?.[id] ?? []).map((e) => num(attr ? (e.a ?? e.attributes)?.current_temperature : e.s ?? e.state)).filter(Number.isFinite);
      this._history = vals.length ? { lo: Math.min(...vals), hi: Math.max(...vals) } : null;
    } catch (_) {
      this._history = null;
    }
    if (!this._dragging) this._render();
  }

  // ---- Rendering ----

  _render() {
    if (!this._track || !this._config) return;
    const s = this._stateObj;
    this._unavailable = !s || s.state === "unavailable";
    this._r = this._range();
    this._card.style.opacity = this._unavailable ? 0.5 : "";
    this._nameEl.textContent = this._name();
    this._track.setAttribute("aria-label", this._name());
    this._track.setAttribute("aria-valuemin", this._r.min);
    this._track.setAttribute("aria-valuemax", this._r.max);

    if (!this._boosting()) this._boostMinutes = null;
    const a = this._action();
    const off = a === "off" || this._unavailable;
    this._off = off;
    const fill = off ? OFF_FILL : a === "heating" || this._boosting() ? HEAT : IDLE;
    const pb = this._style.pipBg;
    this._track.classList.toggle("off", off);
    this._track.style.setProperty("--es-active", fill);
    this._track.style.setProperty("--es-inactive", off ? TILE : `color-mix(in srgb, ${fill} 24%, ${TILE})`);
    this._track.style.setProperty("--es-handle", off ? "var(--secondary-text-color)" : fill);
    this._track.classList.toggle("lit", !!this._glow && !off && a === "heating");
    this._pip.style.setProperty("--es-pip-bg", off ? "var(--card-background-color, #3a3b3d)"
      : typeof pb === "string" ? pb : `color-mix(in srgb, ${fill} ${pb ?? PIP_TINT}%, #000)`);
    this._pip.style.setProperty("--es-pip-fg", off ? "var(--secondary-text-color)" : "rgba(255,255,255,.7)");
    const reason = a === "off" ? this._offReason() : null;
    this._icon.icon = off ? reason?.icon ?? this._icons.off : this._boosting() ? this._icons.boost : this._icons[a];

    this._renderTicks();
    this._renderBand();
    this._renderStatus(reason);
    this._renderFoot();
    this._renderValue(this._target());
  }

  _renderTicks() {
    const { min, max } = this._r;
    const every = Number(this._config.ticks);
    const key = `${min}|${max}|${every}`;
    if (key === this._ticksKey) return;
    this._ticksKey = key;
    const out = [];
    if (every > 0 && max > min) {
      for (let t = Math.floor(min / every) * every + every; t < max - 1e-9; t += every) {
        if (t <= min) continue;
        const d = document.createElement("span");
        d.className = "tick";
        d.style.setProperty("--t", (t - min) / (max - min));
        out.push(d);
      }
    }
    this._ticks.replaceChildren(...out);
  }

  _frac(v) {
    const { min, max } = this._r;
    return max > min ? clamp((v - min) / (max - min), 0, 1) : 0;
  }

  _renderBand() {
    const room = this._roomTemp();
    this._ghost.hidden = room == null;
    if (room != null) this._ghost.style.setProperty("--es-g", this._frac(room));
    const h = this._history;
    const show = !!h && Number(this._config.history) > 0;
    this._rangeEl.hidden = !show;
    if (!show) return;
    // Live readings widen the band until the next fetch.
    const lo = room != null ? Math.min(h.lo, room) : h.lo;
    const hi = room != null ? Math.max(h.hi, room) : h.hi;
    this._rangeEl.style.setProperty("--es-lo", this._frac(lo));
    this._rangeEl.style.setProperty("--es-hi", this._frac(hi));
    this._band = [lo, hi];
  }

  _renderStatus(reason) {
    const room = this._roomTemp();
    const t = room != null ? ` · ${this._deg(room)}` : "";
    let text;
    if (this._unavailable) text = "Unavailable";
    else if (this._pendingAny()) text = "Updating…";
    else if (this._action() === "off") text = `${reason?.status ?? "Off"}${t}`;
    else text = `${this._action() === "heating" ? "Heating" : "Idle"}${t}`;
    this._subEl.textContent = text;
  }

  _renderFoot() {
    const labels = this._config.labels !== false;
    const end = (v) => `${Number.isInteger(v) ? v : this._fmt(v)}°`;
    this._foot.querySelector(".mn").textContent = labels ? end(this._r.min) : "";
    this._foot.querySelector(".mx").textContent = labels ? end(this._r.max) : "";
    const boosting = this._boosting() && !this._req?.boost;
    const left = boosting ? this._boostLeft() : null;
    const bt = this._foot.querySelector(".bt");
    // Under the track: the boost's time left, why the climate is off, or the time the heating is running early for.
    const off = this._action() === "off";
    const why = !boosting && !this._unavailable && off ? this._offReason()?.label : null;
    const ready = !boosting && !this._unavailable && !off ? this._readyBy() : null;
    if (boosting) bt.innerHTML = left != null ? `Boost · <b>${left} min</b> left` : "Boost on";
    else if (ready) bt.innerHTML = `Ready by <b>${this._time(ready)}</b>`;
    else bt.textContent = why ?? "";
    this._foot.hidden = !labels && !boosting && !why && !ready;
    // Keep the count going while a boost runs, and drop a ready-by time once it comes.
    if ((boosting || ready) && !this._countdown) this._countdown = setInterval(() => this._renderFoot(), COUNTDOWN_MS);
    if (!boosting && !ready && this._countdown) {
      clearInterval(this._countdown);
      this._countdown = null;
    }
  }

  // The value alone; this is all that runs while dragging.
  // v is null while the target is unknown (an odd reading with no good one to fall back on).
  _renderValue(v) {
    const known = v != null;
    const p = (this._p = known ? this._frac(v) : 0);
    const t = this._track;
    t.style.setProperty("--ec-p", p);
    t.setAttribute("aria-valuenow", known ? v : "");
    this._stop.classList.toggle("hide", p >= 0.97);
    this._bubble.textContent = known ? this._fmt(v) : "";
    this._bubble.classList.toggle("show", !!this._dragging);
    if (this._unavailable) {
      this._valEl.textContent = "Unavailable";
      return;
    }
    const pendT = this._dragging || this._pending != null || !!this._req?.target;
    const pendM = !!this._req?.mode || !!this._req?.boost;
    if (this._mode() === "off") {
      this._valEl.innerHTML = `<span class="t off${pendM ? " pend" : ""}">Off</span><span class="arr">${CHEVRON}</span>`;
    } else {
      const md = this._boosting() ? "Boost" : MODE_NAMES[this._mode()] ?? this._mode();
      this._valEl.innerHTML = `<span class="t${pendT && !this._dragging ? " pend" : ""}">${known ? this._deg(v) : "–"}</span>` +
        `<span class="sep" aria-hidden="true">·</span><span class="md${pendM ? " pend" : ""}">${md}</span><span class="arr">${CHEVRON}</span>`;
    }
    if (!this._menu.hidden) this._fillMenu();
  }

  // ---- Menu ----

  _toggleMenu() {
    if (this._unavailable) return;
    if (!this._menu.hidden) return this._closeMenu();
    this._fillMenu();
    this._menu.hidden = false;
    this._placeMenu();
    this._valEl.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", this._outside, true);
    this._menu.querySelector("button.cur, button")?.focus();
  }

  // Drop the menu from the value: its right edge under the arrow, just below the text.
  _placeMenu() {
    const card = this._card.getBoundingClientRect();
    const v = this._valEl.getBoundingClientRect();
    if (!card.width) return;
    this._menu.style.top = `${v.bottom - card.top + 4}px`;
    this._menu.style.right = `${card.right - v.right}px`;
  }

  _closeMenu() {
    if (!this._menu || this._menu.hidden) return;
    this._menu.hidden = true;
    this._boostOpen = false;
    this._boostEdit = null;
    this._valEl.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", this._outside, true);
  }

  _fillMenu() {
    const boosting = this._boosting();
    const mode = this._mode();
    const b = this._boostNow();
    const settable = !boosting && this._via() !== "preset"; // a preset has its own time and temperature
    // Refilling replaces the buttons, so put the focus back on the same one.
    const { more, by, extra } = this.shadowRoot.activeElement?.dataset ?? {};
    const focused = more ? `.${this.shadowRoot.activeElement.className}` : by ? `[data-by="${by}"]` : extra ? `[data-extra="${extra}"]` : null;
    this._menu.classList.toggle("wide", settable && this._modes().includes("boost"));
    const modes = this._modes();
    const left = boosting ? this._boostLeft() : null;
    this._menu.innerHTML = [
      modes.filter((m) => m !== "boost").map((m) =>
        `<button type="button" role="menuitem" data-mode="${m}" class="${!boosting && mode === m ? "cur" : ""}">` +
          `${MODE_NAMES[m] ?? m}<span>${MODE_HINTS[m] ?? ""}</span></button>`).join(""),
      !modes.includes("boost") ? "" : settable ? this._boostRow(b)
        : `<button type="button" role="menuitem" data-boost="${boosting ? "off" : "on"}" class="${boosting ? "cur" : ""}">` +
          `${boosting ? "Stop boost" : "Boost"}<span>${left != null ? `${left} min left` : ""}</span></button>`,
      this._extras.map((x, i) => {
        if (x.entity && !this._hass.states[x.entity]) return "";
        const on = x.action.action === "toggle" ? this._hass.states[x.action.entity]?.state : null;
        return on === "on" || on === "off"
          ? `<button type="button" role="menuitemcheckbox" aria-checked="${on === "on"}" data-extra="${i}">${esc(x.name)}<span class="box">${TICK}</span></button>`
          : `<button type="button" role="menuitem" data-extra="${i}">${esc(x.name)}<span>${esc(this._extraInfo(x))}</span></button>`;
      }).join(""),
    ].filter(Boolean).join('<div class="sep" role="separator"></div>');
    if (focused) this._menu.querySelector(focused)?.focus();
  }

  // Boost starts it; the field and its arrow open the time and temperature.
  _boostRow({ minutes, temperature }) {
    const open = !!this._boostOpen;
    const more = (cls, inner) => `<button type="button" class="${cls}" data-more="1" aria-expanded="${open}" aria-label="Boost time and temperature">${inner}</button>`;
    const step = (key, name, long, value) => `<div class="step"><span>${name}</span><button type="button" data-by="${key}:-1" aria-label="Less ${long}">−</button>` +
      `<output>${value}</output><button type="button" data-by="${key}:1" aria-label="More ${long}">+</button></div>`;
    return `<div class="bst${open ? " open" : ""}"><button type="button" role="menuitem" class="go" data-boost="on">Boost</button>` +
      `${more("set", `${duration(minutes)} · ${this._deg(temperature)}`)}${more("more", CHEVRON)}</div>` +
      (open ? `<div class="panel">${step("minutes", "Time", "time", duration(minutes))}${step("temperature", "Temp", "temperature", this._deg(temperature))}</div>` : "");
  }

  _extraInfo({ entity, info }) {
    const s = entity && this._hass.states[entity];
    return s ? this._hass.formatEntityState?.(s) ?? s.state : info ?? "";
  }

  // ---- Commands ----

  _setMode(m) {
    const boosting = this._boosting();
    if (boosting && m === this._mode()) return this._setBoost(false);
    // On a receiver the new mode replaces the boost.
    if (boosting && this._via() === "receiver") this._request("boost", false);
    else if (boosting) this._setBoost(false, false);
    this._request("mode", m);
    this._render();
    this._hass.callService("climate", "set_hvac_mode", { entity_id: this._config.entity, hvac_mode: m });
  }

  _setBoost(on, render = true, b = this._boostNow()) {
    const id = this._config.entity;
    const via = this._via();
    this._request("boost", on);
    this._boostMinutes = on ? b.minutes : null;
    if (via === "receiver") {
      this._hass.callService("script", this._boostCfg.script.split(".")[1], on ? { minutes: b.minutes, temperature: b.temperature } : { minutes: 0 });
    } else if (on) {
      this._boostStartedAt = Date.now();
      if (via === "hive") {
        this._hass.callService("hive", "boost_heating_on", { entity_id: id, time_period: hhmmss(b.minutes), temperature: b.temperature });
      } else {
        this._hass.callService("climate", "set_preset_mode", { entity_id: id, preset_mode: "boost" });
      }
    } else {
      this._boostStartedAt = null;
      if (via === "hive") this._hass.callService("hive", "boost_heating_off", { entity_id: id });
      else this._hass.callService("climate", "set_preset_mode", { entity_id: id, preset_mode: "none" });
    }
    if (render) this._render();
  }

  _send(v) {
    v = this._snapValue(v);
    this._request("target", v);
    this._hass.callService("climate", "set_temperature", { entity_id: this._config.entity, temperature: v });
    this._render();
  }

  // ---- Pointer and keys (as expressive-slider-card) ----

  _valueAt(clientX) {
    const r = this._rect ?? this._track.getBoundingClientRect();
    const { min, max } = this._r;
    const p = r.width ? clamp((clientX - r.left) / r.width, 0, 1) : 0;
    return this._snapValue(min + p * (max - min));
  }

  // Drag sets the value, a tap jumps to that spot, double tap runs its action.
  // Nothing moves until the pointer passes DRAG_THRESHOLD_PX; a still press longer than HOLD_MS sets nothing.
  _down(e) {
    if (this._unavailable || e.button > 0) return;
    this._track.setPointerCapture?.(e.pointerId);
    this._rect = this._track.getBoundingClientRect();
    this._press = { x: e.clientX, t: e.timeStamp };
  }

  _move(e) {
    if (!this._press || this._off) return;
    if (!this._dragging) {
      if (Math.abs(e.clientX - this._press.x) < DRAG_THRESHOLD_PX) return;
      this._dragging = true;
      this._track.classList.add("dragging");
    }
    this._value = this._valueAt(e.clientX);
    this._frame ??= requestAnimationFrame(() => {
      this._frame = null;
      if (this._dragging) this._renderValue(this._value);
    });
  }

  _up(e) {
    const press = this._press;
    if (!press) return;
    this._press = null;
    if (this._dragging) {
      this._end();
      this._send(this._value);
      return;
    }
    this._rect = null;
    if (this._off || e.timeStamp - press.t > HOLD_MS) return; // can't be set while off; a long still press is a miss
    const v = this._valueAt(e.clientX);
    if ((this._actions.double_tap.action ?? "none") === "none") {
      this._send(v);
    } else if (this._tapTimer) {
      clearTimeout(this._tapTimer);
      this._tapTimer = null;
      this._run(this._actions.double_tap);
    } else {
      this._tapTimer = setTimeout(() => {
        this._tapTimer = null;
        this._send(v);
      }, DOUBLE_TAP_MS);
    }
  }

  _cancel() {
    // The browser took over (vertical scroll): drop the change.
    this._press = null;
    this._end();
    this._render();
  }

  _end() {
    this._dragging = false;
    this._rect = null;
    this._track.classList.remove("dragging");
    cancelAnimationFrame(this._frame);
    this._frame = null;
  }

  _key(e) {
    if (this._unavailable || this._off) return;
    const { min, max, step } = this._r;
    const cur = this._pending ?? this._target() ?? this._roomTemp() ?? min;
    const delta = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: 1, PageDown: -1 }[e.key];
    let next = delta !== undefined ? cur + delta : e.key === "Home" ? min : e.key === "End" ? max : null;
    if (next === null) return;
    next = this._snapValue(next);
    e.preventDefault();
    this._pending = next;
    this._renderValue(next);
    clearTimeout(this._keyTimer);
    this._keyTimer = setTimeout(() => {
      this._pending = null;
      this._send(next);
    }, KEY_MS);
  }

  _run(a) {
    const entity = a.entity ?? this._config.entity;
    switch (a.action) {
      case "more-info":
        return this._fire("hass-more-info", { entityId: entity });
      case "toggle":
        return this._hass.callService("homeassistant", "toggle", { entity_id: entity });
      case "navigate":
        if (!a.navigation_path) return;
        history.pushState(null, "", a.navigation_path);
        return window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
      case "url":
        return a.url_path && window.open(a.url_path, "_blank");
      case "perform-action":
      case "call-service": {
        const [domain, service] = (a.perform_action ?? a.service ?? "").split(".");
        if (domain && service) this._hass.callService(domain, service, a.data ?? a.service_data ?? {}, a.target);
        return;
      }
      case "fire-dom-event":
        return this._fire("ll-custom", a);
    }
  }

  _fire(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true }));
  }
}

if (!customElements.get("expressive-climate-card")) {
  console.info(`%c EXPRESSIVE-CLIMATE-CARD %c ${VERSION} `, "background:#c97e0b;color:#fff;font-weight:600", "background:#28282a;color:#fff");
  customElements.define("expressive-climate-card", ExpressiveClimateCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "expressive-climate-card",
    name: "Expressive climate",
    description: "Thermostat card with the expressive slider's split track, a 24 h band and a mode menu",
    preview: true,
  });
}
