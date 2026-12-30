# Expressive Climate Card

A thermostat card for Home Assistant in the style of [expressive-slider-card](https://github.com/drae/expressive-slider-card):

- The slider's split track sets the target temperature. The fill is the heating colour while heating and the idle colour otherwise, with a soft glow while heating.
- A thin mark shows the room temperature, and a faint band shows the room's lowest and highest reading over the last 24 hours.
- A dot marks every degree, with the range's ends written under the track.
- The header reads `Idle · 19.2°` on the left and `18.5° · Auto ⌄` on the right. Tapping the right side opens the mode menu.
- Boost starts from the menu. While it runs, the slider sets the boost temperature and the time left shows under the track.
- When the climate is off, the header says `Paused` or `Away` and the reason shows under the track, from a list of helpers you give it, for example a door-open pause or an away mode.
- Changes stay faded until the climate reports them, since cloud thermostats can take minutes to catch up.

It is a single plain JavaScript file with no dependencies.

## Installation

Add this repository to HACS as a custom repository of type **Dashboard**, or load `expressive-climate-card.js` as a dashboard resource of type **JavaScript module**.

## Example

```yaml
type: custom:expressive-climate-card
entity: climate.thermostat
temperature_entity: sensor.thermostat_current_temperature
min: 12
max: 25
boost:
  entity: binary_sensor.thermostat_boost
  minutes: 60
  temperature: 21
off_reasons:
  - entity: input_boolean.heating_away_suspended
    state: "on"
    status: Away
    label: Heating suspended
    icon: mdi:home-export-outline
  - entity: input_text.thermostat_previous_hvac_mode
    not_state: ""
    status: Paused
    label: Door open
    icon: mdi:door-open
styles:
  card:
    background: transparent
  name:
    size: 14
    weight: 400
```

## Options

| Key | Default | Description |
| --- | --- | --- |
| `entity` | required | A `climate` entity. |
| `name` | friendly name | The name in the header. |
| `temperature_entity` | none | A sensor for the room temperature. Without it the climate's `current_temperature` is used. It's also the source of the 24 h band. A sensor makes that history lookup cheaper. |
| `min`, `max` | `min_temp`, `max_temp` | The slider's range. |
| `step` | `target_temp_step`, else `0.5` | The target's step. |
| `ticks` | `1` | A dot every this many degrees. `false` for none. |
| `history` | `24` | Hours of room temperature behind the band. It's fetched from the recorder once, then hourly, and widened by live readings. `false` for no band. |
| `labels` | `true` | The range's ends under the track. |
| `modes` | the climate's `hvac_modes`, plus `boost` | What the menu offers, in order. `boost` only appears when the climate can boost. |
| `boost` | | `minutes` (default `60`) and `temperature` (default `21`) for a boost started from the menu. `entity` is an optional binary sensor that is on during a boost. Its last change times the countdown. `script` and `sensor` are for [a Hive receiver on Zigbee2MQTT](#boost-on-a-hive-receiver-over-zigbee2mqtt). |
| `off_reasons` | none | While the climate is off, the first entry that matches says why. Each entry takes `entity`, `state` or `not_state`, `status` (the header word in place of `Off`), `label` (shown centred under the track, where the boost's time left goes) and `icon`. |
| `icons` | | Icons for the pip: `heating` (`mdi:fire`), `idle` (`mdi:thermometer`), `boost` (`mdi:fire-alert`) and `off` (`mdi:power`). |
| `glow` | `true` | The glow round the fill while heating. Its look is set under `styles: glow:`. |
| `menu_items` | none | Extra rows at the foot of the mode menu, under a separator line. Each takes `name`, optional `info` (grey text on the right) and `tap_action`, for example `navigate` to `#heating-schedule` to open a schedule pop-up. |
| `tap_action` | `more-info` | Tapping the name or the pip. |
| `hold_action` | `more-info` | Holding the pip. Holding the slider does nothing, so a press that misses a drag never opens a dialog or moves the target. |
| `double_tap_action` | `none` | Double tapping the slider. When set, a single tap waits 250 ms before setting the value. |
| `styles` | | See [Styles](#styles). |

## Behaviour

- **Target:** a drag sends `climate.set_temperature` when you let go, and a tap on the track jumps there. Arrow keys step, then send 600 ms after the last press. Nothing can be set while off.
- **Waiting for the thermostat:** a requested target or mode stays faded, with `Updating…` in the status, until the climate reports it or 3 minutes pass. Some thermostats report a frost-protection target (such as 7°) for a poll or two after waking from off. A target outside the range is ignored and the last good one stays. A card that loads during such a reading looks back up to 48 hours in the recorder for the last good target, and shows `–` if it finds none.
- **Modes:** the menu calls `climate.set_hvac_mode`. Picking a mode during a boost ends the boost first.
- **Boost** follows the integration the climate entity belongs to, so the same config keeps working when a thermostat moves from Hive to Zigbee2MQTT:
  - **Hive:** `hive.boost_heating_on` with `time_period` and `temperature`, and `hive.boost_heating_off` to stop. `boost.script` and `boost.sensor` are ignored.
  - **Any other integration, with `boost.script` and `boost.sensor` in place:** the [receiver's own boost](#boost-on-a-hive-receiver-over-zigbee2mqtt).
  - **Otherwise:** the climate's `boost` preset, if it has one.

## Boost on a Hive receiver over Zigbee2MQTT

> Heating only (SLR1, SLR1b, SLR1c, SLR1d). So far this is tested against a simulated receiver, not a real one.

```yaml
boost:
  minutes: 60
  temperature: 21
  script: script.heating_receiver_boost
  sensor: sensor.heating_receiver
```

A Hive receiver only takes a boost's length in one message, in a set order, while nothing else is holding its temperature. Sometimes it still drops the length, and the boost then has no end. So the automations below:

1. Go to the schedule first if the receiver is on manual or already boosting.
2. Send the mode, length, hold and temperature together, in that order.
3. Read each one back. If anything is wrong, go back to the schedule and try again, up to three times.
4. Check 90 seconds later that the time left is counting down.
5. Every minute, end any boost that has run 3 minutes past its time. This also covers a Home Assistant restart.

Good to know:

- After a boost the receiver goes to its schedule, even if it was on manual before. Boost isn't offered while the heating is off, because the schedule would take over afterwards.
- A boost is 5 to 360 minutes. While it runs, the slider changes its temperature and the time left stays the same.
- `mqtt.publish` is for admins only, even from a script, so the script fires an event and an automation does the publishing.

Replace `Hive receiver` with your receiver's name in Zigbee2MQTT everywhere:

```yaml
template:
  - triggers:
      - trigger: mqtt
        topic: zigbee2mqtt/Hive receiver
    conditions:
      - condition: template
        value_template: "{{ (trigger.payload_json | default({}, true)).system_mode is defined }}"
    sensor:
      - name: Heating receiver
        unique_id: heating_receiver
        icon: mdi:radiator
        # schedule, manual, boost or off. Manual is a hold with no end, which Zigbee2MQTT reports as null.
        state: >-
          {% set p = trigger.payload_json %}
          {% if p.system_mode == 'off' %}off
          {% elif p.system_mode == 'emergency_heating' %}boost
          {% elif p.temperature_setpoint_hold | default(false) in [true, 1]
                and p.temperature_setpoint_hold_duration | default(none) is none %}manual
          {% else %}schedule{% endif %}
        attributes:
          hold: "{{ trigger.payload_json.temperature_setpoint_hold | default(false) in [true, 1] }}"
          duration: "{{ trigger.payload_json.temperature_setpoint_hold_duration | default(none) }}"
          target: "{{ trigger.payload_json.occupied_heating_setpoint | default(none) }}"
          # The count repeats in every message until it's read again, so only a new count moves the end.
          ends: >-
            {% set d = trigger.payload_json.temperature_setpoint_hold_duration | default(none) %}
            {% set was = state_attr('sensor.heating_receiver', 'ends') if is_state('sensor.heating_receiver', 'boost') else none %}
            {% if trigger.payload_json.system_mode != 'emergency_heating' %}{{ none }}
            {% elif was and (d is none or d == state_attr('sensor.heating_receiver', 'duration')) %}{{ was }}
            {% else %}{{ (now() + timedelta(minutes=[d | int(1), 1] | max)).isoformat() }}{% endif %}

script:
  heating_receiver_boost:
    alias: Heating receiver boost
    description: Start a boost, or stop it with 0 minutes.
    mode: queued
    fields:
      minutes:
        description: 5 to 360, or 0 to stop
      temperature:
        description: 5 to 32
    sequence:
      - event: heating_receiver_boost
        event_data:
          minutes: "{{ minutes | int(0) }}"
          temperature: "{{ temperature | default(0) | float(0) }}"
  heating_receiver_resume:
    alias: Heating receiver back to schedule
    description: Used by the automations. Sends and checks until the receiver is on its schedule.
    mode: single
    max_exceeded: silent
    sequence:
      - repeat:
          sequence:
            - action: mqtt.publish
              data:
                topic: zigbee2mqtt/Hive receiver/set
                payload: '{"system_mode": "heat", "temperature_setpoint_hold": false}'
            - delay: 3
            - action: mqtt.publish
              data:
                topic: zigbee2mqtt/Hive receiver/get
                payload: '{"system_mode": ""}'
            - delay: 1
            - action: mqtt.publish
              data:
                topic: zigbee2mqtt/Hive receiver/get
                payload: '{"temperature_setpoint_hold": ""}'
            - delay: 2
          until:
            - condition: template
              value_template: >-
                {{ repeat.index >= 4 or (not is_state('sensor.heating_receiver', 'boost')
                   and not state_attr('sensor.heating_receiver', 'hold')) }}

automation:
  - id: heating_receiver_boost
    alias: Heating receiver boost
    mode: restart
    triggers:
      - trigger: event
        event_type: heating_receiver_boost
    variables:
      minutes: "{{ trigger.event.data.minutes | int(0) }}"
      temperature: "{{ trigger.event.data.temperature | float(0) }}"
    actions:
      - if:
          - condition: template
            value_template: "{{ minutes == 0 }}"
        then:
          - action: script.heating_receiver_resume
          - stop: Boost stopped
      - condition: template
        value_template: >-
          {{ 5 <= minutes <= 360 and 5 <= temperature <= 32
             and states('sensor.heating_receiver') in ['schedule', 'manual', 'boost'] }}
      # A stop still being checked could undo the new boost.
      - wait_template: "{{ is_state('script.heating_receiver_resume', 'off') }}"
        timeout: 40
      - repeat:
          sequence:
            - if:
                - condition: template
                  value_template: >-
                    {{ is_state('sensor.heating_receiver', 'boost') or state_attr('sensor.heating_receiver', 'hold') }}
              then:
                - action: script.heating_receiver_resume
            - action: mqtt.publish
              data:
                topic: zigbee2mqtt/Hive receiver/set
                payload: >-
                  {{ {'system_mode': 'emergency_heating', 'temperature_setpoint_hold_duration': minutes,
                      'temperature_setpoint_hold': 1, 'occupied_heating_setpoint': temperature} | to_json }}
            - delay: 3
            - repeat:
                for_each:
                  - system_mode
                  - occupied_heating_setpoint
                  - temperature_setpoint_hold_duration
                sequence:
                  - action: mqtt.publish
                    data:
                      topic: zigbee2mqtt/Hive receiver/get
                      payload: "{{ {repeat.item: ''} | to_json }}"
                  - delay: 1
            - delay: 1
          until:
            - condition: template
              value_template: >-
                {{ repeat.index >= 3 or (is_state('sensor.heating_receiver', 'boost')
                   and 1 <= state_attr('sensor.heating_receiver', 'duration') | int(0) <= minutes
                   and state_attr('sensor.heating_receiver', 'target') | float(0) == temperature) }}
      - if:
          - condition: template
            value_template: >-
              {{ is_state('sensor.heating_receiver', 'boost')
                 and 1 <= state_attr('sensor.heating_receiver', 'duration') | int(0) <= minutes
                 and state_attr('sensor.heating_receiver', 'target') | float(0) == temperature }}
        then:
          - delay: 90
          - action: mqtt.publish
            data:
              topic: zigbee2mqtt/Hive receiver/get
              payload: '{"temperature_setpoint_hold_duration": ""}'
          - delay: 2
          - if:
              - condition: template
                value_template: >-
                  {{ not is_state('sensor.heating_receiver', 'boost')
                     or 0 <= state_attr('sensor.heating_receiver', 'duration') | int(-1) < minutes }}
            then:
              - stop: Boost running, or already ended
      - action: script.heating_receiver_resume
      - action: persistent_notification.create
        data:
          notification_id: heating_receiver_boost
          title: Heating boost
          message: The receiver didn't take the boost, so the heating is back on its schedule.

  - id: heating_receiver_boost_overrun
    alias: Heating receiver boost overrun
    mode: single
    max_exceeded: silent
    triggers:
      - trigger: time_pattern
        minutes: "/1"
    conditions:
      - condition: state
        entity_id: sensor.heating_receiver
        state: boost
      - condition: template
        value_template: >-
          {{ now() > (state_attr('sensor.heating_receiver', 'ends') | as_datetime(now())) + timedelta(minutes=3) }}
    actions:
      - action: mqtt.publish
        data:
          topic: zigbee2mqtt/Hive receiver/get
          payload: '{"system_mode": ""}'
      - delay: 3
      - condition: state
        entity_id: sensor.heating_receiver
        state: boost
      - action: script.heating_receiver_resume
```

## Styles

`card: background: transparent` (or `none`) drops the card's background, border and shadow and tightens its padding to `4px 0 8px`, for stacking inside another card. A `padding` in the same block still applies.

Each block styles one element, and the keys are CSS properties. `size`, `weight` and `colour` are short for `font-size`, `font-weight` and `color`, and bare numbers become px. This is the same scheme as expressive-slider-card.

Elements: `card`, `header`, `name`, `status`, `value`, `track`, `fill`, `empty`, `handle`, `bubble`, `pip`, `icon`, `band`, `mark` (the room temperature), `labels`, `boost` (the time left), `menu` and `glow`.

- **`track`** also takes `height`, `radius`, `inner-radius`, `gap`, `handle-width`, `tile` (the colour the empty part is mixed from), `heating` and `idle` (the fill colours).
- **`pip`** takes `size`, and `background`: a number is the % of the fill colour mixed with black (default `80`, as the slider), anything else is a fixed colour.
- **`glow`** takes `gap`, `softness`, `strength`, `edge`, `edge_width` and `drag`.

## Licence

BSD 3-Clause. See [LICENSE](LICENSE).
