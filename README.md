# Expressive Climate Card

A thermostat card for Home Assistant in the style of [expressive-slider-card](https://github.com/drae/expressive-slider-card):

- The slider's split track sets the target temperature. The fill is the heating colour while heating and the idle colour otherwise, with a soft glow while heating.
- A thin mark shows the room temperature, and a faint band shows the room's lowest and highest reading over the last 24 hours.
- A dot marks every degree, with the range's ends written under the track.
- The header reads `Idle · 19.2°` on the left and `18.5° · Auto ⌄` on the right. Tapping the right side opens the mode menu.
- Boost has its own section in the menu, below the modes, and starts for the time and temperature beside it. The arrow opens − and + for both; closing the menu puts them back to the configured ones. While it runs, the slider sets the boost temperature and the time left shows under the track.
- When the climate is off, the header says `Paused` or `Away` and the reason shows under the track, from a list of helpers you give it, for example a door-open pause or an away mode.
- While the heating runs early to be warm on time, `Ready by 08:00` shows under the track. A boost or an off reason takes its place.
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
| `boost` | | `minutes` (default `60`) and `temperature` (default `21`) for a boost started from the menu. `entity` is an optional binary sensor that is on during a boost. Its last change times the countdown. `script` and `sensor` are for [a Hive receiver on Zigbee2MQTT](#a-hive-receiver-on-zigbee2mqtt). |
| `off_reasons` | none | While the climate is off, the first entry that matches says why. Each entry takes `entity`, `state` or `not_state`, `status` (the header word in place of `Off`), `label` (shown centred under the track, where the boost's time left goes) and `icon`. |
| `ready_by` | none | A sensor with a timestamp while the heating is running early for that time, and no valid time otherwise. Shows `Ready by` and the time under the track, unless a boost is running or the climate is off. |
| `icons` | | Icons for the pip: `heating` (`mdi:fire`), `idle` (`mdi:thermometer`), `boost` (`mdi:fire-alert`) and `off` (`mdi:power`). |
| `glow` | `true` | The glow round the fill while heating. Its look is set under `styles: glow:`. |
| `menu_items` | none | Extra rows at the foot of the menu, under a separator line. A row whose `entity` doesn't exist is left out. Each takes `name`, optional `info` (grey text on the right) and `tap_action`, or an `entity` that a tap toggles, such as an `input_boolean` that turns pre-heating on and off. An on/off entity gets a tick box, and the menu stays open. With `tap_action`, `navigate` to `#heating-schedule` opens a schedule pop-up, for example. |
| `tap_action` | `more-info` | Tapping the name or the pip. |
| `hold_action` | `more-info` | Holding the pip. Holding the slider does nothing, so a press that misses a drag never opens a dialog or moves the target. |
| `double_tap_action` | `none` | Double tapping the slider. When set, a single tap waits 250 ms before setting the value. |
| `styles` | | See [Styles](#styles). |

## Behaviour

- **Target:** a drag sends `climate.set_temperature` when you let go, and a tap on the track jumps there. Arrow keys step, then send 600 ms after the last press. Nothing can be set while off.
- **Waiting for the thermostat:** a requested target or mode stays faded, with `Updating…` in the status, until the climate reports it or 3 minutes pass. Some thermostats report a frost-protection target (such as 7°) for a poll or two after waking from off. A target outside the range is ignored and the last good one stays. A card that loads during such a reading looks back up to 48 hours in the recorder for the last good target, and shows `–` if it finds none.
- **Modes:** the menu calls `climate.set_hvac_mode`. Picking a mode during a boost ends the boost first, except on a Hive receiver over Zigbee2MQTT, where the mode replaces it.
- **Boost** follows the integration the climate entity belongs to, so the same config keeps working when a thermostat moves from Hive to Zigbee2MQTT:
  - **Hive:** `hive.boost_heating_on` with `time_period` and `temperature`, and `hive.boost_heating_off` to stop. `boost.script` and `boost.sensor` are ignored.
  - **Any other integration, with `boost.script` and `boost.sensor` in place:** the [receiver's own boost](#a-hive-receiver-on-zigbee2mqtt).
  - **Otherwise:** the climate's `boost` preset, if it has one.

## A Hive receiver on Zigbee2MQTT

> Heating only (SLR1, SLR1b, SLR1c, SLR1d). So far this is tested against simulated receivers, not a real one.

A Hive receiver doesn't take modes the way other thermostats do. It reports `heat` for both its schedule and manual, and boost and manual only work as several fields sent in a set order. Zigbee2MQTT's own climate entity can't do that, so the package below adds one that can:

| Climate entity | Receiver |
| --- | --- |
| `auto` | its own schedule |
| `heat` | manual: holds the target until you change mode |
| `off` | off, with frost protection |
| preset `boost` | boost, 60 minutes at 21° unless started from the card |

Cards, automations and voice assistants use it like any other thermostat, as users who aren't admins too. Point the card at it:

```yaml
type: custom:expressive-climate-card
entity: climate.heating_receiver
temperature_entity: sensor.heating_receiver_temperature
boost:
  minutes: 60
  temperature: 21
  script: script.heating_receiver_boost
  sensor: sensor.heating_receiver
```

- `sensor.heating_receiver_temperature` and `sensor.heating_receiver_target` hold the room temperature and the target, for graphs and automations. While the heating is off the target is 1°.
- Every change is read back from the receiver and sent again if it didn't take. If it still hasn't after a few tries, a notification says so.
- On `auto`, a new target lasts until the schedule's next change. A scheduled off shows as a snowflake.
- `heat` starts at the last target the receiver had.
- A boost is 5 to 360 minutes. While it runs, a new target changes its temperature and the time left stays the same.
- After a boost the receiver goes to its schedule, even if it was on `heat` before. Boost isn't offered while the heating is off, because the schedule would take over afterwards.
- A receiver sometimes loses a boost's length and would then boost for good. That's checked at the start and again after 90 seconds, and any boost 3 minutes past its time is ended, also after a Home Assistant restart.

Put this in a [package](https://www.home-assistant.io/docs/configuration/packages/) and replace `Hive receiver` with your receiver's name in Zigbee2MQTT everywhere. Then disable Zigbee2MQTT's own climate entity for the receiver.

```yaml
mqtt:
  - climate:
      name: Heating receiver
      unique_id: heating_receiver_climate
      modes:
        - auto
        - heat
        - "off"
      preset_modes:
        - boost
      min_temp: 5
      max_temp: 32
      temp_step: 0.5
      temperature_unit: C
      mode_command_topic: heating_receiver/mode/set
      preset_mode_command_topic: heating_receiver/preset/set
      temperature_command_topic: heating_receiver/temperature/set
      mode_state_topic: zigbee2mqtt/Hive receiver
      # Manual is a hold with no end, which Zigbee2MQTT reports as null. A boost ends in the schedule.
      mode_state_template: >-
        {% if value_json.system_mode is not defined %}None
        {%- elif value_json.system_mode == 'off' %}off
        {%- elif value_json.system_mode != 'emergency_heating' and value_json.temperature_setpoint_hold | default(false) in [true, 1]
              and value_json.temperature_setpoint_hold_duration | default(none) is none %}heat
        {%- else %}auto{% endif %}
      preset_mode_state_topic: zigbee2mqtt/Hive receiver
      preset_mode_value_template: "{{ 'boost' if value_json.system_mode | default('') == 'emergency_heating' else 'none' }}"
      temperature_state_topic: zigbee2mqtt/Hive receiver
      temperature_state_template: "{{ value_json.occupied_heating_setpoint | default(none) }}"
      current_temperature_topic: zigbee2mqtt/Hive receiver
      current_temperature_template: "{{ value_json.local_temperature | default(none) }}"
      action_topic: zigbee2mqtt/Hive receiver
      action_template: "{{ 'heating' if value_json.running_state | default('') == 'heat' else 'idle' }}"
  - sensor:
      name: Heating receiver temperature
      unique_id: heating_receiver_temperature
      device_class: temperature
      state_class: measurement
      unit_of_measurement: "°C"
      state_topic: zigbee2mqtt/Hive receiver
      value_template: "{{ value_json.local_temperature | default(none) }}"
  - sensor:
      name: Heating receiver target
      unique_id: heating_receiver_target_temperature
      device_class: temperature
      state_class: measurement
      unit_of_measurement: "°C"
      state_topic: zigbee2mqtt/Hive receiver
      value_template: "{{ value_json.occupied_heating_setpoint | default(none) }}"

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
        # schedule, manual, boost or off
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
          # The last target that wasn't off or a boost, for going to manual.
          last_target: >-
            {% set t = trigger.payload_json.occupied_heating_setpoint | default(0) | float(0) %}
            {% if t >= 5 and trigger.payload_json.system_mode != 'emergency_heating' %}{{ t }}
            {% else %}{{ state_attr('sensor.heating_receiver', 'last_target') }}{% endif %}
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
      # mqtt.publish is for admins only, even from a script. An automation started by an event isn't bound by that.
      - event: heating_receiver_boost
        event_data:
          minutes: "{{ minutes | int(0) }}"
          temperature: "{{ temperature | default(0) | float(0) }}"
  heating_receiver_set:
    alias: Heating receiver set mode
    description: Used by the automations. Puts the receiver on schedule, manual or off, and checks that it took.
    mode: restart
    fields:
      to:
        description: schedule, manual or off
      temperature:
        description: The target for manual
    sequence:
      - repeat:
          sequence:
            - choose:
                - conditions:
                    - condition: template
                      value_template: "{{ to == 'off' }}"
                  sequence:
                    - action: mqtt.publish
                      data:
                        topic: zigbee2mqtt/Hive receiver/set
                        payload: '{"system_mode": "off", "temperature_setpoint_hold": false, "occupied_heating_setpoint": 1}'
                - conditions:
                    - condition: template
                      value_template: "{{ to == 'manual' }}"
                  sequence:
                    # The receiver only takes a hold's length when the hold starts.
                    - if:
                        - condition: template
                          value_template: "{{ state_attr('sensor.heating_receiver', 'hold') }}"
                      then:
                        - action: mqtt.publish
                          data:
                            topic: zigbee2mqtt/Hive receiver/set
                            payload: '{"system_mode": "heat", "temperature_setpoint_hold": false}'
                        - delay: 2
                    # 65535 is no end. Zigbee2MQTT refuses it by name, so it goes as a plain attribute write.
                    - action: mqtt.publish
                      data:
                        topic: zigbee2mqtt/Hive receiver/set
                        payload: >-
                          {"system_mode": "heat",
                           "write": {"cluster": "hvacThermostat", "payload": {"36": {"value": 65535, "type": 33}}},
                           "temperature_setpoint_hold": true}
                    - delay: 2
                    # Starting a hold resets the target, so it's set afterwards.
                    - action: mqtt.publish
                      data:
                        topic: zigbee2mqtt/Hive receiver/set
                        payload: "{{ {'occupied_heating_setpoint': temperature | float} | to_json }}"
              default:
                - action: mqtt.publish
                  data:
                    topic: zigbee2mqtt/Hive receiver/set
                    payload: '{"system_mode": "heat", "temperature_setpoint_hold": false}'
            - delay: 2
            - repeat:
                for_each:
                  - system_mode
                  - temperature_setpoint_hold
                  - temperature_setpoint_hold_duration
                  - occupied_heating_setpoint
                sequence:
                  - action: mqtt.publish
                    data:
                      topic: zigbee2mqtt/Hive receiver/get
                      payload: "{{ {repeat.item: ''} | to_json }}"
                  - delay: 1
          until:
            - condition: template
              value_template: >-
                {% set r = 'sensor.heating_receiver' %}
                {{ repeat.index >= 4 or (is_state(r, to) and state_attr(r, 'hold') == (to == 'manual')
                   and (to == 'schedule' or state_attr(r, 'target') | float(0) == (1 if to == 'off' else temperature | float(0)))) }}
      - if:
          - condition: template
            value_template: "{{ not is_state('sensor.heating_receiver', to) }}"
        then:
          - action: persistent_notification.create
            data:
              notification_id: heating_receiver_mode
              title: Heating
              message: "The receiver hasn't confirmed the change to {{ to }}. It last reported {{ states('sensor.heating_receiver') }}."
  heating_receiver_target:
    alias: Heating receiver set target
    description: Used by the automations. Sets the target once any mode change is done. A new mode cancels it.
    mode: restart
    fields:
      temperature:
        description: 5 to 32
    sequence:
      - wait_template: "{{ state_attr('automation.heating_receiver', 'current') == 0 }}"
        timeout: 90
      - condition: template
        value_template: "{{ 5 <= temperature <= 32 and states('sensor.heating_receiver') in ['schedule', 'manual', 'boost'] }}"
      - repeat:
          sequence:
            - action: mqtt.publish
              data:
                topic: zigbee2mqtt/Hive receiver/set
                payload: "{{ {'occupied_heating_setpoint': temperature} | to_json }}"
            - delay: 2
            - action: mqtt.publish
              data:
                topic: zigbee2mqtt/Hive receiver/get
                payload: '{"occupied_heating_setpoint": ""}'
            - delay: 2
          until:
            - condition: template
              value_template: "{{ repeat.index >= 3 or state_attr('sensor.heating_receiver', 'target') | float(0) == temperature }}"

automation:
  - id: heating_receiver
    alias: Heating receiver
    mode: restart
    triggers:
      - trigger: event
        event_type: heating_receiver_boost
      - trigger: mqtt
        topic: heating_receiver/mode/set
      - trigger: mqtt
        topic: heating_receiver/preset/set
    variables:
      minutes: "{{ trigger.event.data.minutes | int(0) if trigger.platform == 'event' else 60 }}"
      temperature: "{{ trigger.event.data.temperature | float(0) if trigger.platform == 'event' else 21 }}"
      to: >-
        {% if trigger.platform == 'event' %}{{ 'boost' if minutes > 0 else 'schedule' }}
        {%- elif trigger.topic == 'heating_receiver/mode/set' %}
          {{- {'auto': 'schedule', 'heat': 'manual', 'off': 'off'}.get(trigger.payload, 'nothing') }}
        {%- elif trigger.payload == 'boost' %}boost
        {%- elif is_state('sensor.heating_receiver', 'boost') %}schedule
        {%- else %}nothing{% endif %}
    actions:
      - condition: template
        value_template: "{{ to != 'nothing' }}"
      - action: script.turn_off
        target:
          entity_id:
            - script.heating_receiver_set
            - script.heating_receiver_target
      - if:
          - condition: template
            value_template: "{{ to != 'boost' }}"
        then:
          - action: script.heating_receiver_set
            data:
              to: "{{ to }}"
              temperature: "{{ state_attr('sensor.heating_receiver', 'last_target') | float(18) }}"
          - stop: Mode set
      - condition: template
        value_template: >-
          {{ 5 <= minutes <= 360 and 5 <= temperature <= 32
             and states('sensor.heating_receiver') in ['schedule', 'manual', 'boost'] }}
      - repeat:
          sequence:
            - if:
                - condition: template
                  value_template: >-
                    {{ is_state('sensor.heating_receiver', 'boost') or state_attr('sensor.heating_receiver', 'hold') }}
              then:
                - action: script.heating_receiver_set
                  data:
                    to: schedule
            # The order matters: the length has to be there when the hold starts.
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
          - stop: Boost running
      - action: script.heating_receiver_set
        data:
          to: schedule
      - action: persistent_notification.create
        data:
          notification_id: heating_receiver_boost
          title: Heating boost
          message: The receiver didn't take the boost, so the heating is back on its schedule.

  - id: heating_receiver_target
    alias: Heating receiver target
    mode: restart
    triggers:
      - trigger: mqtt
        topic: heating_receiver/temperature/set
    actions:
      # climate.set_temperature can carry a mode, sent just before; let that one start first.
      - delay:
          milliseconds: 500
      - action: script.heating_receiver_target
        data:
          temperature: "{{ trigger.payload | float(0) }}"

  - id: heating_receiver_boost_guard
    alias: Heating receiver boost guard
    mode: single
    max_exceeded: silent
    triggers:
      - trigger: time_pattern
        minutes: "/1"
      - trigger: state
        entity_id: sensor.heating_receiver
        to: boost
        for:
          seconds: 90
        id: started
    variables:
      # Ends a boost with no length, or one 3 minutes past its time.
      late: >-
        {{ now() > (state_attr('sensor.heating_receiver', 'ends') | as_datetime(now())) + timedelta(minutes=3) }}
    conditions:
      - condition: state
        entity_id: sensor.heating_receiver
        state: boost
      - condition: template
        value_template: "{{ (trigger.id == 'started' or late) and state_attr('automation.heating_receiver', 'current') == 0 }}"
    actions:
      - repeat:
          for_each:
            - system_mode
            - temperature_setpoint_hold_duration
          sequence:
            - action: mqtt.publish
              data:
                topic: zigbee2mqtt/Hive receiver/get
                payload: "{{ {repeat.item: ''} | to_json }}"
            - delay: 1
      - condition: state
        entity_id: sensor.heating_receiver
        state: boost
      - condition: template
        value_template: >-
          {{ state_attr('automation.heating_receiver', 'current') == 0
             and (state_attr('sensor.heating_receiver', 'duration') is none
                  or now() > (state_attr('sensor.heating_receiver', 'ends') | as_datetime(now())) + timedelta(minutes=3)) }}
      - action: script.heating_receiver_set
        data:
          to: schedule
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
