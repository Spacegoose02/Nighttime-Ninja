---
title: Voice assistants
nav_order: 7.2
---

# Add to the list by voice

Say "add milk and eggs to the list" to Siri, Home Assistant or (through Home Assistant) Google, and it lands on your
Nighttime Ninja shopping list. Everyone in the home gets the usual "added to the list" notification.

All of these use one address, `/api/homes/YOUR_HOME_ID/voice`, and a home token.

## Before you start

1. **Make a token.** In Nighttime Ninja go to **Settings → Connections → Home Assistant, AI assistants and automations**,
   name a token (for example "Voice") and copy it. Only home managers can do this. Your home's API address is shown right
   under the token box.
2. **Make sure your phone can reach the server.** At home that's your server's local address. Away from home you need
   remote access, for example a reverse proxy with HTTPS or a VPN such as Tailscale or WireGuard. Use HTTPS whenever the
   request leaves your home network, because the token goes with every request.

Try it from a computer:

```bash
curl -X POST http://YOUR_SERVER:8080/api/homes/YOUR_HOME_ID/voice \
  -H "Authorization: Bearer nnk_your_token_here" \
  -H "Content-Type: application/json" \
  -d '{"text": "add milk and eggs to the list"}'
```

You should get back:

```json
{ "ok": true, "speech": "Added milk and eggs to the list.", "added": ["milk", "eggs"], "list": "Main" }
```

## What you can say

The sentence is sent as said, and Nighttime Ninja works out the items and the list:

| You say | What happens |
| --- | --- |
| "milk" or "add milk" | Milk goes on Main |
| "add milk, eggs and bread to the list" | Three items on Main |
| "put 2 lb chicken thighs on the Costco list" | 2 lb chicken thighs on your Costco list |
| "add bananas to Costco" | Works without the word "list" when you have a list called Costco |
| "we're out of butter" | Butter on Main |
| "add mac and cheese and half and half" | Two items: common foods with "and" in the name stay whole |

"The shopping list", "the grocery list" and "the kitchen list" all mean Main. A list name only needs to match the start
of the real name, so "Costco" finds "Costco run". If no list matches, the items go on Main and the reply says so, so
nothing is lost.

## Siri (iPhone, iPad, Apple Watch, HomePod)

Make a shortcut in the **Shortcuts** app:

1. Tap **+** to start a new shortcut and name it **Add to Kitchen**. The name is what you'll say to Siri.
2. Add **Dictate Text**. (Or use **Ask for Input** with the prompt "What should I add?" if you'd like to type too.)
3. Add **Get Contents of URL** and set:
   - URL: `https://YOUR_SERVER/api/homes/YOUR_HOME_ID/voice`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer nnk_your_token_here`
   - Request Body: **JSON**, with a text field named `text` set to **Dictated Text**
4. Add **Get Dictionary Value**: get the value for `speech` in **Contents of URL**.
5. Add **Speak Text** (or **Show Result**) with **Dictionary Value**.

Now say "Hey Siri, Add to Kitchen", then "milk and eggs". Siri reads back "Added milk and eggs to the list."

Tip: for a list you use a lot, duplicate the shortcut, name it **Add to Costco**, and add a second text field `list` =
`Costco` to the request body. Whatever you say then goes on that list.

## Home Assistant Assist

This works with Assist in the Home Assistant app, voice satellites such as Home Assistant Voice, and Assist on Android
or Wear OS.

### 1. Add the command

In `secrets.yaml`:

```yaml
nighttime_ninja_auth: "Bearer nnk_your_token_here"
```

In `configuration.yaml`:

```yaml
rest_command:
  nighttime_ninja_voice:
    url: http://YOUR_SERVER:8080/api/homes/YOUR_HOME_ID/voice
    method: POST
    headers:
      Authorization: !secret nighttime_ninja_auth
    content_type: "application/json"
    payload: '{{ {"text": text} | to_json }}'

intent_script:
  NighttimeNinjaAdd:
    action:
      - action: rest_command.nighttime_ninja_voice
        data:
          text: "{{ item }}{% if list is defined %} to the {{ list }} list{% endif %}"
        response_variable: result
      - stop: ""
        response_variable: result
    speech:
      text: "{{ action_response.content.speech }}"
```

### 2. Teach Assist the sentences

Create `custom_sentences/en/nighttime_ninja.yaml` in your Home Assistant config folder:

```yaml
language: "en"
intents:
  NighttimeNinjaAdd:
    data:
      - sentences:
          - "add {item} to [the|my|our] [shopping|grocery] list"
          - "put {item} on [the|my|our] [shopping|grocery] list"
          - "(we're|we are|i'm|i am) out of {item}"
      - sentences:
          - "add {item} to [the|my|our] {list} list"
          - "put {item} on [the|my|our] {list} list"
lists:
  item:
    wildcard: true
  list:
    wildcard: true
```

Restart Home Assistant, then say or type "add milk to the list" in Assist. Your custom sentences are checked before Home
Assistant's own, so they win over the built-in Shopping List or To-do lists.

To add from a script or automation instead, call the same command:

```yaml
action: rest_command.nighttime_ninja_voice
data:
  text: "milk and eggs"
```

## Google Assistant and Gemini

Google no longer lets Assistant send what you said to other apps (it ended Conversational Actions in 2023), so there is
no "Hey Google, add milk to Nighttime Ninja". There are two good ways around it, both through Home Assistant.

**Any item, on Android (recommended).** Set up Assist as above, then make Home Assistant your phone's assistant: on
Android open **Settings → Apps → Default apps → Digital assistant app** and pick **Home Assistant**. The assistant
gesture or button now opens Assist, so "add milk and eggs to the Costco list" works. This also works on Wear OS watches
with the Home Assistant app.

**Your usual items, on Google Home speakers.** If you use Home Assistant's Google Assistant integration (or Home
Assistant Cloud), make a script for each staple and expose it to Google. Scripts show up in Google as scenes.

```yaml
script:
  nighttime_ninja_add_milk:
    alias: Add milk to the list
    sequence:
      - action: rest_command.nighttime_ninja_voice
        data:
          text: "milk"
```

Then in the Google Home app make a routine with the starter "we're out of milk" and the action **Adjust Home devices →
Scenes → Add milk to the list**.

## Anything else

Any app or device that can send a web request can use the same address: Tasker, Node-RED, a Stream Deck button and so
on. Send `{"text": "..."}` and, to pick a list without saying it, `"list": "Costco"`. The reply always has:

| Field | What it is |
| --- | --- |
| `ok` | `false` only when nothing could be picked out of the sentence |
| `speech` | A sentence to read back or show |
| `added` | The items as they were heard |
| `list` | The list they went on |

The token can only read and change that one home. If a phone with a token on it is lost, delete the token in Settings.
