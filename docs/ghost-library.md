# Ghost component library — everything in one file

This file is the whole Ghost design as text, for an AI model or a person who cannot open the original. It has four parts:

1. **The library**: the brand book, the design tokens (as a table and as CSS), the complete stylesheet, and for each of the 15 components its rules and its exact HTML.
2. **The screens**: the full HTML of every designed screen (main, usage card, issues list, issues board, settings, plans, new bot, edit bot, voice call, voice call states, interactive states).
3. **New pieces**: parts that appear in the screens but are not in the component stylesheet yet, with their exact values, and the rules for hover, pressed, focus and disabled.
4. **Setup prompts**: the eight original prompts, with full React source, for the components that move.

To build with it: put the two CSS blocks (tokens, then components) in a page, wrap your markup in an element with class `gh`, and copy component markup from below. The look is CSS only; there is no JavaScript in parts 1 to 3. Everything is black and grey; colour appears only on the price chart and the context bar. The voice call bar is grey too: the orb and bars are light grey and End call is the light button.

---

# Part 1 · The library

## Brand book

Ghost is a desktop app for talking to AI bots: a list of bots on the left, the chat in the middle, and a panel of threads and workers on the right. This library is its parts, taken from the "A · Quiet" design, so new screens can be built from the same pieces.

Black and grey. Colour only where the data needs it.

### What is here

- **Tokens**: 26 colours in one dark theme, six text styles, six spacing steps, five corner sizes, one shadow.
- **15 components** as CSS classes in `components/bundle.css`, each with a live preview and a page of rules. There is no script: the classes are the look, and you supply the markup and behaviour.

| Group | Components |
|---|---|
| Actions | Button, IconButton, SendButton |
| Navigation | Switch, BotRow, ThreadList |
| Chat | Message, TodoList, PriceCard, ImageCard, Composer |
| Panels | ContextMeter, NowPlaying, Status |
| Foundations | Icon |

### Using it

1. Load the tokens, then `components/bundle.css`.
2. Wrap what you build in an element with class `gh`. It sets the font, the base size (13px) and the text colour, and clears the browser's own button look.
3. Put it on one of the three grounds: `ground` for the chat, `sidebar` for the left column, `surface` for a card.
4. Copy a component's markup from its preview and change the words.

```html
<div class="gh" style="background: var(--ground)">
  <div class="gh-switch" role="group" aria-label="View">
    <button aria-current="page">Chat</button>
    <button>Issues</button>
  </div>
  <button class="gh-btn">Spawn worker</button>
</div>
```

### Content fundamentals

Ghost talks like a tool, not a host. Labels are short and say what happens.

- **Sentence case, verb first, two words when you can**: "Spawn worker", "Show more", "New chat". Not "Spawn A New Worker", not "Click here to see more".
- **Name the bot, not the feature**: the message box says "Message Mira", not "Type your message".
- **Empty states are one plain sentence**: "No active workers." "Completed workers land here so you can inspect or resume them."
- **Hints are facts**: "Return to send · Shift + Return for a new line".
- **Numbers keep their units and signs**: "175.6K of 200K", "+1,204.60 · 2.1% today", "3 of 4 done".
- **The bot says it in a sentence before it shows a card**: "Bitcoin is at $58,834.75, up 2.1% today. Here's the day so far."
- No exclamation marks, no emoji, no "please".

### Visual foundations

#### Colour

Everything structural is one of ten near-black greys, stepping up in lightness as things come forward: `ground` and `sidebar` behind, `surface` and `raised` for cards, `fill`, `fill-strong` and `fill-active` for controls. Text is `ink`, with `ink-muted` for anything secondary.

There is one light fill, `ink`, and it is spent on three things only: the send ball, the Play button, and the single primary button on a card ("Compact"). If a screen has more than one of these in view per area, something is wrong.

Colour means data, never decoration or brand:

- `up`, `up-line` and `down` belong to the price card. The sign is always written too.
- The five `ctx-` colours belong to the context bar and its key.
- There is no blue anywhere. Do not add an accent colour, a coloured button, or a coloured link.

#### Type

One family, Helvetica Neue (falling back to Helvetica, then Arial), in two weights: 400, and 500 for titles, the selected option and big numbers. Sizes run 11, 12, 13, 15 and 30. 13px is the interface; 15px is the conversation; 30px is the one number a card is about. Nothing is bold, italic, uppercase or letter-spaced out.

#### Shape and space

Corners are generous: 8px on buttons and rows, 20px on cards and bubbles, 24px on the message box, and full pills for switches, chips and round buttons. Spacing is a 4px step from 4 to 24.

Things are separated by a step of grey, not by lines or shadows. The only line is the 1px `line` between the chat and the right panel; the only shadow is `shadow-pop`, for a card that opens over other content.

#### Layout

Three columns: a 232px sidebar on `sidebar`, the chat on `ground` with messages and the message box centred on a 680px column, and a 336px right panel. Cards in the chat are 360px wide at most.

### Iconography

Line icons, 16px, 1.5px stroke, round ends, drawn inline as SVG so they take the text colour. The set of thirteen is on the Icon component. No emoji and no icon fonts. A button that is only an icon always has a spoken label.

### Logo

There is no logo yet. The name is set as plain type: "Ghost" at 15px, weight 500, in `ink`, at the top of the sidebar. Do not draw a mark for it.

### What is not here yet

- **A light theme.** The design is dark only.
- **Hover, pressed and disabled looks.** They were not designed. Keyboard focus is: a 2px `ink` outline.
- **Scripts.** Opening a menu, sending a message, forming a picture: build these yourself.
- **Three states added beyond the design**, each flagged on its component: a to-do that has not started, "Offline", and a price that is down.

---

## Tokens

### Colours (one dark theme)

| Token | Value | Use |
|---|---|---|
| `ground` | `#0E0E10` | App background behind the chat. Text: ink, ink-2, ink-muted. |
| `sidebar` | `#141416` | Left sidebar background. Text: ink, ink-muted. |
| `surface` | `#1A1A1D` | Cards, the message box and the track of a switch. Text: ink, ink-muted, ink-faint. |
| `raised` | `#1F1F23` | The music player card on the sidebar. Text: ink, ink-muted. |
| `fill` | `#222226` | Quiet buttons, the selected row, the user message bubble. Text: ink, ink-muted. |
| `fill-strong` | `#272729` | Chips, the Create pill, the selected time tab. Sits on surface. Text: ink. |
| `fill-active` | `#303034` | The selected segment of a switch, the socket of the send button, done ticks, empty cover art. Text: ink, ink-2. |
| `track` | `#2B2B2E` | The unused part of the context bar and the edge of a popover. Not for text. |
| `ring` | `#3D3D3F` | The idle ring of a spinner and of a to-do that has not started. Not for text. |
| `line` | `#1F1F23` | Hairline between panels, 1px. Not for text. |
| `ink` | `#F2F2F3` | Primary text and icons; also the fill of the one primary button and the send ball. |
| `ink-2` | `#C8C8CC` | Secondary icons and transport controls on ground, sidebar, surface and raised. |
| `ink-muted` | `#9A9AA0` | Secondary text, labels, hints and idle icons on ground, sidebar, surface, raised and fill (4.5:1 or better on each). |
| `ink-faint` | `#8F8F91` | Finished, struck-through to-do text and the cents of a price, on surface only (5.4:1). |
| `ink-icon` | `#B4B4B8` | Status dots and small icon detail. |
| `on-ink` | `#0E0E10` | Text and icons on an ink fill. |
| `paper` | `#E6E6E8` | The page behind a picture while it is being generated. |
| `scrim` | `rgba(26, 26, 29, 0.8)` | The small count pill that sits over a picture. Text: ink. |
| `up` | `#34D17A` | The change figure when a price is up, on surface. Always written with a plus sign, never colour alone. |
| `up-line` | `#1F9D55` | The chart line and its end dot when the price is up. A mark, not text. |
| `down` | `#FF7A4D` | The change figure and the chart line when a price is down, on surface. Always written with a minus sign. Red against green is the source component's pair: the sign carries the meaning for people who cannot tell them apart. |
| `ctx-chat` | `#FF6B6B` | Context bar: chat. Coral in place of the source's blue, because this system has no blue. Always paired with its labelled chip. |
| `ctx-files` | `#D77BF2` | Context bar: files. Always paired with its labelled chip. |
| `ctx-tools` | `#FF7A1A` | Context bar: tools. Always paired with its labelled chip. |
| `ctx-system` | `#FFBE1A` | Context bar: system. Always paired with its labelled chip. |
| `ctx-memory` | `#34C759` | Context bar: memory. Always paired with its labelled chip. |

### Spacing

| Token | Value | Use |
|---|---|---|
| `space-1` | `4px` | Gap between controls in the message box; gap between time tabs. |
| `space-2` | `8px` | Row padding; gap between an icon or dot and its label. |
| `space-3` | `12px` | Button side padding; gap between a to-do mark and its text. |
| `space-4` | `16px` | Card padding. |
| `space-5` | `20px` | Gap between chat messages; side padding of the right panel. |
| `space-6` | `24px` | Padding around the chat; gap between sidebar groups. |

### Corners

| Token | Value | Use |
|---|---|---|
| `radius-sm` | `8px` | Quiet buttons, sidebar rows, avatars, cover art. |
| `radius-md` | `10px` | Thread rows. |
| `radius-lg` | `20px` | Cards, message bubbles, pictures. |
| `radius-xl` | `24px` | The message box. |
| `radius-full` | `999px` | Pills, switches, round buttons, dots. |

### Shadow

| Token | Value | Use |
|---|---|---|
| `shadow-pop` | `0 0 0 1px #2b2b2e, 0 12px 32px rgba(0, 0, 0, 0.5)` | The only shadow: a card that opens over other content, such as the context card above the Usage button. |

### Text styles

Family: `"Helvetica Neue", Helvetica, Arial, sans-serif`

| Style | Size | Line height | Weight | Use |
|---|---|---|---|---|
| `display` | 30px | 32px | 500 | The one big number on a card: a price, a token count. |
| `title` | 15px | 21px | 500 | The app name and a card title. |
| `message` | 15px | 21px | 400 | Chat messages and the message box. |
| `body` | 13px | 18px | 400 | Default interface text. Use weight 500 for row titles and the selected option. |
| `label` | 12px | 17px | 400 | Section labels, hints, small buttons, times. |
| `micro` | 11px | 11px | 500 | The count pill over a picture. Nothing else. |

### Tokens as CSS

```css
:root {
  /* colours */
  --ground: #0E0E10;
  --sidebar: #141416;
  --surface: #1A1A1D;
  --raised: #1F1F23;
  --fill: #222226;
  --fill-strong: #272729;
  --fill-active: #303034;
  --track: #2B2B2E;
  --ring: #3D3D3F;
  --line: #1F1F23;
  --ink: #F2F2F3;
  --ink-2: #C8C8CC;
  --ink-muted: #9A9AA0;
  --ink-faint: #8F8F91;
  --ink-icon: #B4B4B8;
  --on-ink: #0E0E10;
  --paper: #E6E6E8;
  --scrim: rgba(26, 26, 29, 0.8);
  --up: #34D17A;
  --up-line: #1F9D55;
  --down: #FF7A4D;
  --ctx-chat: #FF6B6B;
  --ctx-files: #D77BF2;
  --ctx-tools: #FF7A1A;
  --ctx-system: #FFBE1A;
  --ctx-memory: #34C759;
  /* spacing */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  /* corners */
  --radius-sm: 8px;
  --radius-md: 10px;
  --radius-lg: 20px;
  --radius-xl: 24px;
  --radius-full: 999px;
  /* shadow */
  --shadow-pop: 0 0 0 1px #2b2b2e, 0 12px 32px rgba(0, 0, 0, 0.5);
  /* font */
  --font-sans: "Helvetica Neue", Helvetica, Arial, sans-serif;
}
```

## Component stylesheet

```css
/* Ghost components. Classes only, no script. Every colour, space and corner is a token
   from tokens.json; a number written out here is a control's own size, not a scale step.
   Wrap what you build in an element with class "gh". */
.gh { font-family: var(--font-sans); font-size: 13px; line-height: 1.4; color: var(--ink); }
.gh, .gh *, .gh *::before, .gh *::after { box-sizing: border-box; }
:where(.gh button) { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
:where(.gh :focus-visible) { outline: 2px solid var(--ink); outline-offset: 2px; }

/* layout helper for previews and simple rows */
.gh-stage { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-4); padding: var(--space-4); }
.gh-stage-col { flex-direction: column; align-items: flex-start; flex-wrap: nowrap; }

/* icon */
.gh-icon { flex: none; width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.gh-icon-solid { fill: currentColor; }

/* button */
.gh-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 var(--space-3); border-radius: var(--radius-sm); background: var(--fill); color: var(--ink); font-size: 12px; white-space: nowrap; }
.gh-btn-primary { height: 28px; border-radius: var(--radius-full); background: var(--ink); color: var(--on-ink); font-size: 13px; font-weight: 500; }
.gh-btn-pill { gap: var(--space-2); height: 38px; padding: 0 17px; border-radius: var(--radius-full); background: var(--fill-strong); font-size: 13px; }
.gh-btn-text { padding: 0; background: none; color: var(--ink-muted); }
.gh-btn-menu { padding-right: var(--space-2); }
.gh-btn[aria-expanded="true"] { background: var(--fill-active); }

/* icon button */
.gh-icon-btn { flex: none; width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; border-radius: var(--radius-sm); color: var(--ink-muted); }
.gh-icon-btn-round { border-radius: var(--radius-full); background: var(--fill); }
.gh-icon-btn-ink { color: var(--ink); }
.gh-icon-btn-lg { width: 40px; height: 40px; border-radius: var(--radius-full); }

/* send button: a ball resting in a socket */
.gh-send { flex: none; width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center; border-radius: var(--radius-full); background: var(--fill-active); }
.gh-send-ball { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: var(--radius-full); background: var(--ink); color: var(--on-ink); }
.gh-send-ball .gh-icon { stroke-width: 1.75; }

/* switch: one of two or three views */
.gh-switch { display: inline-flex; gap: 2px; padding: 3px; border-radius: var(--radius-full); background: var(--surface); }
.gh-switch button { height: 28px; padding: 0 14px; border-radius: var(--radius-full); color: var(--ink-muted); }
.gh-switch button[aria-current] { background: var(--fill-active); color: var(--ink); font-weight: 500; }

/* tabs: the quieter switch inside a card */
.gh-tabs { display: flex; gap: var(--space-1); }
.gh-tabs button { flex: 1; height: 32px; border-radius: var(--radius-full); font-size: 12px; font-weight: 500; color: var(--ink-muted); }
.gh-tabs button[aria-pressed="true"] { background: var(--fill-strong); color: var(--ink); }

/* sidebar row */
.gh-rows { display: flex; flex-direction: column; gap: 2px; }
.gh-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: var(--space-2); border-radius: var(--radius-sm); text-align: left; }
.gh-row[aria-current] { background: var(--fill); }
.gh-avatar { flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: var(--radius-sm); background: var(--fill); color: var(--ink-2); font-weight: 500; object-fit: cover; }
.gh-row[aria-current] .gh-avatar { background: var(--fill-active); }
.gh-row-text { display: flex; flex-direction: column; min-width: 0; }
.gh-row-title { font-weight: 500; }
.gh-row-sub { font-size: 12px; color: var(--ink-muted); }

/* section label and thread list */
.gh-section-head { display: flex; align-items: center; justify-content: space-between; min-height: 32px; }
.gh-section-title { margin: 0; font-size: 12px; font-weight: 400; color: var(--ink-muted); }
.gh-threads { display: flex; flex-direction: column; gap: 2px; margin: var(--space-1) -10px 0; }
.gh-thread { display: flex; flex-direction: column; gap: 2px; padding: var(--space-2) 10px; border-radius: var(--radius-md); text-align: left; }
.gh-thread[aria-current] { background: var(--fill); }
.gh-thread-top { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
.gh-thread-title { min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gh-thread-time { flex: none; font-size: 12px; color: var(--ink-muted); }
.gh-thread-preview { font-size: 12px; color: var(--ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gh-more { display: flex; align-items: center; justify-content: center; width: 100%; height: 32px; margin-top: var(--space-1); font-size: 12px; color: var(--ink-muted); }

/* chat */
.gh-chat { display: flex; flex-direction: column; gap: var(--space-5); width: 100%; max-width: 680px; }
.gh-msg-user { align-self: flex-end; max-width: 80%; margin: 0; padding: 10px var(--space-4); border-radius: var(--radius-lg); background: var(--fill); font-size: 15px; }
.gh-msg-bot { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-3); }
.gh-msg-bot p { margin: 0; font-size: 15px; }

/* to-do list: the bot's own plan, read only */
.gh-todo { width: 100%; max-width: 360px; padding: var(--space-3) var(--space-4); border-radius: var(--radius-lg); background: var(--surface); font-size: 14px; letter-spacing: -0.01em; }
.gh-todo-head { display: flex; align-items: center; justify-content: space-between; height: 24px; font-size: 12px; letter-spacing: 0; color: var(--ink-muted); }
.gh-todo ul { list-style: none; margin: 0; padding: 0; }
.gh-todo li { display: flex; align-items: center; gap: var(--space-3); height: 32px; }
.gh-todo-mark { flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: var(--radius-full); }
.gh-todo li[data-state="done"] .gh-todo-mark { background: var(--fill-active); color: var(--ink-2); }
.gh-todo li[data-state="done"] .gh-todo-mark svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round; }
.gh-todo li[data-state="done"] > span:last-child { color: var(--ink-faint); text-decoration: line-through; }
.gh-todo li[data-state="doing"] .gh-todo-mark svg { width: 18px; height: 18px; fill: none; stroke-width: 1.5; }
.gh-todo li[data-state="doing"] .gh-todo-mark circle { stroke: var(--ring); }
.gh-todo li[data-state="doing"] .gh-todo-mark path { stroke: var(--ink); stroke-linecap: round; }
.gh-todo li[data-state="todo"] .gh-todo-mark { box-shadow: inset 0 0 0 1.5px var(--ring); }

/* price card */
.gh-price { width: 100%; max-width: 360px; padding: var(--space-4); border-radius: var(--radius-lg); background: var(--surface); }
.gh-price-value { margin: 0; font-size: 30px; line-height: 1; font-weight: 500; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.gh-price-value span { font-size: 20px; letter-spacing: -0.02em; color: var(--ink-faint); }
.gh-price-move { margin: 9px 0 0; display: flex; align-items: baseline; gap: var(--space-2); font-size: 12px; font-variant-numeric: tabular-nums; color: var(--up); }
.gh-price-move span { color: var(--ink-faint); }
.gh-price-plot { position: relative; margin-top: 22px; padding: 6px 0; color: var(--up-line); }
.gh-price[data-up="false"] .gh-price-move, .gh-price[data-up="false"] .gh-price-plot { color: var(--down); }
.gh-price-plot svg { display: block; width: 100%; height: 92px; overflow: visible; }
.gh-price-plot path { fill: none; stroke: currentColor; stroke-width: 2.1; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.gh-price-dot { position: absolute; right: -4.5px; width: 9px; height: 9px; border-radius: var(--radius-full); background: var(--surface); box-shadow: 0 0 0 2px currentColor; }
.gh-price .gh-tabs { margin-top: var(--space-4); }

/* picture being generated */
.gh-image { position: relative; width: 270px; height: 330px; border-radius: var(--radius-lg); overflow: hidden; background: var(--paper); }
.gh-image > svg, .gh-image > img { display: block; width: 100%; height: 100%; object-fit: cover; }
.gh-image[data-state="forming"] > svg, .gh-image[data-state="forming"] > img { filter: blur(2.4px); }
.gh-image-count { position: absolute; left: 10px; bottom: 10px; display: flex; align-items: center; height: 22px; padding: 0 var(--space-2); border-radius: var(--radius-full); background: var(--scrim); color: var(--ink); font-size: 11px; line-height: 1; font-weight: 500; font-variant-numeric: tabular-nums; }

/* message box */
.gh-composer { width: 100%; max-width: 680px; display: flex; align-items: center; gap: var(--space-1); padding: var(--space-1) var(--space-1) var(--space-1) var(--space-4); border-radius: var(--radius-xl); background: var(--surface); }
.gh-composer:focus-within { box-shadow: 0 0 0 1px var(--ring); }
.gh-composer input { flex: 1; min-width: 0; height: 40px; background: none; border: 0; outline: none; color: var(--ink); font: inherit; font-size: 15px; }
.gh-composer input::placeholder { color: var(--ink-muted); }
.gh-hint { font-size: 12px; color: var(--ink-muted); }

/* context meter */
.gh-meter { width: 296px; padding: var(--space-4); border-radius: var(--radius-lg); background: var(--surface); }
.gh-meter-pop { box-shadow: var(--shadow-pop); }
.gh-meter-head { display: flex; align-items: center; justify-content: space-between; }
.gh-meter-title { margin: 0; font-size: 16px; line-height: 20px; font-weight: 500; letter-spacing: -0.01em; }
.gh-meter-total { display: flex; align-items: baseline; gap: 6px; margin: var(--space-3) 0 var(--space-4); }
.gh-meter-total b { font-size: 30px; line-height: 32px; font-weight: 500; }
.gh-meter-total span { font-size: 13px; color: var(--ink-muted); }
.gh-meter-bar { display: flex; gap: 3px; height: 40px; }
.gh-meter-bar span { flex: 1 1 0; flex-grow: var(--n, 1); min-width: 3px; border-radius: 2px; background: var(--track); }
.gh-meter-bar span:first-child { border-radius: 6px 2px 2px 6px; }
.gh-meter-bar span:last-child { border-radius: 2px 6px 6px 2px; }
.gh-meter-keys { display: flex; flex-wrap: wrap; gap: 6px; margin-top: var(--space-4); }
.gh-chip { display: inline-flex; align-items: center; gap: var(--space-2); height: 32px; padding: 0 var(--space-3); border-radius: var(--radius-full); background: var(--fill-strong); font-size: 13px; }
.gh-chip i { width: 8px; height: 8px; border-radius: 2px; }
.gh-meter [data-kind="chat"] { background: var(--ctx-chat); }
.gh-meter [data-kind="files"] { background: var(--ctx-files); }
.gh-meter [data-kind="tools"] { background: var(--ctx-tools); }
.gh-meter [data-kind="system"] { background: var(--ctx-system); }
.gh-meter [data-kind="memory"] { background: var(--ctx-memory); }

/* music player */
.gh-player { width: 208px; display: flex; flex-direction: column; gap: var(--space-3); padding: 10px; border-radius: calc(var(--radius-sm) + 10px); background: var(--raised); }
.gh-player-meta { display: flex; align-items: center; gap: 10px; }
.gh-player-art { flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: var(--radius-sm); background: var(--fill-active); color: var(--ink-muted); object-fit: cover; }
.gh-player-rail { height: 3px; border-radius: var(--radius-full); background: var(--fill-active); }
.gh-player-rail i { display: block; width: var(--at, 0%); height: 100%; border-radius: inherit; background: var(--ink); }
.gh-player-keys { display: flex; align-items: center; justify-content: center; gap: var(--space-3); }
.gh-player-keys button { width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: var(--radius-full); color: var(--ink-2); }
.gh-player-keys button.gh-player-play { width: 36px; height: 36px; background: var(--ink); color: var(--on-ink); }
.gh-player-keys svg { width: 16px; height: 16px; fill: currentColor; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

/* status */
.gh-status { display: inline-flex; align-items: center; gap: var(--space-2); font-size: 12px; color: var(--ink-muted); }
.gh-status::before { content: ""; width: 6px; height: 6px; border-radius: var(--radius-full); background: var(--ink-icon); }
.gh-status[data-state="off"]::before { background: none; box-shadow: inset 0 0 0 1.5px var(--ink-muted); }
```

---

## Components

### Button  (Actions)

A labelled action. Quiet grey is the default; almost every button in Ghost is this one.

#### Kinds

| Class | Looks like | Use for |
|---|---|---|
| `gh-btn` | grey, 32px, `radius-sm` | The default: "Spawn worker", "Switch". |
| `gh-btn gh-btn-menu` | the same, with an arrow | A button that opens a card or menu: "Usage". Set `aria-expanded`; `true` darkens it to `fill-active`. |
| `gh-btn gh-btn-primary` | light pill, dark text | The one action a card exists for: "Compact". At most one per card. |
| `gh-btn gh-btn-pill` | 38px pill on `fill-strong` | "Create" in the message box. It opens a menu upward. |
| `gh-btn gh-btn-text` | text only, muted | "Show more" under a list. No icon; centre it under the list. |

#### You provide

The label, and for a menu button the `aria-expanded` state.

#### Rules

- Sentence case, verb first, two words at most: "Spawn worker", not "Spawn A New Worker".
- No coloured buttons. Colour in Ghost is for data.
- Hover and disabled looks are not designed yet. Focus shows a 2px `ink` outline.

#### Motion and behaviour

This section is the look only. The moving version is "Create menu" from Bencho: its setup prompt, with full React source, is in Part 4 under "Create menu". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage">
<button class="gh-btn">Spawn worker</button>
<button class="gh-btn">Switch</button>
<button class="gh-btn gh-btn-menu" aria-expanded="false">Usage<svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"></path></svg></button>
<button class="gh-btn gh-btn-menu" aria-expanded="true">Usage<svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"></path></svg></button>
<button class="gh-btn gh-btn-primary">Compact</button>
<button class="gh-btn gh-btn-pill" aria-haspopup="menu" aria-expanded="false"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 24 24" style="stroke-width: 2"><path d="M5 12h14M12 5v14"></path></svg>Create</button>
<button class="gh-btn gh-btn-text">Show more</button>
</div>
```

### IconButton  (Actions)

A 32px button that is only an icon. Plain for toolbar actions, round and filled when it starts something.

#### Kinds

| Class | Use for |
|---|---|
| `gh-icon-btn` | Toolbar actions on the ground: More, Close panel, New bot. Icon in `ink-muted`. |
| `gh-icon-btn gh-icon-btn-round` | Search in the sidebar header. Round, on `fill`. |
| `... gh-icon-btn-round gh-icon-btn-ink` | New chat, beside the Threads label. Same shape, icon in `ink`. |
| `gh-icon-btn gh-icon-btn-lg` | Dictate in the message box: 40px to match the send button. |

#### You provide

One icon from the Icon set, and an `aria-label` that says what the button does ("New chat", not "Plus").

#### Rules

- New chat opens an empty chat and adds its thread to the top of the Threads list.
- Search is drawn shut. It opens into a field in place.

#### Motion and behaviour

This section is the look only. The moving version is "Search" from Bencho: its setup prompt, with full React source, is in Part 4 under "Search". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage">
<button class="gh-icon-btn" aria-label="More"><svg class="gh-icon gh-icon-solid" aria-hidden="true" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button>
<button class="gh-icon-btn" aria-label="Close panel"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
<button class="gh-icon-btn" aria-label="New bot"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"></path></svg></button>
<button class="gh-icon-btn gh-icon-btn-round" aria-label="Search"><svg class="gh-icon" style="width: 14px; height: 14px" aria-hidden="true" viewBox="0 0 18 18"><circle cx="7.6" cy="7.6" r="5.4"></circle><path d="M11.6 11.6 15.4 15.4"></path></svg></button>
<button class="gh-icon-btn gh-icon-btn-round gh-icon-btn-ink" aria-label="New chat"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"></path></svg></button>
<button class="gh-icon-btn gh-icon-btn-lg" aria-label="Dictate"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg></button>
</div>
```

### SendButton  (Actions)

The send control of the message box: a light ball resting in a dark socket, arrow pointing up and right.

#### You provide

Nothing. It always reads "Send" to a screen reader.

#### Rules

- One per message box, at its right end.
- A click sends. In the moving version you can also pull the ball back and let go to send.
- It is the brightest thing in the message box on purpose. Do not add a second light control beside it.

#### Motion and behaviour

This section is the look only. The moving version is "Slingshot" from Bencho: its setup prompt, with full React source, is in Part 4 under "Slingshot". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage">
<button class="gh-send" aria-label="Send"><span class="gh-send-ball" aria-hidden="true"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button>
</div>
```

### Switch  (Navigation)

Picks one of two or three views of the same place: Chat or Issues, Activity or Files.

#### Kinds

| Class | Use for |
|---|---|
| `gh-switch` | A header: a dark rounded track, the chosen segment in `fill-active` with bolder text. Mark it with `aria-current="page"`. |
| `gh-tabs` | Inside a card, where a second track would be too heavy: 1H, 4H, 1D on the price card. Mark the chosen one with `aria-pressed="true"`. |

#### You provide

Two or three short labels, one word each.

#### Rules

- It switches what you are looking at. For on and off, use something else; Ghost has no toggle yet.
- Give the group a label (`role="group"` and `aria-label`).

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage">
<div class="gh-switch" role="group" aria-label="View"><button aria-current="page">Chat</button><button>Issues</button></div>
<div class="gh-switch" role="group" aria-label="Panel"><button aria-current="page">Activity</button><button>Files</button></div>
<div class="gh-tabs" role="group" aria-label="Time window" style="width: 200px"><button aria-pressed="false">1H</button><button aria-pressed="false">4H</button><button aria-pressed="true">1D</button></div>
</div>
```

### BotRow  (Navigation)

One bot in the left sidebar: a 32px avatar, its name, and one line saying what it is.

#### You provide

- The bot's name and a role of two or three words ("Personal assistant").
- An avatar: the bot's own picture or mark in `gh-avatar`, or its first letter when it has none.

#### Rules

- The open bot gets `aria-current="true"`, which gives the row a `fill` background.
- Put rows in a `gh-rows` list on the `sidebar` ground, under a `gh-section-title` label ("Bots").
- Avatars are grey. A bot's own colours belong inside its picture, never on the row.

#### Markup (shown on the `sidebar` background)

```html
<div class="gh gh-stage" style="width: 232px">
<div class="gh-rows" style="width: 100%">
<button class="gh-row" aria-current="true"><svg class="gh-avatar" role="img" aria-label="Mira" viewBox="0 0 32 32"><path d="M10 22 22 21 23 10 13 9" fill="none" stroke="var(--ink-icon)" stroke-width="1.2"></path><circle cx="10" cy="22" r="2.2" fill="var(--ink)"></circle><circle cx="22" cy="21" r="1.4" fill="var(--ink-icon)"></circle><circle cx="23" cy="10" r="1.4" fill="var(--ink-icon)"></circle><circle cx="13" cy="9" r="1.4" fill="var(--ink-icon)"></circle></svg><span class="gh-row-text"><span class="gh-row-title">Mira</span><span class="gh-row-sub">Personal assistant</span></span></button>
<button class="gh-row"><span class="gh-avatar" aria-hidden="true">V</span><span class="gh-row-text"><span class="gh-row-title">Verdia</span><span class="gh-row-sub">Desktop companion</span></span></button>
<button class="gh-row"><span class="gh-avatar" aria-hidden="true">G</span><span class="gh-row-text"><span class="gh-row-title">GPT-chan</span><span class="gh-row-sub">Desktop companion</span></span></button>
</div>
</div>
```

### ThreadList  (Navigation)

The open bot's conversations, in the right panel: a label with a New chat button, the threads, and "Show more".

#### Parts

| Class | What |
|---|---|
| `gh-section-head`, `gh-section-title` | The muted "Threads" label with the round New chat button at its right. |
| `gh-threads` | The list. It is pulled 10px wider than its column so the text lines up with the label. |
| `gh-thread` | One thread: title and time on the first line, a one-line preview of the last message under it. |
| `gh-more` | "Show more", centred, text only. Shows older threads. |

#### You provide

Each thread's title, the last message as its preview, and a short time ("Now", "2h", "Yesterday").

#### Rules

- The open thread gets `aria-current="true"` and a `fill` background, the same way the open bot does.
- Titles and previews are one line each and end in an ellipsis when they do not fit.
- New threads go to the top.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage" style="width: 336px; padding: var(--space-4) var(--space-5)">
<section aria-label="Threads" style="width: 100%">
<div class="gh-section-head"><h2 class="gh-section-title">Threads</h2><button class="gh-icon-btn gh-icon-btn-round gh-icon-btn-ink" aria-label="New chat"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"></path></svg></button></div>
<div class="gh-threads">
<button class="gh-thread" aria-current="true"><span class="gh-thread-top"><span class="gh-thread-title">Bitcoin price</span><span class="gh-thread-time">Now</span></span><span class="gh-thread-preview">Bitcoin is at $58,834.75, up 2.1% today.</span></button>
<button class="gh-thread"><span class="gh-thread-top"><span class="gh-thread-title">Set up a Python project</span><span class="gh-thread-time">2h</span></span><span class="gh-thread-preview">Write a small script and run it</span></button>
<button class="gh-thread"><span class="gh-thread-top"><span class="gh-thread-title">Break down the backlog</span><span class="gh-thread-time">Yesterday</span></span><span class="gh-thread-preview">Spawn a worker for the top task</span></button>
</div>
<button class="gh-more">Show more</button>
</section>
</div>
```

### Message  (Chat)

One turn in the chat. Yours sits in a grey bubble on the right; the bot's is plain text on the left.

#### Parts

| Class | What |
|---|---|
| `gh-chat` | The column of messages: 680px at most, 20px between turns. |
| `gh-msg-user` | Your message: a `fill` bubble, right-aligned, at most 80% of the column. |
| `gh-msg-bot` | The bot's turn: text with no bubble, and any cards it shows (to-do list, price card, picture) stacked under it 12px apart. |

#### You provide

The text. For a bot turn, also the cards it pulls in.

#### Rules

- The bot never gets a bubble. Its cards are the only boxes on its side.
- A bot turn that does work starts with its to-do list, then the answer in a sentence, then the card.
- Name the speaker for screen readers (`aria-label="You said"`, `aria-label="Mira replied"`).

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage">
<div class="gh-chat">
<p class="gh-msg-user" aria-label="You said">What's the price of Bitcoin right now?</p>
<div class="gh-msg-bot" role="group" aria-label="Mira replied"><p>Bitcoin is at $58,834.75, up 2.1% today. Here's the day so far.</p></div>
</div>
</div>
```

### TodoList  (Chat)

The bot's own plan for a request, shown as a message: what it is going to do, ticked off as it goes. People read it; they cannot click it.

#### States

Set `data-state` on each `li`:

| State | Looks like |
|---|---|
| `done` | A round grey tick; the words turn `ink-faint` and are struck through. |
| `doing` | A ring with a bright quarter: the step the bot is on now. |
| `todo` | An empty ring. This state was not in the original design; it is added here so a plan can show steps that have not started. |

#### You provide

The steps, each a short plain sentence starting with a verb, their states, and the count in the header ("2 of 4 done").

#### Rules

- Rows are list items, never buttons or checkboxes. No hover, no "Add task" row.
- Marks are round, not square, so it does not read as a checklist you can tick.
- At most one step is `doing`.
- 360px wide at most.

#### Motion and behaviour

This section is the look only. The moving version is "Checklist" from Bencho: its setup prompt, with full React source, is in Part 4 under "Checklist". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage">
<section class="gh-todo" aria-label="To-do list">
<div class="gh-todo-head"><span>To-do</span><span>2 of 4 done</span></div>
<ul>
<li data-state="done"><span class="gh-todo-mark" aria-hidden="true"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span>Look up the live Bitcoin price</span></li>
<li data-state="done"><span class="gh-todo-mark" aria-hidden="true"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span>Get today's price history</span></li>
<li data-state="doing"><span class="gh-todo-mark" aria-hidden="true"><svg aria-hidden="true" viewBox="0 0 18 18"><circle cx="9" cy="9" r="6.5"></circle><path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5"></path></svg></span><span>Draw the chart</span></li>
<li data-state="todo"><span class="gh-todo-mark" aria-hidden="true"></span><span>Check what moved the price</span></li>
</ul>
</section>
</div>
```

### PriceCard  (Chat)

A price with its change today and a line of the day, shown by the bot under its answer when someone asks what something costs.

#### Parts

| Class | What |
|---|---|
| `gh-price-value` | The price at 30px; the cents in a `span`, smaller and `ink-faint`. |
| `gh-price-move` | The change and percent, then "today" in a `span`. |
| `gh-price-plot` | The line (an SVG path in a 100 by 40 box, stretched to the card) and `gh-price-dot`, the ring at its last point. |
| `gh-tabs` | The time window: 1H, 4H, 1D. |

#### You provide

The price, the change, the points of the line, and where the last point sits (`top` on the dot, in px). Set `data-up="true"` or `"false"` on the card.

#### Rules

- Green when up, red when down: `up` and `up-line`, or `down`. This is the only green and red in Ghost.
- Always write the sign: "+1,204.60" or "−1,204.60". Colour alone does not say which way it went.
- Everything else on the card stays black and grey.
- 360px wide at most. The bot says the price in a sentence first, then shows the card.
- The down example here is the up line turned over, to show the colour. Draw real data.

#### Motion and behaviour

This section is the look only. The moving version is "Pull to refresh" from Bencho: its setup prompt, with full React source, is in Part 4 under "Pull to refresh". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage" style="align-items: flex-start">
<section class="gh-price" data-up="true" aria-label="Bitcoin price">
<p class="gh-price-value">$58,834<span>.75</span></p>
<p class="gh-price-move">+1,204.60 · 2.1%<span>today</span></p>
<div class="gh-price-plot">
<svg role="img" aria-label="Price today" viewBox="0 0 100 40" preserveAspectRatio="none"><path d="M0.00 36.00 C0.51 35.81 2.02 35.19 3.03 34.89 C4.04 34.59 5.05 34.52 6.06 34.22 C7.07 33.91 8.08 33.65 9.09 33.06 C10.10 32.48 11.11 31.34 12.12 30.71 C13.13 30.09 14.14 29.52 15.15 29.31 C16.16 29.11 17.17 29.44 18.18 29.49 C19.19 29.54 20.20 29.44 21.21 29.59 C22.22 29.74 23.23 30.18 24.24 30.39 C25.25 30.59 26.26 31.34 27.27 30.83 C28.28 30.32 29.29 28.44 30.30 27.32 C31.31 26.19 32.32 24.70 33.33 24.09 C34.34 23.47 35.35 23.90 36.36 23.65 C37.37 23.39 38.38 22.83 39.39 22.56 C40.40 22.28 41.41 21.91 42.42 22.01 C43.43 22.11 44.44 23.26 45.45 23.16 C46.46 23.05 47.47 22.63 48.48 21.39 C49.49 20.14 50.51 17.19 51.52 15.69 C52.53 14.19 53.54 13.03 54.55 12.40 C55.56 11.77 56.57 11.63 57.58 11.93 C58.59 12.23 59.60 13.39 60.61 14.20 C61.62 15.00 62.63 16.94 63.64 16.77 C64.65 16.60 65.66 14.14 66.67 13.17 C67.68 12.20 68.69 11.04 69.70 10.95 C70.71 10.87 71.72 12.50 72.73 12.66 C73.74 12.82 74.75 12.30 75.76 11.92 C76.77 11.54 77.78 10.87 78.79 10.38 C79.80 9.88 80.81 9.30 81.82 8.97 C82.83 8.64 83.84 8.57 84.85 8.41 C85.86 8.26 86.87 8.27 87.88 8.04 C88.89 7.81 89.90 7.32 90.91 7.05 C91.92 6.78 92.93 6.70 93.94 6.42 C94.95 6.13 95.96 5.75 96.97 5.35 C97.98 4.94 99.49 4.22 100.00 4.00"></path></svg>
<span class="gh-price-dot" aria-hidden="true" style="top: 10.7px"></span>
</div>
<div class="gh-tabs" role="group" aria-label="Time window"><button aria-pressed="false">1H</button><button aria-pressed="false">4H</button><button aria-pressed="true">1D</button></div>
</section>
<section class="gh-price" data-up="false" aria-label="Bitcoin price">
<p class="gh-price-value">$57,630<span>.15</span></p>
<p class="gh-price-move">−1,204.60 · 2.1%<span>today</span></p>
<div class="gh-price-plot">
<svg role="img" aria-label="Price today" viewBox="0 0 100 40" preserveAspectRatio="none" style="transform: scaleY(-1)"><path d="M0.00 36.00 C0.51 35.81 2.02 35.19 3.03 34.89 C4.04 34.59 5.05 34.52 6.06 34.22 C7.07 33.91 8.08 33.65 9.09 33.06 C10.10 32.48 11.11 31.34 12.12 30.71 C13.13 30.09 14.14 29.52 15.15 29.31 C16.16 29.11 17.17 29.44 18.18 29.49 C19.19 29.54 20.20 29.44 21.21 29.59 C22.22 29.74 23.23 30.18 24.24 30.39 C25.25 30.59 26.26 31.34 27.27 30.83 C28.28 30.32 29.29 28.44 30.30 27.32 C31.31 26.19 32.32 24.70 33.33 24.09 C34.34 23.47 35.35 23.90 36.36 23.65 C37.37 23.39 38.38 22.83 39.39 22.56 C40.40 22.28 41.41 21.91 42.42 22.01 C43.43 22.11 44.44 23.26 45.45 23.16 C46.46 23.05 47.47 22.63 48.48 21.39 C49.49 20.14 50.51 17.19 51.52 15.69 C52.53 14.19 53.54 13.03 54.55 12.40 C55.56 11.77 56.57 11.63 57.58 11.93 C58.59 12.23 59.60 13.39 60.61 14.20 C61.62 15.00 62.63 16.94 63.64 16.77 C64.65 16.60 65.66 14.14 66.67 13.17 C67.68 12.20 68.69 11.04 69.70 10.95 C70.71 10.87 71.72 12.50 72.73 12.66 C73.74 12.82 74.75 12.30 75.76 11.92 C76.77 11.54 77.78 10.87 78.79 10.38 C79.80 9.88 80.81 9.30 81.82 8.97 C82.83 8.64 83.84 8.57 84.85 8.41 C85.86 8.26 86.87 8.27 87.88 8.04 C88.89 7.81 89.90 7.32 90.91 7.05 C91.92 6.78 92.93 6.70 93.94 6.42 C94.95 6.13 95.96 5.75 96.97 5.35 C97.98 4.94 99.49 4.22 100.00 4.00"></path></svg>
<span class="gh-price-dot" aria-hidden="true" style="top: 85.1px"></span>
</div>
<div class="gh-tabs" role="group" aria-label="Time window"><button aria-pressed="false">1H</button><button aria-pressed="false">4H</button><button aria-pressed="true">1D</button></div>
</section>
</div>
```

### ImageCard  (Chat)

A picture the bot is making, shown in the chat while it forms and after it lands.

#### States

| State | Looks like |
|---|---|
| `data-state="forming"` | The picture slightly soft, with `gh-image-count` in the bottom-left corner showing how far along it is ("86%"). |
| no state | The finished picture, edge to edge, nothing over it. |

#### You provide

The picture (an `img` or `svg` as the first child) and, while it forms, the percent.

#### Rules

- 270 by 330, `radius-lg`. The picture covers the frame; it is never squashed.
- The count is the only thing that may sit on a picture. Hold it at 100% for a moment, then remove it.
- In chat the bot starts the run itself; nobody presses Generate.
- The flower here is a placeholder drawing. Point the component at whatever the image model returns.

#### Motion and behaviour

This section is the look only. The moving version is "Generate" from Bencho: its setup prompt, with full React source, is in Part 4 under "Generate". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage" style="align-items: flex-start">
<div class="gh-image" data-state="forming" role="img" aria-label="Generating the picture, 86% done"><svg aria-hidden="true" viewBox="0 0 270 330"><g fill="#0E0E10"><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(12) scale(1.05) translate(-135 -172)" opacity="0.9"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(68) scale(0.92) translate(-135 -172)" opacity="0.55"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(128) scale(1.1) translate(-135 -172)" opacity="0.8"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(186) scale(1.0) translate(-135 -172)" opacity="0.6"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(246) scale(1.12) translate(-135 -172)" opacity="0.85"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(304) scale(0.95) translate(-135 -172)" opacity="0.5"></path><circle cx="135" cy="172" r="24"></circle></g></svg><span class="gh-image-count">86%</span></div>
<div class="gh-image" role="img" aria-label="A flower in black ink"><svg aria-hidden="true" viewBox="0 0 270 330"><g fill="#0E0E10"><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(12) scale(1.05) translate(-135 -172)" opacity="0.9"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(68) scale(0.92) translate(-135 -172)" opacity="0.55"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(128) scale(1.1) translate(-135 -172)" opacity="0.8"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(186) scale(1.0) translate(-135 -172)" opacity="0.6"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(246) scale(1.12) translate(-135 -172)" opacity="0.85"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(304) scale(0.95) translate(-135 -172)" opacity="0.5"></path><circle cx="135" cy="172" r="24"></circle></g></svg></div>
</div>
```

### Composer  (Chat)

The message box at the foot of the chat: where you type, then Create, Dictate and Send, in that order.

#### Parts

| Part | What |
|---|---|
| `gh-composer` | The box: `surface`, `radius-xl`, 680px at most. |
| `input` | The field. Its placeholder names the bot: "Message Mira". |
| Button `gh-btn-pill` | "Create": opens a menu upward, over the chat. |
| IconButton `gh-icon-btn-lg` | Dictate. |
| SendButton | Send, always last. |
| `gh-hint` | One muted line under the box: "Return to send · Shift + Return for a new line". |

#### You provide

The bot's name for the placeholder, and what the Create menu lists.

#### Rules

- One per chat, pinned to the bottom, centred on the same 680px column as the messages.
- Nothing floats over it. The music player and the usage card live in the sidebar for this reason.
- The box shows a thin `ring` edge while you type in it.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage gh-stage-col" style="align-items: center; gap: var(--space-2)">
<div class="gh-composer">
<input aria-label="Message Mira" placeholder="Message Mira">
<button class="gh-btn gh-btn-pill" aria-haspopup="menu" aria-expanded="false"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 24 24" style="stroke-width: 2"><path d="M5 12h14M12 5v14"></path></svg>Create</button>
<button class="gh-icon-btn gh-icon-btn-lg" aria-label="Dictate"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg></button>
<button class="gh-send" aria-label="Send"><span class="gh-send-ball" aria-hidden="true"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button>
</div>
<span class="gh-hint">Return to send · Shift + Return for a new line</span>
</div>
```

### ContextMeter  (Panels)

How full the bot's context is, and with what: a total, one bar cut into five kinds, a key, and Compact. It opens from the Usage button.

#### Parts

| Class | What |
|---|---|
| `gh-meter-head` | "Context" and the one primary button, "Compact". |
| `gh-meter-total` | The amount used at 30px, then "of 200K". |
| `gh-meter-bar` | One `span` per kind, widest first, then one plain span for the room left. Set each width with `--n` (any number in proportion: tokens, thousands). |
| `gh-meter-keys` | A `gh-chip` per kind, each with a dot in that kind's colour. |

Set `data-kind` to `chat`, `files`, `tools`, `system` or `memory` on a segment and on the dot of its chip.

#### You provide

The five amounts, the total and the limit.

#### Rules

- It is the Usage button's card: hidden at rest, shown above the button while the pointer is over the button or the card, kept open by a click. Add `gh-meter-pop` when it floats.
- The Usage button sits at the foot of the left sidebar, beside the connection status.
- The five `ctx-` colours are for this bar and its key only. Every colour has a labelled chip, so nobody has to tell them apart by hue.
- No blue: chat is coral.
- 296px wide. That is wider than the sidebar, so it overlaps the left edge of the chat.

#### Motion and behaviour

This section is the look only. The moving version is "Context meter" from Bencho: its setup prompt, with full React source, is in Part 4 under "Context meter". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `sidebar` background)

```html
<div class="gh gh-stage gh-stage-col" style="gap: var(--space-2)">
<section class="gh-meter gh-meter-pop" aria-label="Context">
<div class="gh-meter-head"><h2 class="gh-meter-title">Context</h2><button class="gh-btn gh-btn-primary">Compact</button></div>
<div class="gh-meter-total"><b>175.6K</b><span>of 200K</span></div>
<div class="gh-meter-bar" aria-hidden="true"><span data-kind="chat" style="--n: 108.6"></span><span data-kind="files" style="--n: 46.1"></span><span data-kind="tools" style="--n: 12.8"></span><span data-kind="system" style="--n: 4.2"></span><span data-kind="memory" style="--n: 3.9"></span><span style="--n: 24.4"></span></div>
<div class="gh-meter-keys"><button class="gh-chip"><i data-kind="chat" aria-hidden="true"></i>Chat</button><button class="gh-chip"><i data-kind="files" aria-hidden="true"></i>Files</button><button class="gh-chip"><i data-kind="tools" aria-hidden="true"></i>Tools</button><button class="gh-chip"><i data-kind="system" aria-hidden="true"></i>System</button><button class="gh-chip"><i data-kind="memory" aria-hidden="true"></i>Memory</button></div>
</section>
<button class="gh-btn gh-btn-menu" aria-expanded="true">Usage<svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"></path></svg></button>
</div>
```

### NowPlaying  (Panels)

A small music control at the foot of the left sidebar, so whatever is playing can be paused or skipped from anywhere in the app.

#### Parts

| Class | What |
|---|---|
| `gh-player-meta` | Cover art in `gh-player-art` (40px), then the track and the artist or album. |
| `gh-player-rail` | How far through the track: set `--at` to a percent. |
| `gh-player-keys` | Previous, Play or Pause, Next. Play is the one light button (`gh-player-play`). |

#### You provide

The track title, a second line, the cover, the position, and the three actions, from Spotify or Apple Music.

#### Rules

- It lives in the sidebar, above the status row. It never floats over the chat and never sits along the bottom of the window: that is where the message box is.
- With no cover, show the music note on `fill-active`. Cover art is the only place the service's colours appear.
- 208px wide: the inside of the 232px sidebar.

#### Motion and behaviour

This section is the look only. The moving version is "Now playing" from Bencho: its setup prompt, with full React source, is in Part 4 under "Now playing". When you use it, take every colour, corner and the font from the tokens above.

#### Markup (shown on the `sidebar` background)

```html
<div class="gh gh-stage">
<section class="gh-player" aria-label="Now playing">
<div class="gh-player-meta"><span class="gh-player-art" aria-hidden="true"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg></span><span class="gh-row-text"><span class="gh-row-title">Cabra Field</span><span class="gh-row-sub">Side B</span></span></div>
<div class="gh-player-rail" aria-hidden="true" style="--at: 25%"><i></i></div>
<div class="gh-player-keys"><button aria-label="Previous"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M19 20 9 12l10-8z"></path><path d="M5 19V5"></path></svg></button><button class="gh-player-play" aria-label="Play"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6.5 4 20 12 6.5 20z"></path></svg></button><button aria-label="Next"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 4l10 8-10 8z"></path><path d="M19 5v14"></path></svg></button></div>
</section>
</div>
```

### Status  (Panels)

One muted line with a dot that says whether Ghost can reach its bots.

#### You provide

The word: "Connected" or "Offline".

#### Rules

- Bottom-left of the sidebar, on the same row as the Usage button.
- The dot is grey when connected and an empty ring when not. The word carries the meaning; there is no green or red here.
- "Offline" was not in the original design; it is added so the component has both states.

#### Markup (shown on the `sidebar` background)

```html
<div class="gh gh-stage">
<span class="gh-status">Connected</span>
<span class="gh-status" data-state="off">Offline</span>
</div>
```

### Icon  (Foundations)

Ghost's icons: thin line drawings at 16px that take the colour of the text around them.

#### How they are drawn

- 16px, on a 16 by 16 grid, 1.5px line, round ends and corners, no fill (`gh-icon`).
- Three are solid because they are shapes, not lines: `previous`, `play`, `next` (and the dots of `more`). Add `gh-icon-solid`.
- `check`, `music` and the three transport icons are drawn on a 24 grid and scaled down.
- Colour comes from the text colour: `ink` when it is the point of the control, `ink-muted` when idle.

#### The set

`search`, `plus`, `close`, `more`, `mic`, `send`, `chevron-up`, `arrow-right`, `check`, `music`, `previous`, `play`, `next`. Copy the `svg` from this preview's source.

#### Rules

- An icon alone on a button needs an `aria-label` on the button; the icon itself is hidden from screen readers.
- No emoji, no filled or two-colour icons, no icon next to "Show more".
- Need one that is not here? Draw it to the same grid and line.

#### Markup (shown on the `ground` background)

```html
<div class="gh gh-stage" style="gap: var(--space-3); color: var(--ink)">
<span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 18 18"><circle cx="7.6" cy="7.6" r="5.4"></circle><path d="M11.6 11.6 15.4 15.4"></path></svg>search</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"></path></svg>plus</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"></path></svg>close</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon gh-icon-solid" aria-hidden="true" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg>more</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg>mic</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg>send</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M4 10l4-4 4 4"></path></svg>chevron-up</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 16 16"><path d="M3 8h10M9 4l4 4-4 4"></path></svg>arrow-right</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg>check</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>music</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon gh-icon-solid" aria-hidden="true" viewBox="0 0 24 24"><path d="M19 20 9 12l10-8z"></path><path d="M5 19V5"></path></svg>previous</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon gh-icon-solid" aria-hidden="true" viewBox="0 0 24 24"><path d="M6.5 4 20 12 6.5 20z"></path></svg>play</span><span style="display: flex; flex-direction: column; align-items: center; gap: var(--space-2); width: 64px; font-size: 12px; color: var(--ink-muted)"><svg class="gh-icon gh-icon-solid" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 4l10 8-10 8z"></path><path d="M19 5v14"></path></svg>next</span>
</div>
```

---

# Part 2 · The screens

Each screen below is complete, static HTML. The screens are written with inline styles holding the literal values (for example `#1A1A1D` where the tokens say `surface`), not with the `gh-` classes; the values are the same. Each one sits on this small reset, and is drawn at the size given.

```css
body{margin:0}
*{box-sizing:border-box}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
input{font:inherit}
input::placeholder{color:#9A9AA0}
```

## Main screen (A · Quiet)

The app as it opens: bots on the left, the chat with Mira in the middle (a to-do list, a price card, a picture being generated, the message box), and the Activity panel with Threads on the right. Drawn at 1440 × 1160.

```html
<div style="display: flex; flex-wrap: wrap; min-height: 100vh; background: #0E0E10; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">

<nav aria-label="Bots" style="flex: 1 1 232px; display: flex; flex-direction: column; gap: 24px; padding: 12px; background: #141416">
<div style="display: flex; align-items: center; justify-content: space-between; height: 32px; padding: 0 8px">
<span style="font-size: 15px; font-weight: 500">Ghost<br></span>
<div style="display: flex; gap: 4px; color: #9A9AA0">
<button aria-label="Search" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7.6" cy="7.6" r="5.4"></circle><path d="M11.6 11.6 15.4 15.4"></path></svg></button>
<button aria-label="New bot" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
</div>
</div>

<div style="display: flex; flex-direction: column; gap: 2px">
<div style="padding: 0 8px 6px; font-size: 12px; color: #9A9AA0">Bots</div>

<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">V</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Verdia</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">G</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">GPT-chan</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
</div>

<section aria-label="Now playing" style="margin-top: auto; display: flex; flex-direction: column; gap: 12px; padding: 10px; border-radius: 18px; background: #1F1F23">
<div style="display: flex; align-items: center; gap: 10px">
<span aria-hidden="true" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #303034; color: #9A9AA0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg></span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Cabra Field</span><span style="font-size: 12px; color: #9A9AA0">Side B</span></span>
</div>
<div aria-hidden="true" style="height: 3px; border-radius: 999px; background: #303034"><div style="width: 25%; height: 100%; border-radius: 999px; background: #F2F2F3"></div></div>
<div style="display: flex; align-items: center; justify-content: center; gap: 12px">
<button aria-label="Previous" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 20 9 12l10-8z"></path><path d="M5 19V5"></path></svg></button>
<button aria-label="Play" style="width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6.5 4 20 12 6.5 20z"></path></svg></button>
<button aria-label="Next" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l10 8-10 8z"></path><path d="M19 5v14"></path></svg></button>
</div>
</section>

<div style="display: flex; flex-direction: column; gap: 10px; padding: 0 8px 4px">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; flex-direction: column"><span style="font-size: 12px; color: #9A9AA0">On your desktop</span><span>GPT-chan</span></span>
<button style="height: 32px; padding: 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Switch</button>
</div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: #B4B4B8"></span>Connected</span>
<button aria-expanded="false" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Usage<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"></path></svg></button>
</div>
</div>
</nav>

<main style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column">
<header style="display: flex; align-items: center; justify-content: space-between; height: 56px; padding: 0 24px">
<div style="display: flex; align-items: center; gap: 20px">
<span style="font-size: 15px; font-weight: 500"><br></span>
<div role="group" aria-label="View" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Issues</button>
</div>
</div>
<button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button>
</header>

<div style="flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; padding: 24px">
<div style="width: 100%; max-width: 680px; display: flex; flex-direction: column; gap: 20px">
<p aria-label="You said" style="align-self: flex-end; max-width: 80%; margin: 0; padding: 10px 16px; border-radius: 20px; background: #222226; font-size: 15px">What's the price of Bitcoin right now?</p>
<div role="group" aria-label="Mira replied" style="display: flex; flex-direction: column; align-items: flex-start; gap: 12px">
<section aria-label="To-do list" style="width: 100%; max-width: 360px; padding: 12px 16px; border-radius: 20px; background: #1A1A1D; font-size: 14px; letter-spacing: -0.01em">
<div style="display: flex; align-items: center; justify-content: space-between; height: 24px; font-size: 12px; letter-spacing: 0; color: #9A9AA0"><span>To-do</span><span>3 of 4 done</span></div>
<ul style="list-style: none; margin: 0; padding: 0">
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="color: #8F8F91; text-decoration: line-through">Look up the live Bitcoin price</span></li>
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="color: #8F8F91; text-decoration: line-through">Get today's price history</span></li>
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="color: #8F8F91; text-decoration: line-through">Draw the chart</span></li>
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle><path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5" stroke="#F2F2F3" stroke-linecap="round"></path></svg><span>Check what moved the price</span></li>
</ul>
</section>
<p style="margin: 8px 0 0; font-size: 15px">Bitcoin is at $58,834.75, up 2.1% today. Here's the day so far.</p>
<section aria-label="Bitcoin price" style="width: 100%; max-width: 360px; padding: 16px; border-radius: 20px; background: #1A1A1D">
<p style="margin: 0; font-size: 30px; line-height: 1; font-weight: 500; letter-spacing: -0.03em; font-variant-numeric: tabular-nums">$58,834<span style="font-size: 20px; letter-spacing: -0.02em; color: #8F8F91">.75</span></p>
<p style="margin: 9px 0 0; display: flex; align-items: baseline; gap: 8px; font-size: 12px; color: #34D17A; font-variant-numeric: tabular-nums">+1,204.60 · 2.1%<span style="color: #8F8F91">today</span></p>
<div style="position: relative; margin-top: 22px; padding: 6px 0">
<svg role="img" aria-label="Bitcoin price today, rising from 57,630 to 58,834" viewBox="0 0 100 40" preserveAspectRatio="none" style="display: block; width: 100%; height: 92px; overflow: visible"><path d="M0.00 36.00 C0.51 35.81 2.02 35.19 3.03 34.89 C4.04 34.59 5.05 34.52 6.06 34.22 C7.07 33.91 8.08 33.65 9.09 33.06 C10.10 32.48 11.11 31.34 12.12 30.71 C13.13 30.09 14.14 29.52 15.15 29.31 C16.16 29.11 17.17 29.44 18.18 29.49 C19.19 29.54 20.20 29.44 21.21 29.59 C22.22 29.74 23.23 30.18 24.24 30.39 C25.25 30.59 26.26 31.34 27.27 30.83 C28.28 30.32 29.29 28.44 30.30 27.32 C31.31 26.19 32.32 24.70 33.33 24.09 C34.34 23.47 35.35 23.90 36.36 23.65 C37.37 23.39 38.38 22.83 39.39 22.56 C40.40 22.28 41.41 21.91 42.42 22.01 C43.43 22.11 44.44 23.26 45.45 23.16 C46.46 23.05 47.47 22.63 48.48 21.39 C49.49 20.14 50.51 17.19 51.52 15.69 C52.53 14.19 53.54 13.03 54.55 12.40 C55.56 11.77 56.57 11.63 57.58 11.93 C58.59 12.23 59.60 13.39 60.61 14.20 C61.62 15.00 62.63 16.94 63.64 16.77 C64.65 16.60 65.66 14.14 66.67 13.17 C67.68 12.20 68.69 11.04 69.70 10.95 C70.71 10.87 71.72 12.50 72.73 12.66 C73.74 12.82 74.75 12.30 75.76 11.92 C76.77 11.54 77.78 10.87 78.79 10.38 C79.80 9.88 80.81 9.30 81.82 8.97 C82.83 8.64 83.84 8.57 84.85 8.41 C85.86 8.26 86.87 8.27 87.88 8.04 C88.89 7.81 89.90 7.32 90.91 7.05 C91.92 6.78 92.93 6.70 93.94 6.42 C94.95 6.13 95.96 5.75 96.97 5.35 C97.98 4.94 99.49 4.22 100.00 4.00" fill="none" stroke="#1F9D55" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path></svg>
<span aria-hidden="true" style="position: absolute; right: -4.5px; top: 10.7px; width: 9px; height: 9px; border-radius: 50%; background: #1A1A1D; box-shadow: 0 0 0 2px #1F9D55"></span>
</div>
<div role="group" aria-label="Time window" style="display: flex; gap: 4px; margin-top: 16px">
<button aria-pressed="false" style="flex: 1; height: 32px; border-radius: 16px; font-size: 12px; font-weight: 500; color: #9A9AA0">1H</button>
<button aria-pressed="false" style="flex: 1; height: 32px; border-radius: 16px; font-size: 12px; font-weight: 500; color: #9A9AA0">4H</button>
<button aria-pressed="true" style="flex: 1; height: 32px; border-radius: 16px; font-size: 12px; font-weight: 500; background: #272729">1D</button>
</div>
</section>
</div>
<p aria-label="You said" style="align-self: flex-end; max-width: 80%; margin: 0; padding: 10px 16px; border-radius: 20px; background: #222226; font-size: 15px">Make me a picture of a flower in black ink</p>
<div role="img" aria-label="Mira is generating the picture, 86% done" style="position: relative; width: 270px; height: 330px; border-radius: 20px; overflow: hidden; background: #E6E6E8">
<svg aria-hidden="true" viewBox="0 0 270 330" style="display: block; width: 100%; height: 100%"><defs><filter id="gen-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4"></feGaussianBlur></filter></defs><g fill="#0E0E10" filter="url(#gen-soft)"><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(12) scale(1.05) translate(-135 -172)" opacity="0.9"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(68) scale(0.92) translate(-135 -172)" opacity="0.55"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(128) scale(1.1) translate(-135 -172)" opacity="0.8"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(186) scale(1.0) translate(-135 -172)" opacity="0.6"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(246) scale(1.12) translate(-135 -172)" opacity="0.85"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(304) scale(0.95) translate(-135 -172)" opacity="0.5"></path><circle cx="135" cy="172" r="24"></circle></g></svg>
<span style="position: absolute; left: 10px; bottom: 10px; display: flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px; background: rgba(26, 26, 29, 0.8); color: #F2F2F3; font-size: 11px; line-height: 1; font-weight: 500; font-variant-numeric: tabular-nums">86%</span>
</div>
</div>
</div>

<div style="padding: 0 24px 16px; display: flex; flex-direction: column; align-items: center; gap: 8px">
<div style="width: 100%; max-width: 680px; display: flex; align-items: center; gap: 4px; padding: 4px 4px 4px 16px; border-radius: 24px; background: #1A1A1D">
<input aria-label="Message Mira" placeholder="Message Mira" style="flex: 1; min-width: 0; height: 40px; background: none; border: 0; outline: none; color: #F2F2F3; font-size: 15px">
<button aria-haspopup="menu" aria-expanded="false" style="flex: none; display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; background: #272729; font-size: 13px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button>
<button aria-label="Dictate" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg></button>
<button aria-label="Send" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303033"><span aria-hidden="true" style="width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button>
</div>
<span style="font-size: 12px; color: #9A9AA0">Return to send · Shift + Return for a new line</span>
</div>
</main>

<aside aria-label="Activity" style="flex: 1 1 336px; display: flex; flex-direction: column; gap: 28px; padding: 0 20px 20px; border-left: 1px solid #1F1F23">
<div style="display: flex; align-items: center; justify-content: space-between; height: 56px; margin-bottom: -28px">
<div role="group" aria-label="Panel" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Activity</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Files</button>
</div>
<button aria-label="Close panel" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>

<section style="display: flex; flex-direction: column; gap: 8px">
<div style="display: flex; align-items: center; justify-content: space-between; min-height: 32px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0">Working</h2>
</div>
<p style="margin: 0; color: #9A9AA0">No active workers.</p>
</section>

<section aria-label="Threads" style="display: flex; flex-direction: column">
<div style="display: flex; align-items: center; justify-content: space-between; min-height: 32px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0">Threads</h2><div style="display: flex; align-items: center; gap: 8px"><button aria-label="New chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button></div>

</div>
<div style="display: flex; flex-direction: column; gap: 2px; margin: 4px -10px 0">
<button aria-current="true" style="display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; text-align: left; background: #222226"><span style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px"><span style="min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Bitcoin price</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #9A9AA0">Now</span></span><span style="font-size: 12px; color: #9A9AA0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Bitcoin is at $58,834.75, up 2.1% today.</span></button>
<button style="display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; text-align: left"><span style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px"><span style="min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Set up a Python project</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #9A9AA0">2h</span></span><span style="font-size: 12px; color: #9A9AA0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Write a small script and run it</span></button>
<button style="display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; text-align: left"><span style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px"><span style="min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Break down the backlog</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #9A9AA0">Yesterday</span></span><span style="font-size: 12px; color: #9A9AA0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Spawn a worker for the top task</span></button>
</div>
<button style="display: flex; align-items: center; justify-content: center; height: 32px; margin-top: 4px; font-size: 12px; color: #9A9AA0">Show more</button>
</section>

<section style="display: flex; flex-direction: column; gap: 8px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">Finished</h2>
<p style="margin: 0; color: #9A9AA0">Completed workers land here so you can inspect or resume them.</p>
</section>
</aside>

</div>
```

## Usage card, open

The Context card shown above the Usage button at the foot of the left sidebar, while the pointer is over the button. Drawn at 328 × 360.

```html
<div style="display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-start; gap: 8px; min-height: 100vh; padding: 16px; background: #141416; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">
<div style="width: 296px">
<section aria-label="Context" style="padding: 16px; border-radius: 20px; background: #1A1A1D; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<div style="display: flex; align-items: center; justify-content: space-between">
<h2 style="margin: 0; font-size: 16px; line-height: 20px; font-weight: 500; letter-spacing: -0.01em">Context</h2>
<button style="height: 28px; padding: 0 12px; border-radius: 999px; background: #F2F2F3; color: #1A1A1D; font-size: 13px; font-weight: 500">Compact</button>
</div>
<div style="display: flex; align-items: baseline; gap: 6px; margin: 12px 0 16px"><span style="font-size: 30px; line-height: 32px; font-weight: 500">175.6K</span><span style="font-size: 13px; color: #9A9AA0">of 200K</span></div>
<div aria-hidden="true" style="display: flex; gap: 3px; height: 40px">
<span style="flex: 108.6 1 0; min-width: 3px; border-radius: 6px 2px 2px 6px; background: #FF6B6B"></span>
<span style="flex: 46.1 1 0; min-width: 3px; border-radius: 2px; background: #D77BF2"></span>
<span style="flex: 12.8 1 0; min-width: 3px; border-radius: 2px; background: #FF7A1A"></span>
<span style="flex: 4.2 1 0; min-width: 3px; border-radius: 2px; background: #FFBE1A"></span>
<span style="flex: 3.9 1 0; min-width: 3px; border-radius: 2px; background: #34C759"></span>
<span style="flex: 24.4 1 0; min-width: 3px; border-radius: 2px 6px 6px 2px; background: #2B2B2E"></span>
</div>
<div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 16px">
<button style="display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 999px; background: #272729; font-size: 13px"><span aria-hidden="true" style="width: 8px; height: 8px; border-radius: 2px; background: #FF6B6B"></span>Chat</button>
<button style="display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 999px; background: #272729; font-size: 13px"><span aria-hidden="true" style="width: 8px; height: 8px; border-radius: 2px; background: #D77BF2"></span>Files</button>
<button style="display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 999px; background: #272729; font-size: 13px"><span aria-hidden="true" style="width: 8px; height: 8px; border-radius: 2px; background: #FF7A1A"></span>Tools</button>
<button style="display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 999px; background: #272729; font-size: 13px"><span aria-hidden="true" style="width: 8px; height: 8px; border-radius: 2px; background: #FFBE1A"></span>System</button>
<button style="display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: 999px; background: #272729; font-size: 13px"><span aria-hidden="true" style="width: 8px; height: 8px; border-radius: 2px; background: #34C759"></span>Memory</button>
</div>
</section>
</div>
<button aria-expanded="true" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #303034; font-size: 12px">Usage<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"></path></svg></button>
</div>
```

## Issues, list view, with Files open

The Chat / Issues switch set to Issues. Issues are grouped as In progress, To do and Done; one To do row is drawn hovered, showing "Spawn worker". Top right: a List / Board switch and "New issue". The right panel is switched from Activity to Files. Drawn at 1440 × 900.

```html
<div style="display: flex; flex-wrap: wrap; min-height: 100vh; background: #0E0E10; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">

<nav aria-label="Bots" style="flex: 1 1 232px; display: flex; flex-direction: column; gap: 24px; padding: 12px; background: #141416">
<div style="display: flex; align-items: center; justify-content: space-between; height: 32px; padding: 0 8px">
<span style="font-size: 15px; font-weight: 500">Ghost<br></span>
<div style="display: flex; gap: 4px; color: #9A9AA0">
<button aria-label="Search" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7.6" cy="7.6" r="5.4"></circle><path d="M11.6 11.6 15.4 15.4"></path></svg></button>
<button aria-label="New bot" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
</div>
</div>

<div style="display: flex; flex-direction: column; gap: 2px">
<div style="padding: 0 8px 6px; font-size: 12px; color: #9A9AA0">Bots</div>

<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">V</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Verdia</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">G</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">GPT-chan</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
</div>

<section aria-label="Now playing" style="margin-top: auto; display: flex; flex-direction: column; gap: 12px; padding: 10px; border-radius: 18px; background: #1F1F23">
<div style="display: flex; align-items: center; gap: 10px">
<span aria-hidden="true" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #303034; color: #9A9AA0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg></span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Cabra Field</span><span style="font-size: 12px; color: #9A9AA0">Side B</span></span>
</div>
<div aria-hidden="true" style="height: 3px; border-radius: 999px; background: #303034"><div style="width: 25%; height: 100%; border-radius: 999px; background: #F2F2F3"></div></div>
<div style="display: flex; align-items: center; justify-content: center; gap: 12px">
<button aria-label="Previous" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 20 9 12l10-8z"></path><path d="M5 19V5"></path></svg></button>
<button aria-label="Play" style="width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6.5 4 20 12 6.5 20z"></path></svg></button>
<button aria-label="Next" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l10 8-10 8z"></path><path d="M19 5v14"></path></svg></button>
</div>
</section>

<div style="display: flex; flex-direction: column; gap: 10px; padding: 0 8px 4px">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; flex-direction: column"><span style="font-size: 12px; color: #9A9AA0">On your desktop</span><span>GPT-chan</span></span>
<button style="height: 32px; padding: 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Switch</button>
</div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: #B4B4B8"></span>Connected</span>
<button aria-expanded="false" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Usage<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"></path></svg></button>
</div>
</div>
</nav>

<main style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column">
<header style="display: flex; align-items: center; justify-content: space-between; height: 56px; padding: 0 24px">
<div style="display: flex; align-items: center; gap: 20px">
<span style="font-size: 15px; font-weight: 500"><br></span>
<div role="group" aria-label="View" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Chat</button>
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Issues</button>
</div>
</div>
<button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button>
</header>

<div style="flex: 1; display: flex; flex-direction: column; align-items: center; padding: 8px 24px 24px">
<div style="width: 100%; max-width: 680px; display: flex; flex-direction: column; gap: 20px">
<div style="display: flex; align-items: center; justify-content: space-between; height: 40px">
<h1 style="margin: 0; display: flex; align-items: baseline; gap: 8px; font-size: 20px; font-weight: 500; letter-spacing: -0.01em">Issues<span style="font-size: 13px; font-weight: 400; letter-spacing: 0; color: #9A9AA0">6 open</span></h1>
<div style="display: flex; align-items: center; gap: 12px">
<div role="group" aria-label="Layout" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="true" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">List</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Board</button>
</div>
<button style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px 0 8px; border-radius: 8px; background: #222226; font-size: 12px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg>New issue</button>
</div>
</div>
<section aria-label="In progress" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center; gap: 8px">In progress<span style="font-variant-numeric: tabular-nums">2</span></h2>
<ul style="list-style: none; margin: 0 -10px; padding: 0; display: flex; flex-direction: column; gap: 2px">
<li><button aria-label="GH-14, Fix the login redirect on mobile, in progress" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle><path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5" stroke="#F2F2F3" stroke-linecap="round"></path></svg><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-14</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Fix the login redirect on mobile</span><span style="flex: none; display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #222226; color: #C8C8CC; font-size: 11px; font-weight: 500">1</span>Worker 1</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">2m</span></button></li>
<li><button aria-label="GH-12, Write tests for the billing export, in progress" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle><path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5" stroke="#F2F2F3" stroke-linecap="round"></path></svg><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-12</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Write tests for the billing export</span><span style="flex: none; display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #222226; color: #C8C8CC; font-size: 11px; font-weight: 500">2</span>Worker 2</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">14m</span></button></li>
</ul>
</section>
<section aria-label="To do" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center; gap: 8px">To do<span style="font-variant-numeric: tabular-nums">4</span></h2>
<ul style="list-style: none; margin: 0 -10px; padding: 0; display: flex; flex-direction: column; gap: 2px">
<li><button aria-label="GH-15, Rate-limit the search endpoint, to do" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left; background: #222226"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-15</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Rate-limit the search endpoint</span><span style="flex: none; display: flex; align-items: center; height: 28px; padding: 0 10px; border-radius: 8px; background: #303034; font-size: 12px">Spawn worker</span></button></li>
<li><button aria-label="GH-16, Update the onboarding copy, to do" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-16</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Update the onboarding copy</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">1h</span></button></li>
<li><button aria-label="GH-17, Move images to the new storage bucket, to do" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-17</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Move images to the new storage bucket</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">3h</span></button></li>
<li><button aria-label="GH-18, Add dark mode to the invoice email, to do" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-18</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Add dark mode to the invoice email</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">Yesterday</span></button></li>
</ul>
</section>
<section aria-label="Done" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center; gap: 8px">Done<span style="font-variant-numeric: tabular-nums">3</span></h2>
<ul style="list-style: none; margin: 0 -10px; padding: 0; display: flex; flex-direction: column; gap: 2px">
<li><button aria-label="GH-11, Upgrade the payments library, done" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-11</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #8F8F91; text-decoration: line-through">Upgrade the payments library</span><span style="flex: none; display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #222226; color: #C8C8CC; font-size: 11px; font-weight: 500">1</span>Worker 1</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">Yesterday</span></button></li>
<li><button aria-label="GH-10, Remove the old settings page, done" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-10</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #8F8F91; text-decoration: line-through">Remove the old settings page</span><span style="flex: none; display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #222226; color: #C8C8CC; font-size: 11px; font-weight: 500">3</span>Worker 3</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">Yesterday</span></button></li>
<li><button aria-label="GH-9, Speed up the dashboard query, done" style="display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="flex: none; width: 44px; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-9</span><span style="flex: 1; min-width: 0; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #8F8F91; text-decoration: line-through">Speed up the dashboard query</span><span style="flex: none; display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #222226; color: #C8C8CC; font-size: 11px; font-weight: 500">1</span>Worker 1</span><span style="flex: none; width: 64px; text-align: right; font-size: 12px; color: #9A9AA0">2d</span></button></li>
</ul>
</section>
</div>
</div>
</main>

<aside aria-label="Files" style="flex: 1 1 336px; display: flex; flex-direction: column; gap: 28px; padding: 0 20px 20px; border-left: 1px solid #1F1F23">
<div style="display: flex; align-items: center; justify-content: space-between; height: 56px; margin-bottom: -28px">
<div role="group" aria-label="Panel" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Activity</button>
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Files</button>
</div>
<button aria-label="Close panel" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>

<section aria-label="From this thread" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">From this thread</h2>
<ul style="list-style: none; margin: 4px -10px 0; padding: 0; display: flex; flex-direction: column; gap: 2px">
<li><button aria-current="true" style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left; background: #222226"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #303034; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"></rect><circle cx="6" cy="6.5" r="1"></circle><path d="M3 11.5l3.5-3 2.5 2 2-1.5 2.5 2.5"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">flower.png</span><span style="font-size: 12px; color: #9A9AA0">Picture · 1.2 MB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Now</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"></rect><path d="M2.5 6.5h11M6.5 3v10"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">bitcoin-today.csv</span><span style="font-size: 12px; color: #9A9AA0">Table · 14 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Now</span></button></li>
</ul>
</section>

<section aria-label="Workspace" style="display: flex; flex-direction: column">
<div style="display: flex; align-items: center; justify-content: space-between; min-height: 32px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0">Workspace</h2>
<button aria-label="Add file" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
</div>
<ul style="list-style: none; margin: 4px -10px 0; padding: 0; display: flex; flex-direction: column; gap: 2px">
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.4l1.5 1.5h5.1A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">src</span><span style="font-size: 12px; color: #9A9AA0">Folder · 24 items</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">2h</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.4l1.5 1.5h5.1A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">docs</span><span style="font-size: 12px; color: #9A9AA0">Folder · 6 items</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Yesterday</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5l3 3v8H4z"></path><path d="M9 2.5v3h3"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">README.md</span><span style="font-size: 12px; color: #9A9AA0">Text · 3 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">2h</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5l3 3v8H4z"></path><path d="M9 2.5v3h3"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">notes.md</span><span style="font-size: 12px; color: #9A9AA0">Text · 1 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Yesterday</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"></rect><path d="M2.5 6.5h11M6.5 3v10"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">backlog.csv</span><span style="font-size: 12px; color: #9A9AA0">Table · 8 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">2d</span></button></li>
</ul>
<button style="display: flex; align-items: center; justify-content: center; height: 32px; margin-top: 4px; font-size: 12px; color: #9A9AA0">Show more</button>
</section>
</aside>

</div>
```

## Issues, board view

The same issues with the List / Board switch set to Board: three columns of cards. The Files panel is the same as in the list view. Drawn at 1440 × 900.

```html
<div style="display: flex; flex-wrap: wrap; min-height: 100vh; background: #0E0E10; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">

<nav aria-label="Bots" style="flex: 1 1 232px; display: flex; flex-direction: column; gap: 24px; padding: 12px; background: #141416">
<div style="display: flex; align-items: center; justify-content: space-between; height: 32px; padding: 0 8px">
<span style="font-size: 15px; font-weight: 500">Ghost<br></span>
<div style="display: flex; gap: 4px; color: #9A9AA0">
<button aria-label="Search" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7.6" cy="7.6" r="5.4"></circle><path d="M11.6 11.6 15.4 15.4"></path></svg></button>
<button aria-label="New bot" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
</div>
</div>

<div style="display: flex; flex-direction: column; gap: 2px">
<div style="padding: 0 8px 6px; font-size: 12px; color: #9A9AA0">Bots</div>

<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">V</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Verdia</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">G</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">GPT-chan</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
</div>

<section aria-label="Now playing" style="margin-top: auto; display: flex; flex-direction: column; gap: 12px; padding: 10px; border-radius: 18px; background: #1F1F23">
<div style="display: flex; align-items: center; gap: 10px">
<span aria-hidden="true" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #303034; color: #9A9AA0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg></span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Cabra Field</span><span style="font-size: 12px; color: #9A9AA0">Side B</span></span>
</div>
<div aria-hidden="true" style="height: 3px; border-radius: 999px; background: #303034"><div style="width: 25%; height: 100%; border-radius: 999px; background: #F2F2F3"></div></div>
<div style="display: flex; align-items: center; justify-content: center; gap: 12px">
<button aria-label="Previous" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 20 9 12l10-8z"></path><path d="M5 19V5"></path></svg></button>
<button aria-label="Play" style="width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6.5 4 20 12 6.5 20z"></path></svg></button>
<button aria-label="Next" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l10 8-10 8z"></path><path d="M19 5v14"></path></svg></button>
</div>
</section>

<div style="display: flex; flex-direction: column; gap: 10px; padding: 0 8px 4px">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; flex-direction: column"><span style="font-size: 12px; color: #9A9AA0">On your desktop</span><span>GPT-chan</span></span>
<button style="height: 32px; padding: 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Switch</button>
</div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: #B4B4B8"></span>Connected</span>
<button aria-expanded="false" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Usage<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"></path></svg></button>
</div>
</div>
</nav>

<main style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column">
<header style="display: flex; align-items: center; justify-content: space-between; height: 56px; padding: 0 24px">
<div style="display: flex; align-items: center; gap: 20px">
<span style="font-size: 15px; font-weight: 500"><br></span>
<div role="group" aria-label="View" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Chat</button>
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Issues</button>
</div>
</div>
<button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button>
</header>

<div style="flex: 1; display: flex; flex-direction: column; gap: 20px; padding: 8px 24px 24px">
<div style="display: flex; align-items: center; justify-content: space-between; height: 40px">
<h1 style="margin: 0; display: flex; align-items: baseline; gap: 8px; font-size: 20px; font-weight: 500; letter-spacing: -0.01em">Issues<span style="font-size: 13px; font-weight: 400; letter-spacing: 0; color: #9A9AA0">6 open</span></h1>
<div style="display: flex; align-items: center; gap: 12px">
<div role="group" aria-label="Layout" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">List</button>
<button aria-current="true" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Board</button>
</div>
<button style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px 0 8px; border-radius: 8px; background: #222226; font-size: 12px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg>New issue</button>
</div>
</div>
<div style="display: flex; align-items: flex-start; gap: 12px">
<section aria-label="In progress" style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; padding: 4px 8px 8px; border-radius: 20px; background: #141416">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 36px; padding: 0 6px; display: flex; align-items: center; gap: 8px">In progress<span style="font-variant-numeric: tabular-nums">2</span></h2>
<ul style="list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px">
<li><button aria-label="GH-14, Fix the login redirect on mobile, in progress" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle><path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5" stroke="#F2F2F3" stroke-linecap="round"></path></svg><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-14</span><span style="font-size: 12px; color: #9A9AA0">2m</span></span>
<span style="font-size: 14px; line-height: 1.35">Fix the login redirect on mobile</span>
<span style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #272729; color: #C8C8CC; font-size: 11px; font-weight: 500">1</span>Worker 1</span></button></li>
<li><button aria-label="GH-12, Write tests for the billing export, in progress" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle><path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5" stroke="#F2F2F3" stroke-linecap="round"></path></svg><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-12</span><span style="font-size: 12px; color: #9A9AA0">14m</span></span>
<span style="font-size: 14px; line-height: 1.35">Write tests for the billing export</span>
<span style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #272729; color: #C8C8CC; font-size: 11px; font-weight: 500">2</span>Worker 2</span></button></li>
</ul>
</section>
<section aria-label="To do" style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; padding: 4px 8px 8px; border-radius: 20px; background: #141416">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 36px; padding: 0 6px; display: flex; align-items: center; gap: 8px">To do<span style="font-variant-numeric: tabular-nums">4</span></h2>
<ul style="list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px">
<li><button aria-label="GH-15, Rate-limit the search endpoint, to do" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #222226">
<span style="display: flex; align-items: center; gap: 8px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-15</span><span style="font-size: 12px; color: #9A9AA0">Now</span></span>
<span style="font-size: 14px; line-height: 1.35">Rate-limit the search endpoint</span>
<span style="align-self: flex-start; display: flex; align-items: center; height: 28px; padding: 0 10px; border-radius: 8px; background: #303034; font-size: 12px">Spawn worker</span></button></li>
<li><button aria-label="GH-16, Update the onboarding copy, to do" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-16</span><span style="font-size: 12px; color: #9A9AA0">1h</span></span>
<span style="font-size: 14px; line-height: 1.35">Update the onboarding copy</span>
</button></li>
<li><button aria-label="GH-17, Move images to the new storage bucket, to do" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-17</span><span style="font-size: 12px; color: #9A9AA0">3h</span></span>
<span style="font-size: 14px; line-height: 1.35">Move images to the new storage bucket</span>
</button></li>
<li><button aria-label="GH-18, Add dark mode to the invoice email, to do" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle></svg><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-18</span><span style="font-size: 12px; color: #9A9AA0">Yesterday</span></span>
<span style="font-size: 14px; line-height: 1.35">Add dark mode to the invoice email</span>
</button></li>
</ul>
</section>
<section aria-label="Done" style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; padding: 4px 8px 8px; border-radius: 20px; background: #141416">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 36px; padding: 0 6px; display: flex; align-items: center; gap: 8px">Done<span style="font-variant-numeric: tabular-nums">3</span></h2>
<ul style="list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px">
<li><button aria-label="GH-11, Upgrade the payments library, done" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-11</span><span style="font-size: 12px; color: #9A9AA0">Yesterday</span></span>
<span style="font-size: 14px; line-height: 1.35; color: #8F8F91; text-decoration: line-through">Upgrade the payments library</span>
<span style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #272729; color: #C8C8CC; font-size: 11px; font-weight: 500">1</span>Worker 1</span></button></li>
<li><button aria-label="GH-10, Remove the old settings page, done" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-10</span><span style="font-size: 12px; color: #9A9AA0">Yesterday</span></span>
<span style="font-size: 14px; line-height: 1.35; color: #8F8F91; text-decoration: line-through">Remove the old settings page</span>
<span style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #272729; color: #C8C8CC; font-size: 11px; font-weight: 500">3</span>Worker 3</span></button></li>
<li><button aria-label="GH-9, Speed up the dashboard query, done" style="display: flex; flex-direction: column; gap: 10px; width: 100%; padding: 12px; border-radius: 12px; text-align: left; background: #1A1A1D">
<span style="display: flex; align-items: center; gap: 8px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="flex: 1; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums">GH-9</span><span style="font-size: 12px; color: #9A9AA0">2d</span></span>
<span style="font-size: 14px; line-height: 1.35; color: #8F8F91; text-decoration: line-through">Speed up the dashboard query</span>
<span style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 20px; height: 20px; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #272729; color: #C8C8CC; font-size: 11px; font-weight: 500">1</span>Worker 1</span></button></li>
</ul>
</section>
</div>
</div>
</main>

<aside aria-label="Files" style="flex: 1 1 336px; display: flex; flex-direction: column; gap: 28px; padding: 0 20px 20px; border-left: 1px solid #1F1F23">
<div style="display: flex; align-items: center; justify-content: space-between; height: 56px; margin-bottom: -28px">
<div role="group" aria-label="Panel" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Activity</button>
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Files</button>
</div>
<button aria-label="Close panel" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>

<section aria-label="From this thread" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">From this thread</h2>
<ul style="list-style: none; margin: 4px -10px 0; padding: 0; display: flex; flex-direction: column; gap: 2px">
<li><button aria-current="true" style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left; background: #222226"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #303034; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"></rect><circle cx="6" cy="6.5" r="1"></circle><path d="M3 11.5l3.5-3 2.5 2 2-1.5 2.5 2.5"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">flower.png</span><span style="font-size: 12px; color: #9A9AA0">Picture · 1.2 MB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Now</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"></rect><path d="M2.5 6.5h11M6.5 3v10"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">bitcoin-today.csv</span><span style="font-size: 12px; color: #9A9AA0">Table · 14 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Now</span></button></li>
</ul>
</section>

<section aria-label="Workspace" style="display: flex; flex-direction: column">
<div style="display: flex; align-items: center; justify-content: space-between; min-height: 32px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0">Workspace</h2>
<button aria-label="Add file" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
</div>
<ul style="list-style: none; margin: 4px -10px 0; padding: 0; display: flex; flex-direction: column; gap: 2px">
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.4l1.5 1.5h5.1A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">src</span><span style="font-size: 12px; color: #9A9AA0">Folder · 24 items</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">2h</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.4l1.5 1.5h5.1A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">docs</span><span style="font-size: 12px; color: #9A9AA0">Folder · 6 items</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Yesterday</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5l3 3v8H4z"></path><path d="M9 2.5v3h3"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">README.md</span><span style="font-size: 12px; color: #9A9AA0">Text · 3 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">2h</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.5h5l3 3v8H4z"></path><path d="M9 2.5v3h3"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">notes.md</span><span style="font-size: 12px; color: #9A9AA0">Text · 1 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">Yesterday</span></button></li>
<li><button style="display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 10px; text-align: left"><span aria-hidden="true" style="flex: none; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #C8C8CC"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3" width="11" height="10" rx="1.5"></rect><path d="M2.5 6.5h11M6.5 3v10"></path></svg></span><span style="flex: 1; min-width: 0; display: flex; flex-direction: column"><span style="font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">backlog.csv</span><span style="font-size: 12px; color: #9A9AA0">Table · 8 KB</span></span><span style="flex: none; font-size: 12px; color: #9A9AA0">2d</span></button></li>
</ul>
<button style="display: flex; align-items: center; justify-content: center; height: 32px; margin-top: 4px; font-size: 12px; color: #9A9AA0">Show more</button>
</section>
</aside>

</div>
```

## Settings

A full page that replaces the app: a Back button and seven sections on the left, the General section drawn on the right as four groups of rows. Drawn at 1440 × 980.

```html
<div style="display: flex; flex-wrap: wrap; min-height: 100vh; background: #0E0E10; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">

<nav aria-label="Settings" style="flex: 1 1 232px; display: flex; flex-direction: column; gap: 24px; padding: 12px; background: #141416">
<div style="display: flex; align-items: center; gap: 10px; height: 32px">
<button aria-label="Back to chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8H3M7 4L3 8l4 4"></path></svg></button>
<span style="font-size: 15px; font-weight: 500">Settings</span>
</div>
<div style="display: flex; flex-direction: column; gap: 2px">
<button aria-current="page" style="display: flex; align-items: center; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; background: #222226; font-weight: 500">General</button>
<button style="display: flex; align-items: center; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; color: #C8C8CC">Bots</button>
<button style="display: flex; align-items: center; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; color: #C8C8CC">Voice</button>
<button style="display: flex; align-items: center; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; color: #C8C8CC">Music</button>
<button style="display: flex; align-items: center; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; color: #C8C8CC">Usage</button>
<button style="display: flex; align-items: center; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; color: #C8C8CC">Shortcuts</button>
<button style="display: flex; align-items: center; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; color: #C8C8CC">About</button>
</div>
<div style="margin-top: auto; padding: 0 8px 4px"><span style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: #B4B4B8"></span>Connected</span></div>
</nav>

<main style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column">
<header style="display: flex; align-items: center; height: 56px; padding: 0 24px">
<div style="width: 100%; max-width: 680px; margin: 0 auto"><h1 style="margin: 0; font-size: 20px; font-weight: 500; letter-spacing: -0.01em">General</h1></div>
</header>
<div style="flex: 1; display: flex; flex-direction: column; align-items: center; padding: 0 24px 24px">
<div style="width: 100%; max-width: 680px; display: flex; flex-direction: column; gap: 16px">
<section aria-label="App" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">App</h2>
<div style="display: flex; flex-direction: column; gap: 2px; border-radius: 16px; overflow: hidden">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Open Ghost at login</span></span><button role="switch" aria-checked="true" aria-label="Open Ghost at login" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-end; border-radius: 999px; background: #F2F2F3"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 50%; background: #0E0E10"></span></button></div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Keep a bot on your desktop</span><span style="font-size: 12px; color: #9A9AA0">It stays above your other windows.</span></span><button role="switch" aria-checked="true" aria-label="Keep a bot on your desktop" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-end; border-radius: 999px; background: #F2F2F3"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 50%; background: #0E0E10"></span></button></div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Desktop bot</span></span><button aria-label="Desktop bot: GPT-chan" aria-haspopup="listbox" style="flex: none; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #272729; font-size: 12px">GPT-chan<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></button></div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Language</span></span><button aria-label="Language: English" aria-haspopup="listbox" style="flex: none; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #272729; font-size: 12px">English<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></button></div>
</div>
</section>
<section aria-label="Chat" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">Chat</h2>
<div style="display: flex; flex-direction: column; gap: 2px; border-radius: 16px; overflow: hidden">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Return sends the message</span><span style="font-size: 12px; color: #9A9AA0">Shift + Return adds a new line.</span></span><button role="switch" aria-checked="true" aria-label="Return sends the message" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-end; border-radius: 999px; background: #F2F2F3"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 50%; background: #0E0E10"></span></button></div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Show the to-do list</span><span style="font-size: 12px; color: #9A9AA0">See the bot's plan while it works.</span></span><button role="switch" aria-checked="true" aria-label="Show the to-do list" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-end; border-radius: 999px; background: #F2F2F3"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 50%; background: #0E0E10"></span></button></div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Compact the context automatically</span><span style="font-size: 12px; color: #9A9AA0">When it is nearly full.</span></span><button role="switch" aria-checked="false" aria-label="Compact the context automatically" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #303034"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 50%; background: #8F8F91"></span></button></div>
</div>
</section>
<section aria-label="Connections" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">Connections</h2>
<div style="display: flex; flex-direction: column; gap: 2px; border-radius: 16px; overflow: hidden">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Claude Code</span><span style="font-size: 12px; color: #9A9AA0">Connected</span></span><button style="flex: none; height: 32px; padding: 0 12px; border-radius: 8px; background: #272729; font-size: 12px">Reconnect</button></div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Spotify</span><span style="font-size: 12px; color: #9A9AA0">Connected</span></span><button style="flex: none; height: 32px; padding: 0 12px; border-radius: 8px; background: #272729; font-size: 12px">Disconnect</button></div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Apple Music</span><span style="font-size: 12px; color: #9A9AA0">Not connected</span></span><button style="flex: none; height: 32px; padding: 0 12px; border-radius: 8px; background: #272729; font-size: 12px">Connect</button></div>
</div>
</section>
<section aria-label="Data" style="display: flex; flex-direction: column">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">Data</h2>
<div style="display: flex; flex-direction: column; gap: 2px; border-radius: 16px; overflow: hidden">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Clear all threads</span><span style="font-size: 12px; color: #9A9AA0">Deletes every conversation with every bot. This cannot be undone.</span></span><button style="flex: none; height: 32px; padding: 0 12px; border-radius: 8px; background: #272729; font-size: 12px">Clear</button></div>
</div>
</section>
</div>
</div>
</main>

</div>
```

## Plans (pricing modal)

A modal over the dimmed app with three plans, a Monthly / Yearly switch, and one light button on the plan marked "Most popular". Prices and feature lines are placeholders. Drawn at 1440 × 900.

```html
<div style="position: relative; display: flex; flex-wrap: wrap; min-height: 100vh; background: #0E0E10; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">

<nav inert aria-label="Bots" style="flex: 1 1 232px; display: flex; flex-direction: column; gap: 24px; padding: 12px; background: #141416">
<div style="display: flex; align-items: center; justify-content: space-between; height: 32px; padding: 0 8px">
<span style="font-size: 15px; font-weight: 500">Ghost<br></span>
<div style="display: flex; gap: 4px; color: #9A9AA0">
<button aria-label="Search" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7.6" cy="7.6" r="5.4"></circle><path d="M11.6 11.6 15.4 15.4"></path></svg></button>
<button aria-label="New bot" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
</div>
</div>

<div style="display: flex; flex-direction: column; gap: 2px">
<div style="padding: 0 8px 6px; font-size: 12px; color: #9A9AA0">Bots</div>

<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">V</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Verdia</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">G</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">GPT-chan</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
</div>

<section aria-label="Now playing" style="margin-top: auto; display: flex; flex-direction: column; gap: 12px; padding: 10px; border-radius: 18px; background: #1F1F23">
<div style="display: flex; align-items: center; gap: 10px">
<span aria-hidden="true" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #303034; color: #9A9AA0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg></span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Cabra Field</span><span style="font-size: 12px; color: #9A9AA0">Side B</span></span>
</div>
<div aria-hidden="true" style="height: 3px; border-radius: 999px; background: #303034"><div style="width: 25%; height: 100%; border-radius: 999px; background: #F2F2F3"></div></div>
<div style="display: flex; align-items: center; justify-content: center; gap: 12px">
<button aria-label="Previous" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 20 9 12l10-8z"></path><path d="M5 19V5"></path></svg></button>
<button aria-label="Play" style="width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6.5 4 20 12 6.5 20z"></path></svg></button>
<button aria-label="Next" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l10 8-10 8z"></path><path d="M19 5v14"></path></svg></button>
</div>
</section>

<div style="display: flex; flex-direction: column; gap: 10px; padding: 0 8px 4px">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; flex-direction: column"><span style="font-size: 12px; color: #9A9AA0">On your desktop</span><span>GPT-chan</span></span>
<button style="height: 32px; padding: 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Switch</button>
</div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: #B4B4B8"></span>Connected</span>
<button aria-expanded="false" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Usage<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"></path></svg></button>
</div>
</div>
</nav>

<main inert style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column">
<header style="display: flex; align-items: center; justify-content: space-between; height: 56px; padding: 0 24px">
<div style="display: flex; align-items: center; gap: 20px">
<span style="font-size: 15px; font-weight: 500"><br></span>
<div role="group" aria-label="View" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Issues</button>
</div>
</div>
<button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button>
</header>
</main>

<aside inert aria-label="Activity" style="flex: 1 1 336px; display: flex; flex-direction: column; gap: 28px; padding: 0 20px 20px; border-left: 1px solid #1F1F23">
<div style="display: flex; align-items: center; justify-content: space-between; height: 56px; margin-bottom: -28px">
<div role="group" aria-label="Panel" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Activity</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Files</button>
</div>
<button aria-label="Close panel" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>
</aside>

<div role="dialog" aria-modal="true" aria-labelledby="plans-title" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0, 0, 0, 0.6)">
<div style="width: 100%; max-width: 920px; display: flex; flex-direction: column; gap: 24px; padding: 28px; border-radius: 24px; background: #141416; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<div style="display: flex; align-items: flex-start; justify-content: space-between; gap: 16px">
<div style="display: flex; flex-direction: column; gap: 4px"><h2 id="plans-title" style="margin: 0; font-size: 20px; font-weight: 500; letter-spacing: -0.01em">Choose a plan</h2><p style="margin: 0; color: #9A9AA0">Change or cancel at any time.</p></div>
<div style="display: flex; align-items: center; gap: 12px">
<div role="group" aria-label="Billing" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="true" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Monthly</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Yearly</button>
</div>
<button aria-label="Close" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>
</div>
<div style="display: flex; gap: 12px">
<section aria-label="Free plan" style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding: 20px; border-radius: 20px; background: #1A1A1D">
<div style="display: flex; align-items: center; justify-content: space-between; height: 22px"><h3 style="margin: 0; font-size: 15px; font-weight: 500">Free</h3></div>
<p style="margin: 0; display: flex; align-items: baseline; gap: 6px"><span style="font-size: 30px; line-height: 32px; font-weight: 500; letter-spacing: -0.03em; font-variant-numeric: tabular-nums">$0</span><span style="font-size: 13px; color: #9A9AA0">per month</span></p>
<p style="margin: 0; min-height: 36px; color: #9A9AA0">One bot, to try Ghost out.</p>
<button disabled aria-disabled="true" style="height: 36px; border-radius: 999px; font-size: 13px; background: #222226; color: #9A9AA0">Current plan</button>
<ul style="list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px">
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>1 bot</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>20 messages a day</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>200K context</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Threads kept for 7 days</span></li>
</ul>
</section>
<section aria-label="Pro plan" style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding: 20px; border-radius: 20px; background: #222226">
<div style="display: flex; align-items: center; justify-content: space-between; height: 22px"><h3 style="margin: 0; font-size: 15px; font-weight: 500">Pro</h3><span style="display: flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px; background: #3D3D3F; font-size: 11px; line-height: 1; font-weight: 500">Most popular</span></div>
<p style="margin: 0; display: flex; align-items: baseline; gap: 6px"><span style="font-size: 30px; line-height: 32px; font-weight: 500; letter-spacing: -0.03em; font-variant-numeric: tabular-nums">$20</span><span style="font-size: 13px; color: #9A9AA0">per month</span></p>
<p style="margin: 0; min-height: 36px; color: #9A9AA0">Every bot, with workers, pictures and voice.</p>
<button style="height: 36px; border-radius: 999px; font-size: 13px; background: #F2F2F3; color: #0E0E10; font-weight: 500">Upgrade to Pro</button>
<ul style="list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px">
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Unlimited bots and messages</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>3 workers at a time</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Picture generation</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Voice and dictation</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Threads kept for good</span></li>
</ul>
</section>
<section aria-label="Team plan" style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 16px; padding: 20px; border-radius: 20px; background: #1A1A1D">
<div style="display: flex; align-items: center; justify-content: space-between; height: 22px"><h3 style="margin: 0; font-size: 15px; font-weight: 500">Team</h3></div>
<p style="margin: 0; display: flex; align-items: baseline; gap: 6px"><span style="font-size: 30px; line-height: 32px; font-weight: 500; letter-spacing: -0.03em; font-variant-numeric: tabular-nums">$40</span><span style="font-size: 13px; color: #9A9AA0">per person, per month</span></p>
<p style="margin: 0; min-height: 36px; color: #9A9AA0">Shared bots and issues for a whole team.</p>
<button style="height: 36px; border-radius: 999px; font-size: 13px; background: #303034">Upgrade to Team</button>
<ul style="list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; gap: 10px">
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Everything in Pro</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>10 workers at a time</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Shared bots, threads and issues</span></li>
<li style="display: flex; align-items: flex-start; gap: 10px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9A9AA0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex: none; margin-top: 1px"><path d="M3.5 8.5l3 3 6-7"></path></svg><span>Roles and one bill for the team</span></li>
</ul>
</section>
</div>
</div>
</div>
</div>
```

## New bot (modal)

The modal for making a bot, drawn alone on a dark ground. From the top: the title and a round close button; a centred picture tile with a plus (the tile itself is the button) and "PNG or JPG" under it; a centred, narrow Name field, drawn focused; a Voice dropdown; a "Keep on your desktop" row with a toggle; Cancel and a "Create bot" button that is disabled until there is a name. Drawn at 640 × 800.

```html
<div style="display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; background: #060607; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">
<div role="dialog" aria-modal="true" aria-labelledby="bot-title" style="width: 100%; max-width: 520px; display: flex; flex-direction: column; gap: 16px; padding: 24px; border-radius: 24px; background: #141416; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<div style="display: flex; align-items: center; justify-content: space-between; height: 32px; margin-bottom: 4px">
<h2 id="bot-title" style="margin: 0; font-size: 20px; font-weight: 500; letter-spacing: -0.01em">New bot</h2>
<button aria-label="Close" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>
<div style="display: flex; flex-direction: column; align-items: center; gap: 8px">

<button aria-label="Choose picture" style="width: 64px; height: 64px; display: flex; align-items: center; justify-content: center; border-radius: 16px; background: #1A1A1D; color: #9A9AA0; box-shadow: inset 0 0 0 1.5px #303034"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
<span style="font-size: 12px; color: #9A9AA0">PNG or JPG</span>
</div>
<label style="align-self: center; width: 240px; max-width: 100%; display: flex; flex-direction: column; gap: 6px"><span style="display: flex; justify-content: center; font-size: 12px; color: #9A9AA0"><span>Name</span></span><input aria-label="Name" value="" placeholder="Name your bot" style="width: 100%; padding: 0 12px; text-align: center; border: 0; outline: none; border-radius: 10px; background: #1A1A1D; color: #F2F2F3; font-size: 14px; box-shadow: 0 0 0 1.5px #9A9AA0; height: 40px"></label>

<label style="display: flex; flex-direction: column; gap: 6px"></label>
<div style="display: flex; gap: 12px">
<div style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 6px"><span style="font-size: 12px; color: #9A9AA0">Voice</span><button aria-label="Voice: Female · English" aria-haspopup="listbox" style="display: flex; align-items: center; justify-content: space-between; height: 40px; padding: 0 10px 0 12px; border-radius: 10px; background: #1A1A1D; font-size: 14px; text-align: left">Female · English<span style="color: #9A9AA0; display: flex"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></span></button></div>

</div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; border-radius: 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column"><span style="font-weight: 500">Keep on your desktop</span><span style="font-size: 12px; color: #9A9AA0">It stays above your other windows.</span></span><button role="switch" aria-checked="false" aria-label="Keep on your desktop" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #303034"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 999px; background: #8F8F91"></span></button></div>
<div style="display: flex; align-items: center; justify-content: space-between; margin-top: 8px"><span></span><div style="display: flex; gap: 8px"><button style="height: 36px; padding: 0 16px; border-radius: 999px; background: #222226; font-size: 13px">Cancel</button><button disabled="" aria-disabled="true" style="height: 36px; padding: 0 16px; border-radius: 999px; background: #F2F2F3; color: #0E0E10; font-size: 13px; font-weight: 500; opacity: 0.4; cursor: default">Create bot</button></div></div>
</div>
</div>
```

## Edit bot (modal)

The same modal filled in for an existing bot. The picture tile shows the bot (here the letter M) with a small plus badge on its corner. The foot has "Delete bot" as a text button on the left, and Cancel and a light "Save" on the right. Drawn at 640 × 800.

```html
<div style="display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; background: #060607; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">
<div role="dialog" aria-modal="true" aria-labelledby="bot-title" style="width: 100%; max-width: 520px; display: flex; flex-direction: column; gap: 16px; padding: 24px; border-radius: 24px; background: #141416; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<div style="display: flex; align-items: center; justify-content: space-between; height: 32px; margin-bottom: 4px">
<h2 id="bot-title" style="margin: 0; font-size: 20px; font-weight: 500; letter-spacing: -0.01em">Edit bot</h2>
<button aria-label="Close" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>
<div style="display: flex; flex-direction: column; align-items: center; gap: 12px">
<button aria-label="Change picture" style="position: relative; width: 64px; height: 64px; display: flex; align-items: center; justify-content: center; border-radius: 16px; background: #303034; color: #F2F2F3; font-size: 24px; font-weight: 500">M<span aria-hidden="true" style="position: absolute; right: -6px; bottom: -6px; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #3D3D3F; box-shadow: 0 0 0 2px #141416"><svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></span></button>
<span style="font-size: 12px; color: #9A9AA0">PNG or JPG</span>

</div>
<label style="align-self: center; width: 240px; max-width: 100%; display: flex; flex-direction: column; gap: 6px"><span style="display: flex; justify-content: center; font-size: 12px; color: #9A9AA0"><span>Name</span></span><input aria-label="Name" value="Mira" placeholder="Name your bot" style="width: 100%; padding: 0 12px; text-align: center; border: 0; outline: none; border-radius: 10px; background: #1A1A1D; color: #F2F2F3; font-size: 14px; height: 40px"></label>

<label style="display: flex; flex-direction: column; gap: 6px"></label>
<div style="display: flex; gap: 12px">
<div style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 6px"><span style="font-size: 12px; color: #9A9AA0">Voice</span><button aria-label="Voice: Female · English" aria-haspopup="listbox" style="display: flex; align-items: center; justify-content: space-between; height: 40px; padding: 0 10px 0 12px; border-radius: 10px; background: #1A1A1D; font-size: 14px; text-align: left">Female · English<span style="color: #9A9AA0; display: flex"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></span></button></div>

</div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 10px 16px; border-radius: 16px; background: #1A1A1D"><span style="display: flex; flex-direction: column"><span style="font-weight: 500">Keep on your desktop</span><span style="font-size: 12px; color: #9A9AA0">It stays above your other windows.</span></span><button role="switch" aria-checked="false" aria-label="Keep on your desktop" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #303034"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 999px; background: #8F8F91"></span></button></div>
<div style="display: flex; align-items: center; justify-content: space-between; margin-top: 8px"><button style="height: 36px; padding: 0 4px; font-size: 13px; color: #9A9AA0">Delete bot</button><div style="display: flex; gap: 8px"><button style="height: 36px; padding: 0 16px; border-radius: 999px; background: #222226; font-size: 13px">Cancel</button><button style="height: 36px; padding: 0 16px; border-radius: 999px; background: #F2F2F3; color: #0E0E10; font-size: 13px; font-weight: 500">Save</button></div></div>
</div>
</div>
```

## Voice call, floating over the main screen

The main screen during a voice call. A pill-shaped bar floats at the top centre, above the chat: an orb for the bot, level bars that show who is speaking, then four round buttons (call settings, show chat, mute, end call). At the end of the chat, on the right, a small "Voice chat · 02:14" line marks the call and its length. Drawn at 1440 × 1200.

```html
<div style="position: relative; display: flex; flex-wrap: wrap; min-height: 100vh; background: #0E0E10; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">

<nav aria-label="Bots" style="flex: 1 1 232px; display: flex; flex-direction: column; gap: 24px; padding: 12px; background: #141416">
<div style="display: flex; align-items: center; justify-content: space-between; height: 32px; padding: 0 8px">
<span style="font-size: 15px; font-weight: 500">Ghost<br></span>
<div style="display: flex; gap: 4px; color: #9A9AA0">
<button aria-label="Search" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7.6" cy="7.6" r="5.4"></circle><path d="M11.6 11.6 15.4 15.4"></path></svg></button>
<button aria-label="New bot" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button>
</div>
</div>

<div style="display: flex; flex-direction: column; gap: 2px">
<div style="padding: 0 8px 6px; font-size: 12px; color: #9A9AA0">Bots</div>

<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">V</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Verdia</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
<button style="display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; text-align: left">
<span aria-hidden="true" style="width: 32px; height: 32px; border-radius: 8px; background: #222226; color: #C8C8CC; display: flex; align-items: center; justify-content: center; font-weight: 500">G</span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">GPT-chan</span><span style="font-size: 12px; color: #9A9AA0">Desktop companion</span></span>
</button>
</div>

<section aria-label="Now playing" style="margin-top: auto; display: flex; flex-direction: column; gap: 12px; padding: 10px; border-radius: 18px; background: #1F1F23">
<div style="display: flex; align-items: center; gap: 10px">
<span aria-hidden="true" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #303034; color: #9A9AA0"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg></span>
<span style="display: flex; flex-direction: column; min-width: 0"><span style="font-weight: 500">Cabra Field</span><span style="font-size: 12px; color: #9A9AA0">Side B</span></span>
</div>
<div aria-hidden="true" style="height: 3px; border-radius: 999px; background: #303034"><div style="width: 25%; height: 100%; border-radius: 999px; background: #F2F2F3"></div></div>
<div style="display: flex; align-items: center; justify-content: center; gap: 12px">
<button aria-label="Previous" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 20 9 12l10-8z"></path><path d="M5 19V5"></path></svg></button>
<button aria-label="Play" style="width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M6.5 4 20 12 6.5 20z"></path></svg></button>
<button aria-label="Next" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #C8C8CC"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4l10 8-10 8z"></path><path d="M19 5v14"></path></svg></button>
</div>
</section>

<div style="display: flex; flex-direction: column; gap: 10px; padding: 0 8px 4px">
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; flex-direction: column"><span style="font-size: 12px; color: #9A9AA0">On your desktop</span><span>GPT-chan</span></span>
<button style="height: 32px; padding: 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Switch</button>
</div>
<div style="display: flex; align-items: center; justify-content: space-between; gap: 8px">
<span style="display: flex; align-items: center; gap: 8px; font-size: 12px; color: #9A9AA0"><span aria-hidden="true" style="width: 6px; height: 6px; border-radius: 50%; background: #B4B4B8"></span>Connected</span>
<button aria-expanded="false" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #222226; font-size: 12px">Usage<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"></path></svg></button>
</div>
</div>
</nav>

<main style="flex: 999 1 560px; min-width: 0; display: flex; flex-direction: column">
<header style="display: flex; align-items: center; justify-content: space-between; height: 56px; padding: 0 24px">
<div style="display: flex; align-items: center; gap: 20px">
<span style="font-size: 15px; font-weight: 500"><br></span>
<div role="group" aria-label="View" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Issues</button>
</div>
</div>
<button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button>
</header>

<div style="flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; padding: 24px">
<div style="width: 100%; max-width: 680px; display: flex; flex-direction: column; gap: 20px">
<p aria-label="You said" style="align-self: flex-end; max-width: 80%; margin: 0; padding: 10px 16px; border-radius: 20px; background: #222226; font-size: 15px">What's the price of Bitcoin right now?</p>
<div role="group" aria-label="Mira replied" style="display: flex; flex-direction: column; align-items: flex-start; gap: 12px">
<section aria-label="To-do list" style="width: 100%; max-width: 360px; padding: 12px 16px; border-radius: 20px; background: #1A1A1D; font-size: 14px; letter-spacing: -0.01em">
<div style="display: flex; align-items: center; justify-content: space-between; height: 24px; font-size: 12px; letter-spacing: 0; color: #9A9AA0"><span>To-do</span><span>3 of 4 done</span></div>
<ul style="list-style: none; margin: 0; padding: 0">
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="color: #8F8F91; text-decoration: line-through">Look up the live Bitcoin price</span></li>
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="color: #8F8F91; text-decoration: line-through">Get today's price history</span></li>
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><span aria-hidden="true" style="flex: none; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #C8C8CC"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.4 10.3 16.7 18 7.6"></path></svg></span><span style="color: #8F8F91; text-decoration: line-through">Draw the chart</span></li>
<li style="display: flex; align-items: center; gap: 12px; height: 32px"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.5" style="flex: none"><circle cx="9" cy="9" r="6.5" stroke="#3D3D3F"></circle><path d="M9 2.5a6.5 6.5 0 0 1 6.5 6.5" stroke="#F2F2F3" stroke-linecap="round"></path></svg><span>Check what moved the price</span></li>
</ul>
</section>
<p style="margin: 8px 0 0; font-size: 15px">Bitcoin is at $58,834.75, up 2.1% today. Here's the day so far.</p>
<section aria-label="Bitcoin price" style="width: 100%; max-width: 360px; padding: 16px; border-radius: 20px; background: #1A1A1D">
<p style="margin: 0; font-size: 30px; line-height: 1; font-weight: 500; letter-spacing: -0.03em; font-variant-numeric: tabular-nums">$58,834<span style="font-size: 20px; letter-spacing: -0.02em; color: #8F8F91">.75</span></p>
<p style="margin: 9px 0 0; display: flex; align-items: baseline; gap: 8px; font-size: 12px; color: #34D17A; font-variant-numeric: tabular-nums">+1,204.60 · 2.1%<span style="color: #8F8F91">today</span></p>
<div style="position: relative; margin-top: 22px; padding: 6px 0">
<svg role="img" aria-label="Bitcoin price today, rising from 57,630 to 58,834" viewBox="0 0 100 40" preserveAspectRatio="none" style="display: block; width: 100%; height: 92px; overflow: visible"><path d="M0.00 36.00 C0.51 35.81 2.02 35.19 3.03 34.89 C4.04 34.59 5.05 34.52 6.06 34.22 C7.07 33.91 8.08 33.65 9.09 33.06 C10.10 32.48 11.11 31.34 12.12 30.71 C13.13 30.09 14.14 29.52 15.15 29.31 C16.16 29.11 17.17 29.44 18.18 29.49 C19.19 29.54 20.20 29.44 21.21 29.59 C22.22 29.74 23.23 30.18 24.24 30.39 C25.25 30.59 26.26 31.34 27.27 30.83 C28.28 30.32 29.29 28.44 30.30 27.32 C31.31 26.19 32.32 24.70 33.33 24.09 C34.34 23.47 35.35 23.90 36.36 23.65 C37.37 23.39 38.38 22.83 39.39 22.56 C40.40 22.28 41.41 21.91 42.42 22.01 C43.43 22.11 44.44 23.26 45.45 23.16 C46.46 23.05 47.47 22.63 48.48 21.39 C49.49 20.14 50.51 17.19 51.52 15.69 C52.53 14.19 53.54 13.03 54.55 12.40 C55.56 11.77 56.57 11.63 57.58 11.93 C58.59 12.23 59.60 13.39 60.61 14.20 C61.62 15.00 62.63 16.94 63.64 16.77 C64.65 16.60 65.66 14.14 66.67 13.17 C67.68 12.20 68.69 11.04 69.70 10.95 C70.71 10.87 71.72 12.50 72.73 12.66 C73.74 12.82 74.75 12.30 75.76 11.92 C76.77 11.54 77.78 10.87 78.79 10.38 C79.80 9.88 80.81 9.30 81.82 8.97 C82.83 8.64 83.84 8.57 84.85 8.41 C85.86 8.26 86.87 8.27 87.88 8.04 C88.89 7.81 89.90 7.32 90.91 7.05 C91.92 6.78 92.93 6.70 93.94 6.42 C94.95 6.13 95.96 5.75 96.97 5.35 C97.98 4.94 99.49 4.22 100.00 4.00" fill="none" stroke="#1F9D55" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path></svg>
<span aria-hidden="true" style="position: absolute; right: -4.5px; top: 10.7px; width: 9px; height: 9px; border-radius: 50%; background: #1A1A1D; box-shadow: 0 0 0 2px #1F9D55"></span>
</div>
<div role="group" aria-label="Time window" style="display: flex; gap: 4px; margin-top: 16px">
<button aria-pressed="false" style="flex: 1; height: 32px; border-radius: 16px; font-size: 12px; font-weight: 500; color: #9A9AA0">1H</button>
<button aria-pressed="false" style="flex: 1; height: 32px; border-radius: 16px; font-size: 12px; font-weight: 500; color: #9A9AA0">4H</button>
<button aria-pressed="true" style="flex: 1; height: 32px; border-radius: 16px; font-size: 12px; font-weight: 500; background: #272729">1D</button>
</div>
</section>
</div>
<p aria-label="You said" style="align-self: flex-end; max-width: 80%; margin: 0; padding: 10px 16px; border-radius: 20px; background: #222226; font-size: 15px">Make me a picture of a flower in black ink</p>
<div role="img" aria-label="Mira is generating the picture, 86% done" style="position: relative; width: 270px; height: 330px; border-radius: 20px; overflow: hidden; background: #E6E6E8">
<svg aria-hidden="true" viewBox="0 0 270 330" style="display: block; width: 100%; height: 100%"><defs><filter id="gen-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4"></feGaussianBlur></filter></defs><g fill="#0E0E10" filter="url(#gen-soft)"><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(12) scale(1.05) translate(-135 -172)" opacity="0.9"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(68) scale(0.92) translate(-135 -172)" opacity="0.55"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(128) scale(1.1) translate(-135 -172)" opacity="0.8"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(186) scale(1.0) translate(-135 -172)" opacity="0.6"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(246) scale(1.12) translate(-135 -172)" opacity="0.85"></path><path d="M135 172 C116 138 120 84 150 30 C160 82 158 134 135 172Z" transform="translate(135 172) rotate(304) scale(0.95) translate(-135 -172)" opacity="0.5"></path><circle cx="135" cy="172" r="24"></circle></g></svg>
<span style="position: absolute; left: 10px; bottom: 10px; display: flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px; background: rgba(26, 26, 29, 0.8); color: #F2F2F3; font-size: 11px; line-height: 1; font-weight: 500; font-variant-numeric: tabular-nums">86%</span>
</div>
<p style="align-self: flex-end; display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; color: #9A9AA0; font-variant-numeric: tabular-nums"><svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 6v2M4.500 4v6M7 2.500v9M9.500 4.500v5M12 6v2"></path></svg>Voice chat · 02:14</p>
</div>
</div>

<div style="padding: 0 24px 16px; display: flex; flex-direction: column; align-items: center; gap: 8px">
<div style="width: 100%; max-width: 680px; display: flex; align-items: center; gap: 4px; padding: 4px 4px 4px 16px; border-radius: 24px; background: #1A1A1D">
<input aria-label="Message Mira" placeholder="Message Mira" style="flex: 1; min-width: 0; height: 40px; background: none; border: 0; outline: none; color: #F2F2F3; font-size: 15px">
<button aria-haspopup="menu" aria-expanded="false" style="flex: none; display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; background: #272729; font-size: 13px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button>
<button aria-label="Dictate" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg></button>
<button aria-label="Send" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303033"><span aria-hidden="true" style="width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button>
</div>
<span style="font-size: 12px; color: #9A9AA0">Return to send · Shift + Return for a new line</span>
</div>
</main>

<aside aria-label="Activity" style="flex: 1 1 336px; display: flex; flex-direction: column; gap: 28px; padding: 0 20px 20px; border-left: 1px solid #1F1F23">
<div style="display: flex; align-items: center; justify-content: space-between; height: 56px; margin-bottom: -28px">
<div role="group" aria-label="Panel" style="display: flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D">
<button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Activity</button>
<button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Files</button>
</div>
<button aria-label="Close panel" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"></path></svg></button>
</div>

<section style="display: flex; flex-direction: column; gap: 8px">
<div style="display: flex; align-items: center; justify-content: space-between; min-height: 32px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0">Working</h2>
</div>
<p style="margin: 0; color: #9A9AA0">No active workers.</p>
</section>

<section aria-label="Threads" style="display: flex; flex-direction: column">
<div style="display: flex; align-items: center; justify-content: space-between; min-height: 32px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0">Threads</h2><div style="display: flex; align-items: center; gap: 8px"><button aria-label="New chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button></div>

</div>
<div style="display: flex; flex-direction: column; gap: 2px; margin: 4px -10px 0">
<button aria-current="true" style="display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; text-align: left; background: #222226"><span style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px"><span style="min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Bitcoin price</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #9A9AA0">Now</span></span><span style="font-size: 12px; color: #9A9AA0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Bitcoin is at $58,834.75, up 2.1% today.</span></button>
<button style="display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; text-align: left"><span style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px"><span style="min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Set up a Python project</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #9A9AA0">2h</span></span><span style="font-size: 12px; color: #9A9AA0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Write a small script and run it</span></button>
<button style="display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; text-align: left"><span style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px"><span style="min-width: 0; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Break down the backlog</span><span style="flex: none; font-size: 12px; font-weight: 400; color: #9A9AA0">Yesterday</span></span><span style="font-size: 12px; color: #9A9AA0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Spawn a worker for the top task</span></button>
</div>
<button style="display: flex; align-items: center; justify-content: center; height: 32px; margin-top: 4px; font-size: 12px; color: #9A9AA0">Show more</button>
</section>

<section style="display: flex; flex-direction: column; gap: 8px">
<h2 style="margin: 0; font-size: 12px; font-weight: 400; color: #9A9AA0; min-height: 32px; display: flex; align-items: center">Finished</h2>
<p style="margin: 0; color: #9A9AA0">Completed workers land here so you can inspect or resume them.</p>
</section>
</aside>


<div style="position: absolute; top: 12px; left: 0; right: 0; display: flex; justify-content: center; pointer-events: none">
<div style="pointer-events: auto">
<section aria-label="Voice call with Mira" style="display: inline-flex; align-items: center; gap: 8px; height: 64px; padding: 0 12px; border-radius: 999px; background: #1A1A1D; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<span role="img" aria-label="Mira" style="position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; background: radial-gradient(circle at 34% 28%, #FFFFFF 0%, #E6E6E8 38%, #9A9AA0 100%)"><span aria-hidden="true" style="position: absolute; left: 21px; top: 9px; width: 5px; height: 9px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span><span aria-hidden="true" style="position: absolute; left: 28px; top: 13px; width: 4px; height: 7px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span></span>
<span role="img" aria-label="Mira is speaking" style="display: flex; align-items: center; gap: 3px; height: 32px; margin: 0 20px 0 6px"><span style="width: 4px; height: 10px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 14px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 18px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 12px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 8px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 12px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 16px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 20px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 26px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 22px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 28px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 30px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 30px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 28px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 30px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 26px; border-radius: 2px; background: #F2F2F3"></span></span>
<button aria-label="Call settings" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg></button>
<button aria-label="Show chat" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.75c3.6 0 6.5 2.6 6.5 5.9s-2.9 5.9-6.5 5.9c-.8 0-1.6-.13-2.3-.37L3.2 15.5l.95-2.9A5.6 5.6 0 0 1 2.5 8.650c0-3.300 2.900-5.900 6.500-5.900z"></path><g fill="currentColor" stroke="none"><circle cx="6.200" cy="8.700" r="0.9"></circle><circle cx="9" cy="8.700" r="0.9"></circle><circle cx="11.800" cy="8.700" r="0.9"></circle></g></svg></button>
<button aria-label="Mute" aria-pressed="false" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg></button>
<button aria-label="End call" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M1.6 9.4C5 6 11 6 14.4 9.4c.3.3.3.8.1 1.100l-1 1.400c-.2.3-.6.4-1 .2l-2-.9c-.3-.1-.5-.4-.5-.8V9.200a6.800 6.800 0 0 0-4 0v1.200c0 .4-.2.7-.5.8l-2 .9c-.4.2-.8.100-1-.2l-1-1.400c-.2-.3-.2-.8.100-1.100z"></path></svg></button>
</section>
</div>
</div>
</div>
```

## Voice call bar, three states

The floating bar alone, in its three states: Mira is speaking (tall light bars), Listening to you (low grey bars), You are muted (a row of dots, the orb dimmed, the mic crossed out on a lighter button). Drawn at 520 × 400.

```html
<div style="display: flex; flex-direction: column; gap: 24px; min-height: 100vh; padding: 32px 40px; background: #060607; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">
<div style="display: flex; flex-direction: column; gap: 10px"><span style="font-size: 12px; color: #9A9AA0">Mira is speaking</span><section aria-label="Voice call with Mira" style="display: inline-flex; align-items: center; gap: 8px; height: 64px; padding: 0 12px; border-radius: 999px; background: #1A1A1D; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<span role="img" aria-label="Mira" style="position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; background: radial-gradient(circle at 34% 28%, #FFFFFF 0%, #E6E6E8 38%, #9A9AA0 100%)"><span aria-hidden="true" style="position: absolute; left: 21px; top: 9px; width: 5px; height: 9px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span><span aria-hidden="true" style="position: absolute; left: 28px; top: 13px; width: 4px; height: 7px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span></span>
<span role="img" aria-label="Mira is speaking" style="display: flex; align-items: center; gap: 3px; height: 32px; margin: 0 20px 0 6px"><span style="width: 4px; height: 10px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 14px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 18px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 12px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 8px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 12px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 16px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 20px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 26px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 22px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 28px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 30px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 30px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 28px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 30px; border-radius: 2px; background: #F2F2F3"></span><span style="width: 4px; height: 26px; border-radius: 2px; background: #F2F2F3"></span></span>
<button aria-label="Call settings" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg></button>
<button aria-label="Show chat" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.75c3.6 0 6.5 2.6 6.5 5.9s-2.9 5.9-6.5 5.9c-.8 0-1.6-.13-2.3-.37L3.2 15.5l.95-2.9A5.6 5.6 0 0 1 2.5 8.650c0-3.300 2.900-5.900 6.500-5.900z"></path><g fill="currentColor" stroke="none"><circle cx="6.200" cy="8.700" r="0.9"></circle><circle cx="9" cy="8.700" r="0.9"></circle><circle cx="11.800" cy="8.700" r="0.9"></circle></g></svg></button>
<button aria-label="Mute" aria-pressed="false" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg></button>
<button aria-label="End call" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M1.6 9.4C5 6 11 6 14.4 9.4c.3.3.3.8.1 1.100l-1 1.400c-.2.3-.6.4-1 .2l-2-.9c-.3-.1-.5-.4-.5-.8V9.200a6.800 6.800 0 0 0-4 0v1.200c0 .4-.2.7-.5.8l-2 .9c-.4.2-.8.100-1-.2l-1-1.400c-.2-.3-.2-.8.100-1.100z"></path></svg></button>
</section></div>
<div style="display: flex; flex-direction: column; gap: 10px"><span style="font-size: 12px; color: #9A9AA0">Listening to you</span><section aria-label="Voice call with Mira" style="display: inline-flex; align-items: center; gap: 8px; height: 64px; padding: 0 12px; border-radius: 999px; background: #1A1A1D; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<span role="img" aria-label="Mira" style="position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; background: radial-gradient(circle at 34% 28%, #FFFFFF 0%, #E6E6E8 38%, #9A9AA0 100%)"><span aria-hidden="true" style="position: absolute; left: 21px; top: 9px; width: 5px; height: 9px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span><span aria-hidden="true" style="position: absolute; left: 28px; top: 13px; width: 4px; height: 7px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span></span>
<span role="img" aria-label="Listening to you" style="display: flex; align-items: center; gap: 3px; height: 32px; margin: 0 20px 0 6px"><span style="width: 4px; height: 4px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 6px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 8px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 6px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 6px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 10px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 8px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 6px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 6px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 8px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 6px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #9A9AA0"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #9A9AA0"></span></span>
<button aria-label="Call settings" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg></button>
<button aria-label="Show chat" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.75c3.6 0 6.5 2.6 6.5 5.9s-2.9 5.9-6.5 5.9c-.8 0-1.6-.13-2.3-.37L3.2 15.5l.95-2.9A5.6 5.6 0 0 1 2.5 8.650c0-3.300 2.900-5.900 6.500-5.900z"></path><g fill="currentColor" stroke="none"><circle cx="6.200" cy="8.700" r="0.9"></circle><circle cx="9" cy="8.700" r="0.9"></circle><circle cx="11.800" cy="8.700" r="0.9"></circle></g></svg></button>
<button aria-label="Mute" aria-pressed="false" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"></path></svg></button>
<button aria-label="End call" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M1.6 9.4C5 6 11 6 14.4 9.4c.3.3.3.8.1 1.100l-1 1.400c-.2.3-.6.4-1 .2l-2-.9c-.3-.1-.5-.4-.5-.8V9.200a6.800 6.800 0 0 0-4 0v1.200c0 .4-.2.7-.5.8l-2 .9c-.4.2-.8.100-1-.2l-1-1.400c-.2-.3-.2-.8.100-1.100z"></path></svg></button>
</section></div>
<div style="display: flex; flex-direction: column; gap: 10px"><span style="font-size: 12px; color: #9A9AA0">You are muted</span><section aria-label="Voice call with Mira" style="display: inline-flex; align-items: center; gap: 8px; height: 64px; padding: 0 12px; border-radius: 999px; background: #1A1A1D; box-shadow: 0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)">
<span role="img" aria-label="Mira" style="position: relative; flex: none; width: 40px; height: 40px; border-radius: 50%; background: radial-gradient(circle at 34% 28%, #FFFFFF 0%, #E6E6E8 38%, #9A9AA0 100%); opacity: 0.5"><span aria-hidden="true" style="position: absolute; left: 21px; top: 9px; width: 5px; height: 9px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span><span aria-hidden="true" style="position: absolute; left: 28px; top: 13px; width: 4px; height: 7px; border-radius: 50%; background: #FFFFFF; transform: rotate(-24deg)"></span></span>
<span role="img" aria-label="You are muted" style="display: flex; align-items: center; gap: 3px; height: 32px; margin: 0 20px 0 6px"><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span><span style="width: 4px; height: 4px; border-radius: 2px; background: #3D3D3F"></span></span>
<button aria-label="Call settings" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg></button>
<button aria-label="Show chat" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #B4B4B8"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.75c3.6 0 6.5 2.6 6.5 5.9s-2.9 5.9-6.5 5.9c-.8 0-1.6-.13-2.3-.37L3.2 15.5l.95-2.9A5.6 5.6 0 0 1 2.5 8.650c0-3.300 2.900-5.900 6.500-5.900z"></path><g fill="currentColor" stroke="none"><circle cx="6.200" cy="8.700" r="0.9"></circle><circle cx="9" cy="8.700" r="0.9"></circle><circle cx="11.800" cy="8.700" r="0.9"></circle></g></svg></button>
<button aria-label="Unmute" aria-pressed="true" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #3D3D3F; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="6" y="2" width="4" height="7" rx="2"></rect><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2M2.5 2.5l11 11"></path></svg></button>
<button aria-label="End call" style="flex: none; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 16 16" fill="currentColor"><path d="M1.6 9.4C5 6 11 6 14.4 9.4c.3.3.3.8.1 1.100l-1 1.400c-.2.3-.6.4-1 .2l-2-.9c-.3-.1-.5-.4-.5-.8V9.200a6.800 6.800 0 0 0-4 0v1.200c0 .4-.2.7-.5.8l-2 .9c-.4.2-.8.100-1-.2l-1-1.400c-.2-.3-.2-.8.100-1.100z"></path></svg></button>
</section></div>
</div>
```

## Interactive states

One sheet with twelve controls down the side and six states across: Rest, Hover, Pressed, Focus, Selected or open, Disabled. A dash means the control has no such state. Drawn at 1440 × 960.

```html
<div style="display: flex; flex-direction: column; min-height: 100vh; padding: 28px 32px 32px; background: #0E0E10; color: #F2F2F3; font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 13px; line-height: 1.4">
<h1 style="margin: 0; font-size: 20px; font-weight: 500; letter-spacing: -0.01em">Interactive states</h1>
<p style="margin: 6px 0 20px; max-width: 760px; color: #9A9AA0">Hover is one step of grey lighter. Pressed is two steps lighter. Focus is a 2px light outline, 2px away from the control; a text field gets a ring instead. Disabled is 40% strength and does not react.</p>
<div role="table" aria-label="States by component" style="display: flex; flex-direction: column; gap: 2px">
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; height: 32px; padding: 0 16px; font-size: 12px; color: #9A9AA0"><span role="columnheader">Component</span><span role="columnheader">Rest</span><span role="columnheader">Hover</span><span role="columnheader">Pressed</span><span role="columnheader">Focus</span><span role="columnheader">Selected or open</span><span role="columnheader">Disabled</span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Button</span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; padding: 0 12px; border-radius: 8px; font-size: 12px; background: #222226; color: #F2F2F3">Switch</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; padding: 0 12px; border-radius: 8px; font-size: 12px; background: #272729; color: #F2F2F3">Switch</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; padding: 0 12px; border-radius: 8px; font-size: 12px; background: #303034; color: #F2F2F3">Switch</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; padding: 0 12px; border-radius: 8px; font-size: 12px; background: #222226; color: #F2F2F3; outline: 2px solid #F2F2F3; outline-offset: 2px">Switch</button></span><span role="cell" style="display: flex; align-items: center"><span aria-hidden="true" style="color: #3D3D3F">—</span></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; padding: 0 12px; border-radius: 8px; font-size: 12px; background: #222226; color: #F2F2F3; opacity: 0.4; cursor: default">Switch</button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Primary button</span><span role="cell" style="display: flex; align-items: center"><button style="height: 28px; padding: 0 12px; border-radius: 999px; font-size: 13px; font-weight: 500; background: #F2F2F3; color: #0E0E10">Compact</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 28px; padding: 0 12px; border-radius: 999px; font-size: 13px; font-weight: 500; background: #FFFFFF; color: #0E0E10">Compact</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 28px; padding: 0 12px; border-radius: 999px; font-size: 13px; font-weight: 500; background: #C8C8CC; color: #0E0E10">Compact</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 28px; padding: 0 12px; border-radius: 999px; font-size: 13px; font-weight: 500; background: #F2F2F3; color: #0E0E10; outline: 2px solid #F2F2F3; outline-offset: 2px">Compact</button></span><span role="cell" style="display: flex; align-items: center"><span aria-hidden="true" style="color: #3D3D3F">—</span></span><span role="cell" style="display: flex; align-items: center"><button style="height: 28px; padding: 0 12px; border-radius: 999px; font-size: 13px; font-weight: 500; background: #F2F2F3; color: #0E0E10; opacity: 0.4; cursor: default">Compact</button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Create pill</span><span role="cell" style="display: flex; align-items: center"><button style="display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; font-size: 13px; background: #272729; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button></span><span role="cell" style="display: flex; align-items: center"><button style="display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; font-size: 13px; background: #303034; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button></span><span role="cell" style="display: flex; align-items: center"><button style="display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; font-size: 13px; background: #3D3D3F; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button></span><span role="cell" style="display: flex; align-items: center"><button style="display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; font-size: 13px; background: #272729; color: #F2F2F3; outline: 2px solid #F2F2F3; outline-offset: 2px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button></span><span role="cell" style="display: flex; align-items: center"><button style="display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; font-size: 13px; background: #3D3D3F; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button></span><span role="cell" style="display: flex; align-items: center"><button style="display: inline-flex; align-items: center; gap: 8px; height: 38px; padding: 0 17px; border-radius: 19px; font-size: 13px; background: #272729; color: #F2F2F3; opacity: 0.4; cursor: default"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M12 5v14"></path></svg>Create</button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Icon button</span><span role="cell" style="display: flex; align-items: center"><button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: transparent; color: #9A9AA0"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #1A1A1D; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: transparent; color: #9A9AA0; outline: 2px solid #F2F2F3; outline-offset: 2px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: #222226; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="More" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 8px; background: transparent; color: #9A9AA0; opacity: 0.4; cursor: default"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3.5" cy="8" r="1.2"></circle><circle cx="8" cy="8" r="1.2"></circle><circle cx="12.5" cy="8" r="1.2"></circle></svg></button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Round icon button</span><span role="cell" style="display: flex; align-items: center"><button aria-label="New chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="New chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #272729; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="New chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303034; color: #F2F2F3"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="New chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226; color: #F2F2F3; outline: 2px solid #F2F2F3; outline-offset: 2px"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><span aria-hidden="true" style="color: #3D3D3F">—</span></span><span role="cell" style="display: flex; align-items: center"><button aria-label="New chat" style="width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #222226; color: #F2F2F3; opacity: 0.4; cursor: default"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3v10M3 8h10"></path></svg></button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Send button</span><span role="cell" style="display: flex; align-items: center"><button aria-label="Send" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303033"><span aria-hidden="true" style="width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="Send" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #3D3D3F"><span aria-hidden="true" style="width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #FFFFFF; color: #0E0E10"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="Send" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #3D3D3F"><span aria-hidden="true" style="width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #C8C8CC; color: #0E0E10"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button></span><span role="cell" style="display: flex; align-items: center"><button aria-label="Send" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303033; outline: 2px solid #F2F2F3; outline-offset: 2px"><span aria-hidden="true" style="width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button></span><span role="cell" style="display: flex; align-items: center"><span aria-hidden="true" style="color: #3D3D3F">—</span></span><span role="cell" style="display: flex; align-items: center"><button aria-label="Send" style="width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #303033; opacity: 0.4; cursor: default"><span aria-hidden="true" style="width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; border-radius: 50%; background: #F2F2F3; color: #0E0E10"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 11.5l7-7M5.5 4.5h6v6"></path></svg></span></button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Switch</span><span role="cell" style="display: flex; align-items: center"><div role="group" aria-label="View" style="display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D"><button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button><button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Issues</button></div></span><span role="cell" style="display: flex; align-items: center"><div role="group" aria-label="View" style="display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D"><button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button><button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #F2F2F3">Issues</button></div></span><span role="cell" style="display: flex; align-items: center"><div role="group" aria-label="View" style="display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D"><button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button><button style="height: 28px; padding: 0 14px; border-radius: 999px; background: #222226; color: #F2F2F3">Issues</button></div></span><span role="cell" style="display: flex; align-items: center"><div role="group" aria-label="View" style="display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D"><button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button><button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0; outline: 2px solid #F2F2F3; outline-offset: 2px">Issues</button></div></span><span role="cell" style="display: flex; align-items: center"><div role="group" aria-label="View" style="display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D"><button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Chat</button><button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Issues</button></div></span><span role="cell" style="display: flex; align-items: center"><div role="group" aria-label="View" style="display: inline-flex; gap: 2px; padding: 3px; border-radius: 999px; background: #1A1A1D; opacity: 0.4; cursor: default"><button aria-current="page" style="height: 28px; padding: 0 14px; border-radius: 999px; background: #303034; font-weight: 500">Chat</button><button style="height: 28px; padding: 0 14px; border-radius: 999px; color: #9A9AA0">Issues</button></div></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Row</span><span role="cell" style="display: flex; align-items: center"><button style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 156px; padding: 8px 10px; border-radius: 10px; text-align: left; background: transparent"><span style="font-weight: 500">Bitcoin price</span><span style="font-size: 12px; color: #9A9AA0">Now</span></button></span><span role="cell" style="display: flex; align-items: center"><button style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 156px; padding: 8px 10px; border-radius: 10px; text-align: left; background: #1A1A1D"><span style="font-weight: 500">Bitcoin price</span><span style="font-size: 12px; color: #9A9AA0">Now</span></button></span><span role="cell" style="display: flex; align-items: center"><button style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 156px; padding: 8px 10px; border-radius: 10px; text-align: left; background: #272729"><span style="font-weight: 500">Bitcoin price</span><span style="font-size: 12px; color: #9A9AA0">Now</span></button></span><span role="cell" style="display: flex; align-items: center"><button style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 156px; padding: 8px 10px; border-radius: 10px; text-align: left; background: transparent; outline: 2px solid #F2F2F3; outline-offset: 2px"><span style="font-weight: 500">Bitcoin price</span><span style="font-size: 12px; color: #9A9AA0">Now</span></button></span><span role="cell" style="display: flex; align-items: center"><button style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 156px; padding: 8px 10px; border-radius: 10px; text-align: left; background: #222226"><span style="font-weight: 500">Bitcoin price</span><span style="font-size: 12px; color: #9A9AA0">Now</span></button></span><span role="cell" style="display: flex; align-items: center"><button style="display: flex; align-items: baseline; justify-content: space-between; gap: 8px; width: 156px; padding: 8px 10px; border-radius: 10px; text-align: left; background: transparent; opacity: 0.4; cursor: default"><span style="font-weight: 500">Bitcoin price</span><span style="font-size: 12px; color: #9A9AA0">Now</span></button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Toggle</span><span role="cell" style="display: flex; align-items: center"><button role="switch" aria-checked="false" aria-label="Off" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #303034"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 999px; background: #8F8F91"></span></button></span><span role="cell" style="display: flex; align-items: center"><button role="switch" aria-checked="false" aria-label="Off, hover" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #3D3D3F"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 999px; background: #8F8F91"></span></button></span><span role="cell" style="display: flex; align-items: center"><button role="switch" aria-checked="false" aria-label="Off, pressed" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #3D3D3F"><span aria-hidden="true" style="width: 22px; height: 18px; border-radius: 999px; background: #8F8F91"></span></button></span><span role="cell" style="display: flex; align-items: center"><button role="switch" aria-checked="false" aria-label="Off, focus" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #303034; outline: 2px solid #F2F2F3; outline-offset: 2px"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 999px; background: #8F8F91"></span></button></span><span role="cell" style="display: flex; align-items: center"><button role="switch" aria-checked="true" aria-label="On" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-end; border-radius: 999px; background: #F2F2F3"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 999px; background: #0E0E10"></span></button></span><span role="cell" style="display: flex; align-items: center"><button role="switch" aria-checked="false" aria-label="Off, disabled" style="flex: none; width: 36px; height: 22px; padding: 2px; display: flex; justify-content: flex-start; border-radius: 999px; background: #303034; opacity: 0.4; cursor: default"><span aria-hidden="true" style="width: 18px; height: 18px; border-radius: 999px; background: #8F8F91"></span></button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Text field</span><span role="cell" style="display: flex; align-items: center"><input aria-label="Name" value="" placeholder="Name your bot" style="width: 156px; height: 40px; padding: 0 12px; border: 0; outline: none; border-radius: 10px; background: #1A1A1D; color: #F2F2F3; font-size: 14px"></span><span role="cell" style="display: flex; align-items: center"><input aria-label="Name" value="" placeholder="Name your bot" style="width: 156px; height: 40px; padding: 0 12px; border: 0; outline: none; border-radius: 10px; background: #1F1F23; color: #F2F2F3; font-size: 14px"></span><span role="cell" style="display: flex; align-items: center"><span aria-hidden="true" style="color: #3D3D3F">—</span></span><span role="cell" style="display: flex; align-items: center"><input aria-label="Name" value="Mira" placeholder="Name your bot" style="width: 156px; height: 40px; padding: 0 12px; border: 0; outline: none; border-radius: 10px; background: #1A1A1D; color: #F2F2F3; font-size: 14px; box-shadow: 0 0 0 1.5px #9A9AA0"></span><span role="cell" style="display: flex; align-items: center"><span aria-hidden="true" style="color: #3D3D3F">—</span></span><span role="cell" style="display: flex; align-items: center"><input aria-label="Name" value="" placeholder="Name your bot" style="width: 156px; height: 40px; padding: 0 12px; border: 0; outline: none; border-radius: 10px; background: #1A1A1D; color: #F2F2F3; font-size: 14px; opacity: 0.4; cursor: default"></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Dropdown button</span><span role="cell" style="display: flex; align-items: center"><button aria-haspopup="listbox" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #272729; font-size: 12px">English<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-haspopup="listbox" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #303034; font-size: 12px">English<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-haspopup="listbox" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #3D3D3F; font-size: 12px">English<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-haspopup="listbox" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #272729; font-size: 12px; outline: 2px solid #F2F2F3; outline-offset: 2px">English<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-haspopup="listbox" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #3D3D3F; font-size: 12px">English<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10l4-4 4 4"></path></svg></button></span><span role="cell" style="display: flex; align-items: center"><button aria-haspopup="listbox" style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px 0 12px; border-radius: 8px; background: #272729; font-size: 12px; opacity: 0.4; cursor: default">English<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"></path></svg></button></span></div>
<div role="row" style="display: grid; grid-template-columns: 150px repeat(6, 1fr); align-items: center; column-gap: 12px; min-height: 64px; padding: 8px 16px; border-radius: 12px; background: #141416"><span role="rowheader" style="font-weight: 500">Text button</span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; font-size: 12px; background: none; color: #9A9AA0">Show more</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; font-size: 12px; background: none; color: #F2F2F3">Show more</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; font-size: 12px; background: none; color: #C8C8CC">Show more</button></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; font-size: 12px; background: none; color: #9A9AA0; outline: 2px solid #F2F2F3; outline-offset: 2px; border-radius: 4px">Show more</button></span><span role="cell" style="display: flex; align-items: center"><span aria-hidden="true" style="color: #3D3D3F">—</span></span><span role="cell" style="display: flex; align-items: center"><button style="height: 32px; font-size: 12px; background: none; color: #9A9AA0; opacity: 0.4; cursor: default">Show more</button></span></div>
</div>
</div>
```

---

# Part 3 · New pieces in the screens

These appear in the screens above but are not in the component stylesheet yet. Values are exact; names in brackets are the matching tokens.

| Piece | Where | How it is built |
|---|---|---|
| Toggle | Settings | A `button` with `role="switch"` and `aria-checked`. 36 × 22px, 2px padding, full pill. On: track `#F2F2F3` (ink), 18px knob `#0E0E10` (on-ink) at the right. Off: track `#303034` (fill-active), knob `#8F8F91` (ink-faint) at the left. |
| Dropdown button | Settings | A quiet button, 32px high, padding `0 8px 0 12px`, 8px corners, `#272729` (fill-strong), 12px text, with a 16px chevron-down after the value. |
| Settings row | Settings | 56px minimum height, padding `10px 16px`, `#1A1A1D` (surface). Left: a 13px weight-500 title with an optional 12px `#9A9AA0` line under it. Right: one control. Rows in a group are stacked 2px apart inside a container with 16px corners and `overflow: hidden`; the group has a 12px `#9A9AA0` label above it. |
| Settings section list | Settings | Text-only rows in the left column: 36px high, padding `0 10px`, 8px corners. The open one has `#222226` (fill) and weight 500; the rest are `#C8C8CC` (ink-2). |
| Issue row | Issues, list | A `button` 44px high, padding `0 10px`, 10px corners, 12px gaps: an 18px status mark, the number (12px `#9A9AA0`, 44px wide), the title (14px, one line with ellipsis), then the worker (a 20px tile with 6px corners holding its number, and its name at 12px) and the time (12px, 64px wide, right-aligned). Hovered: `#222226` background and a 28px "Spawn worker" button on `#303034`. Done: title `#8F8F91` with a line through it. |
| Status marks | Issues | The same three as the to-do list: an empty `#3D3D3F` ring (to do), the ring with a bright quarter (in progress), a round `#303034` tick (done). |
| List / Board switch | Issues | The standard switch (`gh-switch`), placed left of "New issue". |
| Board column | Issues, board | `#141416` (sidebar) with 20px corners and padding `4px 8px 8px`; a 36px label row (12px `#9A9AA0`, name and count); cards stacked 8px apart. Three equal columns, 12px apart, filling the width. |
| Board card | Issues, board | A `button` with 12px padding, 12px corners, `#1A1A1D` (surface), 10px gaps. Top line: status mark, number, time. Then the title at 14px, wrapping. Then the worker, or on the hovered card (`#222226`) the "Spawn worker" button. |
| File row | Files panel | A `button` with padding `8px 10px`, 10px corners, 10px gaps: a 32px icon tile (8px corners, `#222226`, a 16px line icon in `#C8C8CC`), the name (13px, weight 500) over its kind and size (12px `#9A9AA0`), and the time at the right. The open file has a `#222226` background and a `#303034` tile. Icons: picture, table, document, folder. |
| Plan card | Plans | 20px padding, 20px corners, 16px gaps, `#1A1A1D`; the featured one is `#222226` with a 22px "Most popular" pill on `#3D3D3F`. Name 15px weight 500; price 30px weight 500 with a 13px `#9A9AA0` unit; one or two lines of description; a 36px full-width pill button; then a list of features, each with a 16px `#9A9AA0` tick. Buttons: current plan `#222226` with `#9A9AA0` text and disabled; featured `#F2F2F3` with `#0E0E10` text; other `#303034`. |
| Modal | Plans | A scrim of `rgba(0, 0, 0, 0.6)` over the whole window; the dialog is 920px wide at most, 28px padding, 24px corners, `#141416`, with the pop shadow (`0 0 0 1px #2B2B2E, 0 12px 32px rgba(0, 0, 0, 0.5)`). A round close button top right. |
| Bot modal | New bot, Edit bot | A dialog 520px wide at most, 24px padding, 24px corners, `#141416` (sidebar), pop shadow, parts stacked 16px apart. Title 20px weight 500 with a 32px round close button (`#222226`, icon `#9A9AA0`). Foot: 36px pill buttons, 8px apart, at the right: Cancel on `#222226`, the main one `#F2F2F3` with `#0E0E10` text and weight 500 ("Create bot", at 40% strength until there is a name; "Save" when editing). When editing, "Delete bot" sits at the left as a text button in `#9A9AA0`. |
| Picture picker | New bot, Edit bot | Centred. A `button` 64 × 64px with 16px corners; there is no separate "Choose picture" button. Empty: `#1A1A1D` with an inset 1.5px `#303034` line and a 16px plus in `#9A9AA0`. Filled: `#303034` showing the picture (or the first letter at 24px weight 500) with a 22px round `#3D3D3F` badge holding a 12px plus, hanging 6px outside the bottom right corner, ringed 2px in `#141416`. Under it, 8 to 12px away: "PNG or JPG" at 12px `#9A9AA0`. |
| Text field | New bot, Edit bot | A 12px `#9A9AA0` label, 6px above an `input` 40px high, padding `0 12px`, 10px corners, `#1A1A1D` (surface), 14px text, no border. Focused: a 1.5px `#9A9AA0` ring (`box-shadow: 0 0 0 1.5px #9A9AA0`). The Name field is 240px wide and centred, with its label and its text centred too. |
| Dropdown field | New bot, Edit bot | Same label. A `button` 40px high, padding `0 10px 0 12px`, 10px corners, `#1A1A1D`, 14px text at the left and a 16px chevron-down in `#9A9AA0` at the right. Full width. |
| Toggle row | New bot, Edit bot | Like a settings row but alone: 56px minimum height, padding `10px 16px`, 16px corners, `#1A1A1D`; a weight-500 title over a 12px `#9A9AA0` line, and the toggle at the right. |
| Voice call bar | Voice call | A pill floating 12px from the top of the window, centred, above everything: `inline-flex`, 64px high, padding `0 12px`, 8px gaps, full pill corners, `#1A1A1D` (surface), pop shadow. Left to right: the orb, the level bars (margin `0 20px 0 6px`), then four 40px round buttons: call settings and show chat (`#272729`, icon `#B4B4B8`), mute (`#272729`, icon `#F2F2F3`; when muted `#3D3D3F` with the mic crossed out and `aria-pressed="true"`), and end call (`#F2F2F3` with a `#0E0E10` hang-up icon; the only light button). No name or timer in the bar. |
| Orb | Voice call | The bot in a call: a 40px circle filled with `radial-gradient(circle at 34% 28%, #FFFFFF 0%, #E6E6E8 38%, #9A9AA0 100%)` and two small white glints (5 × 9px and 4 × 7px ovals, turned -24 degrees, upper right). At 50% strength when you are muted. |
| Level bars | Voice call | Sixteen upright bars, each 4px wide with 2px round ends, 3px apart, centred on a 32px line. Speaking: `#F2F2F3`, heights from 8 to 30px, rising to the right. Listening: `#9A9AA0`, 4 to 10px. Muted: `#3D3D3F`, all 4px, so they read as dots. In the moving version the heights follow the live sound level. |
| Voice chat marker | Voice call | One line at the end of the chat, right-aligned: a 14px icon of five upright lines, then "Voice chat · 02:14", 12px `#9A9AA0`, tabular numerals, 6px gap. It records that a call took place and how long it has run. |

## State rules

The "Interactive states" screen in Part 2 shows these on twelve controls. The rules behind it:

| State | Rule | Examples |
|---|---|---|
| Hover | One step of grey lighter. Controls with no fill get the faintest fill. | Button `#222226` → `#272729`. Create pill and dropdown button `#272729` → `#303034`. Plain icon button and row: no fill → `#1A1A1D`, icon `#9A9AA0` → `#F2F2F3`. Primary button `#F2F2F3` → `#FFFFFF`. Text button `#9A9AA0` → `#F2F2F3`. Text field `#1A1A1D` → `#1F1F23`. Toggle, off: track `#303034` → `#3D3D3F`. |
| Pressed | Two steps lighter than rest. | Button `#303034`. Create pill and dropdown button `#3D3D3F`. Plain icon button `#222226`. Row `#272729`. Primary button `#C8C8CC`. Text button `#C8C8CC`. Send button: socket `#3D3D3F`, the ball shrinks from 30 to 26px and turns `#C8C8CC`. Toggle: the knob stretches from 18 to 22px wide. |
| Focus | `outline: 2px solid #F2F2F3; outline-offset: 2px`, on top of the rest look. Keyboard focus only. | A text field shows a 1.5px `#9A9AA0` ring instead of the outline. In a switch, the outline goes on the option that has focus. |
| Selected or open | The strongest fill the control has. | Switch option `#303034` with weight 500. Row `#222226`. Plain icon button `#222226`. Create pill and dropdown button `#3D3D3F` while their menu is open; the dropdown chevron points up. Toggle, on: track `#F2F2F3`, knob `#0E0E10` at the right. |
| Disabled | `opacity: 0.4` and `cursor: default`; no hover or pressed look. | Every control. |

---

# Part 4 · Setup prompts for the components that move

These are the original prompts from Bencho (MIT, bencho.dev/licence), unchanged. Each one sets up the animated React version of a component. They carry their own colours, some of them blue: when you use one, replace its colours, corners and font with the Ghost tokens from Part 1, and follow the Ghost rules for that component.

## Create menu  (for the Ghost component Button)

```text
Add the "Create menu" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named CreateMenu, from the source below.
2. Install what it needs: npm i framer-motion lucide-react
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --board
     --fill-on
     --fill-on-rgb
     --fill-slab
     --font-ui
     --ink
     --ink-rgb
     --pane-edge

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- CreateMenu.tsx ---

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { FileText, Folder, Grid2x2, Plus, Table2 } from "lucide-react";

/* ══ Liquid ═══════════════════════════════════════════════
   Three metaball studies: a toggle, a reorderable list, and
   a create menu.

   RECONSTRUCTED. The original file was destroyed; this is
   rebuilt against the surviving stylesheet, which specifies
   the geometry, the layering and the timing exactly. The
   behaviour matches what index.css and the catalog demos
   require. The original's internal reasoning is not
   recoverable and is not reproduced here.

   ── the shared constraint ───────────────────────────────
   Everything on a filtered layer must be OPAQUE. The goo
   filter thresholds alpha, so a translucent fill under it
   disappears. That is why each of these has two layers: an
   opaque blob layer that carries the filter, and an unfiltered
   layer above it carrying the text — antialiased type would
   be eaten by the same threshold. */

/* ── inlined from lab/motionkit ──────────────────────── */
/* ══ liquid ═══════════════════════════════════════════════
   Shared parts for the Framer Motion layer: one spring, one
   goo filter, one velocity→skew binding.

   ── why the filter is a hook ────────────────────────────
   The filter is embedded in each component's own return, but
   its id CANNOT be a literal. Every block here renders twice
   at once — once in the wall card, once in the detail overlay
   — and duplicate SVG ids do not scope, they collide: the
   second instance silently steals the first one's filter.
   useId() gives each mount its own name.

   ── what the goo can and cannot do ──────────────────────
   This is feGaussianBlur + feColorMatrix, not a shader. The
   matrix multiplies alpha by `cut` and subtracts half of it,
   so alpha below 0.5 lands on zero and everything above 0.536
   is fully opaque. That hard edge is what fuses nearby shapes
   into one blob — and it is also why this must never touch
   text: glyph antialiasing lives entirely below 0.5, so type
   under this filter loses its edges and then itself. */

/* the elastic, as specified: ζ = 14 / (2·√(220·0.5)) ≈ 0.67,
   so it overshoots about 6% before it settles. A deliberate
   bounce, not a wobble. */
const LIQUID = {
  type: "spring" as const,
  stiffness: 220,
  damping: 14,
  mass: 0.5,
};

/* Non-drag blocks reuse the same feel without the overshoot,
   so a toggle does not bounce like a dragged card. */
/* ── the same liquid, without the overshoot ────────────────
   For shapes whose corner radius is animating: a spring that
   passes its target drags the radius past it too, and corners
   that dip under and come back read as a wobble rather than
   as a bounce.

   NOT just LIQUID with more damping, which is what this was.
   Raising damping alone to 30 against the same stiffness put
   ζ at 1.43 — comfortably overdamped, so it stopped
   overshooting by creeping: about 470ms to settle, against
   LIQUID's 290ms. It read as slow because it was.

   Stiffness comes up with the damping instead, which holds ζ
   at 1.03 — no overshoot, and it lands in about 180ms. */
const LIQUID_STILL = { ...LIQUID, stiffness: 420, damping: 30 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* ══ 3 · Create ═══════════════════════════════════════════
   One shape, and no filter on it — the other studies fuse two
   or more shapes, this has exactly one, so a blur could only
   damage it. The liquid here is entirely in the timing: the
   press sinks, and the spread starts while the sink is still
   running so there is never a still frame.

   The pill's width is measured from its own label and written
   back as --pill-w, so the label can change without the shape
   jumping. */

const ITEMS = [
  { icon: FileText, label: "Document" },
  { icon: Table2, label: "Spreadsheet" },
  { icon: Grid2x2, label: "Board" },
  { icon: Folder, label: "Folder" },
];

/* ── the menu's corners, and there are three ───────────────
   The panel is 28, the rows inside it are cut to 28 less the
   10px inset — concentric, which is what makes a row look like
   it belongs in the panel rather than merely sitting in one —
   and the shut pill is a 38px button, so 19 is round for it.

   One knob moves all three because they are one relationship:
   turn it down and the panel, the pill and the rows square off
   together. Each is capped at half its own height, past which
   a bigger number draws the same shape. */
const CRT_CORNER = 20;
const CRT_MAX = 40;

export function Create({ corner = CRT_CORNER }: { corner?: number } = {}) {
  const [open, setOpen] = useState(false);
  const [sink, setSink] = useState(false);

  const panel = useRef<HTMLDivElement | null>(null);
  const say = useRef<HTMLSpanElement | null>(null);
  const beat = useRef(0);

  const [sayW, setSayW] = useState(96);
  /* ── MEASURE TWICE: ONCE NOW, ONCE THE FONT IS REAL ────────
     .crt-say clips whatever it cannot fit, so this width being
     even slightly short takes the right edge off the last
     letter — and it was short two different ways.

     The rounding: offsetWidth is an integer and the label is
     not. "Create" measures 42.46 and comes back 42. The +1 is
     the fix; the error is always under a pixel so a pixel
     always covers it, and the pill is centred on the label so
     the spare costs nothing.

     The race, which is the one that made it intermittent: a
     layout effect runs before a webfont has swapped in, so on
     a cold cache this measured "Create" in the FALLBACK face
     and then froze that number for good. Warm cache measured
     Inter and looked fine — same code, different result, which
     is why it only cut the word sometimes. So measure again
     when the fonts are actually ready. */
  useLayoutEffect(() => {
    const el = say.current;
    if (!el) return;
    let live = true;
    const measure = () => { if (live) setSayW(el.offsetWidth + 1); };
    measure();
    document.fonts?.ready.then(measure).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => () => {
    window.clearTimeout(beat.current);
  }, []);

  /* No close button and no title bar — anywhere but the menu
     puts it away. Registered only while it is open, and in an
     effect, so the very press that opened it cannot close it
     on the same click. */
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      /* ── a press by SOMEBODY, not by the page ─────────────
         This listens on the document, so it hears every press
         anywhere — including the ones other components'
         demonstrations dispatch at themselves. One component
         performing is harmless; several at once are not. On a
         page showing six of them side by side this menu was
         opened by its own demonstration and then slammed shut
         a moment later by a neighbour's, and the rest of its
         script went on clicking a row that was no longer
         there.

         "Anywhere but the menu puts it away" was always about
         a person reaching past it. A scripted press on another
         component is not somebody deciding to leave. */
      if (!e.isTrusted) return;
      /* ── ASK THE VISIBLE BOX, NOT THE RESERVED ONE ───────
         This used to be panel.current.contains(target), and
         `panel` is the STAGE — the square this block reserves
         so that opening the menu does not resize the card
         under it. The stage is 305x305; the menu it holds is
         265x208. Everything in between is stage, so every
         press in it counted as a press on the menu and did
         nothing: measured at 48px of dead ground above the
         panel and 49 below, which is why closing it meant
         clicking well clear of the block rather than just off
         the menu.

         Hit-tested against the panel's own rectangle instead.
         Geometry rather than containment, because the thing
         that must be hit is smaller than the element the ref
         points at and there is no node covering only it — the
         liquid body is painted, not laid out.

         The rect is read per press rather than kept, since it
         is a different size on every frame of the open. */
      const box = panel.current
        ?.querySelector(".crt-panel")
        ?.getBoundingClientRect();
      const on =
        !!box &&
        e.clientX >= box.left && e.clientX <= box.right &&
        e.clientY >= box.top && e.clientY <= box.bottom;
      if (!on) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const press = () => {
    setSink(true);
    window.clearTimeout(beat.current);
    /* 60ms handoff against a 120ms sink: the spread begins
       while the press is still running. It was 95, which is
       most of the sink — long enough to read as a pause before
       anything opened. */
    beat.current = window.setTimeout(() => {
      setSink(false);
      setOpen(true);
    }, 60);
  };

  /* glyph + gap + label + the padding either side */
  const pillW = 18 + 8 + sayW + 34;

  /* the two the animation needs as NUMBERS — Framer writes
     borderRadius inline, so it cannot read a css variable */
  const panelR = clamp(corner, 0, CRT_MAX);
  const shutR = Math.min(19, panelR * (19 / CRT_CORNER));

  return (
    <motion.div
      className="crt-stage"
      data-open={open || undefined}
      data-sink={sink || undefined}
      ref={panel}
      style={{
        "--pill-w": `${pillW}px`,
        "--crt-r": `${clamp(corner, 0, CRT_MAX)}px`,
        /* the shut pill is 38 tall, so 19 is as round as it goes */
        "--crt-shut-r": `${Math.min(19, clamp(corner, 0, CRT_MAX) * (19 / CRT_CORNER)).toFixed(2)}px`,
        /* concentric: the panel's corner less its 10px inset,
           and no rounder than the 34px row's own half */
        "--crt-row-r": `${Math.min(17, Math.max(0, clamp(corner, 0, CRT_MAX) - 10)).toFixed(2)}px`,
      } as React.CSSProperties}
    >
      <div className="crt-blobs" aria-hidden="true">
        {/* LIQUID_STILL, not LIQUID. A spring past the target
            takes the corner radius with it — the corners dip
            under 28 and come back, which is a wobble, not a
            bounce. This is the one shape here that must not
            overshoot. */}
        <motion.div
          className="crt-body"
          animate={{
            width: open ? 212 : pillW,
            height: open ? 166 : 38,
            /* ── from the knob, not from two literals ──────
               Framer writes this inline every frame, so the
               stylesheet's `var(--r)` on .crt-body never gets
               a look in — the CSS variables set on the stage
               reach the ROWS, and this shape has to be told
               separately. Same two numbers the vars carry:
               the panel's own corner, and a 38px pill's half
               when it is shut. */
            borderRadius: open ? panelR : shutR,
          }}
          transition={LIQUID_STILL}
        />
      </div>

      <button className="crt-pill" onClick={press} aria-expanded={open}>
        <span className="crt-glyph" aria-hidden="true">
          <Plus size={16} strokeWidth={2} />
        </span>
        <span className="crt-say" style={{ width: sayW || undefined }}>
          <span ref={say}>Create</span>
        </span>
      </button>

      <div className="crt-panel">
        {/* each row lights its own wash — see .crt-item button::before;
            nothing travels between them */}
        <ul className="crt-menu">
          {ITEMS.map((it, i) => (
            <li
              className="crt-item"
              key={it.label}
              /* tightened with the shell. The last row used to
                 start at 162ms — after a box that now finishes
                 in 180 — so the menu kept arriving for half a
                 second after it had opened. */
              style={{ transitionDelay: open ? `${30 + i * 22}ms` : "0ms" }}
            >
              <button
                onClick={() => { setOpen(false); }}
              >
                <it.icon size={16} strokeWidth={2} />
                {it.label}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </motion.div>
  );
}

--- css ---

/* the create menu has no ::before to hang it on — its shape
   is a blob on a metaball layer — so its ring is a spread
   shadow, which is the same mark by another means */
[data-stroke="on"] .crt-body {
  box-shadow: 0 0 0 1px var(--pane-edge);}

/* ── 5 · create ──────────────────────────────────────────── */
/* ── back to 244 ────────────────────────────────────────────
   The stage, the panel and the rows are the numbers this was
   drawn at. They had been shrunk three times chasing a
   request that was only ever about the PILL — and shrinking
   the panel with it was wrong twice over: the open state is
   sized by the four rows it has to hold, so taking it down
   crushed the rows, and the stage is sized by the panel plus
   the room the blobs need to travel, so taking THAT down left
   the metaball nowhere to go.

   One number is smaller than it was, and it is the one that
   was asked about. */
.crt-stage {
  position: relative;
  width: 244px; height: 244px;
  /* the two states, as two sets of numbers. One attribute
     picks between them and everything else follows. */
  /* The pill, and only the pill. Its WIDTH is set inline from
     the measured label — see Liquid.tsx — so this is the
     fallback for the frame before that measurement lands, and
     the height is the part that lives here. 46 before. */
  --pill-w: 120px;
  --pill-h: 38px;
  --panel-w: 212px;
  --panel-h: 166px;    /* four rows and the padding; no header any more */
  --w: var(--pill-w);
  --h: var(--pill-h);
  --r: var(--crt-shut-r, 999px);}

.crt-stage[data-open="true"] {
  --w: var(--panel-w);
  --h: var(--panel-h);
  /* 28 outside against a 10px inset leaves 18 for the rows to
     nest in, and a 34px row rounds fully at 17 — so the two
     curves are concentric rather than merely both round. The
     Corner knob moves all three together; see Liquid.tsx. */
  --r: var(--crt-r, 28px);}

/* No metaball filter on this one, and that is the point. The
   other studies have two or more shapes that have to fuse;
   this has exactly one, so a blur can only damage it — at the
   radius the others use, a fifth of this shape's height, the
   corners came back bulged and uneven instead of at the
   radius they were given. The liquid here is entirely in the
   timing. */
.crt-blobs {
  position: absolute; inset: 0;
  pointer-events: none;}

/* one shape, dead centre, in both states */
/* ── CENTRED BY AUTO MARGINS, and it has been three things ──
   A negative margin first, which had to be animated alongside
   the size — two axes on different clocks, and the box drifted
   34px above centre halfway through the morph.

   Then `left: 50%` with `translate(-50%, -50%)`, which fixed
   that: a percentage translate is always half of whatever the
   box is right now, so there is nothing to keep in step.

   And now auto margins, which are self-correcting in the same
   way and use NO TRANSFORM AT ALL. That is the whole reason
   for the third version. This box is a motion.div whose width
   and height Framer writes inline on every frame of the open,
   and a CSS transform on a Framer-managed element is the trap
   this codebase has hit before — CSS `translate` and `scale`
   resolve BEFORE `transform`, and anything the library decides
   to write into `transform` takes the centring with it.
   Reported on iOS as the menu jumping to one side as it opens,
   which is exactly what a lost -50% looks like.

   `inset: 0` plus `margin: auto` centres an absolutely
   positioned box against its containing block whatever size
   the box currently is — no transform to lose, nothing to
   animate, and the same answer every frame. */
.crt-body {
  position: absolute;
  inset: 0;
  margin: auto;
  width: var(--w); height: var(--h);
  border-radius: var(--r);

  background: var(--slab);

  /* No shadow. It had four stacked ones, added when this
     became a white panel on the argument that a white panel on
     a white page has no edge — which was true, and was still
     the wrong fix: it made the menu read as a card lifted off
     the page rather than as the page opening up. Stroke is the
     way to give it an edge now, and it is off by default. */
  /* One move: width, height and the corner all run the same
     curve for the same time. Staggering the axes made the
     open read as two animations queued up rather than one
     thing changing size.

     And no overshoot. A spring past the target takes the
     corner radius with it — the corners dipped under 28 and
     came back, which is a wobble, not a bounce. This curve is
     quick off the mark and lands without ever passing the
     number it is going to. */
  /* width, height and the corner are Framer's now; `scale` stays
     here because the press beat is a discrete state, not a value
     being interpolated from JS. */
  transition: scale 420ms cubic-bezier(0.22, 1, 0.36, 1);}

/* The first beat: pressed down. A plain uniform shrink — the
   button gets smaller, nothing squashes and nothing spreads.
   In fast, because a press should be felt at once and not
   eased into. */
.crt-stage[data-sink="true"] .crt-body,
.crt-stage[data-sink="true"] .crt-pill {
  scale: 0.94;
  /* 120 against a 95ms handoff: the spread starts while this
     is still running, so there is never a frame where nothing
     is moving */
  transition: scale 160ms cubic-bezier(0.22, 1, 0.36, 1);}

/* and closing is the same single move, run down */
.crt-stage:not([data-open="true"]) .crt-body {
  transition: scale 220ms cubic-bezier(0.22, 1, 0.36, 1);}

/* ── a panel, not a slab of ink ───────────────────────────
   `--slab` is redefined for this component rather than
   changed at the root, because exactly two things read it and
   the other is the overlay's Copy button — a primary action
   that should stay filled.

   On the STAGE, not on the body. The shape and the type are
   deliberately two layers here — opaque blobs on a filtered
   one, text riding above on an unfiltered one — and they are
   siblings, so tokens set on the body reach the fill and
   none of the words. The stage is the first element that is
   an ancestor of both.

   `--board` and `--ink` both flip with the theme, so one
   definition covers both: white with dark type in light,
   #212429 with light type in dark — which is what dark
   already had. Only the light theme changes. */
.crt-stage {
  /* the fill layer first, and what this was before it as the
     fallback — so Auto is genuinely unchanged rather than a
     third value that happens to look similar */
  --slab: var(--fill-slab, var(--board));
  --on-slab: var(--fill-on, var(--ink));
  --on-slab-rgb: var(--fill-on-rgb, var(--ink-rgb));}

.crt-ink { position: absolute; inset: 0; }

/* the pill. It does not move aside, it is simply not there
   once the shape has spread. */
/* the same auto-margin centring as .crt-body above, and for
   the second reason given there: three boxes stacked on one
   stage, centred by two different mechanisms, can round a
   sub-pixel apart. One mechanism, one answer. */
.crt-pill {
  position: absolute;
  inset: 0;
  margin: auto;
  width: var(--pill-w); height: var(--pill-h);
  display: flex; align-items: center; justify-content: center; gap: 8px;
  border: 0; background: none;
  color: var(--on-slab);
  font-family: var(--font-ui);
  font-size: 13px;
  cursor: pointer;
  transition:
    width 420ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 160ms ease,
    scale 420ms cubic-bezier(0.22, 1, 0.36, 1);
  letter-spacing: 0em;}

.crt-stage[data-open="true"] .crt-pill {
  opacity: 0;
  pointer-events: none;
  transition: opacity 160ms ease;}

/* held at full strength through the press: fading it during
   the squash would hide the beat that the squash is for */
.crt-stage[data-sink="true"] .crt-pill { opacity: 1; }

.crt-glyph { display: grid; place-items: center; }

/* the pill takes the width of whatever it is saying, so the
   label can change without it jumping */
.crt-say {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-align: left;
  transition: width 420ms cubic-bezier(0.22, 1, 0.36, 1);}

/* inline-block so it has an offsetWidth to be measured by */
.crt-say > span { display: inline-block; }

/* the window, in the same place */
.crt-panel {
  position: absolute;
  inset: 0;
  margin: auto;
  width: var(--panel-w); height: var(--panel-h);
  padding: 12px 12px;
  color: var(--on-slab);
  pointer-events: none;}

.crt-stage[data-open="true"] .crt-panel { pointer-events: auto; }

.crt-menu {
  margin: 0; padding: 0;
  list-style: none;
  display: grid; align-content: start; gap: 2px;}

.crt-item {
  opacity: 0;
  transform: translateY(6px);
  /* the same curve as the shell, and no overshoot either: a
     row that slides past its resting line and comes back is
     the same wobble at a smaller size. Shortened with it —
     320ms of travel on a box that lands in 180 left the rows
     still moving after the shape had stopped. */
  transition: opacity 160ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1);}

.crt-stage[data-open="true"] .crt-item { opacity: 1; transform: none; }

.crt-item button {
  position: relative;
  width: 100%;
  display: flex; align-items: center; gap: 12px;
  height: 34px; padding: 0 16px;
  /* fully round, so a row nests inside the card's own corners
     instead of squaring off against them */
  border: 0; border-radius: var(--crt-row-r, 999px);
  background: none;
  /* 0.78, not the 0.72 this carried when the slab was dark.
     The same fraction is not the same contrast once the ink
     and the ground swap ends: light type at 0.72 on near
     black measured comfortably, dark type at 0.72 on white
     lands at 4.6:1 — over the line but only just, and this is
     the menu's only body text. */
  color: rgba(var(--on-slab-rgb), 0.78);
  font-family: var(--font-ui);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: color 220ms ease;
  letter-spacing: 0em;}

.crt-item button:hover { color: var(--on-slab); }

/* ── the hover wash, one per row ───────────────────────────
   It was one pill that travelled between rows and stretched
   on the way. Each row now fades its own in and out; nothing
   moves between them. */
.crt-item button::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: rgba(var(--on-slab-rgb), 0.08);
  opacity: 0;
  transition: opacity 220ms ease;
  pointer-events: none;}

@media (hover: hover) {
  .crt-item button:hover::before { opacity: 1; transition-duration: 160ms; }
}

.crt-item button:focus-visible::before { opacity: 1; }

/* the wash sits behind the label, inside its own row */
.crt-item button { isolation: isolate; }

@media (prefers-reduced-motion: reduce) {
  .crt-body, .crt-pill, .crt-item, .crt-say { transition-duration: 160ms; }
}

@media (prefers-reduced-motion: reduce) {
  .crt-stage[data-sink="true"] .crt-body,
    .crt-stage[data-sink="true"] .crt-pill { scale: 1; }
}
```

## Search  (for the Ghost component IconButton)

```text
Add the "Search" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named Search, from the source below.
2. It needs nothing beyond React.
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --bg
     --font-ui
     --g-blur
     --g-sat
     --ink
     --ink-2
     --ink-3
     --ink-4
     --ink-5
     --ink-rgb
     --pane
     --pane-edge

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- Search.tsx ---

import { useEffect, useRef, useState } from "react";

/* ══ Seek ═════════════════════════════════════════════════
   A search icon that becomes a search field.

   ONE OBJECT, NOT TWO. Everything here follows from that. The
   obvious build is an icon that fades out and an input that
   fades in, and it is obvious because it is easy — but two
   things swapping is never mistaken for one thing changing,
   however well the crossfade is tuned. So there is a single
   box whose WIDTH is the state, and the icon and the field
   are both inside it the whole time.

   Which turns the interesting problems into geometry rather
   than choreography:

   · The lens never moves relative to the box. It sits at a
     fixed inset from the left edge, and at the closed width
     that inset happens to centre it — (44 - 18) / 2 is 13,
     and 13 is also the padding the open field wants. So one
     number is both "centred in a circle" and "aligned in a
     field", and the lens travelling leftward across the page
     is not an animation anybody wrote. It is the box growing
     around a mark that stayed put.

   · The box grows from its middle, so the composition stays
     centred at every frame. Growing from the left would pin
     the lens and throw the field off-centre; growing from the
     right would slide the lens across the page. Neither is
     the object transforming, and both are what you get by
     accident.

   · Height never changes and the corner is fully round at
     every width, so the SHAPE is one rule rather than a tween
     with two ends. At 44 it is a circle and at 320 a pill,
     and those are the same statement. The radius used to
     interpolate 22 → 13, which was a second thing that had
     to agree with the first; a stadium corner needs no
     agreement at all.

   The press is a real beat. A click compresses the object for
   a moment before it expands, because a thing that yields
   before it moves reads as having been pushed, and a thing
   that only moves reads as having been triggered. */

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

/* 0..100 into the two numbers a spring actually has.

   50 is what Humidity and Brightness were tuned at, which is
   the rule every elastic knob on this bench follows — see
   lab/motion. Turn the panel to the middle and nothing has
   changed.

   Both ends have to be usable, which is what fixes the range:
   at 0 it is slow and heavy and still arrives, at 100 it is
   quick with a visible overshoot, and nowhere in between does
   it ring for longer than it takes to read. */
/* The pair is chosen by DAMPING RATIO and then written back
   as stiffness and decay, because the ratio is the thing a
   person is actually setting and the two numbers on their own
   do not say what they add up to.

     zeta = -ln(d) / (2 * sqrt(k))

   The first version of this ran 0.06..0.26 stiffness against
   0.93..0.74 decay, which reads as a sensible spread and is
   not one: it puts zeta between 0.15 and 0.16 across the
   WHOLE range, so every setting overshot by about sixty per
   cent and the knob only changed how fast it did it. Pull's
   return went 130px past its own resting position and lifted
   the content off the top of the card.

     0   → zeta ~0.85, heavy, arrives without a ring
     50  → zeta ~0.41, near where Humidity and Brightness sit
     100 → zeta ~0.20, lively, two visible rebounds

   Both ends shippable, which is the constraint that fixed the
   numbers rather than taste. */
const springOf = (tune: number) => ({
  /* stiffness: how hard it is pulled toward the target */
  k: 0.08 + (tune / 100) * 0.16,
  /* decay, per frame: how much of the velocity survives */
  d: 0.62 + (tune / 100) * 0.2,
});

/* Units matter. The snap threshold is absolute, so a caller
   works in pixels or in 0..100 — a spring driven over 0..1
   would be "settled" before it had visibly moved. */
function useSpring(target: number, tune = 50, instant = false) {
  const [at, setAt] = useState(target);
  const cur = useRef(target);
  const vel = useRef(0);
  const raf = useRef(0);

  useEffect(() => {
    if (instant) {
      cur.current = target;
      vel.current = 0;
      setAt(target);
      return;
    }
    const { k, d } = springOf(tune);
    let prev = 0;
    const tick = (t: number) => {
      const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
      prev = t;
      vel.current += (target - cur.current) * k * dt;
      vel.current *= Math.pow(d, dt);
      cur.current += vel.current * dt;
      if (Math.abs(target - cur.current) < 0.02 && Math.abs(vel.current) < 0.02) {
        cur.current = target;
        vel.current = 0;
        setAt(target);
        raf.current = 0;
        return;
      }
      setAt(cur.current);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
    /* `tune` sits here beside `target` for the reason
       Brightness spells out: the loop closes over it, so
       without it a knob turned mid-flight would do nothing
       until something else restarted the effect. Restarting
       picks up from the refs, so it continues rather than
       snapping. */
  }, [target, tune, instant]);

  return at;
}

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
const stillness = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* The closed object: a circle, so the width IS the height.
   Was 44, which is a header control — and this is not in a
   header, it is the whole component, sitting alone on a card
   with 96px of frame around it. At 44 the shut state read as a
   small button somebody had left in the middle of a large
   card. It went to 64 for that, and back down to 48 on
   2026-11-07: at 64 the open field was a slab next to every
   other pill on the bench, which sit around 36–48.

   The stylesheet reads this through --shut rather than
   repeating it: the skin's height and the closed width are the
   same number by definition, and two places holding it is two
   places to get it wrong. */
const SHUT = 48;
/* the lens, and its inset. See the note above — this number
   is doing two jobs and they agree by construction.

   20, measured against the rest of the bench rather than
   picked. Every round icon button here sits between 0.44 and
   0.50 of its button — .gdock-item 20/44, .bar-tool 17/38,
   .gnav-item 17/38, the nav's own 18/36 — and this button is
   48 across, so 20 puts it at 0.42, in with the others (and
   on the 20 step icons snap to). 18 on a 64 was 0.28 and read
   as a small mark in a large circle.

   The STROKE is independent of this, which is the part I got
   wrong twice. The svg is an 18-unit viewBox, so a
   stroke-width of u units always draws at u/18 of the glyph's
   own size, whatever that size is — and lucide's 2-on-18 is
   the same 0.111. `stroke-width: 2` therefore matches the
   bench at any LENS, and resizing the icon does not disturb
   it. */
const LENS = 20;
const INSET = (SHUT - LENS) / 2;

/* the field's corner. 24 is half of its 48px height, which is
   the circle it is when shut and the pill it is when open. */
const CORNER = 24;

/* the resting field, wide screen and narrow. See the note on
   the `width` prop for why there are two.

   280 and not 240, which was the first answer and overshot:
   the button on a phone card is 64 x (260 / (field + 26)), so
   240 drew it at 63 against the 44 it started at — half again
   as big, which is a different component rather than a legible
   one. 280 lands at 54. The move that was actually wanted is
   the one you notice without being able to name it. */
const WIDE = 240; // + its 26px of frame: 266, inside the 300 standard block width
const SNUG = 220;

export function Seek({
  /* how far it leans toward the cursor, 0..100 */
  give = 50,
  /* how the width settles, 0..100 */
  spring = 20,
  /* The field's resting width, px. Back to 320 from 380, and
     that is what makes the BUTTON bigger rather than what makes
     the component smaller: the wall fits a card's contents by
     their bounding box, so on this card the button's size on
     screen is 64 x (fit / frame width). Widening the field
     spends the same budget on the part of the object you are
     not looking at while it is shut.

     ── AND THE DEFAULT IS NARROWER ON A PHONE ─────────────
     Undefined here rather than 320, because the two callers
     want different things. The panel always passes a number,
     so the knob stays live across its whole range wherever you
     are. The WALL passes nothing — it renders every card with
     no options at all — so a card falls through to the number
     below, and on a narrow column that number is 240.

     The arithmetic is the note above, run on a phone: a 375px
     screen gives the card a 260px fit, so a 346 frame drew the
     shut button at 48 and a 306 frame draws it at 54. Nothing
     about the object changed; the room reserved beside it did.

     Still well inside the knob's own 240..400 range, so this
     is a setting the component was drawn for rather than a
     number invented for one screen. */
  width,
  /* the field's own corner, 0..24 */
  corner = CORNER,
}: {
  give?: number;
  spring?: number;
  width?: number;
  corner?: number;
} = {}) {
  /* ── narrow, and it can change under you ────────────────
     A phone rotates and a desktop window gets dragged narrow;
     read once at mount and the frame would be wrong for the
     rest of the session. State rather than a ref because the
     width below is rendered, so it has to re-render. */
  const [snug, setSnug] = useState(
    () => typeof window !== "undefined"
      && window.matchMedia("(max-width: 760px)").matches,
  );
  /* ── and whether the screen has a keyboard of its own ────
     A different question from `snug` and it needs its own
     query: `snug` is about how much ROOM there is, and this is
     about what opening the field costs. A narrow desktop
     window is snug and types fine; a tablet is roomy and still
     throws half its screen away to a keyboard. */
  const [touch, setTouch] = useState(
    () => typeof window !== "undefined"
      && window.matchMedia("(pointer: coarse)").matches,
  );
  useEffect(() => {
    const room = window.matchMedia("(max-width: 760px)");
    const coarse = window.matchMedia("(pointer: coarse)");
    const read = () => { setSnug(room.matches); setTouch(coarse.matches); };
    room.addEventListener("change", read);
    coarse.addEventListener("change", read);
    return () => {
      room.removeEventListener("change", read);
      coarse.removeEventListener("change", read);
    };
  }, []);
  const span = width ?? (snug ? SNUG : WIDE);

  const frame = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const beat = useRef(0);
  const rest = useRef(0);

  const [open, setOpen] = useState(false);
  const [press, setPress] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [lean, setLean] = useState({ x: 0, y: 0 });
  const still = stillness();

  useEffect(() => () => {
    window.clearTimeout(beat.current);
    window.clearTimeout(rest.current);
  }, []);

  /* ── the width is the state ──────────────────────────────
     Tuned toward the top of the range by default: this is a
     control, and a control that wobbles reads as decoration.
     What the spring is for here is the tiny overshoot at the
     end — enough that the object arrives rather than stops,
     and not enough to notice as a bounce. */
  const target = open ? Math.max(SHUT, span) : SHUT;
  const w = useSpring(target, clamp(spring, 0, 100), still);

  /* how far through the transformation, 0 shut and 1 open */
  const p = clamp((w - SHUT) / Math.max(1, Math.max(SHUT, span) - SHUT), 0, 1);

  /* ── the magnet ──────────────────────────────────────────
     Measured from the FRAME, which never moves, and not from
     the object, which does. A vector read off a thing the
     vector is currently displacing is a feedback loop: it
     converges, but it converges by ringing, and the ring is
     visible as a shiver on an object this small.

     Off entirely once open. A field that drifts toward the
     pointer while you are trying to click into it is a field
     fighting you. */
  useEffect(() => {
    const el = frame.current;
    if (!el || open || still) return;
    let raf = 0;
    let at = { x: 0, y: 0 };
    const publish = () => { raf = 0; setLean(at); };
    const read = (e: PointerEvent) => {
      const b = el.getBoundingClientRect();
      /* the wall draws this at a fraction and the canvas at a
         zoom; a radius measured in screen pixels would be a
         different radius at each */
      const k = b.width / (el.offsetWidth || b.width) || 1;
      const dx = (e.clientX - (b.left + b.width / 2)) / k;
      const dy = (e.clientY - (b.top + b.height / 2)) / k;
      const d = Math.hypot(dx, dy);
      const R = 110;
      if (d > R) {
        if (at.x || at.y) { at = { x: 0, y: 0 }; if (!raf) raf = requestAnimationFrame(publish); }
        return;
      }
      /* A FEW PIXELS. The brief for this is "responsive, not
         following" and the difference is entirely in the
         ceiling: past about seven the object stops being a
         thing that acknowledges you and starts being a thing
         you are dragging around. */
      const pull = (1 - d / R) ** 1.4 * (2 + (give / 100) * 5);
      at = { x: (dx / (d || 1)) * pull, y: (dy / (d || 1)) * pull };
      if (!raf) raf = requestAnimationFrame(publish);
    };
    const gone = () => { at = { x: 0, y: 0 }; if (!raf) raf = requestAnimationFrame(publish); };
    document.addEventListener("pointermove", read, { passive: true });
    document.addEventListener("pointerleave", gone);
    return () => {
      document.removeEventListener("pointermove", read);
      document.removeEventListener("pointerleave", gone);
      cancelAnimationFrame(raf);
    };
  }, [open, give, still]);

  /* ── opening ─────────────────────────────────────────────
     Compress, then expand, then focus. The order matters and
     the gap is short: 90ms is long enough to be felt as the
     object yielding and short enough that nobody waits for
     it. Focus lands with the expansion rather than at the end
     of it, so the caret is already there when the field
     arrives — waiting for the width to settle puts a visible
     pause between the box being ready and the box being
     usable. */
  /* ── THE OBJECT OPENING, HEARD ───────────────────────────
     `expand` and `collapse` are the bench's pair for a thing
     opening and closing, and this is the block that most
     obviously does both — a circle becoming a field and back.
     They land on the press and on the release rather than on
     the width settling: the sound belongs to the decision, not
     to the animation catching up with it. */
  const start = () => {
    if (open) return;
    setPress(true);
    window.clearTimeout(beat.current);
    beat.current = window.setTimeout(() => {
      setPress(false);
      setOpen(true);
      field.current?.focus();
    }, still ? 0 : 90);
  };

  /* Away with nothing typed and it goes back. Away with
     something typed and it stays: the value IS the reason the
     field exists, and closing over it would either hide it or
     throw it away. */
  const away = () => {
    if (value.trim()) return;
    setOpen(false);
  };

  /* the lens acknowledges typing without performing it — one
     short beat per burst, not one per character */
  /* One short mark per BURST of typing, not one per key — the
     lens already works this way visually and the sound follows
     the same rule. A note per character is a typewriter, which
     is a different component. */
  const tapped = () => {
    setBusy(true);
    window.clearTimeout(rest.current);
    rest.current = window.setTimeout(() => setBusy(false), 340);
  };

  return (
    <div
      className="sek"
      ref={frame}
      data-open={open}
      data-press={press}
      data-busy={busy}
      data-flat={still || undefined}
      style={{
        "--sek-r": `${clamp(corner, 0, CORNER)}px`,
        "--w": `${w.toFixed(2)}px`,
        "--p": p.toFixed(3),
        /* the placeholder and the caret arrive in the last
           third, once there is somewhere for them to be */
        "--say": clamp((p - 0.55) / 0.45, 0, 1).toFixed(3),
        "--lx": `${lean.x.toFixed(2)}px`,
        "--ly": `${lean.y.toFixed(2)}px`,
        "--inset": `${INSET}px`,
        "--lens": `${LENS}px`,
        "--shut": `${SHUT}px`,
        /* ── THE FRAME FOLLOWS THE FIELD ──────────────────
           It was a fixed 440x116, sized for the widest the
           knob goes. The wall scales a component down by its
           BOUNDING BOX, so a frame sized for the maximum makes
           every smaller setting draw smaller — growing the
           object inside a fixed frame made the button on the
           card 35px where it had been 30, when the point was
           to make it considerably bigger.

           Tight to what is actually set, and the wall's own fit
           does the rest. It still never moves during an
           interaction: this changes with a knob, not with the
           open/shut state, which is what the magnet needs. */
        "--frame": `${Math.max(SHUT, span) + 26}px`,
        "--frameh": `${SHUT + 40}px`,
      } as React.CSSProperties}
    >
      <div className="sek-skin">
        {/* Drawn rather than imported. The lens has to take a
            state — it thickens a hair while you type — and an
            icon you cannot address is an icon that can only
            be swapped for another one. */}
        <svg className="sek-lens" viewBox="0 0 18 18" aria-hidden="true">
          <circle cx="7.6" cy="7.6" r="5.4" />
          <path d="M11.6 11.6 L15.4 15.4" />
        </svg>

        <input
          ref={field}
          className="sek-field"
          type="text"
          value={value}
          placeholder="Search"
          aria-label="Search"
          /* ── NO SOFTWARE KEYBOARD ON A TOUCH SCREEN ──────
             This is a block on a wall, not a search anybody is
             performing: tapping it threw up the keyboard, which
             on a phone covers half the page and hides the very
             transformation the block exists to show.

             `inputMode` and not `readOnly`, and not skipping
             the focus() in start(). Both of those would fix the
             keyboard and break something: readOnly kills typing
             for a tablet with a real keyboard attached, and not
             focusing kills the only way this closes — `away` is
             a blur handler, so a field that never takes focus
             never gives it back and would stay open for good.

             none means "I am focusable, I have a caret, do not
             raise the on-screen one", which is exactly the
             difference being asked for. */
          inputMode={touch ? "none" : undefined}
          tabIndex={open ? 0 : -1}
          onChange={(e) => { setValue(e.target.value); tapped(); }}
          onBlur={away}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            setValue("");
            setOpen(false);
            field.current?.blur();
          }}
        />

        {/* The way in, and only while there is a way in. When
            the field is open this is the field's own job, and
            a second target sitting over it would swallow the
            click that places the caret. */}
        {!open && (
          <button className="sek-hit" aria-label="Search" onClick={start} />
        )}
      </div>
    </div>
  );
}

--- css ---

/* ── flat panes ────────────────────────────────────────────
   Set data-surface="flat" on any ancestor and every glass
   surface under it becomes a solid fill with a hairline. The
   inner buttons already sit on rgba(var(--ink-rgb), 0.05)
   with no border, which is what flat wants anyway, so they
   need nothing.

   The frost is switched off at the element rather than through
   a token. A var() holding a url() filter cannot be validated
   at parse time, so the browser would treat it as invalid at
   computed-value time and drop the property outright — which
   breaks the two-declaration fallback the glass depends on. */
/* ══ stroke ═════════════════════════════════════════════════
   Whether a component draws a hairline round itself. OFF by
   default, which is the change: every glass surface carried
   one unconditionally, and a grey line round everything makes
   a wall of components look like a wall of boxes rather than
   a wall of things.

   The line is not load-bearing. A flat pane is a fill against
   a different fill and reads on its own; the ring was there
   to sharpen an edge that was already there.

   Placed ABOVE the glass rules on purpose. Glass draws its
   own lit rim, and that rim is the material rather than a
   stroke — it is what gives a pane thickness. So glass wins
   the border wherever the two meet, and Stroke governs the
   drawn line that flat surfaces would otherwise have. */
[data-stroke="on"] .lab::before,
[data-stroke="on"] .gcard::before,
[data-stroke="on"] .gpane::before,
[data-stroke="on"] .gnav::before,
[data-stroke="on"] .gdock::before,
/* the playful blocks. None of them is glass, so none has a
   lit rim for the stroke to lose to — the hairline is the
   only edge they can have, and it is the whole of what this
   control does for them. */
[data-stroke="on"] .esc-btn::before,
[data-stroke="on"] .slo-track::before,
[data-stroke="on"] .sek-skin::before {
  border-color: var(--pane-edge);}

/* ══ Seek ═══════════════════════════════════════════════════
   A search icon that becomes a search field, as one object.

   Everything below is width and radius. There is no crossfade
   between two components, no second element to keep in sync,
   and nothing that animates on a clock of its own — the box
   is sprung in JS and every other value here is derived from
   how far through that spring it is. That is the whole reason
   the transformation reads as continuous: there is only one
   number, so nothing can arrive at the wrong time relative to
   anything else. */
.sek {
  /* the frame is the composition. It never moves, which is
     what gives the magnet a stable home to measure from and
     keeps the object centred at every width. */
  position: relative;
  display: grid;
  place-items: center;
  /* ── THE FRAME IS `--frame`, and it was not ──────────────
     Seek.tsx computes `--frame` and `--frameh` from the width
     that is actually set — its note explains why at length:
     the wall fits a card by the BOUNDING BOX, so a frame sized
     for the widest the knob goes makes every smaller setting
     draw smaller. It has been publishing those two numbers to
     a stylesheet that ignored them and used a hard 380 x 96.

     Measured on a phone card: the frame reserved 380 for a
     field set to 320, the wall fitted 380 into 260, and the
     shut button — the only thing drawn at rest — came out at
     44px. The 36px of nothing was being paid for in the one
     part of the object you are looking at.

     With the variables wired up the knob does what its own
     comment says it does, and the frame is tight to what is
     set on every screen. */
  width: var(--frame, 380px);
  height: var(--frameh, 96px);
  font-family: var(--font-ui);}

/* ── the object ─────────────────────────────────────────────
   Width is the state. Height is fixed, so the radius can be
   derived from the width rather than animated beside it —
   at 44 the corner is 22 and the shape IS a circle, and there
   is no frame where the two disagree.

   The surface is the quietest thing that still reads as an
   object: a low-alpha ink fill and a hairline. No shadow, no
   glass, no gradient — at this size any of them would be the
   loudest thing on an otherwise empty page. */
.sek-skin {
  position: relative;
  width: var(--w);
  /* --shut, NOT a number. The component sets the closed width
     and the height from one constant precisely so they cannot
     drift, and its own comment says so: "the skin's height and
     the closed width are the same number by definition, and
     two places holding it is two places to get it wrong."
     Hard-coded here at 44 against a --shut of 64, the closed
     state was a 64x44 lozenge — a circle that is not round is
     the one shape everybody notices. */
  height: var(--shut);
  /* ── ONE SHAPE RULE ─────────────────────────────────────
     Fully round, at every width. The radius used to
     interpolate 22 → 13, which was a second thing to keep in
     agreement with the first; a stadium corner needs no
     agreement at all. At --shut wide it is a circle and at 320
     a pill, and those are the same rule rather than two ends
     of a tween. Height is fixed, so it cannot be anything
     else. */
  /* the Corner knob's, and ::before and .sek-hit inherit it */
  border-radius: var(--sek-r, 999px);
  /* ── FLAT, and glass only if asked ──────────────────────
     `--pane` is the bench's own material token, so this
     follows the Glass dial rather than deciding for itself:
     at 0 it resolves to a solid board and at 100 to the
     frosted pane. It was a translucent ink wash with an inset
     hairline, which is glass by every visual measure while
     answering to no control — the worst of both, since it
     could not be turned off.

     And it picks up Fill for free. Flat resolves --pane to
     --board, and Fill redeclares --board, so a dark fill
     gives a dark pill without this rule naming a colour. */
  background: var(--pane);
  -webkit-backdrop-filter:
    blur(var(--g-blur, 2px)) saturate(var(--g-sat, 150%)) brightness(var(--g-bright, 100%));
  backdrop-filter:
    blur(var(--g-blur, 2px)) saturate(var(--g-sat, 150%)) brightness(var(--g-bright, 100%));
  isolation: isolate;
  /* the magnet, and the press, on one transform — two
     transforms on one element is one of them winning */
  transform: translate(var(--lx), var(--ly)) scale(var(--sk, 1));
  transition:
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1),
    background 220ms ease;
  /* the field is inside from the first frame; this is what
     keeps it from spilling out of a 44px circle */
  overflow: hidden;}

/* the edge, and NOTHING until Stroke asks for it. A hairline
   nobody switched on is a hairline the control cannot remove,
   which is the same bug the background had. */
.sek-skin::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  border: 1px solid transparent;
  pointer-events: none;
  z-index: 2;}

/* Hover: it comes up a hair and lifts off the ground. Both
   are small enough to be felt rather than seen, which is the
   point — a hover state you notice is a hover state that has
   said too much. */
.sek:not([data-open="true"]) .sek-skin:hover {
  --sk: 1.045;
  /* the surface answers, without drawing an edge it was not
     given — brightness rather than an outline */
  --g-bright: 104%;}

/* pressed: it yields before it moves. A thing that gives
   under a click reads as having been pushed; a thing that
   only expands reads as having been triggered.

   Two moments, one rule. `:active` is the button held down —
   a click only fires on release, so without it there was
   nothing under a finger that stayed. `data-press` is the 90ms
   beat after the click (and after Enter or Space) before it
   opens. Both carry the hover rule's own :not([data-open]) and
   come after it, so they win on order at equal specificity:
   written as `.sek[data-press] .sek-skin` they were one class
   short, and a pointer still over the button — which is where
   a pointer is when it clicks — kept the hover's 1.045 and the
   squeeze never showed. Reported in cabralorenzo/bencho#5. */
.sek:not([data-open="true"]) .sek-skin:active,
.sek:not([data-open="true"])[data-press="true"] .sek-skin {
  --sk: 0.93;
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);}

/* the field is a text target, and the object is a button */
.sek[data-open="true"] .sek-skin { cursor: text; }

/* ── the lens ───────────────────────────────────────────────
   Fixed to the box's left inset and never animated. At the
   shut width that inset centres it; at the open width it is
   the field's padding. The lens crossing the page is the box
   growing around a mark that stayed still. */
.sek-lens {
  position: absolute;
  left: var(--inset);
  top: 50%;
  width: var(--lens);
  height: var(--lens);
  margin-top: calc(var(--lens) / -2);
  fill: none;
  stroke: var(--ink-3);
  /* 1.5, AND THE NUMBER CANNOT BE COMPARED TO LUCIDE'S.
     Every lucide glyph is drawn on a 24-unit grid; this one is
     drawn on 18. A stroke-width of u paints at u/viewBox of
     the icon's size, so lucide's 2-on-24 is 0.0833 and a 2
     here would be 0.1111 — the same number, a third heavier.
     1.5/18 is 0.0833 exactly, which is the radial menu's
     weight and the nav's.

     The value that stood here was 1.6 (0.0889). That was very
     nearly right; it was changed to 2 on the assumption that
     the two viewBoxes matched, and they never did. */
  stroke-width: 1.5;
  stroke-linecap: round;
  pointer-events: none;
  transition: stroke 220ms ease, stroke-width 220ms ease;}

.sek-skin:hover .sek-lens { stroke: var(--ink); }

.sek[data-open="true"] .sek-lens { stroke: var(--ink-4); }

/* typing: the lens thickens a hair and darkens. One beat per
   burst, not one per keystroke — a mark that flickers at the
   rate of your typing is noise wearing the costume of
   feedback. */
/* still "a hair", and still the same proportion of the base it
   always was — 1.9 was to 1.6 as 1.8 is to 1.5 */
.sek[data-busy="true"] .sek-lens { stroke: var(--ink-2); stroke-width: 1.8; }

/* ── the field ──────────────────────────────────────────────
   Present from the first frame and revealed by --say, which
   is the last third of the width's own progress. It slides a
   few pixels as it arrives, from the left, so it reads as
   having come out of the lens rather than as having faded up
   where it stood. */
.sek-field {
  position: absolute;
  left: calc(var(--inset) + var(--lens) + 11px);
  right: 14px;
  top: 0;
  height: 100%;
  border: 0;
  background: none;
  font: inherit;
  /* 14 is the NAV's size, and the nav's field is 44px tall.
     This pill is --shut, 64, and carrying header type in it
     left the words looking like a caption inside the object
     rather than its content. 18 restores roughly the
     proportion the bar has — 0.28 of the height against the
     bar's 0.32 — on a control that is the whole component
     rather than one item in a row of them. */
  font-size: 16px;
  letter-spacing: -0.01em;
  color: var(--ink);
  outline: none;
  opacity: var(--say);
  transform: translateX(calc((1 - var(--say)) * -6px));
  /* until it is most of the way open it is not a target, and
     a caret that can be placed in a 44px circle is a caret in
     the wrong place */
  pointer-events: var(--say-hit, none);}

.sek[data-open="true"] .sek-field { --say-hit: auto; }

.sek-field::placeholder { color: var(--ink-5); }

/* the way in, while there is one */
.sek-hit {
  position: absolute;
  inset: 0;
  border: 0;
  border-radius: inherit;
  background: none;
  cursor: pointer;}

.sek-hit:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px rgba(var(--ink-rgb), 0.4);}
```

## Slingshot  (for the Ghost component SendButton)

```text
Add the "Slingshot" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named Slingshot, from the source below.
2. Install what it needs: npm i lucide-react
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --fill-on
     --fill-slab
     --font-ui
     --ink

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- Slingshot.tsx ---

import { useEffect, useRef } from "react";
import { ArrowUp } from "lucide-react";

/* ══ Slingshot ════════════════════════════════════════════
   An ink ball resting in an elastic socket in the middle of the
   card. Pull it back and let go: it flies on an arc, bounces off the
   card's own sides and top, settles on the floor and comes back to
   the band.

   ── THE BAND IS THE SOCKET, STRETCHED ───────────────────
   The ball sits in a socket, and pulling it out does not draw a
   string: the socket itself stretches into a capsule that hugs both
   circles — the hull of the two, their outer tangents joined by the
   arcs. The arrow in the ball turns to point where it will go. Let
   go and the band snaps back on a spring, past its rest and home.

   ── THE BAND IS A SPRING, THE FLIGHT IS GRAVITY ─────────
   How far the ball is pulled from its rest, capped on a rubber
   curve, sets the speed it leaves with, straight back the other way,
   and it grows faster than the pull: a full stretch throws hardest.
   From there it is gravity, the walls and the floor. */

/* the ball, its socket and the pull all about a fifth larger than
   they were (2026-10-25), so the slingshot reads at a size on the
   wall; the frame keeps its room to fly */
const W = 360;
const H = 260;
const R = 29;
/* the socket the ball sits in */
const SOCKET = 38;
const REST = { x: W / 2, y: H / 2 };
const PULL = 118;
/* the band gives freely up to this share of PULL, then stiffens */
const FREE = 0.6;
/* how many soft clicks the stretch makes over its whole reach */
const NOTCHES = 8;
/* the most the ball trembles at full strain, px */
const SHAKE = 0.7;

/* how far the ball goes for how far the hand goes, both over PULL:
   one for one at first, then a steep rubber curve that only creeps
   toward the end however far you drag */
const give = (u: number) => (u <= FREE ? u : FREE + (1 - FREE) * Math.tanh(((u - FREE) / (1 - FREE)) * 0.7));
/* the strain at the end of the band, 0 until nearly taut, 1 at it */
const strainOf = (m: number) => clamp((m - 0.9) / 0.08, 0, 1);
const K = 13;
const G = 700;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/* ── dust ──────────────────────────────────────────────────
   A burst of SPARKS off the sling as the ball leaves it, and only
   then — none on the bounces (taken off 2026-10-26). Each is a short
   streak along its own flight, longer the faster it goes, so the
   burst reads as thrown rather than dropped. They fan about 100
   degrees and stop short: the first try, 160 degrees and fast, flew
   too wide and too far. Each slows, sinks a little and fades in half a
   second. In the block's own ink, so it stays monochrome and
   inverts with the fill. A fixed pool of circles, drawn into from
   the same loop as the ball — no element is made or thrown away
   while it flies. Off under reduced motion. */
const POOL = 36;
type Speck = { x: number; y: number; vx: number; vy: number; t: number; life: number; r: number };

export function Slingshot({
  /* how hard the band throws, % */
  power = 100,
  /* how lively a bounce off the walls is, 0..100 */
  bounce = 30,
}: {
  power?: number;
  bounce?: number;
} = {}) {
  const box = useRef<HTMLDivElement | null>(null);
  const ball = useRef<HTMLSpanElement | null>(null);
  const band = useRef<SVGPathElement | null>(null);
  const arrow = useRef<SVGSVGElement | null>(null);
  const dust = useRef<SVGGElement | null>(null);
  const knobs = useRef({ power, bounce });
  knobs.current = { power, bounce };

  const S = useRef({
    x: REST.x, y: REST.y, vx: 0, vy: 0,
    phase: "rest" as "rest" | "held" | "fly" | "gone",
    /* the band's free end: on the ball while held, then sprung home */
    bx: REST.x, by: REST.y, bvx: 0, bvy: 0,
    still: 0, raf: 0, last: 0, appear: 1, jx: 0, jy: 0,
    /* the side walls and the ceiling: the card's own edges, in the
       block's units — the floor stays the block's own */
    wl: 0, wr: W, wt: 0,
    grip: null as null | { id: number; real: boolean; dx: number; dy: number },
    /* the last click the stretch made, and whether the band is taut */
    notch: 0, taut: false, strain: 0,
    specks: [] as Speck[],
    /* how hard the last throw was pulled, 0..1, and whether the
       ball has left the sling yet — the burst waits for that */
    pull: 0, fired: true,
  });
  const unhook = useRef(() => {});
  /* reduced motion: the band still stiffens and clicks, it does not shake */
  const still = useRef(false);

  /* the speed a pull would give, from where the ball is held */
  /* the further the band is stretched, the more each pixel of it is
     worth: a short tug is a lob, a full stretch nearly twice the old
     top speed (0.7 + 1.1·u², so 0.8x at a third, 1.1x at 60%, 1.8x
     taut) */
  const launch = (x: number, y: number) => {
    const u = clamp(Math.hypot(REST.x - x, REST.y - y) / PULL, 0, 1);
    const k = K * (knobs.current.power / 100) * (0.7 + 1.1 * u * u);
    return { vx: (REST.x - x) * k, vy: (REST.y - y) * k };
  };

  /* n specks from (x, y), aimed along (dx, dy) and fanned by `spread`
     radians, at about `speed` px/s */
  const puff = (x: number, y: number, dx: number, dy: number, n: number, speed: number, spread: number) => {
    if (still.current) return;
    const s = S.current;
    const aim = Math.atan2(dy, dx);
    for (let i = 0; i < n; i++) {
      const a = aim + (Math.random() - 0.5) * spread;
      const v = speed * (0.45 + Math.random() * 0.9);
      s.specks.push({
        x: x + (Math.random() - 0.5) * 10, y: y + (Math.random() - 0.5) * 10,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        t: 0, life: 0.35 + Math.random() * 0.35, r: 1.1 + Math.random() * 0.9,
      });
    }
    if (s.specks.length > POOL) s.specks.splice(0, s.specks.length - POOL);
  };

  const paint = () => {
    const s = S.current;
    const b = ball.current;
    if (b) {
      const sp = Math.hypot(s.vx, s.vy);
      const st = s.phase === "fly" ? clamp(sp / 2400, 0, 0.22) : 0;
      const ang = Math.atan2(s.vy, s.vx);
      /* held at the limit, the ball trembles in the hand: two sines
         that never line up, scaled by how hard the band is strained */
      const j = s.phase === "held" && !still.current ? s.strain * SHAKE : 0;
      const t = performance.now() / 1000;
      s.jx = j * Math.sin(t * 60); s.jy = j * Math.cos(t * 49);
      b.style.transform =
        `translate(${(s.x + s.jx - R).toFixed(2)}px, ${(s.y + s.jy - R).toFixed(2)}px) rotate(${ang}rad) scale(${(1 + st) * s.appear}, ${(1 - st * 0.7) * s.appear}) rotate(${-ang}rad)`;
      b.style.opacity = s.phase === "gone" ? "0" : "1";
    }
    /* the arrow: where a pull would send it, or the way it is flying */
    const a = arrow.current;
    if (a) {
      const dir = s.phase === "fly"
        ? Math.atan2(s.vy, s.vx)
        : s.phase === "held" && Math.hypot(REST.x - s.x, REST.y - s.y) > 4
          ? Math.atan2(REST.y - s.y, REST.x - s.x)
          : -Math.PI / 4;
      a.style.transform = `rotate(${dir + Math.PI / 2}rad)`;
    }
    /* the dust: the pool's circles, the live specks first */
    const g = dust.current;
    if (g) {
      const cs = g.children;
      for (let i = 0; i < cs.length; i++) {
        const c = cs[i] as SVGLineElement;
        const p = s.specks[i];
        if (!p) { c.setAttribute("opacity", "0"); continue; }
        const k = p.t / p.life;
        /* the streak trails behind the spark, its length its speed */
        const v = Math.hypot(p.vx, p.vy) || 1;
        const len = clamp(v * 0.028, 1.5, 12);
        c.setAttribute("x1", p.x.toFixed(1));
        c.setAttribute("y1", p.y.toFixed(1));
        c.setAttribute("x2", (p.x - (p.vx / v) * len).toFixed(1));
        c.setAttribute("y2", (p.y - (p.vy / v) * len).toFixed(1));
        c.setAttribute("stroke-width", p.r.toFixed(2));
        c.setAttribute("opacity", (0.6 * (1 - k) ** 1.4).toFixed(3));
      }
    }
    /* the band: the socket's hull, stretched to its free end */
    const l = band.current;
    if (l) l.setAttribute("d", hull(REST.x, REST.y, SOCKET, s.bx + (s.phase === "held" ? s.jx : 0), s.by + (s.phase === "held" ? s.jy : 0), R + 6));
  };

  /* two circles and the outer tangents between them: a capsule that
     hugs both, or the bigger circle alone when one holds the other */
  const hull = (ax: number, ay: number, ra: number, bx: number, by: number, rb: number) => {
    const d = Math.hypot(bx - ax, by - ay);
    const circle = `M${ax - ra},${ay}a${ra},${ra} 0 1,0 ${ra * 2},0a${ra},${ra} 0 1,0 ${-ra * 2},0Z`;
    if (d <= Math.abs(ra - rb) + 0.5) return circle;
    const th = Math.atan2(by - ay, bx - ax);
    const ph = Math.acos(clamp((ra - rb) / d, -1, 1));
    const P = (cx: number, cy: number, r: number, t: number) => `${(cx + r * Math.cos(t)).toFixed(2)},${(cy + r * Math.sin(t)).toFixed(2)}`;
    return `M${P(ax, ay, ra, th + ph)}L${P(bx, by, rb, th + ph)}`
      + `A${rb},${rb} 0 0,0 ${P(bx, by, rb, th - ph)}`
      + `L${P(ax, ay, ra, th - ph)}`
      + `A${ra},${ra} 0 1,0 ${P(ax, ay, ra, th + ph)}Z`;
  };

  const respawn = () => {
    const s = S.current;
    s.phase = "rest"; s.x = REST.x; s.y = REST.y; s.vx = s.vy = 0; s.appear = 0;
    wake();
  };

  const step = (dt: number) => {
    const s = S.current;
    if (s.appear < 1) s.appear = Math.min(1, s.appear + dt * 5);
    /* the band's end: on the ball in the hand, sprung home otherwise */
    let banding = false;
    if (s.phase === "held") { s.bx = s.x; s.by = s.y; s.bvx = s.bvy = 0; }
    else {
      const k = 900, c = 2 * Math.sqrt(k) * 0.32;
      s.bvx += (-k * (s.bx - REST.x) - c * s.bvx) * dt;
      s.bvy += (-k * (s.by - REST.y) - c * s.bvy) * dt;
      s.bx += s.bvx * dt; s.by += s.bvy * dt;
      banding = Math.abs(s.bx - REST.x) + Math.abs(s.by - REST.y) + Math.abs(s.bvx) * 0.01 + Math.abs(s.bvy) * 0.01 > 0.05;
      if (!banding) { s.bx = REST.x; s.by = REST.y; s.bvx = s.bvy = 0; }
    }
    /* specks drift on, slowing, sinking a touch, until they fade */
    if (s.specks.length) {
      const drag = Math.exp(-4 * dt);
      for (const p of s.specks) {
        p.t += dt;
        p.vx *= drag;
        p.vy = p.vy * drag + 60 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      s.specks = s.specks.filter((p) => p.t < p.life);
    }
    const dusty = s.specks.length > 0;
    if (s.phase !== "fly") return s.appear < 1 || banding || dusty;
    /* the moment the ball crosses the sling's middle on its way out:
       the burst comes off the SLING, at the rim the ball leaves
       through, fanned along the throw — not off the ball where it
       was held. More, and faster, for a harder pull */
    if (!s.fired && (s.x - REST.x) * s.vx + (s.y - REST.y) * s.vy >= 0) {
      s.fired = true;
      const sp = Math.hypot(s.vx, s.vy) || 1;
      const ux = s.vx / sp, uy = s.vy / sp;
      puff(REST.x + ux * SOCKET, REST.y + uy * SOCKET, ux, uy, Math.round(12 + s.pull * 10), 150 + s.pull * 170, 1.7);
    }
    const e = 0.2 + (knobs.current.bounce / 100) * 0.6;
    s.vy += G * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    /* a fast ball is drawn stretched along its flight: meet the card's
       edge with the tip of the stretch, not its middle, or the edge
       clips it */
    const m = R * (1 + clamp(Math.hypot(s.vx, s.vy) / 2400, 0, 0.22));
    if (s.x < s.wl + m) { s.x = s.wl + m; s.vx = Math.abs(s.vx) * e; }
    if (s.x > s.wr - m) { s.x = s.wr - m; s.vx = -Math.abs(s.vx) * e; }
    if (s.y < s.wt + m) { s.y = s.wt + m; s.vy = Math.abs(s.vy) * e; }
    if (s.y > H - R) {
      s.y = H - R; s.vy = -Math.abs(s.vy) * e; s.vx *= 0.8;
      if (Math.abs(s.vy) < 40) s.vy = 0;
    }
    /* at rest on the floor for a moment: back to the band */
    if (s.y >= H - R - 0.5 && Math.abs(s.vx) < 12 && Math.abs(s.vy) < 1) {
      s.still += dt;
      if (s.still > 0.5) { s.still = 0; s.phase = "gone"; window.setTimeout(respawn, 200); }
    } else s.still = 0;
    return true;
  };

  const wake = () => {
    const s = S.current;
    if (s.raf) return;
    s.last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.033, (now - s.last) / 1000);
      s.last = now;
      let busy = false;
      for (let i = 0; i < 3; i++) busy = step(dt / 3) || busy;
      paint();
      if (!busy && s.phase !== "held") { s.raf = 0; return; }
      s.raf = requestAnimationFrame(tick);
    };
    s.raf = requestAnimationFrame(tick);
  };

  useEffect(() => {
    still.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    paint();
    const s = S.current;
    return () => { cancelAnimationFrame(s.raf); s.raf = 0; unhook.current(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* the walls are the card the block sits on (the wall card's stage,
     or the overlay's), measured at each throw: the ball bounces off
     the edges you can see rather than the block's own box. Never
     inside the block, so a small stage cannot pinch the rest */
  const walls = () => {
    const s = S.current;
    const b = box.current;
    const st = b?.closest(".bench-card-stage, .dtl-stage") as HTMLElement | null;
    if (!b || !st) { s.wl = 0; s.wr = W; s.wt = 0; return; }
    const o = b.getBoundingClientRect(), r = st.getBoundingClientRect();
    const k = o.width / W || 1;
    s.wl = Math.min(0, (r.left - o.left) / k);
    s.wr = Math.max(W, (r.right - o.left) / k);
    s.wt = Math.min(0, (r.top - o.top) / k);
  };

  const local = (e: { clientX: number; clientY: number }) => {
    const o = box.current!.getBoundingClientRect();
    const k = o.width / W || 1;
    return { x: (e.clientX - o.left) / k, y: (e.clientY - o.top) / k };
  };

  const down = (e: React.PointerEvent) => {
    const s = S.current;
    if (s.grip && e.nativeEvent.isTrusted && !s.grip.real) { s.grip = null; unhook.current(); }
    if (s.grip || e.button !== 0 || s.phase !== "rest") return;
    const p = local(e);
    if (Math.hypot(p.x - s.x, p.y - s.y) > R + 14) return;
    e.preventDefault();
    s.grip = { id: e.pointerId, real: e.nativeEvent.isTrusted, dx: s.x - p.x, dy: s.y - p.y };
    s.phase = "held";
    const mv = (ev: PointerEvent) => {
      const g = s.grip;
      if (!g || ev.pointerId !== g.id || ev.isTrusted !== g.real) return;
      const q = local(ev);
      let dx = q.x + g.dx - REST.x, dy = q.y + g.dy - REST.y;
      const d = Math.hypot(dx, dy);
      /* the band gives freely, then stiffens hard near its end */
      const m = give(d / PULL);
      if (d > 0) { dx *= (m * PULL) / d; dy *= (m * PULL) / d; }
      s.x = REST.x + dx; s.y = REST.y + dy;
      s.strain = strainOf(m);
      /* the stretch is heard: a soft click every notch, higher the
         further it goes, and a firmer knock as it goes taut */
      const n = Math.floor(m * NOTCHES);
      if (n !== s.notch) { s.notch = n; }
      const taut = s.strain > 0.5;
      s.taut = taut;
      wake();
    };
    const up = (ev: PointerEvent) => {
      const g = s.grip;
      if (!g || ev.pointerId !== g.id || ev.isTrusted !== g.real) return;
      s.grip = null;
      unhook.current();
      s.notch = 0; s.taut = false; s.strain = 0;
      const pulled = Math.hypot(REST.x - s.x, REST.y - s.y);
      if (pulled < 8) { s.phase = "rest"; s.x = REST.x; s.y = REST.y; wake(); return; }
      const v = launch(s.x, s.y);
      s.vx = v.vx; s.vy = v.vy;
      walls();
      s.phase = "fly";
      /* the burst waits until the ball clears the sling — see step() */
      s.pull = clamp(pulled / PULL, 0, 1);
      s.fired = false;
      wake();
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    unhook.current = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      unhook.current = () => {};
    };
    wake();
  };

  return (
    <div ref={box} className="sls" style={{ width: W, height: H }} onPointerDown={down}>
      <svg className="sls-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <path ref={band} className="sls-band" />
        <g ref={dust} className="sls-dust">
          {Array.from({ length: POOL }, (_, i) => <line key={i} opacity="0" />)}
        </g>
      </svg>
      <span ref={ball} className="sls-ball" style={{ width: R * 2, height: R * 2 }} aria-hidden="true">
        <ArrowUp ref={arrow} className="sls-arrow" size={28} strokeWidth={2} />
      </span>
    </div>
  );
}

--- css ---

/* ══ Slingshot ════════════════════════════════════════════
   lab/Slingshot.tsx. No frame: the band and the ball in the middle of
   the card. The ball, the band and the aim are written by the component */
.sls {
  position: relative;
  color: var(--fill-on, var(--ink, #17181a));
  font-family: var(--font-ui);
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;}

.sls-svg { position: absolute; inset: 0; overflow: visible; pointer-events: none; }

/* the socket, and the band it becomes: one wash, hugging the ball */
.sls-band { fill: color-mix(in srgb, var(--fill-on, #17181a) 10%, transparent); }

/* the sparks: the block's own ink; each carries its own fade */
.sls-dust line { stroke: var(--fill-on, #17181a); stroke-linecap: round; }

.sls-ball {
  position: absolute;
  left: 0;
  top: 0;
  border-radius: 50%;
  background: var(--fill-on, #17181a);
  color: var(--fill-slab, #fff);
  display: grid;
  place-items: center;
  pointer-events: none;
  transition: opacity 160ms ease;}

.sls-arrow { display: block; }
```

## Checklist  (for the Ghost component TodoList)

```text
Add the "Checklist" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named Checklist, from the source below.
2. Install what it needs: npm i framer-motion
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --card
     --fill-on
     --fill-on-rgb
     --fill-slab
     --font-ui
     --ink
     --ink-rgb
     --pane-edge

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- Checklist.tsx ---

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

/* ══ Checklist ════════════════════════════════════════════
   Three tasks, and the only thing this block does is cross
   one out.

   ONE SPRING PER ROW, AND EVERYTHING IS READ OFF IT. The box
   filling, the tick drawing, the rule crossing the words and
   the words giving up their ink are four readings of a single
   number, not four things animated toward the same moment.
   With four transitions there are four chances for one to
   arrive early and break the illusion that this is one event;
   with one number there are none — the same rule the player
   follows, and the reason nothing in this component's
   stylesheet carries a transition of its own.

   WHERE THE OVERSHOOT IS ALLOWED, AND WHERE IT IS NOT. A
   spring goes past its target and comes back, which is what
   makes a check feel like a press rather than a state change
   — but only some of these can survive that. The fill takes
   the raw value, so the box swells past full and settles. The
   TICK and the RULE take it clamped: a tick that overshoots
   draws itself past its own end and pulls back, which is a
   glitch rather than a bounce, and a rule that overshoots
   runs off the end of the word it is crossing out.

   One spring, two readings of it, and the difference is one
   `clamp`. */

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

/* 0..100 into the two numbers a spring actually has.

   50 is what Humidity and Brightness were tuned at, which is
   the rule every elastic knob on this bench follows — see
   lab/motion. Turn the panel to the middle and nothing has
   changed.

   Both ends have to be usable, which is what fixes the range:
   at 0 it is slow and heavy and still arrives, at 100 it is
   quick with a visible overshoot, and nowhere in between does
   it ring for longer than it takes to read. */
/* The pair is chosen by DAMPING RATIO and then written back
   as stiffness and decay, because the ratio is the thing a
   person is actually setting and the two numbers on their own
   do not say what they add up to.

     zeta = -ln(d) / (2 * sqrt(k))

   The first version of this ran 0.06..0.26 stiffness against
   0.93..0.74 decay, which reads as a sensible spread and is
   not one: it puts zeta between 0.15 and 0.16 across the
   WHOLE range, so every setting overshot by about sixty per
   cent and the knob only changed how fast it did it. Pull's
   return went 130px past its own resting position and lifted
   the content off the top of the card.

     0   → zeta ~0.85, heavy, arrives without a ring
     50  → zeta ~0.41, near where Humidity and Brightness sit
     100 → zeta ~0.20, lively, two visible rebounds

   Both ends shippable, which is the constraint that fixed the
   numbers rather than taste. */
const springOf = (tune: number) => ({
  /* stiffness: how hard it is pulled toward the target */
  k: 0.08 + (tune / 100) * 0.16,
  /* decay, per frame: how much of the velocity survives */
  d: 0.62 + (tune / 100) * 0.2,
});

/* Units matter. The snap threshold is absolute, so a caller
   works in pixels or in 0..100 — a spring driven over 0..1
   would be "settled" before it had visibly moved. */
function useSpring(target: number, tune = 50, instant = false) {
  const [at, setAt] = useState(target);
  const cur = useRef(target);
  const vel = useRef(0);
  const raf = useRef(0);

  useEffect(() => {
    if (instant) {
      cur.current = target;
      vel.current = 0;
      setAt(target);
      return;
    }
    const { k, d } = springOf(tune);
    let prev = 0;
    const tick = (t: number) => {
      const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
      prev = t;
      vel.current += (target - cur.current) * k * dt;
      vel.current *= Math.pow(d, dt);
      cur.current += vel.current * dt;
      if (Math.abs(target - cur.current) < 0.02 && Math.abs(vel.current) < 0.02) {
        cur.current = target;
        vel.current = 0;
        setAt(target);
        raf.current = 0;
        return;
      }
      setAt(cur.current);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
    /* `tune` sits here beside `target` for the reason
       Brightness spells out: the loop closes over it, so
       without it a knob turned mid-flight would do nothing
       until something else restarted the effect. Restarting
       picks up from the refs, so it continues rather than
       snapping. */
  }, [target, tune, instant]);

  return at;
}

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
const stillness = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const W = 300;
/* the inset, and it is the SAME on all four sides — which is
   not what `padding: 14px` gives you here. See the note where
   it is used. */
const PAD = 14;
/* 40, down from 52. The gap between two tasks is whatever the
   row has left over after the box, twice — so 52 put 30px
   between them and read as a list of three separate things.
   40 leaves 18, which is a list. */
const ROW = 40;
/* 18, against 14px text. 22 was the first number and it had
   no reasoning behind it beyond looking balanced on its own —
   which is the trap with a control next to type: a checkbox is
   sized against the LINE it sits beside, and at 22 it was
   half again the cap height of the words it belonged to and
   read as the subject of the row rather than as its switch. */
const BOX = 18;
const CORNER = 20;
const BOUNCE = 50;

/* ── the rule follows the tick, it does not race it ────────
   Both are read off the same spring, but the rule starts a
   tenth of the way in and finishes a little early — so the
   box answers first and the words are crossed out after,
   which is the order the two things actually happen in when a
   person ticks something off a list. Started together they
   read as one wipe across the whole row; started apart they
   read as cause and effect.

   It is a window on the same number rather than a second
   timer, so there is nothing to keep in step. */
const LAG = 0.12;
const RUN = 0.72;

/* ══ the finish ═══════════════════════════════════════════
   Tick the last open task and the list FALLS DOWN.

   What was here was a celebration: a box that bounced, three
   marks that redrew, the rows gathering in, a squish, and a
   four-point glint out of the middle of the card. All of it
   ran off one clock, which was the right way to build the
   wrong idea — five flourishes agreeing with each other is
   still five flourishes, and the glint in particular was a
   sparkle sitting on top of a list, which is what every
   "well done" animation on the internet already is.

   This is one idea instead. Finishing the list takes the
   floor out from under it: the three rows stop being held up,
   fall, and land in a heap on the bottom edge of the card.
   Nothing congratulates you. The list is simply over, and it
   behaves like something that is over.

   And the card is the size it always was. See the note on the
   collapse below: the distance comes out of the list closing
   up, not out of empty floor added under it. */

/* ── THE FALL IS A COLLAPSE, not a drop ───────────────────
   The card is exactly as tall as its three rows again, which
   is where it started and where it belongs — a checklist with
   a hundred pixels of empty floor under it is a checklist that
   looks unfinished. So there is nowhere to fall TO, and the
   distance has to come from somewhere else.

   It comes from the rows closing up. A row is 40px tall and
   the thing you can see in it — the box and the words — is
   barely twenty: the rest is the reason the whole row is a
   target rather than the checkbox alone. Standing in a list
   those gaps are what makes it a list. Lying in a heap they
   are nothing, and the slips settle against each other.

   So the heap is tighter than the list by twice that slack per
   row, and THAT is the fall. The bottom row barely moves, the
   top one travels the whole compaction, and each lands where
   the one below it stopped. */

/* ── what a row actually looks like ───────────────────────
   The taller of its checkbox and its line of type, and NOTHING
   added on top of that — both MEASURED, because the line box
   of 14px type is not 14px and a guess at it is a guess at how
   close two slips can lie. Derived from the Box knob, so the heap
   stays tight at every setting of it rather than at the
   default one.

   It carried four pixels of air at first, on the reasoning
   that a slip wants a margin. It does not: the slip is the
   card's own colour, so its edge is invisible and the margin
   is not protecting anything — the only thing that must not
   happen is a neighbour's slip covering this row's words, and
   the derived gap already guarantees with room to spare. What the
   four pixels DID do was eat the fall, because every pixel of
   slack a slip keeps is a pixel the heap cannot close up.
   Measured at the largest Box: 10px of collapse with the
   padding, 18 without it. */
const BODY = (side: number, line: number) => Math.max(side, line);

/* how long the FURTHEST fall takes; the others are shorter in
   proportion, because they are all under one gravity */
const DROP_MS = 0.46;
/* how far it comes back up off the floor, at most. A landing
   with no bounce at all reads as a card being placed — but a
   9px rebound on an 8px fall reads as a trampoline, so it is
   capped against the distance actually travelled. */
const REBOUND = 8;
/* Framer wants an array it can own, and `as const` alone hands
   it a readonly one — spread at the call site */
const FALL_EASE = ["easeIn", "easeOut", "easeIn"] as const;

/* how long the heap lies there before the list comes back */
const HOLD = 3000;

/* ── the heap ──────────────────────────────────────────────
   Three slips landing on each other do not land square, and
   the tilt is what stops this reading as the list closing up.
   Small — three degrees is a shrug, not a mess — and different
   per row so the eye cannot find a pattern in it. */
/* ── THE TILT IS THE OVERHANG ──────────────────────────────
   It was a hand-written fan: five numbers, the same lean every
   time, whatever was written on the slips. Which is fine until
   you notice what it is pretending to be. A slip lying on
   another slip is held up by exactly as much of it as there is
   underneath; the rest hangs, and what hangs, tips.

   So the lean comes out of the WORDS now. Each row is measured
   — the box, the gap and the line of type, to the end of the
   text — and a slip that is longer than the one it lands on
   overhangs to the right by the difference and leans that way.
   A shorter one is fully carried and adds nothing of its own.

   It ACCUMULATES from the floor up, because a slip resting on
   a tilted slip starts tilted: the bottom one lies flat on the
   card, and every one above inherits the lean of what it is
   lying on plus whatever its own overhang adds. That is what
   makes a heap of long-then-short read differently from
   short-then-long, which is the whole point of measuring.

   The response SATURATES rather than being a rate. Straight
   degrees-per-pixel put the default list at 0.9 degrees, which
   is a heap you have to be told is leaning, and then needed a
   clamp anyway the moment somebody typed a long task. This
   curve is at two degrees for the sixteen pixels those three
   tasks differ by, four and a half by sixty, and never reaches
   six — which is the angle where a slip stops looking like it
   is resting on something and starts looking dropped. */
const MAX_LEAN = 6;
const REACH = 40;
const leanOf = (over: number) => MAX_LEAN * (1 - Math.exp(-over / REACH));
/* the sideways untidiness, which the words have no opinion
   about — this is the one thing left that is just chosen */
const DRIFT = [-5, 4, -2, 5, -3];

/* ── the daylight between two slips ───────────────────────
   Tilting a slip moves its ends: two of them leaning by
   different amounts converge on one side, and if they converge
   by more than the gap the upper one's edge covers the lower
   one's words. So the spacing is computed from the leans
   rather than picked — and since the leans now come from the
   text, per render.

   MEASURED WHERE THE INK IS, not across the row. This used to
   ask what the slips do at x = 272, which is the end of the
   ROW — and the row is invisible. A slip is the card's own
   colour; the only place it can hide anything is where there
   is something under it to hide, and the words stop at 131 to
   147px. Asking the question at the end of the row inflated
   the gap to 5.7px for a two degree lean when the real answer
   at the end of the WORDS is 0.4, and pushed every slip five
   pixels apart for a collision that could not happen.

   Rotation is about the row's middle, so a point at x is
   displaced by (x - middle) * sin. The worst case between two
   slips is at the far end of the longer one's ink. */
const SPAN = W - PAD * 2;
const MID = SPAN / 2;
const sin = (deg: number) => Math.sin((deg * Math.PI) / 180);
const gapFor = (leans: number[], runs: number[]) =>
  1 +
  Math.max(
    0,
    ...leans.slice(1).map((below, i) => {
      const ink = Math.max(runs[i] ?? MID, runs[i + 1] ?? MID);
      return Math.max(0, (ink - MID) * (sin(leans[i]) - sin(below)));
    }),
  );

/* ── what is on the list ───────────────────────────────────
   Three real lines, short enough that the rule crosses each
   one in a single visible stroke and different enough in
   length that you can see it is measuring the WORDS rather
   than the row. Placeholder text would have made them the
   same length and lost that. */
const TASKS = ["Book the studio", "Send the estimate", "Pick a typeface"];

/* ── and it can be added to ────────────────────────────────
   Five, which is three that come with it and two of your own.
   A cap rather than an open list because the card is a fixed
   box on a wall of fixed boxes: something has to say when it
   is full, and a number you can see the end of is kinder than
   a scrollbar appearing inside a block.

   The spare row goes when the list is full — an "add" that
   cannot add is a control lying about itself. */
const MAX = 5;

export function Checklist({
  corner = CORNER,
  /* how far the box swells past full before it settles,
     0..100 — 0 is a spring that arrives dead, which is a
     perfectly good checkbox and is what most of them do */
  bounce = BOUNCE,
  /* the box, px */
  box = BOX,
}: {
  corner?: number;
  bounce?: number;
  box?: number;
} = {}) {
  /* ── one array, not two ─────────────────────────────────
     The list used to be a constant and the ticks a parallel
     array of booleans, which was fine while the list could not
     change. It can now, and two arrays that have to stay the
     same length are two arrays that will not. */
  const [items, setItems] = useState(() =>
    TASKS.map((text) => ({ text, done: false })));
  /* the row being typed into, or null. The draft is separate
     from the list so an abandoned one leaves nothing behind. */
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  /* ── how long each row actually is ───────────────────────
     Reported UP from the rows, because only they can see it:
     the width of a line of type is a question for the font,
     not for the character count, and "Send the estimate" is
     seventeen characters that set narrower than fifteen of
     somebody else's. offsetWidth rather than a rect, since the
     block is drawn under a scale on the wall and a rect would
     come back already multiplied. */
  const [runs, setRuns] = useState<number[]>([]);
  /* and how tall a line of it sets, which is the other half of
     how close two slips can lie */
  const [line, setLine] = useState(20);
  const measure = useCallback((i: number, px: number, tall: number) => {
    setRuns((v) => (v[i] === px ? v : Object.assign([...v], { [i]: px })));
    setLine((v) => (v === tall ? v : tall));
  }, []);

  const still = stillness();

  const r = clamp(corner, 0, 40);
  const side = clamp(Math.round(box), 14, 28);

  /* ── the whole finish, as one derived boolean ────────────
     Not a state. Every task ticked IS the finish, so there is
     nothing to keep in step: unticking one during the three
     seconds makes this false on the same render and the rows
     start climbing back without anything having to remember
     that they had fallen. That is the entire "you can undo
     it while it is on the floor" behaviour, and it is free. */
  const fell = items.length > 0 && items.every((t) => t.done);
  /* the spare row, and it holds its space even while the heap
     is down — fading it is a paint, removing it would change
     the card's height in the middle of a fall */
  const spare = items.length < MAX;

  /* ── and it puts itself away ─────────────────────────────
     Three seconds on the floor, then the list is new again.
     Cleared if `fell` goes false first, so unticking a task
     cancels the reset rather than having it fire later and
     wipe the box you just reopened. */
  useEffect(() => {
    if (!fell) return;
    /* ── ALL THE WAY BACK, tasks included ────────────────
       It used to only take the ticks off and leave anything
       you had added, on the reasoning that deleting your work
       is the block presuming. Which is true of an app and not
       of this: it is a demonstration on a wall, the three
       tasks are part of what it demonstrates, and a visitor
       who adds two and walks away leaves the next person a
       block in a state its author never chose.

       Going back to three also gives the card its closing
       animation for free — the same height transition that
       opened it runs in reverse. */
    const id = window.setTimeout(
      () => setItems(TASKS.map((text) => ({ text, done: false }))),
      HOLD,
    );
    return () => window.clearTimeout(id);
  }, [fell]);

  /* ── the vertical padding is DERIVED, not declared ───────
     A row is taller than the box in it, for the same reason
     every row on this bench is: the words beside the checkbox
     are the part anybody actually points at, so the target is
     the row. That slack sits between the first box and the
     card's own edge, so a uniform `padding: 14px` reads as 14
     at the sides and 23 at the top — the two insets are the
     same number and visibly different amounts of air.

     Taking the slack off the vertical padding makes the four
     look equal, and doing it from the box's CURRENT size means
     it stays equal as the Box knob moves rather than at one
     setting of it. */
  const slack = (ROW - side) / 2;
  const padV = Math.max(0, PAD - slack);

  /* ── where the heap goes ─────────────────────────────────
     Worked out from the bottom up, because that is the order
     it happens in: the last row's slip comes to rest on the
     card's inner edge, and every row above lands on the one
     below. `inset` is the air inside a row that the heap gives
     up — the whole of the fall is three of those. */
  const body = BODY(side, line);
  const inset = (ROW - body) / 2;
  /* every row the card holds, the spare one included */
  const slots = items.length + (spare ? 1 : 0);
  const floor = padV + ROW * slots;
  /* ── and a tilted slip stands on ONE CORNER ─────────────
     The floor is where the LOWEST point of the bottom slip
     comes to rest, not where its middle does. Tilting it drops
     one end below its own centre line, so seating it by the
     centre pushes that corner through the card's edge — 2.9px
     of it, measured. Backing the seat off by the same amount
     puts the corner on the floor, which is what resting on
     something means. */
  /* ── the lean of each slip, from the floor up ───────────
     The bottom one lies flat on the card. Everything above
     inherits what it is lying on and adds its own overhang —
     see LEAN. Zero until the rows have reported their widths,
     which is one frame, and a flat heap for one frame is not
     something anybody sees. */
  const leans = items.map(() => 0);
  for (let i = items.length - 2; i >= 0; i--) {
    const over = Math.max(0, (runs[i] ?? 0) - (runs[i + 1] ?? 0));
    leans[i] = clamp(leans[i + 1] + leanOf(over), 0, MAX_LEAN);
  }
  const touch = gapFor(leans, runs);
  /* the bottom slip is flat, so its lowest point is its own
     edge and the seat needs no correction for a tilt */
  const seat = floor - inset - body;
  const restTop = (i: number) => padV + i * ROW;
  const pileTop = (i: number) => seat - (items.length - 1 - i) * (body + touch);
  const drops = items.map((_, i) => Math.max(0, pileTop(i) - restTop(i)));
  /* the top row travels furthest, so it sets the clock and the
     others are shorter in proportion to it — ONE gravity, and
     t goes as the square root of the distance. That is where
     the cascade comes from now: nothing is delayed, the bottom
     row simply has less far to go and arrives first. */
  const longest = Math.max(...drops, 1);

  const add = () => {
    const text = draft.trim();
    setAdding(false);
    setDraft("");
    if (!text || items.length >= MAX) return;
    setItems((v) => [...v, { text, done: false }]);
  };

  return (
    <div
      className="chk"
      style={{
        width: W,
        /* ── STATED, so it can be animated ─────────────────
           It was whatever the rows added up to. The same
           number, written down, is a number CSS can move
           between — see the transition on .chk. Adding a task
           used to snap the card 40px taller in one frame. */
        height: padV * 2 + ROW * slots,
        padding: `${padV}px ${PAD}px`,
        borderRadius: r,
      }}
    >
      {/* ── AnimatePresence, for the two that leave ─────────
          A reset from five back to three removes two rows, and
          removing them is a blink at the bottom of a card that
          is already closing. Held for a moment and faded
          instead, so the card shuts over them rather than
          them vanishing out from under it. */}
      <AnimatePresence initial={false}>
      {items.map((task, i) => (
        <Row
          /* the TEXT is the key, and two tasks with the same
             words would collide — so it is the text and the
             position it was added at, which nothing reorders */
          key={`${i}-${task.text}`}
          label={task.text}
          on={task.done}
          side={side}
          bounce={bounce}
          still={still}
          fell={fell}
          drop={drops[i]}
          secs={DROP_MS * Math.sqrt(drops[i] / longest)}
          /* the slip is the part of the row you can see, and
             the part that comes to rest on the one below */
          inset={inset}
          drift={DRIFT[i]}
          tilt={leans[i]}
          index={i}
          onRun={measure}
          /* the last thing to land is the top of the heap, and
             it has to be painted like it. DOM order would put
             the bottom row over everything. */
          layer={fell ? items.length - i : undefined}
          onToggle={() => {
            setItems((v) =>
              v.map((t, k) => (k === i ? { ...t, done: !t.done } : t)));
          }}
        />
      ))}
      </AnimatePresence>

      {/* ── the spare row ─────────────────────────────────
          Quiet on purpose: it is the only thing here that is
          not a task, and at full strength a fourth row of ink
          reads as a fourth task you have not ticked. It comes
          up on hover and again while you are typing in it.

          Its own click is stopped, because the card behind
          this block opens the detail overlay on one and the
          field is not a button for the card to recognise. */}
      {spare && (
        <div
          className="chk-add"
          data-hide={fell || undefined}
          style={{ height: ROW }}
          onClick={(e) => e.stopPropagation()}
        >
          <span
            className="chk-ghost"
            aria-hidden="true"
            style={{ width: side, height: side, borderRadius: side * 0.32 }}
          />
          {adding ? (
            <input
              className="chk-field"
              autoFocus
              value={draft}
              placeholder="New task"
              maxLength={40}
              onChange={(e) => setDraft(e.target.value)}
              /* Enter commits, Escape abandons — and neither is
                 allowed past this block: Escape closes the
                 detail overlay, which is not what somebody
                 backing out of a text field is asking for */
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.stopPropagation(); add(); }
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setAdding(false);
                  setDraft("");
                }
              }}
              onBlur={add}
            />
          ) : (
            <button
              type="button"
              className="chk-new"
              onClick={() => { setAdding(true); }}
            >
              Add new task
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Row({
  label,
  on,
  side,
  bounce,
  still,
  fell,
  drop,
  secs,
  inset,
  drift,
  tilt,
  layer,
  index,
  onRun,
  onToggle,
}: {
  label: string;
  on: boolean;
  side: number;
  bounce: number;
  still: boolean;
  /* the list is finished and the floor has gone */
  fell: boolean;
  drop: number;
  secs: number;
  inset: number;
  drift: number;
  tilt: number;
  layer?: number;
  index: number;
  onRun: (i: number, px: number, tall: number) => void;
  onToggle: () => void;
}) {
  /* ── the one number ──────────────────────────────────────
     A component per row rather than a loop, because this is a
     hook and a hook cannot be called three times from the
     parent. It costs nothing at rest: a spring sitting on its
     target runs no loop at all. */
  /* ── it measures its own line and says how long it is ────
     The span is sized to the WORDS rather than the row (see
     .chk-say), so its right edge is where this slip actually
     ends — box, gap and type. Layout effect rather than an
     effect: the parent leans the heap on this number, and a
     frame of the wrong answer is a frame of the wrong heap.
     Re-run on the label and the box size, which are the only
     two things that can change it. */
  const say = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const el = say.current;
    if (el) onRun(index, el.offsetLeft + el.offsetWidth, el.offsetHeight);
  }, [label, side, index, onRun]);

  const t = useSpring(on ? 1 : 0, clamp(bounce, 0, 100), still);
  const held = clamp(t, 0, 1);
  /* the rule's own window on the same number */
  const cut = clamp((held - LAG) / RUN, 0, 1);

  /* ── falling and climbing are not the same motion ────────
     Down is a duration with gravity's shape in it: it starts
     at nothing and gains, which is what `easeIn` is, and the
     small rebound at the end is the difference between landing
     and being placed. Up is a spring, because coming back is
     the list reasserting itself rather than anything being
     dropped — and a spring interrupts cleanly, so unticking a
     task halfway through the fall picks the row up from
     wherever it had got to.

     With motion turned down there is no quieter version of a
     thing falling over, so it does not happen — the same
     answer the celebration this replaced gave. The three
     second reset still runs, so the block still resets. */
  const run = still ? 0 : secs;
  /* a rebound in proportion to the fall — see the constant */
  const up = Math.min(REBOUND, drop * 0.22);
  /* the fall itself, with the rebound as the third keyframe */
  const land = {
    duration: run,
    times: [0, 0.66, 0.84, 1],
    ease: [...FALL_EASE],
  };
  /* the tilt and the sideways drift arrive with the landing
     and do not bounce */
  const lean = { duration: run, ease: "easeIn" as const };

  return (
    <motion.button
      type="button"
      className="chk-row"
      role="checkbox"
      aria-checked={on}
      data-fell={fell || undefined}
      onClick={onToggle}
      style={{ height: ROW, zIndex: layer, "--slip": `${inset}px` } as React.CSSProperties}
      /* the row is drawn where it has always been drawn and
         MOVED from there, so the card's layout never changes
         and the wall's observer never hears about any of this */
      initial={false}
      exit={{ opacity: 0, transition: { duration: 0.16 } }}
      animate={
        fell
          ? { y: [0, drop, drop - up, drop], x: drift, rotate: tilt }
          : { y: 0, x: 0, rotate: 0 }
      }
      transition={
        fell
          ? { y: land, x: lean, rotate: lean }
          : { type: "spring", stiffness: 380, damping: 34, mass: 0.9 }
      }
    >
      {/* ── the box ───────────────────────────────────────
          Two layers and neither is a border being recoloured:
          the ring is always there and the FILL grows inside
          it. A checkbox that swaps its background is a
          different colour arriving; one whose fill opens from
          the middle is the box being filled in, which is what
          the word means. */}
      <span
        className="chk-box"
        style={{
          width: side,
          height: side,
          borderRadius: side * 0.32,
        }}
      >
        <span
          className="chk-fill"
          style={{
            borderRadius: side * 0.32,
            /* RAW, so it goes past full and settles — this is
               the one place the overshoot belongs */
            transform: `scale(${t.toFixed(4)})`,
          }}
        />
        {/* ── the tick DRAWS ─────────────────────────────
            `pathLength="1"` normalises the dash to the
            stroke's own length, so the offset is a fraction
            rather than a number somebody measured off this
            particular path — change the checkmark and nothing
            here needs to know.

            Clamped, because a tick that overshoots draws
            itself past its own end and pulls back. */}
        <svg className="chk-tick" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M6 12.4 L10.3 16.7 L18 7.6"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={1 - held}
          />
        </svg>
      </span>

      <span className="chk-say" ref={say}>
        {/* the words give up their ink as the rule crosses
            them — read off the same number, so a half-crossed
            line is half-faded and the two can never disagree */}
        <span className="chk-word" style={{ opacity: mix(1, 0.42, held) }}>
          {label}
        </span>
        {/* ── the rule is scaled, not grown ───────────────
            A width in pixels would need the word measured;
            `scaleX` from the left edge needs nothing, and a
            1.5px line has no corner for a scale to distort.
            The span is sized to the WORD rather than the row,
            so the rule stops where the text does. */}
        <span
          className="chk-rule"
          aria-hidden="true"
          style={{ transform: `scaleX(${cut.toFixed(4)})` }}
        />
      </span>
    </motion.button>
  );
}

--- css ---

.chk {
  box-sizing: border-box;
  /* ── it opens, it does not jump ──────────────────────────
     One row taller when you add a task, over a third of a
     second. The component states its height rather than
     letting the rows add up to it, which is what gives this
     something to interpolate.

     WITH THE OVERFLOW CLIPPED, which is what makes it read as
     the card opening rather than as a box being resized around
     things already sitting outside it: the new task takes the
     empty slot the spare row was in, and the spare row is
     revealed as the card grows to make it a new one. */
  overflow: hidden;
  transition: height 420ms cubic-bezier(0.22, 1, 0.36, 1);
  /* the rows are in flow and stay in flow — the fall is a
     transform on each of them, so nothing here is positioned.
     What this is for now is the stacking context the heap's
     z-order needs. */
  position: relative;
  background: var(--fill-slab, var(--card));
  font-family: var(--font-ui);
  color: var(--fill-on, var(--ink));}

/* the hairline is the Stroke control's to give, the way it is
   for every other block — a spread shadow rather than a
   border, so it costs the card no layout */
[data-stroke="on"] .chk {
  box-shadow: 0 0 0 1px var(--pane-edge);}

.chk-row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  /* so the heap can be ordered. Rows land on each other and
     the one that lands LAST is the top of the pile, which is
     the opposite of the DOM order they are written in. */
  position: relative;
  /* NOTHING at the sides: the card's own padding is the inset,
     and a second one here would put the box further in than
     the card's edge says it is */
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  /* the ROW is the target, not the box. A 22px checkbox is a
     22px hit area, and the words beside it are the part
     anybody actually points at */
  -webkit-tap-highlight-color: transparent;}

/* ── the spare row ─────────────────────────────────────────
   The one thing in this card that is not a task, and it has
   to read that way at a glance or it is a fourth item you
   have not ticked yet. So: the same geometry as a row, and a
   third of the ink. It comes up on hover, and the field it
   turns into sits at full strength — you are writing in it by
   then, and a placeholder that stays faint while you type
   reads as broken. */
.chk-add {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  /* ── the same type as a task, set ONCE on the row ────────
     Both the label and the field it turns into say `font:
     inherit`, which was inheriting the card's — 16px at 400
     with no tracking, against a task's 14 at 450. Next to
     three lines of the smaller face the placeholder read as a
     heading rather than as the next line of the list.

     It goes on the row rather than on each of them because a
     button and an input are the same line of text at two
     moments, and a size stated twice is a size that will
     disagree with itself later. See .chk-say, which is where
     these three numbers come from. */
  font-size: 14px;
  font-weight: 400;
  letter-spacing: -0.01em;
  transition: opacity 220ms ease;}

/* it keeps its space while the heap is down — removing it
   would change the card's height in the middle of a fall */
.chk-add[data-hide] {
  opacity: 0;
  pointer-events: none;}

/* the box that is not a checkbox: the ring at a fraction of
   its strength and nothing inside it. No dashes — a dashed
   outline is a second idea about what "empty" looks like, and
   this card already has one that works. */
.chk-ghost {
  flex: none;
  box-shadow: inset 0 0 0 1.5px rgba(var(--fill-on-rgb, var(--ink-rgb)), 0.16);}

.chk-new {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  /* `font: inherit` does not carry this: a button and an
     input take letter-spacing from the UA sheet, not from
     their parent, so the row's tracking stopped at them. */
  letter-spacing: inherit;
  text-align: left;
  cursor: pointer;
  opacity: 0.34;
  transition: opacity 160ms ease;}

.chk-new:hover { opacity: 0.62; }

.chk-field {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  /* `font: inherit` does not carry this: a button and an
     input take letter-spacing from the UA sheet, not from
     their parent, so the row's tracking stopped at them. */
  letter-spacing: inherit;
  outline: none;}

.chk-field::placeholder {
  color: color-mix(in srgb, var(--fill-on, #17181a) 32%, var(--fill-slab, #ffffff));}

/* ── on the floor ──────────────────────────────────────────
   Opaque, and only once it has fallen. A row is a transparent
   button for its whole life until the three of them are lying
   against each other, and at that point transparency means two
   tasks reading through each other at three degrees of
   rotation — a mess rather than a heap.

   ON A PSEUDO-ELEMENT, and inset, because the row's own box is
   not the object that falls. A row is 40px tall so that the
   whole line is a target; what you can SEE in it is about
   twenty. Painting the full 40 and then stacking the slips
   tight enough to touch means each one covers the top of the
   words below it. The slip is the visible part — the
   component sends its own inset down as --slip, since only it
   knows how big the Box knob has made the contents.

   Behind the words, not over them: the row carries a z-index
   while it is fallen, which makes it a stacking context, so a
   negative one here lands under its own contents and nothing
   else. */
.chk-row[data-fell]::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: var(--slip, 9px);
  bottom: var(--slip, 9px);
  border-radius: 10px;
  background: var(--fill-slab, var(--card));
  z-index: -1;}

.chk-row:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px rgba(var(--fill-on-rgb, var(--ink-rgb)), 0.4);}

/* ── the box ────────────────────────────────────────────────
   The ring never changes. It is drawn once, at rest, and the
   fill opens inside it — so what you see is a box being
   filled in rather than one colour being swapped for another.
   `overflow: hidden` is what keeps the fill's overshoot
   inside the ring instead of past it. */
.chk-box {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  overflow: hidden;
  box-shadow: inset 0 0 0 1.5px rgba(var(--fill-on-rgb, var(--ink-rgb)), 0.28);}

.chk-fill {
  position: absolute;
  inset: 0;
  background: var(--fill-on, var(--ink));
  /* from the middle out — an origin at a corner would read as
     a panel sliding in rather than as the box filling */
  transform-origin: center;}

/* ── the tick ───────────────────────────────────────────────
   Drawn rather than faded: `stroke-dashoffset` walks the
   stroke on from its start, so the mark is made the way a
   person makes it. It sits ON the fill and takes the fill's
   own ground colour, which is why it can be full strength and
   still be invisible until there is something under it. */
.chk-tick {
  position: relative;
  width: 68%;
  height: 68%;
  overflow: visible;
  fill: none;
  stroke: var(--fill-slab, var(--card));
  stroke-width: 2.6;
  stroke-linecap: round;
  stroke-linejoin: round;}

.chk-say {
  position: relative;
  /* sized to the WORDS, not to the row: the rule is a scale of
     this box, so a full-width span would strike out the empty
     half of the line as well */
  display: inline-block;
  font-size: 14px;
  font-weight: 400;
  letter-spacing: -0.01em;
  line-height: 1.2;}

.chk-word { display: inline-block; }

.chk-rule {
  position: absolute;
  left: 0;
  right: 0;
  /* on the type's own middle rather than the box's — a rule
     centred on a line box sits low, because the box carries
     the descender space and the letters do not */
  top: 46%;
  height: 1.5px;
  border-radius: 2px;
  background: currentColor;
  transform-origin: left center;
  pointer-events: none;}
```

## Pull to refresh  (for the Ghost component PriceCard)

```text
Add the "Pull to refresh" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named PullToRefresh, from the source below.
2. It needs nothing beyond React.
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --bg
     --card
     --ember
     --fill-on
     --fill-on-rgb
     --fill-slab
     --font-ui
     --ink
     --ink-rgb
     --nod-r
     --ok
     --pane-edge
     --tip

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- PullToRefresh.tsx ---

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/* ══ elastic blocks ═══════════════════════════════════════
   Two of them here; Palette and Drop each outgrew two hundred
   lines and took a file of their own. The accordion that used
   to sit at the bottom of this file is gone.

   The rule they all keep, and the one worth stating once:
   ELASTICITY IS FEEDBACK, NEVER LATENCY. Every outcome here
   has already happened by the time anything is settling. The
   range's values are correct while the handle is still
   catching up to them, the accordion is open the instant it
   is pressed, and the pull refreshes on release rather than
   when the droplet stops wobbling. A spring that gates a
   result is not liquid, it is lag with a curve on it. */

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

/* 0..100 into the two numbers a spring actually has.

   50 is what Humidity and Brightness were tuned at, which is
   the rule every elastic knob on this bench follows — see
   lab/motion. Turn the panel to the middle and nothing has
   changed.

   Both ends have to be usable, which is what fixes the range:
   at 0 it is slow and heavy and still arrives, at 100 it is
   quick with a visible overshoot, and nowhere in between does
   it ring for longer than it takes to read. */
/* The pair is chosen by DAMPING RATIO and then written back
   as stiffness and decay, because the ratio is the thing a
   person is actually setting and the two numbers on their own
   do not say what they add up to.

     zeta = -ln(d) / (2 * sqrt(k))

   The first version of this ran 0.06..0.26 stiffness against
   0.93..0.74 decay, which reads as a sensible spread and is
   not one: it puts zeta between 0.15 and 0.16 across the
   WHOLE range, so every setting overshot by about sixty per
   cent and the knob only changed how fast it did it. Pull's
   return went 130px past its own resting position and lifted
   the content off the top of the card.

     0   → zeta ~0.85, heavy, arrives without a ring
     50  → zeta ~0.41, near where Humidity and Brightness sit
     100 → zeta ~0.20, lively, two visible rebounds

   Both ends shippable, which is the constraint that fixed the
   numbers rather than taste. */
const springOf = (tune: number) => ({
  /* stiffness: how hard it is pulled toward the target */
  k: 0.08 + (tune / 100) * 0.16,
  /* decay, per frame: how much of the velocity survives */
  d: 0.62 + (tune / 100) * 0.2,
});

/* Units matter. The snap threshold is absolute, so a caller
   works in pixels or in 0..100 — a spring driven over 0..1
   would be "settled" before it had visibly moved. */
function useSpring(target: number, tune = 50, instant = false) {
  const [at, setAt] = useState(target);
  const cur = useRef(target);
  const vel = useRef(0);
  const raf = useRef(0);

  useEffect(() => {
    if (instant) {
      cur.current = target;
      vel.current = 0;
      setAt(target);
      return;
    }
    const { k, d } = springOf(tune);
    let prev = 0;
    const tick = (t: number) => {
      const dt = prev ? clamp((t - prev) / 16.67, 0, 2.5) : 1;
      prev = t;
      vel.current += (target - cur.current) * k * dt;
      vel.current *= Math.pow(d, dt);
      cur.current += vel.current * dt;
      if (Math.abs(target - cur.current) < 0.02 && Math.abs(vel.current) < 0.02) {
        cur.current = target;
        vel.current = 0;
        setAt(target);
        raf.current = 0;
        return;
      }
      setAt(cur.current);
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
    /* `tune` sits here beside `target` for the reason
       Brightness spells out: the loop closes over it, so
       without it a knob turned mid-flight would do nothing
       until something else restarted the effect. Restarting
       picks up from the refs, so it continues rather than
       snapping. */
  }, [target, tune, instant]);

  return at;
}

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
const stillness = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* ── inlined from lab/Gooey ──────────────────────── */
/* ══ Gooey ════════════════════════════════════════════════
   What is left of the two library-surfaced components that
   used to live here: the measurement every liquid-gooey group
   on the bench needs. Liquid tabs and the Plus menu are gone;
   this is the part of them that turned out to be the reusable
   half, and Balance, the Selection list, the Humidity wheel
   and the Sleep dial all still call it.

   ── what the library actually does ──────────────────────
   The usual gooey effect runs blur + alpha-contrast over your
   real UI, which is why it is normally confined to decorative
   circles: text goes soft, images smear, and the contrast step
   eats shadows. liquid-gooey splits it in two. An SVG layer
   carries a silhouette of your elements and takes the whole
   filter; your actual DOM rides crisp on top of it, untouched.
   Same liquid, none of the tax — and it is the same discipline
   our own filter needs, since text under an alpha threshold
   loses its edges and then itself.

   ── the two patterns, which are not interchangeable ─────
   MORPH gives the library the position: pass x/y and it
   animates the element and the liquid together, so pieces that
   separate stay bridged until the goo can no longer hold them.
   The split IS the effect.

   MOVE gives the position to you: move the element however you
   like and the surface trails it as liquid rubber with a
   droplet tail. A filter has no memory of motion — a shape
   that crossed two pixels and one that crossed the whole track
   arrive identical — and this is the part that fixes that. */

/* ── the zoom correction, applied to someone else's SVG ──────
   liquid-gooey measures its items with getBoundingClientRect
   and draws them as SVG user units. Those are the same number
   only while no ancestor is scaled — and on this bench every
   component sits inside a scaled card, so the transform lands
   twice and the silhouette drifts from its element in
   proportion to both the scale and the distance from the
   origin. Measured: 0.1px at scale 1, 22px at 1.09, 124px at
   1.4.

   Everything the library computes is in screen px, so scaling
   its layer by 1/k converts the whole coordinate space back to
   layout px in one move, and the card's own transform then
   renders it correctly. Same k = rect.width / offsetWidth the
   rest of the bench uses.

   MOVE ONLY. Morph positions its items with a CSS transform on
   a real wrapper, in layout px, which scales correctly on its
   own — apply this there and you over-correct: the silhouette
   comes out 1/k the size of its button, so the blob is smaller
   than the element and every icon looks off-centre inside it.
   Measured on the plus menu: button 58px, blob 46px, and up to
   10px of offset. Without it, 58 and 58, dead on. */
function useGooScale() {
  const box = useRef<HTMLDivElement | null>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => {
      const r = el.getBoundingClientRect();
      const next = (r.width / (el.offsetWidth || r.width)) || 1;
      setK((was) => (Math.abs(was - next) < 0.001 ? was : next));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    /* the card also rescales when the overlay opens, which is a
       transform change and not a resize */
    const t = window.setInterval(read, 500);
    return () => { ro.disconnect(); window.clearInterval(t); };
  }, []);
  return { box, k };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/* Screen pixels are not layout pixels: the wall draws a
   component at whatever fraction the column allows and the
   canvas at whatever the zoom is. Every drag here divides by
   this before it believes a delta. */
const zoomOf = (el: HTMLElement) =>
  el.getBoundingClientRect().width / (el.offsetWidth || 1) || 1;

/* ══ 1 · Balance ══════════════════════════════════════════
   A portfolio card. Pull it down to refresh, run along the
   line to read the day back.

   THE PART THAT MATTERS about the pull: the commitment happens
   at a DISTANCE, not on release. Crossing the threshold is
   what arms the refresh, so you know it will happen while your
   finger is still down — let go after that and it goes, and
   you knew. A version that decides on release has hidden the
   only information the gesture carries.

   ── the liquid, and why it is back ──────────────────────
   There was a metaball here once and it was removed, for a
   reason worth repeating: a droplet stretching off the top
   edge of a card says something far more elaborate than
   "working", which is a refresh indicator's whole job.

   What is here now is the opposite arrangement, and it earns
   the filter rather than decorating with it. Five droplets sit
   SCATTERED at rest and are drawn together as you pull —
   crossing the threshold is the moment they touch and fuse
   into one body. The goo is not an ornament on the commitment,
   it IS the commitment, readable at a glance and at a
   distance, which is exactly what this gesture needs to
   communicate. Then it opens back into a ring and turns while
   the work happens. It never leaves its own 44px. */

/* ── what it is refreshing ─────────────────────────────────
   Three fixed readings, cycled in order, each starting where
   the last one ended — so a refresh continues the day rather
   than resetting it, and a bench still gets the same
   screenshot twice.

   ONE ARRAY IS THE WHOLE TRUTH. The balance is the last point,
   the change is last minus first, and the percentage is that
   over the first. They were three hand-written figures beside
   a decorative line, which is three things that can disagree
   with each other and with the chart above them — and once the
   line became scrubbable, every point on it needed a real
   number anyway. */
const READS: number[][] = [
  [57630.15, 57672.02, 57697.31, 57740.67, 57829.15, 57881.90, 57875.25, 57871.44,
   57841.43, 57824.68, 57957.03, 58078.61, 58095.22, 58136.25, 58156.95, 58113.65,
   58180.30, 58394.72, 58518.55, 58536.23, 58450.89, 58354.12, 58489.60, 58573.06,
   58508.69, 58536.64, 58594.77, 58647.64, 58668.57, 58682.61, 58720.06, 58743.78,
   58784.11, 58834.75],
  [58834.75, 58842.84, 58858.72, 58877.48, 58874.75, 58872.61, 58896.56, 58906.48,
   58893.08, 58922.63, 58981.41, 58963.18, 58940.77, 59001.24, 59035.63, 59026.34,
   59052.16, 59073.47, 59033.25, 59010.92, 58996.54, 58935.27, 58911.50, 58975.07,
   59037.90, 59022.02, 59004.80, 59038.44, 59055.78, 59056.52, 59072.15, 59078.52,
   59088.28, 59102.40],
  [59102.40, 59086.90, 59077.06, 59068.52, 59055.95, 59019.04, 58999.47, 58975.10,
   58903.86, 58916.98, 58989.57, 58926.11, 58763.26, 58683.68, 58727.54, 58778.00,
   58758.83, 58718.66, 58682.76, 58709.66, 58792.35, 58782.87, 58692.33, 58598.58,
   58598.77, 58672.38, 58655.19, 58615.97, 58621.85, 58624.03, 58595.53, 58549.14,
   58523.68, 58516.05],
];

/* ── the figures, in Inter ─────────────────────────────────
   The whole card was set in DM Mono. A monospaced face is the
   reflex for money and it is the wrong one here: it makes a
   balance look like console output, and the only thing it
   was actually buying — digits that do not shift width as
   they count — is available in Inter for free.

   font-variant-numeric: tabular-nums is that feature. Same
   advance for every digit, in the proportional face, so the
   number can change on a refresh or under a scrub without
   anything after it moving. Mono was never the requirement;
   a stable advance was.

   The comma comes back with it. The old note here argued for
   a comma over a thin space because in DM Mono a space is as
   wide as a digit and "59 102" reads as a number with a
   character missing. In Inter that no longer applies — but a
   comma is still what a British reader expects of £58,834.75,
   so it stays for the ordinary reason rather than the
   typographic one. */
const money = (n: number) =>
  n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* the cents ride at a lighter weight, so split them off */
const split = (n: number): [string, string] => {
  const s = money(n);
  const dot = s.lastIndexOf(".");
  return [s.slice(0, dot), s.slice(dot)];
};

const signed = (n: number) => (n < 0 ? "−" : "+") + money(Math.abs(n));

/* Thirty-four readings across a trading day. The scrub says
   WHEN, because a number with no time on it is just a
   different number — the point of running back along the line
   is to find out when something happened. */
const OPEN = 9 * 60;
const SHUT = 17 * 60 + 30;
const clock = (i: number, n: number) => {
  const m = Math.round(OPEN + ((SHUT - OPEN) * i) / (n - 1));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/* ── how much of the day to draw ───────────────────────────
   What the two holdings cards used to be. They were the
   heaviest thing on the card and they were inert — two figures
   that never moved, under a chart that does — so the space
   goes to something the chart can actually answer.

   EVERY WINDOW IS REAL. These are tails of the recorded
   session, not different resolutions of invented data: the
   series runs 09:00 to 17:30 across 34 readings, so an hour is
   the last four of them and half a day is the last sixteen.
   The balance is the same number in all three, because it is
   the same last reading — only the CHANGE differs, which is
   the whole point of choosing a window. */
/* six is the default, and the count at which a ring still
   reads as a circle rather than as a polygon — but it is a
   knob now, so this is only where it starts */
const DOTS = 6;

const WINDOWS = [
  { id: "1h", label: "1H", take: 5, span: "past hour" },
  { id: "4h", label: "4H", take: 17, span: "past 4 hours" },
  { id: "1d", label: "1D", take: 34, span: "today" },
] as const;

/* ── the line ──────────────────────────────────────────────
   A CURVE, not a polyline. The first version joined the
   readings with straight segments and every one of those
   corners is a lie about data that was never sampled — it
   also looks like a sales chart from 1998, which was the
   actual complaint.

   Catmull-Rom converted to cubic béziers: the curve passes
   through every reading exactly, and the control points come
   from the neighbours on either side, so nothing is invented
   and nothing overshoots into a shape the data does not have.

   Three things come out of one pass — the stroke, the area
   underneath it, and the points themselves — because they all
   have to agree. Generating them separately is how a fill ends
   up a pixel off the line it is under, and how a scrub dot
   ends up beside the curve instead of on it. */
type Pt = { x: number; y: number };

/* the control points, kept rather than thrown away with the
   string. `at` needs exactly these — see below. */
function segments(pt: Pt[]) {
  return pt.slice(0, -1).map((p1, i) => {
    const p0 = pt[i - 1] ?? p1;
    const p2 = pt[i + 1];
    const p3 = pt[i + 2] ?? p2;
    /* a sixth of the neighbour span is the standard Catmull-Rom
       tension — tighter and it corners, looser and it loops */
    return {
      p1,
      p2,
      c1: { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 },
      c2: { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 },
    };
  });
}

/* the path string through a set of points — the line at rest,
   and every frame of the morph between two lines */
function trace(pt: Pt[]) {
  let d = `M${pt[0].x.toFixed(2)} ${pt[0].y.toFixed(2)}`;
  for (const g of segments(pt)) {
    d += ` C${g.c1.x.toFixed(2)} ${g.c1.y.toFixed(2)} ${g.c2.x.toFixed(2)} ${g.c2.y.toFixed(2)} ${g.p2.x.toFixed(2)} ${g.p2.y.toFixed(2)}`;
  }
  return d;
}

function curve(vals: number[], w: number, h: number, pad: number) {
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pt = vals.map((v, i) => ({
    x: (i / (vals.length - 1)) * w,
    y: h - pad - ((v - lo) / (hi - lo || 1)) * (h - pad * 2),
  }));
  const seg = segments(pt);
  const d = trace(pt);

  /* ── anywhere along the line, not just at a reading ────────
     The same cubic the path string is made of, evaluated at a
     fractional index. That is the whole reason the control
     points are kept: lerping between two readings would put
     the dot on the CHORD, which is beside the curve wherever
     it bends — and "beside the curve" is exactly the bug the
     note above this function warns about. Reading the drawn
     path back with getPointAtLength would also work and would
     be a measurement of a thing we already know. */
  const at = (u: number) => {
    const i = Math.min(seg.length - 1, Math.max(0, Math.floor(u)));
    const g = seg[i];
    const t = Math.min(1, Math.max(0, u - i));
    const m = 1 - t;
    return {
      x: m ** 3 * g.p1.x + 3 * m * m * t * g.c1.x + 3 * m * t * t * g.c2.x + t ** 3 * g.p2.x,
      y: m ** 3 * g.p1.y + 3 * m * m * t * g.c1.y + 3 * m * t * t * g.c2.y + t ** 3 * g.p2.y,
    };
  };

  return { d, area: `${d} L${w} ${h} L0 ${h} Z`, pt, at };
}

/* the card's corner. 26 is the page's own, not a card's —
   18 was the tightest radius on the bench and it made this the
   one block that looked clipped rather than rounded. */
const CORNER = 20;

/* the morph between two lines: how many places along each are
   mixed, and how long it takes — the bench's `slow`, a size
   change, on its out curve */
const MORPH = 48;
const MORPH_MS = 420;

/* ── the room the rebound compresses into ──────────────────
   Negative padding does not exist, so the card carries this
   much at rest and the bounce spends it. Twelve is enough to
   read as a squash and small enough that the resting card is
   the resting card.

   The growth itself is capped in the stylesheet rather than
   here, by `max-height` set to the card's own WIDTH — see the
   note there. That cap is the reason nothing rescales during
   a pull, and it is expressed as a shape ("the card can never
   be taller than it is wide") rather than as a number that
   would have to be kept in step with the content's height. */
const SQUASH = 8;

/* ── how far the card can stretch ──────────────────────────
   There is no budget any more — the stylesheet cancels the
   growth in layout with a matching negative margin, so the
   card paints taller and measures the same and nothing above
   it re-fits. What is left is a limit of taste: past a point
   the card is painting well outside its own box and into the
   room the wall card keeps around it.

   `tanh` rather than the exponential the first version used,
   because tanh is near-linear where it matters. At 40 of pull
   the card has grown 38, which is the card FOLLOWING the
   finger; the exponential was already lagging by a fifth
   there, and a card that visibly falls behind the thing
   dragging it reads as slow rather than as elastic. It only
   bends near the top: 68 at the 80px threshold, and 104 at a
   200px heave against a ceiling of 110. */
const GROW = 110;

export function Balance({
  /* how much the pull fights back, 0..100 */
  resistance = 50,
  /* px before it commits. It was 80, which is a long way to
     drag a card that answers in a second — and the rubber
     makes the last of it the expensive part, so 80 of commit
     wanted about 95 of finger. 58 needs 65, and the resistance
     is untouched, so the pull feels the same and is simply
     shorter. */
  threshold = 58,
  /* how fast the ring turns while it works, 0..100 */
  spin = 50,
  /* how many dots the loading wheel is made of, 3..10 */
  dots = DOTS,
  /* the card's own corner, 0..40 — and the tabs follow it,
     see CORNER below */
  corner = CORNER,
}: {
  resistance?: number;
  threshold?: number;
  spin?: number;
  dots?: number;
  corner?: number;
} = {}) {
  const scroll = useRef<HTMLDivElement | null>(null);
  const grab = useRef<{ x: number; y: number; from: number; on: boolean } | null>(null);
  const off = useRef(0);
  const [raw, setRaw] = useState(0);
  const [phase, setPhase] = useState<"idle" | "hold" | "work">("idle");
  /* which reading is on screen. A refresh advances it, so the
     gesture has an outcome you can point at. */
  const [read, setRead] = useState(0);
  /* which point the pointer is over, or null for "the latest" */
  const [scrub, setScrub] = useState<number | null>(null);
  /* which reading the last note was for. A ref and not state:
     it decides whether a sound plays and nothing on screen is
     read off it, so putting it in state would be a render per
     pointer move to change a number nobody draws. */
  const heard = useRef(-1);
  /* how much of the session is drawn. Defaults to the whole
     day, which is what the card said before there was a
     choice. */
  const [win, setWin] = useState(WINDOWS.length - 1);
  const still = stillness();
  /* the library measures its items in screen pixels, and every
     card on this bench is scaled — see Gooey.tsx */
  const { box, k } = useGooScale();

  /* the tail of the reading, as long as the chosen window */
  /* `day`, not `whole` — the money's integer part already
     owns that name a few lines down */
  const day = READS[read % READS.length];
  const series = day.slice(Math.max(0, day.length - WINDOWS[win].take));
  /* WHERE THE WINDOW STARTS IN THE DAY. The scrub's clock maps
     an index across 09:00–17:30, and a tail is not the day: the
     first point of the 1H window is half past four, not nine.
     Without this the same reading would report a different time
     depending on which window you were looking at it in. */
  const offset = day.length - series.length;
  useEffect(() => () => window.clearTimeout(off.current), []);

  /* Rubber, not a rail. A linear pull reaches the threshold at
     exactly the threshold and tells you nothing on the way;
     this saturates, so the last twenty pixels cost more than
     the first twenty and the resistance is the thing you feel
     rather than the distance.

     R is where the curve gives up. It has to stay well above
     the threshold's ceiling or the top of the Resistance range
     would be a pull that can never commit — a knob with a dead
     end is a broken knob, not a strong setting. */
  const R = 700 - (resistance / 100) * 380;
  const drawn = (R * raw) / (R + raw);
  const target = phase === "work" ? threshold : phase === "hold" ? drawn : 0;
  /* Tracking the finger is instant, because it IS the finger.
     The spring is only ever the journey home. */
  const sprung = useSpring(target, 58, still || phase === "hold");
  /* Clamped at zero, and not as a matter of taste: the content
     is at the top of its own scroller and there is nothing
     above it to reveal. */
  const at = Math.max(0, sprung);

  /* ── the card stretches with the pull ────────────────────
     The sheet slides down and the CARD FOLLOWS IT, growing by
     the same number, so the top edge stays put and the bottom
     edge travels with the finger. It read as a sheet sliding
     off a fixed card before, with the bottom of the sheet
     disappearing under the card's own edge; a card that gives
     is what a pull is actually doing to it.

     It rides `sprung` and not `at`, which is the clamped one —
     and that unclamped tail is the bounce. The spring at tune
     58 is under-damped, so on the way home it goes PAST zero
     before it settles; clamping threw that away. Letting the
     card compress a few pixels below its resting height is the
     rebound, and it costs nothing but the room to do it in:
     SQUASH is padding the card carries at rest so there is
     something to give back.

     And the growth is CANCELLED IN LAYOUT by a matching
     negative margin in the stylesheet — see the note there.
     That is not tidiness: a card whose real height changed
     mid-pull made the wall re-pack its column, made the
     overlay rescale the block every frame, and re-rendered the
     component often enough that the gesture itself stopped
     responding. */
  const grow = sprung >= 0
    ? GROW * Math.tanh(sprung / GROW)
    /* the rebound is NOT damped: the whole point of the
       squash is that it is a short sharp give, and running it
       through the same curve would flatten the one part of
       this that is supposed to snap */
    : Math.max(-SQUASH, sprung);

  /* how far through the gesture we are, and whether it has
     committed. Both are read off the same number, so the ring
     and the decision cannot disagree. */
  const p = clamp(at / threshold, 0, 1);
  const armed = p >= 1;

  /* ── what the card is saying right now ───────────────────
     One index feeds the balance, the change, the time and the
     dot on the line. They cannot drift apart because there is
     nothing to drift — the scrub moves one number. */
  const last = series.length - 1;
  /* ── the reading is CONTINUOUS ───────────────────────────
     `scrub` is a fractional index now, not one of the
     thirty-four. It snapped to the nearest reading before,
     which meant running along the chart moved the number in
     little steps and moved the dot in little hops — and the
     hops were the tell, because the line under it is a smooth
     curve and the thing tracking it was visibly quantised.

     What snapping bought was the claim that every figure shown
     is one that was actually recorded. That claim is worth
     less than it sounds: the curve between two readings is
     already an interpolation — a Catmull-Rom spline nobody
     measured — so a number read off it is exactly as invented
     as the line it is read from, and at least it agrees with
     what is drawn. */
  const shown = scrub ?? last;
  const lo = Math.floor(shown);
  const hi = Math.min(last, Math.ceil(shown));
  const value = mix(series[lo], series[hi], shown - lo);
  const change = value - series[0];
  const up = change >= 0;
  const pct = (change / series[0]) * 100;

  /* ── A NEW WINDOW OR A NEW READING IS A MORPH ────────────
     It was a cut: press 4H and the line was simply another
     line, the change and the percentage simply other numbers.
     Now the old line turns into the new one and the figures
     count across to theirs, on ONE number — `m`, 0 to 1 over
     420ms on the bench's out curve — so the line and the
     figures cannot arrive at different times.

     The two lines have different numbers of readings (5, 17,
     34), so neither is morphed point for point: both are
     sampled at MORPH places along their own curves, those are
     mixed, and the mix is traced with the same Catmull-Rom as
     the line at rest. At m = 1 the real path is drawn again,
     so the line you scrub is exactly the line it always was.

     Only at rest. A scrub reads the target directly — the
     number under the finger is never a frame of an
     animation. Nothing runs between changes: the frame loop
     exists for 420ms and then stops. */
  const c = curve(series, 100, 40, 4);
  const goal = {
    pts: Array.from({ length: MORPH }, (_, i) => c.at((i / (MORPH - 1)) * last)),
    value, change, pct,
  };
  const key = `${read}:${win}`;
  const [m, setM] = useState(1);
  const from = useRef<typeof goal | null>(null);
  const onScreen = useRef<typeof goal | null>(null);
  const seenKey = useRef(key);
  useLayoutEffect(() => {
    if (seenKey.current === key) return;
    seenKey.current = key;
    if (still || !onScreen.current) return;
    /* from wherever it is NOW — pressing mid-morph turns the
       line round instead of snapping it back first */
    from.current = onScreen.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / MORPH_MS);
      setM(1 - (1 - t) ** 4);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    setM(0);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [key, still]);
  const morphing = m < 1 && scrub === null && !!from.current;
  const f = from.current;
  const show = morphing && f ? {
    pts: goal.pts.map((p, i) => ({ x: mix(f.pts[i].x, p.x, m), y: mix(f.pts[i].y, p.y, m) })),
    value: mix(f.value, value, m),
    change: mix(f.change, change, m),
    pct: mix(f.pct, pct, m),
  } : goal;
  /* what is on screen, so the next change starts from it */
  useLayoutEffect(() => { onScreen.current = show; });
  const [whole, cents] = split(show.value);

  /* ── the gesture ─────────────────────────────────────────
     Two bugs lived here once and both were the kind that make
     a component "sometimes not work", which is worse than
     never working because it never gets reported precisely: no
     pointer capture, so a pull that left the element stranded
     mid-gesture; and a rule that threw the whole thing away on
     one pixel of upward jitter.

     What replaces them is a commit step. The gesture is
     undecided until it has moved a few pixels, and then it
     becomes exactly one of three things. */
  const DEADZONE = 4;

  const start = (e: React.PointerEvent) => {
    const sc = scroll.current;
    if (!sc || phase === "work" || sc.scrollTop > 0) return;
    grab.current = { x: e.clientX, y: e.clientY, from: zoomOf(sc), on: false };
  };

  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    const dy = (e.clientY - g.y) / g.from;
    const dx = (e.clientX - g.x) / g.from;

    if (!g.on) {
      /* upward: this is a scroll, not a pull */
      if (dy < -DEADZONE) { grab.current = null; return; }
      /* SIDEWAYS IS A SCRUB. Without this the chart could not
         be dragged along on a touch screen: any sideways travel
         carries a pixel or two of downward drift with it, which
         used to be enough to commit a pull and swallow the
         gesture. Whichever axis is winning owns it. */
      if (Math.abs(dx) > DEADZONE && Math.abs(dx) > Math.abs(dy)) {
        grab.current = null;
        return;
      }
      if (dy < DEADZONE) return;
      g.on = true;
      /* the pointer is ours until it is released, wherever it
         goes — this is the fix for the stranded gesture */
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      /* a pull is not a reading: put the card back on "now" */
      setScrub(null);
    }

    setPhase("hold");
    /* clamped rather than cancelled: pulling back past where
       you started is still the same pull */
    setRaw(Math.max(0, dy));
  };

  const done = () => {
    const g = grab.current;
    if (!g) return;
    grab.current = null;
    setRaw(0);
    /* an uncommitted press never pulled anything, so it has
       nothing to decide */
    if (!g.on) return;
    if (armed) refresh();
    else setPhase("idle");
  };

  /* the outcome, immediately. The ring turning afterwards is a
     report on something that has already happened. */
  const refresh = () => {
    setPhase("work");
    setScrub(null);
    window.clearTimeout(off.current);
    off.current = window.setTimeout(() => {
      /* the new figure lands WITH the spring back, not before
         it — a balance that changes while the indicator is
         still turning has answered a question nobody finished
         asking */
      setRead((n) => n + 1);
      setPhase("idle");
    }, 1150);
  };

  /* ── the scrub ───────────────────────────────────────────
     Read as a FRACTION of the plot's own box, so it needs no
     zoom correction: both sides of the division are screen
     pixels and the ratio is the same at any scale.

     It snaps to a reading. There are thirty-four and the card
     is about three hundred wide, so the steps are eight pixels
     apart and the snap is invisible — but it means the number
     under your finger is one that was actually recorded, and
     never an interpolation between two of them dressed up as a
     measurement. */
  const onScrub = (e: React.PointerEvent) => {
    if (grab.current?.on || phase === "work") return;
    const r = e.currentTarget.getBoundingClientRect();
    const t = clamp((e.clientX - r.left) / (r.width || 1), 0, 1);
    const u = t * last;
    /* ── the line, heard ──────────────────────────────────
       One tick per READING, and that is now the ONE thing
       here that still rounds. The position and the number are
       continuous; the note is not, because a sound that fired
       on every pointer move is a hiss rather than a scrub.
       Counting off the readings you cross is what running
       along a chart should sound like, and it is unchanged by
       the dot no longer stopping on them. DRAG's rate limit is
       the second guard, for a flick fast enough to cross
       several at once.

       The pitch rides the VALUE — `at` bends it a fifth either
       way — so a climb sounds like a climb. It is the same
       thing the wheel does with its own reading. */
    const i = Math.round(u);
    if (i !== heard.current) {
      heard.current = i;
    }
    setScrub(u);
  };

  /* HOW FAR APART THE DROPLETS SIT, and the whole effect.
     Scattered at 13, touching at about 2.6 — which is where
     the goo fuses them into one body — and opened back out to
     10 while it works. */
  /* 17 while working, not 14. At 14 the droplets sat 2.5px
     apart under a 4px blur, which the goo closes completely —
     it turned into one dark polygon, and a solid disc rotating
     is a disc that appears to be standing still. At 17 there
     are visible waists between them, so the ring has spokes to
     track. */
  /* Clamped rather than trusted: this arrives from a URL as
     readily as from the panel. */
  const n = Math.max(3, Math.min(10, Math.round(dots)));

  /* ── THE RING GROWS WITH THE COUNT ───────────────────────
     A fixed radius is only right for one number of dots. At 12
     the circumference is about 75px, which is comfortable for
     six 4px marks and crowded for ten — so the radius takes a
     pixel and a bit per dot above six and gives one back below
     it. The gap between neighbours stays roughly constant,
     which is the thing that actually reads. */
  const ring = 12 + (n - DOTS) * 1.3;
  const spread = phase === "work" ? ring : ring + 3 - p * 3;
  /* the ring winds with the finger; while it works the whole
     group turns instead, on its own clock */
  const turn = phase === "work" ? 0 : p * 220;
  /* on the curve at a fractional index, not at one of the
     readings — see the note on `at` in `curve`. Mid-morph it
     rides the end of the line being drawn. */
  const dot = morphing ? show.pts[MORPH - 1] : c.at(shown);

  return (
    <div
      className="bal"
      ref={box}
      data-phase={phase}
      data-armed={armed}
      data-flat={still || undefined}
      style={{
        "--at": `${at.toFixed(2)}px`,
        /* what the card's own height gains — see `grow` */
        "--grow": `${(SQUASH + grow).toFixed(2)}px`,
        /* how formed the ring is: 0 while the pull is barely
           started, 1 the moment it commits */
        "--p": p.toFixed(3),
        /* slow. 2.4s a turn at the default and never under
           1.4 — a spinner that races reads as panic, and this
           one is telling you to wait for a moment. */
        "--rpm": `${(3000 - (spin / 100) * 1200).toFixed(0)}ms`,
        "--k": k,
        /* ── one knob, two corners ──────────────────────────
           The card's radius is what the slider sets and the
           tabs' is derived from it, so the pair can never
           disagree — a square card with pill tabs in it is
           two decisions, and there is no setting of a single
           slider that should produce them.

           The tab is 32 tall, so half of it is 16 and there
           is nothing past that: a radius bigger than half the
           height is still the same pill. The factor moved with
           the height (0.54 to 0.62) so the default still lands
           on the pill — at the card's 26 the tabs work out at
           16.1, capped to 16. */
        "--bal-r": `${clamp(corner, 0, 40)}px`,
        "--bal-tab-r": `${Math.min(16, clamp(corner, 0, 40) * 0.62).toFixed(2)}px`,
      } as React.CSSProperties}
    >
      {/* ── the indicator ───────────────────────────────────
          Under the sheet, revealed as the sheet is pulled down
          off it — the arrangement every real one uses, and the
          reason it needs no container of its own.

          The droplets carry no background: <Liquid> paints the
          merged silhouette behind them and a fill on the DOM
          element too would put a hard little rectangle on top
          of the liquid edge. */}
      {/* ── SIX DOTS, TURNING ────────────────────────────────
          It was a ring of metaballs that fused and separated as
          you pulled — clever, and the wrong kind of clever for
          a spinner. A loading mark has one job and it is to
          look like nothing is broken; anything that draws
          attention to its own construction is asking you to
          watch it wait.

          Six dots on a circle, placed with sine and cosine
          rather than by rotating each one — a rotated square's
          bounding box is up to 1.41x its side, and that used to
          matter to the library measuring them. It is a plain
          transform now, but the maths was right for a second
          reason: the dot stays a dot at every angle.

          The ring turns as one element, linearly, so there is
          no easing to make one part of the revolution look
          faster than another. */}
      <div className="bal-goo" aria-hidden={phase === "idle"}>
        {Array.from({ length: n }, (_, i) => {
          const a = (((i / n) * 360 + turn) * Math.PI) / 180;
          return (
            <span
              key={i}
              className="bal-drop"
              style={{
                "--dx": (Math.sin(a) * spread).toFixed(2),
                "--dy": (-Math.cos(a) * spread).toFixed(2),
              } as React.CSSProperties}
            />
          );
        })}
      </div>

      <div
        className="bal-scroll"
        ref={scroll}
        /* The keyboard route in. A drag is not something a
           keyboard can express, so the region carries the
           action itself rather than leaving this component
           reachable only by pointer. */
        tabIndex={0}
        role="group"
        aria-label="Portfolio. Press Enter to refresh."
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          if (phase !== "work") refresh();
        }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={done}
        onPointerCancel={done}
        /* the last resort. Capture can be taken away — another
           pointer, a scroll the browser decides to own — and
           without this the gesture would strand exactly the
           way it used to. */
        onLostPointerCapture={done}
      >
        <div className="bal-sheet">
          <p className="bal-sum">
            <span className="bal-cur">$</span>{whole}
            <span className="bal-dec">{cents}</span>
          </p>
          {/* the change, and — while you are reading the line
              back — when. Same shape either way, so the row
              does not reflow as you scrub across it. */}
          <p className="bal-move" data-up={up}>
            {signed(show.change)} · {Math.abs(show.pct).toFixed(1)}%
            <span className="bal-when">
              {scrub === null ? WINDOWS[win].span : clock(offset + shown, day.length)}
            </span>
          </p>

          {/* ── the line ─────────────────────────────────────
              The svg stretches with preserveAspectRatio "none",
              which is what lets one 100-unit series fit any
              card width — and it stretches EVERYTHING, so a
              circle drawn inside it comes out an ellipse. The
              curve survives that because a stroke can opt out
              with vector-effect; a filled shape cannot.

              So the dot and the guide are elements over the
              top, positioned from the same points the path was
              built from. Round at every width. */}
          <span
            className="bal-plot"
            data-up={up}
            data-scrub={scrub !== null || undefined}
            onPointerMove={onScrub}
            onPointerDown={onScrub}
            onPointerLeave={() => setScrub(null)}
          >
            {/* ── one path, and nothing under or around it ───
                There was a filled area under the curve — a
                gradient from 18% of the line's colour down to
                nothing — and then, briefly, a soft halo around
                the line instead. Both are gone. A wash puts a
                large green shape on the card and makes the
                line its edge; a glow makes the line look lit
                rather than drawn. What the block is about is
                where the line goes.

                If a halo is ever wanted back, it belongs on
                the SVG ELEMENT and not on the path: this svg
                stretches with `preserveAspectRatio="none"`, so
                a blur in viewBox units comes out an ellipse —
                the same trap the note above describes for the
                dot, and why the dot is a sibling rather than a
                circle. */}
            <svg className="bal-line" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
              <path className="bal-curve" d={morphing ? trace(show.pts) : c.d} />
            </svg>
            {/* only while reading: a permanent guide is a second
                axis nobody asked for */}
            <i className="bal-guide" style={{ left: `${dot.x}%` }} />
            {/* down the chart as a FRACTION, not as a
                percentage: the stylesheet resolves it against
                the chart's height rather than the plot's, which
                is 12px taller. See the note on `.bal-tip`. */}
            <i
              className="bal-tip"
              style={{
                left: `${dot.x}%`,
                ["--tip" as string]: (dot.y / 40).toFixed(4),
              }}
            />
          </span>

          {/* ── the window ───────────────────────────────────
              Three tails of the same session. Light, because
              what it replaced was not: two holdings cards that
              never changed, sitting under a chart that does. */}
          <div
            className="bal-win"
            role="group"
            aria-label="Time window"
            style={{ "--win": win, "--win-n": WINDOWS.length } as React.CSSProperties}
          >
            {/* ── ONE PILL THAT TRAVELS ──────────────────────
                Rather than three backgrounds taking turns
                fading. Those are two different claims: a pad
                that lights up on one tab and goes out on
                another says "this one"; a shape that moves says
                "this one, and it came from that one" — and only
                the second reads as an object rather than as a
                state change.

                Placed by arithmetic, in CSS, and NOT by
                measuring: every tab is `flex: 1` so they are
                equal by construction, and a translate in
                percent of the pill's own width is exactly one
                tab per step. Which matters here more than
                usual, because the card is drawn at a fraction —
                anything that measured a rect would be reading
                scaled pixels and placing unscaled ones. */}
            <span className="bal-win-pill" aria-hidden="true" />
            {WINDOWS.map((wdw, i) => (
              <button
                key={wdw.id}
                className="bal-win-btn"
                data-on={i === win || undefined}
                aria-pressed={i === win}
                onClick={() => {
                  if (i === win) return;
                  /* a window change is a different question, so
                     the reading you were pointing at is no
                     longer the one you meant */
                  setScrub(null);
                  setWin(i);
                }}
              >
                {wdw.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

--- css ---

/* ── humidity ──────────────────────────────────────────── */
/* ── humidity wheel ─────────────────────────────────────────
   No pane. The wheel and its pill, stacked, standing directly
   on whatever the section is made of — the same arrangement
   the sleep dial uses, and they should read as a pair. */
/* ── the wheel's four bands ─────────────────────────────────
   Humidity.tsx names the band and this holds the colour, so
   the palette can answer the theme — the hexes used to be
   written in the component and could not.

   The green is the BALANCE CHART'S green, not the site's --ok,
   and for the reason written up on .bal-plot: --ok is a text
   green, and a 2px tick is a thin stroke, which always reads
   darker and duller than a block of the same colour. Two
   blocks drawing thin lines in green should be drawing the
   same one.

   Red under 12 and amber from 12 to 25 — the band used to be
   one amber "Critical", which is the colour of a warning
   rather than of a problem, and left nothing to say when it
   got worse. Blue at the top is unchanged: high humidity is
   not an alarm, it is the other end. */
.hum {
  --hum-lit: #1f9d55;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0;
  font-family: var(--font-ui);
  color: var(--fill-on, var(--ink));}

/* ── the rest of them ────────────────────────────────────────
   Not every block has a ::before to hang a border on, and
   giving each one a pseudo-element it does not otherwise need
   is a lot of stylesheet for a hairline. A 1px spread shadow
   is the same mark by another means — the create menu has
   used exactly this since it was written, for exactly this
   reason — and it composites without touching layout.

   This is what makes Stroke honest on every entry rather than
   on the dozen that happened to be built on a glass pane. */
[data-stroke="on"] .bal,
[data-stroke="on"] .bar-rail,
[data-stroke="on"] .fan-core,
[data-stroke="on"] .step-pill,
[data-stroke="on"] .liq-sw,
[data-stroke="on"] .deck-card,
[data-stroke="on"] .tick-row,
/* NOT the rows. Stroke is a question about the block's own
   edge, and hanging it on every row inside drew four
   hairlines in the middle of a panel that still had none
   round it. `.lab` already carries the ::before this control
   was built for, and the roster's box is a .lab. */

/* ── a ring on a metaball ────────────────────────────────────
   The reorder list's rows are blobs on a filtered layer, and a
   spread shadow drawn there does not survive: the blur smears
   it and the alpha row then crushes what is left to nothing,
   so Stroke appeared to do nothing on this block in either
   theme.

   The ring goes on the UNFILTERED twin instead. Every row is
   drawn twice — a blob that merges and an ink layer above it
   that carries the avatar and the name — and the two share
   their geometry exactly, so an outline on the top one traces
   the shape of the bottom one for free. */
/* ── and the node card ─────────────────────────────────────
   It drew its hairline unconditionally for a revision, which
   is the one thing a block with a Stroke control must not do:
   the control then reads as broken in the Off position,
   because the edge it promises to remove is still there. The
   ring follows the card's own corner, which is a knob. */
[data-stroke="on"] .nod-card {
  box-shadow: 0 0 0 1px var(--pane-edge);
  border-radius: var(--nod-r, 20px);}

/* ══ Balance ════════════════════════════════════════════════
   HEIGHT IS NOT DECLARED. It was 340px against content that
   came to about 270, and the difference sat at the bottom of
   the card as a band of empty fill — the "weird space" that a
   fixed height always eventually becomes. The content sizes
   the card now, so there is nothing to keep in agreement. */
.bal {
  position: relative;
  box-sizing: border-box;
  width: 300px;
  /* the page's corner, not a card's. 18px was the tightest
     radius on the bench and it made this the one block that
     looked clipped rather than rounded — which is why 26 is
     the Corner knob's default rather than its middle. */
  border-radius: var(--bal-r, 28px);
  background: var(--fill-slab, color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent));
  overflow: hidden;
  font-family: var(--font-ui);
  /* ── the card grows with the pull ─────────────────────────
     The sheet inside slides down by --at and the card's own
     height follows it, so the top edge stays put and the
     bottom travels with the finger. Padding rather than a
     scale: a scaled box drags its corner radius out of shape,
     and the corner is what says this is still the same card.

     --grow carries the rest padding as well as the growth, so
     the rebound can spend it — the spring goes past zero on
     the way home and the card compresses a few pixels below
     its resting height. That is the bounce.

     ── AND THE NEGATIVE MARGIN CANCELS IT IN LAYOUT ─────────
     This is the part that matters and it is not an
     optimisation. The wall and the overlay both measure a
     block with a ResizeObserver and fit it by the LARGER of
     its two sides, so a card whose real height changed during
     a pull did three things at once: the wall re-packed its
     column and every card below it jumped, the overlay
     rescaled the block every frame so everything shrank while
     the card stretched, and the pull itself became unreliable
     — the re-render mid-gesture is what made it stop
     responding.

     Growing and un-growing by the same number leaves the
     margin box exactly where it was. The card paints taller
     and MEASURES the same, so nothing above it notices and
     the block's box is a constant. It paints into the wall
     card's own padding, which has room for it. */
  padding-bottom: var(--grow, 8px);
  margin-bottom: calc(-1 * var(--grow, 8px));}

/* ── the indicator ─────────────────────────────────────────
   Five droplets on one goo layer. It sits under the sheet and
   is revealed as the sheet is pulled down off it.

   --spread is the whole effect and it is one number: the
   distance each droplet sits from the centre. Scattered at 13,
   touching at about 2.6, and back out to 10 while it works. It
   is set from React rather than derived in CSS because the
   pull and the work phase reach it by different routes and a
   calc() covering both would be a conditional written in
   arithmetic.

   The ring turns as a WHOLE while it works — the animation is
   on this box, not on the droplets — so the DOM and the
   silhouette rotate together and the library never has to
   re-measure a moving rect. Thirty-odd frames a second of
   getBoundingClientRect per droplet is the cost of the
   obvious version. */
.bal-goo {
  position: absolute;
  left: 50%;
  /* 30, not 36. The ring has to clear the sheet's top edge at
     the moment the pull commits, and the commit moved from 80
     down to 58 — so the room the indicator had is 22px less
     than it was and it has to sit that much higher. Which is
     also the better composition: the gap between the ring and
     the content it is holding open was generous enough to
     read as two separate things. */
  top: 30px;
  width: 60px; height: 60px;
  margin: -30px 0 0 -30px;
  z-index: 1;
  pointer-events: none;
  /* the dots share one cell and are displaced out of it */
  display: grid;
  place-items: center;
  /* opacity OUTSIDE the filter. The goo's alpha step erases
     anything under half opacity, so fading the droplets
     themselves would not fade the blob — it would eat it from
     the edges in and then drop it whole. */
  opacity: var(--p, 0);
  scale: calc(0.82 + var(--p, 0) * 0.18);}

.bal[data-phase="work"] .bal-goo {
  opacity: 1;
  scale: 1;
  animation: bal-spin var(--rpm, 900ms) linear infinite;}

/* ── one of the six ─────────────────────────────────────────
   Tiny, and it can be: there is no filter to survive any more,
   which is what the old 14px was sized against. Six 5px dots
   on a 30px circle read as a spinner at a glance and as six
   distinct marks when you look. They paint themselves now
   rather than being a silhouette for a group to fill. */
.bal-drop {
  grid-area: 1 / 1;
  width: 4px; height: 4px;
  border-radius: 999px;
  /* ── GREY, NOT INK ───────────────────────────────────────
     A loading mark is the quietest thing that can be on a
     screen and still be doing its job: it says "a moment",
     and full ink says "look at this". A wash of the fill's own
     ink rather than a fixed grey, so it stays a step off
     whatever the component is made of in either direction. */
  background: color-mix(in srgb, var(--fill-on, #17181a) 32%, transparent);
  /* --dx/--dy are worked out in the component, from the
     droplet's angle and the spread — see the note there on why
     this is a translation and not a rotation. */
  transform: translate(calc(var(--dx, 0) * 1px), calc(var(--dy, 0) * 1px));}

.bal-scroll {
  position: relative;
  z-index: 2;
  transform: translateY(var(--at));
  /* ── pan-X, and the axis is the whole point ───────────────
     `touch-action` names what the BROWSER may take, not what
     the element wants. pan-y handed every vertical gesture to
     the page for scrolling — which is the one gesture this
     component exists to receive, so on a touch screen the card
     never moved at all and there was no way to refresh it.

     pan-x reserves the vertical drag for the element and
     leaves horizontal to the browser, which is the correct
     way round for something you pull down.

     .bal-plot below is the opposite case and keeps pan-y
     correctly: its scrub is HORIZONTAL, so the browser is
     welcome to the vertical. The two values look
     interchangeable and are exact opposites — which is how the
     wrong one ends up on the wrong element. */
  touch-action: pan-x;
  /* opaque, or the droplets underneath show through the sheet
     they are supposed to be hidden behind */
  background: var(--fill-slab, var(--card));}

.bal-scroll:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px rgba(var(--fill-on-rgb, var(--ink-rgb)), 0.45);
  border-radius: 28px;}

/* ── what it is refreshing ─────────────────────────────────
   Everything is on the fill's own ink, so a dark Fill inverts
   the whole sheet rather than leaving a light card sitting
   inside a dark one. */
/* Sized to its contents, the card came out tight everywhere at
   once — the number against the chart, the chart against the
   holdings. Height is cheap here and legibility is not, so the
   padding opens up and the plot below takes the room. */
/* the wall's gap — see .lab. The extra room the chart needed
   came from its own height, not from the sheet's inset, so
   tightening this gives the plot MORE width rather than less. */
/* the top gets more than the other three sides: the balance
   is the first thing read and it was sitting right up against
   the card's edge */
/* and the foot gets LESS than the sides, because the card
   under it already carries 8px of its own for the squash —
   4 here lands the tabs 12 from the bottom edge, the same as
   they sit from either side */
/* 16 on every side, the card padding the rest of the bench uses.
   It was 24 over the figure and 12 everywhere else (the bottom
   is 8 here plus the 8 of rebound room the card carries) */
.bal-sheet { padding: 16px 16px 8px; }

.bal-sum {
  margin: 0;
  /* Inter, not DM Mono — with tabular figures, which is the
     only thing the mono face was actually providing. */
  font-size: 30px;
  line-height: 1;
  /* 500, not 600. At 33px a semibold balance was the loudest
     thing on the card by some distance and read as a headline
     rather than as a figure; the size already makes it the
     first thing you look at. */
  font-weight: 500;
  letter-spacing: -0.03em;
  color: var(--fill-on, var(--ink));
  font-variant-numeric: tabular-nums;}

/* the currency and the cents are the same figure at a quieter
   weight — a balance is one number, not three */
/* THE MARK IS PART OF THE NUMBER. It was two thirds the size
   at a third of the weight, which read as a footnote attached
   to the figure rather than as the figure's own currency —
   same size, same weight, same colour, and it is one number
   again. */
.bal-cur {
  font-size: inherit;
  font-weight: inherit;
  margin-right: 2px;}

/* the cents stay grey, and come up: at 18 against a 33px
   figure they were a different order of information; at 24
   they are the same number, quieter. */
.bal-dec { font-size: 20px; opacity: 0.34; font-weight: 500; letter-spacing: -0.02em; }

.bal-move {
  /* tabular here above all: this line is rewritten on every
     step of a scrub, and proportional figures would make the
     row twitch under the pointer */
  font-variant-numeric: tabular-nums;
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 9px 0 0;
  /* 12.5, up from 11.5. It carries the change AND the day —
     the two things you read after the balance itself — and at
     11.5 under a 33px figure it was sized like a caption on a
     line that is doing more work than that. */
  font-size: 12px;
  font-weight: 400;
  color: color-mix(in srgb, var(--fill-on, #17181a) 52%, var(--fill-slab, #ffffff));
  letter-spacing: 0em;}

.bal-move[data-up="true"] { color: var(--ok); }

.bal-move[data-up="false"] { color: var(--ember); }

/* the word, or the time — always the quiet half of the line,
   whichever it currently is */
.bal-when {
  color: color-mix(in srgb, var(--fill-on, #17181a) 32%, var(--fill-slab, #ffffff));
  font-variant-numeric: tabular-nums;}

/* ── the line ───────────────────────────────────────────────
   A curve through the readings with a wash under it. The wash
   is what stops it reading as a wireframe: a stroke alone on a
   card is a diagram, a stroke over a fade is a chart.

   GREEN, because the reading it draws is. The figure above it
   is already --ok when the day is up, and a black line under
   two green numbers is the one element on the card not
   participating in what it is about.

   `color` is set on the wrapper so the gradient's
   currentColor, the stroke, the guide and the dot all agree
   without any of them naming a value. */
.bal-plot {
  position: relative;
  display: block;
  margin: 22px 0 6px;
  /* the grab area is the plot, and it is worth more than the
     line is tall — a 3px-high hit target for a scrub is a
     scrub nobody finds.

     It is a VARIABLE because two other things have to know
     it. The plot is the containing block for the dot and the
     guide, so a percentage inside it resolves against a box
     that is 12px taller than the chart — and both of them are
     placing themselves against the CHART. Written out three
     times these drift; written once they cannot. */
  --pad-y: 6px;
  padding: var(--pad-y) 0;
  /* ── BRIGHTER THAN THE NUMBER, on purpose ───────────────
     --ok is a TEXT green: #15803d is chosen to read at 11.5px
     on white, which makes it deep and, drawn as a 1.7px
     stroke, muddy — a thin line of a dark colour always looks
     darker than a block of it, so the chart came out dull
     against the two green figures above it.

     So the plot takes a green of its own, the same hue with
     the saturation a stroke needs. Not a second colour: the
     pair reads as one green because at these two sizes it
     does — brightening the line is what makes it MATCH the
     number optically rather than only in the stylesheet.

     Dark needs none of this: --ok is already #34d17a there,
     which is the vibrance this is after. The light ramp was
     the dull one. */
  --line: #1f9d55;
  color: var(--line);
  cursor: crosshair;
  touch-action: pan-y;}

[data-theme="dark"] .bal-plot { --line: #1f9d55; }

/* and the same argument the other way for a fall */
.bal-plot[data-up="false"] { --line: #e5484d; color: var(--line); }

[data-theme="dark"] .bal-plot[data-up="false"] { --line: #ff7a4d; }

.bal-line {
  display: block;
  width: 100%;
  /* the chart is the thing you scrub, so it is the thing that
     should have got the room — 62px of curve under a 33px
     number was a footnote to it */
  height: 92px;
  overflow: visible;}

.bal-curve {
  fill: none;
  stroke: currentColor;
  /* 2.1, up from 1.7. The same argument as the colour above it
     — a thin stroke gives a hue less to be read from, so the
     line was paying twice for being fine. A quarter more
     weight is enough to carry the green without the curve
     starting to read as a shape rather than a reading. */
  stroke-width: 2.1;
  stroke-linecap: round;
  stroke-linejoin: round;
  /* WITHOUT THIS the stroke stretches with the viewBox, and a
     100-unit box mapped across 320px of card draws a rope
     along one axis and a hairline along the other. */
  vector-effect: non-scaling-stroke;}

/* ── reading the day back ───────────────────────────────────
   The guide only exists while you are on the plot. A
   permanent vertical rule is a second axis nobody asked for,
   and it would be pointing at "now", which the dot already
   marks. */
.bal-guide {
  position: absolute;
  top: var(--pad-y, 6px); bottom: var(--pad-y, 6px);
  width: 1px;
  margin-left: -0.5px;
  background: currentColor;
  opacity: 0;
  pointer-events: none;
  transition: opacity 160ms ease;}

.bal-plot[data-scrub] .bal-guide { opacity: 0.28; }

/* The mark on the reading, outside the stretched svg. Its
   position comes from the same points the path was built
   from, so it is ON the curve rather than near it.

   It does NOT transition its position. A dot that eases toward
   the pointer is a dot that is wrong for 140ms at every step,
   and the whole claim of a scrub is that the number and the
   place agree. Only the size changes on a timer. */
/* ── the dot sits on the CHART, not on the plot ─────────────
   `--tip` is where the reading is down the chart, 0 at the top
   and 1 at the bottom, and it has to be resolved against the
   chart's own height. A plain `top: %` resolves against the
   containing block — the plot, which is 12px taller because of
   its own grab padding — so the dot landed 6px high at the top
   of the range, 6px low at the bottom, and exactly right in
   the middle. Measured before the fix: 5.99px below the line's
   end point. Correct in the middle is the worst kind of wrong,
   because it looks like a rounding error rather than a
   mistake.

   The guide above it was always right; it is placed from both
   edges rather than by a fraction, so it never had to know. */
.bal-tip {
  position: absolute;
  top: calc(var(--pad-y, 6px) + (100% - 2 * var(--pad-y, 6px)) * var(--tip, 0));
  width: 9px; height: 9px;
  margin: -4.5px 0 0 -4.5px;
  border-radius: 999px;
  background: var(--fill-slab, var(--bg));
  box-shadow: 0 0 0 2px currentColor;
  pointer-events: none;
  transition: scale 160ms cubic-bezier(0.24, 1.34, 0.38, 1);}

.bal-plot[data-scrub] .bal-tip { scale: 1.18; }

/* ── the holdings ───────────────────────────────────────────
   TWO CARDS, SIDE BY SIDE. They were two full-width rows, one
   under the other, which made a list out of a pair — and the
   pair is the point. Side by side they are half the height and
   they read as what they are: two holdings, compared.

   No mono anywhere. The ticker was 9.5px of IBM Plex Mono
   doing the job a letterspaced Inter caption does without
   changing typeface mid-card. */
/* ── the window ─────────────────────────────────────────────
   Three small pills where two holdings cards used to be. Light
   on purpose: the chart above is the subject, and what sits
   under it should be a control rather than a second reading
   competing with the first. */
.bal-win {
  position: relative;
  display: flex;
  gap: 4px;
  margin: 16px 0 0;}

/* One tab wide, and one tab plus a gap per step across. The
   percentage in translateX is of the PILL's own width, which
   is the tab width — so the sum is exact at any card scale and
   nothing has to be measured. */
.bal-win-pill {
  position: absolute;
  left: 0; top: 0; bottom: 0;
  width: calc((100% - (var(--win-n, 3) - 1) * 4px) / var(--win-n, 3));
  border-radius: var(--bal-tab-r, 999px);
  background: color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent);
  transform: translateX(calc(var(--win, 0) * (100% + 4px)));
  /* A bounce you feel rather than watch. The overshoot is
     still the point — it is what separates a thing being MOVED
     from a thing being switched — but 1.48 on the second
     control point threw it 13px past a 78px tab, which is a
     sixth of the travel arriving after the pill had already
     got there. 1.16 puts that in the low single figures, and
     the shorter duration keeps the whole move under the time
     it takes to look at it. */
  transition: transform 420ms cubic-bezier(0.24, 1.34, 0.38, 1);}

.bal-win-btn {
  position: relative;
  z-index: 1;
  flex: 1;
  /* 32 and 12.5px, up from 28 and 11.5 — the row read as a
     footnote under the chart rather than as the control it is */
  height: 32px;
  border: 0;
  /* the card's corner, scaled down and capped at half the
     tab's height — see the note in Elastic.tsx */
  border-radius: var(--bal-tab-r, 999px);
  background: none;
  color: color-mix(in srgb, var(--fill-on, #17181a) 52%, var(--fill-slab, #ffffff));
  font-family: var(--font-ui);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0em;
  cursor: pointer;
  /* the label lands before the pill does, so the word you
     pressed is the one that reads first */
  transition: color 220ms ease, transform 220ms cubic-bezier(0.24, 1.34, 0.38, 1);}

.bal-win-btn:hover { color: var(--fill-on, var(--ink)); }

.bal-win-btn:active { transform: scale(0.96); }

/* the pad is the pill's now — this only carries the ink */
.bal-win-btn[data-on] { color: var(--fill-on, var(--ink)); }

@media (prefers-reduced-motion: reduce) {
  .bal[data-phase="work"] .bal-goo { animation-duration: 3s; }
}

@media (prefers-reduced-motion: reduce) {
  .bal-tip, .bal-guide, .bal-win-pill { transition-duration: 160ms; }
}

@keyframes bal-spin { to { rotate: 360deg; } }
```

## Generate  (for the Ghost component ImageCard)

```text
Add the "Generate" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named Generate, from the source below.
2. It needs nothing beyond React.
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --fill-on
     --fill-on-rgb
     --fill-slab
     --font-ui
     --pane-edge

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

5. FLOWER is a stub
   — Bencho's own pictures are not licensed to
   travel. Point it at this project's images, or
   leave the placeholder and tell me.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- Generate.tsx ---

import { useEffect, useId, useRef, useState } from "react";

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
const stillness = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* FLOWER was Bencho's own pictures, which is not licensed
   to travel. Point this at yours. */
const FLOWER: string = "";

/* ══ Generate ═════════════════════════════════════════════
   A picture that is made in front of you, slowly. Press
   Generate and the flower arrives the way a generated image
   does — the large decisions first and the fine ones last —
   under a glassy liquid surface that stills as it lands.

   ── THREE SCALES OF DETAIL, IN ORDER ───────────────────
   · SHAPES. Heavily blurred and pushed hard in contrast, the
     flower is a few clean glassy masses — where the dark is,
     nothing more. The contrast is what makes them shapes
     rather than fog.
   · FORM. The blur lets go on a slow curve and the contrast
     eases back to the print's own, so the petals find their
     edges and their tones. A low drifting ripple keeps the
     surface liquid while it happens.
   · GRAIN. The halftone only comes in over the last quarter,
     through the print itself. The finest detail is the last
     thing decided, which is what makes it read as generated
     rather than revealed.

   It replaced a version built from halftone dots in passes,
   coarse to fine. That read as pixels arriving rather than a
   picture forming, and every stage of it was too busy.

   ── IDENTITY AT REST ────────────────────────────────────
   The filter only exists while a run is going. At rest the
   card is the print and nothing else, so a wall of these costs
   one image each. */

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => {
  const u = clamp((v - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};

/* the print's paper, as a luminance. Contrast turns about THIS
   rather than mid-grey: about 0.5 the paper went to white and
   the card was a glowing sheet that snapped back to grey at the
   end. About the paper, the ground holds and the ink deepens. */
const PAPER = 0.9;

/* ── the count keeps its own time ─────────────────────────
   A number climbing at one steady rate reads as a timer, not
   as work. So the count runs on a curve of its own, re-rolled
   every run: a quick start, a slow stretch, a burst, a stall,
   another burst, and a crawl through the last tenth. The
   picture still forms on the plain clock underneath — only
   the number is uneven, which is how a real one behaves.

   Knots are (time, value) pairs, both 0..1 and both rising,
   so the count can never go backwards. Between two knots it
   is half linear and half smoothstep: speed changes read as
   easing rather than as corners, and never quite stop. */
type Knot = [number, number];
const r = (a: number, b: number) => a + Math.random() * (b - a);
const knots = (): Knot[] => [
  [0, 0],
  [r(0.1, 0.16), r(0.1, 0.16)],   /* quick start */
  [r(0.32, 0.38), r(0.22, 0.3)],  /* slow stretch */
  [r(0.44, 0.49), r(0.5, 0.6)],   /* burst */
  [r(0.56, 0.61), r(0.62, 0.68)], /* stall */
  [r(0.68, 0.72), r(0.84, 0.88)], /* burst */
  [1, 1],                         /* and the long last bit */
];
const along = (ks: Knot[], t: number) => {
  for (let i = 1; i < ks.length; i++) {
    const [t0, v0] = ks[i - 1];
    const [t1, v1] = ks[i];
    if (t > t1) continue;
    const u = clamp((t - t0) / (t1 - t0), 0, 1);
    return mix(v0, v1, mix(u, u * u * (3 - 2 * u), 0.5));
  }
  return 1;
};

export function Generate({
  /* seconds from the press to the picture */
  pace = 5,
  /* how liquid the surface is while it forms, 0..100 */
  ripple = 50,
  /* the frame's corner, px. The button is a pill at every
     setting — the frame is the picture, the pill is a control,
     and squaring one is no reason to square the other. */
  corner = 20,
}: {
  pace?: number;
  ripple?: number;
  corner?: number;
} = {}) {
  const still = stillness();
  const id = `gen-${useId().replace(/:/g, "")}`;
  const [t, setT] = useState(1);
  const raf = useRef(0);
  const curve = useRef<Knot[]>(knots());
  const busy = t < 1;
  /* ── 100 is held for a beat ──────────────────────────────
     The run ending and the pill reading "Generate" again on
     the same frame means nobody ever sees 100 — the count
     would stop at 99 and vanish. So the pill stays a loader
     for a moment after the picture lands. */
  const [held, setHeld] = useState(false);
  /* ── it starts EMPTY ─────────────────────────────────────
     A plain frame of paper until the first run. A block about
     making a picture that already has the picture in it has
     answered its own question before anybody pressed it. Once
     made, the print stays, and pressing again remakes it from
     blank. */
  const [made, setMade] = useState(false);
  const hold = useRef(0);
  const loading = busy || held;
  /* 99 at most until the run has actually finished — the 100
     belongs to the picture landing, not to the curve */
  const pct = held ? 100 : Math.min(99, Math.floor(along(curve.current, t) * 100));

  useEffect(() => () => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
    window.clearTimeout(hold.current);
  }, []);

  const generate = () => {
    if (loading) return;
    const total = still ? 400 : Math.max(2, pace) * 1000;
    let t0 = 0;
    const tick = (now: number) => {
      if (!t0) t0 = now;
      const v = Math.min(1, (now - t0) / total);
      setT(v);
      if (v < 1) raf.current = requestAnimationFrame(tick);
      else {
        raf.current = 0;
        setMade(true);
        setHeld(true);
        hold.current = window.setTimeout(() => setHeld(false), 650);
      }
    };
    curve.current = knots();
    setT(0);
    raf.current = requestAnimationFrame(tick);
  };

  /* ── the three windows ───────────────────────────────────── */
  /* one long rise, no pulse: the haze used to breathe while
     nothing was decided, and a picture that dims and brightens
     before it has started reads as hesitating */
  const haze = smooth(0, 0.3, t);
  const form = smooth(0.1, 0.82, t);
  const grain = smooth(0.7, 1, t);
  /* blur falls fast at first and then crawls through the small
     radii, which is where the detail actually lives */
  const sd = mix(20, 1.6, 1 - Math.pow(1 - form, 2.2));
  const k = mix(2.4, 1, form);
  const warp = (clamp(ripple, 0, 100) / 100) * 32 * Math.pow(1 - smooth(0.05, 0.9, t), 1.5);
  /* a slow drift in the noise so the water moves rather than
     sitting as a fixed distortion */
  const f = 0.006 + 0.0018 * Math.sin(t * 4.4);
  const cut = (PAPER - PAPER * k).toFixed(3);

  return (
    <div className="gen" data-busy={busy} data-loading={loading} data-made={made}>
      <div className="gen-card" style={{ borderRadius: clamp(corner, 0, 40) }}>
        {busy && !still && (
          <>
            <svg className="gen-defs" aria-hidden="true">
              <filter id={id} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
                <feTurbulence type="fractalNoise" baseFrequency={`${f.toFixed(4)} ${(f * 1.3).toFixed(4)}`} numOctaves={2} seed={7} result="n" />
                <feDisplacementMap in="SourceGraphic" in2="n" scale={warp.toFixed(2)} xChannelSelector="R" yChannelSelector="G" result="d" />
                <feGaussianBlur in="d" stdDeviation={sd.toFixed(2)} />
                <feComponentTransfer>
                  <feFuncR type="linear" slope={k.toFixed(3)} intercept={cut} />
                  <feFuncG type="linear" slope={k.toFixed(3)} intercept={cut} />
                  <feFuncB type="linear" slope={k.toFixed(3)} intercept={cut} />
                </feComponentTransfer>
              </filter>
            </svg>
            <img
              className="gen-print"
              src={FLOWER}
              alt=""
              draggable={false}
              style={{
                filter: `url(#${id})`,
                opacity: haze * mix(0.7, 1, form),
                scale: `${mix(1.04, 1, smooth(0, 0.9, t))}`,
              }}
            />
          </>
        )}
        {/* the print: the whole card at rest once made, and the
            grain that arrives last during a run */}
        {(made || busy) && <img
          className="gen-print"
          src={FLOWER}
          alt="A flower, printed in halftone"
          draggable={false}
          style={busy ? {
            opacity: still ? t : grain,
            filter: still ? undefined : `blur(${mix(1.6, 0, grain).toFixed(2)}px)`,
          } : undefined}
        />}

        {/* ── the way in, in the middle of the page ───────────
            On the blank frame it is the only thing there. Once a
            picture is made it steps aside and only comes back
            under the pointer, so the print is left clean. */}
        <button
          className="gen-go"
          onClick={generate}
          disabled={loading}
          tabIndex={loading ? -1 : 0}
          aria-label="Generate"
        >
          <span>Generate</span>
        </button>

        {/* ── and the count, small, in the corner ─────────────
            Just the number going up. Held at 100 for a beat so
            it is seen, then it leaves with the run. */}
        <span className="gen-pct" role="status" aria-live="off">
          {pct}%
        </span>
      </div>
    </div>
  );
}

--- css ---

/* ══ Generate ══════════════════════════════════════════════
   lab/Generate.tsx. A picture card and a pill under it. The
   card is a photograph edge to edge, so it answers neither
   Fill nor Stroke; the pill is the Step player's slab and
   answers both. */
.gen {
  font-family: var(--font-ui);
  /* POSITIONED, and it is load-bearing on the canvas: a board's
     grab halo is a positioned ::before, and a positioned layer
     paints over every non-positioned sibling after it — so the
     button pill, which is not positioned, sat UNDER the halo
     and never heard a click. Making the root positioned puts
     the whole block above it in paint order. */
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;}

.gen-card {
  position: relative;
  width: 270px;
  /* 330, down from the picture's own 360 (3:4). The print is
     `cover`, so the frame trims a sliver of paper top and
     bottom rather than squashing the flower */
  height: 330px;
  border-radius: 20px;
  overflow: hidden;
  /* white, the blank page. The print's own paper is a warm grey,
     and the run carries the card from one to the other: the
     haze fades up over the white, so the page greys as the
     picture arrives rather than starting grey. */
  background: var(--fill-slab, #ffffff);
  /* the corner clips a canvas and an image, and Safari leaks
     both past a radius without a layer of its own */
  isolation: isolate;}

.gen-canvas,
.gen-print {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;}

.gen-print {
  object-fit: cover;
  user-select: none;
  -webkit-user-drag: none;}

/* the filter's defs, out of the flow — an svg with no size is
   300x150 of layout otherwise */
.gen-defs {
  position: absolute;
  width: 0;
  height: 0;}

[data-stroke="on"] .gen-card {
  box-shadow: 0 0 0 1px var(--pane-edge);}

/* ── the button, in the middle of the frame ─────────────────
   Light grey on the white page. It answers the pointer by
   size only — a little on hover, more on the press — and
   leaves by shrinking and fading when the run starts. Every
   colour here is the Fill control's, so Dark gives a dark
   frame, a lifted pill and light ink. */
.gen-go {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  height: 42px;
  /* even now there is no icon on the left to balance */
  padding: 0 20px;
  border: 0;
  border-radius: 20px;
  background: color-mix(in srgb, var(--fill-on, #17181a) 6%, var(--fill-slab, #ffffff));
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  color: var(--fill-on, #17181a);
  cursor: pointer;
  translate: -50% -50%;
  transition: opacity 220ms ease, scale 220ms cubic-bezier(0.22, 1, 0.36, 1);
  letter-spacing: -0.01em;}

.gen-go:hover:not(:disabled) { scale: 0.97; }

.gen-go:active:not(:disabled) { scale: 0.96; transition-duration: 160ms; }

.gen-go:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--fill-slab, #ffffff), 0 0 0 4px rgba(var(--fill-on-rgb, 23, 24, 26), 0.45);}

/* gone while a picture is being made */
.gen[data-loading="true"] .gen-go {
  opacity: 0;
  scale: 0.9;
  pointer-events: none;}

/* made: out of the way until the pointer is on the picture,
   and WHITE over the print — the grey that sits quietly on a
   blank page reads as a smudge on a grey halftone */
.gen[data-made="true"]:not([data-loading="true"]) .gen-go {
  opacity: 0;
  background: var(--fill-slab, #ffffff);}

.gen[data-made="true"]:not([data-loading="true"]) .gen-card:hover .gen-go,
.gen[data-made="true"]:not([data-loading="true"]) .gen-go:focus-visible {
  opacity: 1;}

/* ── the count ──────────────────────────────────────────────
   A small pill in the bottom-left corner, only while a run is
   going (and for the beat it holds at 100). */
.gen-pct {
  position: absolute;
  left: 10px;
  bottom: 10px;
  z-index: 2;
  display: grid;
  place-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fill-slab, #ffffff) 80%, transparent);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  color: var(--fill-on, #17181a);
  font-variant-numeric: tabular-nums;
  opacity: 0;
  translate: 0 4px;
  transition: opacity 220ms ease, translate 220ms ease;
  pointer-events: none;
  letter-spacing: 0em;}

.gen[data-loading="true"] .gen-pct {
  opacity: 1;
  translate: 0 0;}

@media (prefers-reduced-motion: reduce) {
  .gen-go,
    .gen-pct { transition-duration: 160ms; }
}

/* ══ One-time code ═════════════════════════════════════════
   lab/Otp.tsx. Everything that moves is written inline; what
   is here is the material. Positioned at the root so the
   canvas's grab halo does not paint over the field — see the
   note on .gen. */
.otp {
  position: relative;
  font-family: var(--font-ui);
  display: grid;
  place-items: center;}

/* ══ Label input ═══════════════════════════════════════════
   lab/LabelInput.tsx. Positioned at the root for the canvas
   halo — see the note on .gen. */
.lbi {
  position: relative;
  font-family: var(--font-ui);
  display: grid;
  place-items: center;
  /* room above the field for the lifted label */
  padding-top: 12px;}
```

## Context meter  (for the Ghost component ContextMeter)

```text
Add the "Context meter" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named ContextMeter, from the source below.
2. Install what it needs: npm i framer-motion
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --card
     --fill-on
     --fill-slab
     --font-ui
     --ink
     --pane-edge
     --signal

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- ContextMeter.tsx ---

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";

/* ══ Context meter ════════════════════════════════════════
   A model's context window as a field of dots, one per thousand
   tokens. Each kind of content fills its own band, column by column,
   in its own strength of ink, and the empty room is a faint grid.
   Point at a chip, or at any dot, and that kind lights while the rest
   fall back, and the big number rolls to its share. Compact folds the
   conversation down: its dots go out in a ripple from the far end,
   the bands after it close up, and the count rolls down with them.

   ── EVERY DOT IS AN INDEX ───────────────────────────────
   Dot i belongs to whichever kind's running total it falls inside,
   so a dot never moves: compacting changes which kind each index
   belongs to, and the colour change is the animation. A delay that
   grows along the indices that changed makes it a ripple rather
   than a cut.

   ── THE FIGURE POPS IN ──────────────────────────────────
   The Price flow block's number pop-in, recycled: a digit that
   changes rises a hair out of a 2px blur and lands a touch past
   its mark, left to right 70ms apart — from below when the figure
   grows, from above when it shrinks. Every digit is keyed by its
   place and its value, so one that did not change never moves. */

type Kind = { id: string; name: string; k: number };
const KINDS: Kind[] = [
  { id: "sys", name: "System", k: 4.2 },
  { id: "tools", name: "Tools", k: 12.8 },
  { id: "files", name: "Files", k: 46.1 },
  { id: "chat", name: "Chat", k: 108.6 },
  { id: "mem", name: "Memory", k: 3.9 },
];
const CHAT_COMPACT = 30.4;
const WINDOW = 200;
/* 200 dots, one per thousand: 20 across, 10 down, each an exact
   11 by 11 on a 3px gap, so every one is the same true square */
const COLS = 20;
const ROWS = 10;
const DOT_W = 11;
const DOT_H = 11;
const GAP = 3;
export type MeterStyle = "Field" | "Bar";

const fmt = (k: number) => `${k.toFixed(1)}K`;

function Roll({ text, up }: { text: string; up: boolean }) {
  const chars = text.split("");
  /* places counted from the right, so a new leading digit does not
     shift the keys of the ones already there */
  return (
    <span className="ctx-roll" aria-hidden="true">
      {chars.map((c, i) => {
        const place = chars.length - 1 - i;
        if (!/[0-9]/.test(c)) return <span key={`s${place}`} className="ctx-sym">{c}</span>;
        return (
          <span key={`p${place}`} className="ctx-wheel">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span
                key={c}
                className="ctx-digit"
                initial={{ y: up ? "0.18em" : "-0.18em", opacity: 0, filter: "blur(2px)" }}
                animate={{ y: "0em", opacity: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, filter: "blur(2px)", transition: { duration: 0.16 } }}
                transition={{ duration: 0.5, ease: [0.34, 1.45, 0.64, 1], delay: i * 0.07 }}
              >
                {c}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}

/* biggest first, as it stands before compacting: the order of the
   field, the bar and the chips alike. Fixed, so Compact shrinks the
   chat in place rather than reshuffling the bands */
const ORDER = KINDS.map((_, i) => i).sort((a, b) => KINDS[b].k - KINDS[a].k);

/* which kind each dot is, before and after compacting: running
   totals, a dot per thousand. Both are fixed, so the dots that
   differ between them — and so the ripple's delays — are too */
const ownersFor = (sizes: number[]) => {
  const out: (number | null)[] = [];
  ORDER.forEach((ci) => {
    for (let j = 0; j < Math.round(sizes[ci]) && out.length < WINDOW; j++) out.push(ci);
  });
  while (out.length < WINDOW) out.push(null);
  return out;
};
const OWNERS = [
  ownersFor(KINDS.map((c) => c.k)),
  ownersFor(KINDS.map((c) => (c.id === "chat" ? CHAT_COMPACT : c.k))),
];
const FIRST = OWNERS[0].findIndex((o, i) => o !== OWNERS[1][i]);
const LAST = OWNERS[0].reduce<number>((l, o, i) => (o !== OWNERS[1][i] ? i : l), FIRST);
/* the whole ripple fits inside the compact sound's squeeze: every dot
   that changes has started by RIPPLE ms, so the swap lands with the
   knock at ~280 rather than trailing on for a second after it.
   1 rather than 0 for the first, since 0 reads as "unchanged" */
const RIPPLE = 220;
const DELAY = OWNERS[0].map((o, i) => (o !== OWNERS[1][i] ? 1 + Math.round(((i - FIRST) / (LAST - FIRST || 1)) * RIPPLE) : 0));

/* the bar's corners: OUTER at its two ends, INNER where pieces meet */
const OUTER = 6;
const INNER = 2;
const corners = (first: boolean, last: boolean) => ({
  borderTopLeftRadius: first ? OUTER : INNER,
  borderBottomLeftRadius: first ? OUTER : INNER,
  borderTopRightRadius: last ? OUTER : INNER,
  borderBottomRightRadius: last ? OUTER : INNER,
});

export function ContextMeter({
  /* a field of dots, or one stacked bar */
  style = "Bar",
  /* the five hues, or strengths of the ink */
  colour = "Colour",
}: {
  style?: MeterStyle;
  colour?: "Colour" | "Mono";
} = {}) {
  const [compact, setCompact] = useState(false);
  const [hot, setHot] = useState<string | null>(null);
  const sizes = KINDS.map((c) => (c.id === "chat" && compact ? CHAT_COMPACT : c.k));
  const used = sizes.reduce((a, b) => a + b, 0);

  const owner = OWNERS[compact ? 1 : 0];
  const was = OWNERS[compact ? 0 : 1];
  /* the swap only plays once Compact has been pressed: on first paint
     there is nothing to swap from */
  const [moved, setMoved] = useState(false);
  /* the big number rolls toward whatever it is showing */
  const hotKind = hot ? KINDS.findIndex((c) => c.id === hot) : -1;
  const target = hotKind >= 0 ? sizes[hotKind] : used;
  /* which way the wheels turn: up for more, down for less */
  const last = useRef(target);
  const up = useRef(true);
  if (target !== last.current) { up.current = target > last.current; last.current = target; }

  return (
    <div
      className="ctx"
      data-hot={hot || undefined}
      data-mono={colour === "Mono" || undefined}
      onPointerLeave={() => setHot(null)}
    >
      {/* only what reads at a glance: the name, and the one action */}
      <div className="ctx-head">
        <span className="ctx-title">Context</span>
        <button type="button" className="ctx-act" data-quiet={compact || undefined} onClick={() => { setMoved(true); setCompact((v) => !v); }}>
          {compact ? "Undo" : "Compact"}
        </button>
      </div>
      <div className="ctx-figure" aria-live="polite">
        <span className="ctx-num">
          <span className="ctx-sr">{fmt(target)}</span>
          <Roll text={fmt(target)} up={up.current} />
        </span>
        <span className="ctx-of">{hotKind >= 0 ? KINDS[hotKind].name : `of ${WINDOW}K`}</span>
      </div>
      {style === "Bar" ? (
        /* the bar: one segment per kind, as wide as its share, and the
           room left as a faint tail. Compact eases the chat's width */
        /* leaving the field, not the card, is what puts the total back */
        /* ── COMPACT SQUEEZES, IT DOES NOT RESHUFFLE ──────────
           The order is the uncompacted one, biggest first, and it
           never changes: re-sorting made the chat and the files
           cross each other mid-move. The widths are real flex-grow
           transitions rather than a layout scale, so the corners
           stay true every frame; the chat gives a squeeze as it
           folds, and a softer one runs down the bar after it.
           `data-wave` flips a/b on every press, which is what
           restarts the keyframes. */
        <div
          className="ctx-bar"
          aria-hidden="true"
          data-wave={moved ? (compact ? "a" : "b") : undefined}
          onPointerLeave={() => setHot(null)}
        >
          {ORDER.map((ci, n) => {
            const c = KINDS[ci];
            return (
              <i
                key={c.id}
                className="ctx-seg"
                data-kind={c.id}
                data-dim={hot !== null && c.id !== hot || undefined}
                /* the bar is one rounded shape cut into pieces: round at
                   its two ends, nearly square where two pieces meet */
                style={{
                  flexGrow: sizes[ci],
                  ...corners(n === 0, false),
                  "--ctx-wave": `${n * 55}ms`,
                  "--ctx-give": c.id === "chat" ? 0.78 : 0.93,
                } as React.CSSProperties}
                onPointerEnter={() => setHot(c.id)}
              />
            );
          })}
          <i
            className="ctx-seg ctx-seg-room"
            style={{ flexGrow: WINDOW - used, ...corners(false, true) }}
            data-dim={hot !== null || undefined}
            onPointerEnter={() => setHot(null)}
          />
        </div>
      ) : (
        <div
          className="ctx-grid"
          /* the field gives under the press as the bar does, its
             floor on the sound's knock */
          data-wave={moved ? (compact ? "a" : "b") : undefined}
          style={{
            /* fixed tracks, not fractions: a fraction lands each column on
               its own sub-pixel, and neighbouring squares round to
               different sizes */
            gridTemplateRows: `repeat(${ROWS}, ${DOT_H}px)`,
            gridTemplateColumns: `repeat(${COLS}, ${DOT_W}px)`,
            gap: GAP,
          }}
          aria-hidden="true"
          onPointerLeave={() => setHot(null)}
        >
          {owner.map((o, i) => (
            <i
              /* a dot that changes kind is a new element, so its swap
                 animation starts again; the rest keep theirs */
              key={moved && DELAY[i] ? `${i}${compact ? "+" : "-"}` : i}
              className="ctx-dot"
              data-kind={o === null ? undefined : KINDS[o].id}
              data-swap={moved && DELAY[i] ? (o === null ? "drain" : "fill") : undefined}
              data-dim={hot !== null && (o === null || KINDS[o].id !== hot) || undefined}
              style={DELAY[i] ? ({
                transitionDelay: `${DELAY[i]}ms`,
                animationDelay: `${DELAY[i]}ms`,
                "--was": was[i] === null ? "var(--ctx-empty)" : `var(--k-${KINDS[was[i]!].id})`,
                "--now": o === null ? "var(--ctx-empty)" : `var(--k-${KINDS[o].id})`,
              } as React.CSSProperties) : undefined}
              onPointerEnter={() => setHot(o === null ? null : KINDS[o].id)}
            />
          ))}
        </div>
      )}
      <div className="ctx-chips" onPointerLeave={() => setHot(null)}>
        {ORDER.map((ci) => KINDS[ci]).map((c) => (
          <button
            key={c.id}
            type="button"
            className="ctx-chip"
            data-on={hot === c.id || undefined}
            onPointerEnter={() => setHot(c.id)}
            onFocus={() => setHot(c.id)}
            onBlur={() => setHot(null)}
          >
            <i className="ctx-swatch" data-kind={c.id} />
            {c.name}
          </button>
        ))}
      </div>
    </div>
  );
}

--- css ---

/* ══ Context meter ════════════════════════════════════════
   lab/ContextMeter.tsx. A slab card: a head, a rolling figure, a
   field of dots filled column by column, chips for the kinds, and a
   foot with the room left and Compact. Each kind is a strength of
   the ink, strongest first; the empty room is a faint wash */
.ctx {
  --ctx-empty: color-mix(in srgb, var(--fill-on, #17181a) 8%, var(--fill-slab, #fff));
  /* the Arc ring's, Audio trim's and Traffic's palette (2026-11-19), in
     the same order as Traffic's stacks: blue for the biggest share, then
     violet, orange, amber, green — a clear jump in hue at every step */
  --k-chat: #3d7bff;
  --k-files: #d77bf2;
  --k-tools: #ff7a1a;
  --k-sys: #ffbe1a;
  --k-mem: #34c759;
  /* 20 dots of 11 on a 3px gap, plus the padding */
  width: 309px;
  box-sizing: border-box;
  padding: 16px;
  border-radius: 20px;
  background: var(--fill-slab, var(--card, #fff));
  color: var(--fill-on, var(--ink, #17181a));
  font-family: var(--font-ui);
  user-select: none;
  -webkit-user-select: none;}

[data-stroke="on"] .ctx { box-shadow: 0 0 0 1px var(--pane-edge); }

.ctx-head { display: flex; justify-content: space-between; align-items: center; }

.ctx-title { font-size: 16px; line-height: 20px; font-weight: 500; letter-spacing: -0.01em; }

.ctx-figure { display: flex; align-items: baseline; gap: 6px; margin: 12px 0 16px; }

/* proportional figures, no tracking, as Traffic's (2026-11-19): tabular gave
   the 1 an 8's width; the odometer only rolls on Compact / restore */
.ctx-num { position: relative; font-size: 30px; line-height: 32px; font-weight: 500; letter-spacing: 0em; font-variant-numeric: proportional-nums; }

/* the odometer: each digit a wheel, a window one line tall */
.ctx-roll { display: flex; line-height: 1; }

.ctx-wheel { position: relative; display: inline-block; height: 1.15em; overflow: hidden; }

.ctx-digit { display: block; line-height: 1.15em; }

.ctx-sym { line-height: 1.15em; }

/* the figure in words, for anyone not watching it roll */
.ctx-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.ctx-of { font-size: 13px; color: color-mix(in srgb, var(--fill-on, #17181a) 52%, var(--fill-slab, #fff)); }

/* the field: filled down each column, then across */
.ctx-grid {
  display: grid;
  grid-auto-flow: column;
  justify-content: center;}

.ctx-dot {
  display: block;
  border-radius: 2px;
  background: var(--ctx-empty);
  transition: background-color 260ms ease, opacity 220ms ease, scale 260ms cubic-bezier(0.22, 1, 0.36, 1);}

/* a dot changing kind never blends two colours: one solid colour grows
   over the other, from nothing to the full dot. Filling, the new colour
   grows in over the old; draining, the old colour shrinks away and leaves
   the empty dot behind it */
.ctx-dot[data-swap] { position: relative; }

.ctx-dot[data-swap]::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  /* short, so the whole swap is done by the sound's knock */
  animation: 340ms cubic-bezier(0.34, 1.2, 0.64, 1) both;
  animation-delay: inherit;}

.ctx .ctx-dot[data-swap="fill"] { background: var(--was); }

.ctx-dot[data-swap="fill"]::after { background: var(--now); animation-name: ctx-grow; }

.ctx-dot[data-swap="drain"]::after { background: var(--was); animation-name: ctx-shrink; animation-timing-function: cubic-bezier(0.55, 0, 0.75, 0.4); animation-duration: 240ms; }

/* the field gives under the press, the bar's squeeze in both axes:
   down to its floor at 38% of 760, on the sound's knock, a touch past
   on the way back. a/b flips per press so the keyframes restart */
.ctx-grid[data-wave="a"] { animation: ctx-press-a 760ms cubic-bezier(0.33, 0, 0.2, 1) both; }

.ctx-grid[data-wave="b"] { animation: ctx-press-b 760ms cubic-bezier(0.33, 0, 0.2, 1) both; }

/* mono: the kinds as strengths of the ink, strongest first */
.ctx[data-mono] {
  --k-sys: var(--fill-on, #17181a);
  --k-tools: color-mix(in srgb, var(--fill-on, #17181a) 76%, var(--fill-slab, #fff));
  --k-files: color-mix(in srgb, var(--fill-on, #17181a) 54%, var(--fill-slab, #fff));
  --k-chat: color-mix(in srgb, var(--fill-on, #17181a) 36%, var(--fill-slab, #fff));
  --k-mem: color-mix(in srgb, var(--fill-on, #17181a) 22%, var(--fill-slab, #fff));}

.ctx-dot[data-kind="sys"] { background: var(--k-sys); }

.ctx-dot[data-kind="tools"] { background: var(--k-tools); }

.ctx-dot[data-kind="files"] { background: var(--k-files); }

.ctx-dot[data-kind="chat"] { background: var(--k-chat); }

.ctx-dot[data-kind="mem"] { background: var(--k-mem); }

/* the bar style: one stacked bar, a segment per kind and the room
   left as a faint tail; widths ease, so Compact slides the chat down */
.ctx-bar { display: flex; gap: 3px; height: 40px; }

.ctx-seg {
  display: block;
  min-width: 3px;
  flex-basis: 0;
  border-radius: 6px;
  /* the width is a real flex-grow transition, so the corners stay
     true; slow out of the gate and long to settle, a fold not a cut */
  transition:
    flex-grow 820ms cubic-bezier(0.65, 0, 0.2, 1),
    opacity 220ms ease;}

/* the squeeze: the chat gives as it folds, and a softer give runs
   down the bar after it. Two names so each press restarts it */
.ctx-bar[data-wave="a"] .ctx-seg:not(.ctx-seg-room) { animation: ctx-give-a 760ms var(--ctx-wave, 0ms) cubic-bezier(0.33, 0, 0.2, 1) both; }

.ctx-bar[data-wave="b"] .ctx-seg:not(.ctx-seg-room) { animation: ctx-give-b 760ms var(--ctx-wave, 0ms) cubic-bezier(0.33, 0, 0.2, 1) both; }

@media (prefers-reduced-motion: reduce) {
  .ctx-seg { transition-duration: 1ms; }
}

@media (prefers-reduced-motion: reduce) {
  .ctx-bar[data-wave] .ctx-seg { animation: none; }
}

.ctx-seg[data-kind="sys"] { background: var(--k-sys); }

.ctx-seg[data-kind="tools"] { background: var(--k-tools); }

.ctx-seg[data-kind="files"] { background: var(--k-files); }

.ctx-seg[data-kind="chat"] { background: var(--k-chat); }

.ctx-seg[data-kind="mem"] { background: var(--k-mem); }

.ctx-seg-room { background: color-mix(in srgb, var(--fill-on, #17181a) 8%, var(--fill-slab, #fff)); }

.ctx-seg[data-dim] { opacity: 0.22; }

/* pointing at a kind: it holds, the rest fall back */
/* only the fade: growing the lit dots ate into the 3px gaps and the
   grid stopped being an even grid */
.ctx-dot[data-dim] { opacity: 0.22; }

.ctx-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 16px; }

.ctx-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fill-on, #17181a) 6%, var(--fill-slab, #fff));
  color: var(--fill-on, #17181a);
  font: inherit;
  font-size: 13px;
  cursor: default;
  transition: background-color 160ms ease, scale 260ms cubic-bezier(0.34, 1.56, 0.64, 1);}

/* the chip gives a little under the pointer; keyed to data-on rather than
   :hover, so hovering a kind in the field presses its chip too */
.ctx-chip[data-on] { background: color-mix(in srgb, var(--fill-on, #17181a) 12%, var(--fill-slab, #fff)); scale: 0.975; }

.ctx-chip:focus-visible { outline: 2px solid var(--signal, #2231dd); outline-offset: 1px; }

.ctx-swatch { display: block; width: 8px; height: 8px; border-radius: 2px; }

.ctx-swatch[data-kind="sys"] { background: var(--k-sys); }

.ctx-swatch[data-kind="tools"] { background: var(--k-tools); }

.ctx-swatch[data-kind="files"] { background: var(--k-files); }

.ctx-swatch[data-kind="chat"] { background: var(--k-chat); }

.ctx-swatch[data-kind="mem"] { background: var(--k-mem); }

.ctx-act {
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  /* on a light card a solid black pill shouts over the meter it acts
     on: a firm grey wash with ink words instead. A dark card keeps
     the solid pill, where white on near-black reads calm */
  background: color-mix(in srgb, var(--fill-on, #17181a) 10%, var(--fill-slab, #fff));
  color: var(--fill-on, #17181a);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: scale 240ms cubic-bezier(0.22, 1, 0.36, 1), background-color 220ms ease, color 220ms ease;}

[data-fill="dark"] .ctx-act:not([data-quiet]) { background: var(--fill-on, #17181a); color: var(--fill-slab, #fff); }

/* Undo is the way back, not the action: quieter than Compact in either
   fill — a fainter wash, and on a light card muted words */
.ctx-act[data-quiet] {
  background: color-mix(in srgb, var(--fill-on, #17181a) 5%, var(--fill-slab, #fff));
  color: color-mix(in srgb, var(--fill-on, #17181a) 64%, var(--fill-slab, #fff));}

[data-fill="dark"] .ctx-act[data-quiet] {
  background: color-mix(in srgb, var(--fill-on, #17181a) 8%, var(--fill-slab, #fff));
  color: var(--fill-on, #17181a);}

.ctx-act:active { scale: 0.96; }

.ctx-act:focus-visible { outline: 2px solid var(--signal, #2231dd); outline-offset: 2px; }

@media (prefers-reduced-motion: reduce) {
  .ctx-dot { transition-duration: 1ms; transition-delay: 0ms !important; }
}

@media (prefers-reduced-motion: reduce) {
  .ctx-grid[data-wave] { animation: none; }
}

@keyframes ctx-grow { from { scale: 0; } to { scale: 1; } }

@keyframes ctx-press-a { 0%, 100% { scale: 1; } 38% { scale: 0.965; } 72% { scale: 1.01; } }

@keyframes ctx-press-b { 0%, 100% { scale: 1; } 38% { scale: 0.965; } 72% { scale: 1.01; } }

@keyframes ctx-shrink { from { scale: 1; } to { scale: 0; } }

@keyframes ctx-give-a { 0%, 100% { scale: 1 1; } 38% { scale: 1 var(--ctx-give, 0.93); } 72% { scale: 1 1.03; } }

@keyframes ctx-give-b { 0%, 100% { scale: 1 1; } 38% { scale: 1 var(--ctx-give, 0.93); } 72% { scale: 1 1.03; } }
```

## Now playing  (for the Ghost component NowPlaying)

```text
Add the "Now playing" component from Bencho to my project.

It is MIT licensed — bencho.dev/licence. Please:

1. Create the component at a sensible path for this
   project, named NowPlaying, from the source below.
2. Install what it needs: npm i lucide-react
3. Add the CSS to the project's stylesheet.

4. THE PART THAT NEEDS YOUR JUDGEMENT. The CSS reads
   these custom properties and does not define them:

     --card
     --fill-on
     --fill-slab
     --font-ui
     --ink-3
     --ink-4
     --ink-5
     --ink-rgb
     --on-ink
     --on-slab
     --pane
     --pane-edge
     --slab
     --surface-2
     --surface-3

   They are Bencho's design tokens. Map each one to
   whatever this project already uses for the same
   job — its own ink, ground, surface and UI font —
   rather than defining them as new globals. If the
   project has no equivalent, define it locally on
   the component's own root so nothing leaks out.
   Anything ending -rgb wants three bare numbers,
   because the CSS builds rgba() from it.

Keep the comments. They say why the numbers are what
they are, and they are most of what makes this worth
copying rather than rewriting.

--- NowPlaying.tsx ---

import { useEffect, useRef, useState } from "react";
import { Heart, SkipBack, SkipForward } from "lucide-react";

/* ── inlined from lab/motion ──────────────────────── */
/* ── elastic, as numbers a person can hold ─────────────────
   Several blocks here are the same idea in different clothes:
   something travels, stretches on the way, and overshoots
   when it lands. Their character lives in a duration and in
   one control point of a bezier — which is exactly the kind
   of thing nobody should have to name in order to tune.

   So the outside of every elastic knob is 0..100 and the
   inside is real units, and **50 is always what the component
   was already tuned to**. Turn every knob on the bench to the
   middle and nothing has changed. That is what makes these
   safe to expose: the default is not a number somebody has to
   remember, it is the middle of the slider.

   Both ends have to be shippable, which is the constraint
   that actually shapes these curves. The ranges below stop
   where the effect stops being the thing it is — a bar that
   moves in 40ms still reads as a bar snapping to a slot; one
   that moves in 20ms reads as broken. */

/* How long it takes, slower to faster, as a multiplier on
   whatever the component's own tuned duration is. 0 is a
   little over half again as slow, 100 is two and a half times
   as fast, 50 is exactly 1. */
const rate = (speed: number) => 1.6 - (speed / 100) * 1.2;

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

/* Read once, the way the wheel and the pill nav do. A
   preference, not a live input. */
const stillness = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/* the player's own sleeve: the mountain the code reveal uses, not
   the shared COVER the island, pop-out and scratch card draw */
const COVER = "/lab/mount.jpg";

/* ══ Sound ════════════════════════════════════════════════
   A now-playing pill that opens into a player.

   ONE NUMBER IS THE STATE. There is a single spring running
   0 → 100, and every position, size, radius and type size
   below is read off it. Nothing has a transition of its own
   and nothing is on a clock — which is the whole reason the
   transformation reads as one object changing rather than as
   several elements that were told to move at the same time.
   With eight CSS transitions there are eight chances for one
   of them to arrive early; with one spring there are none.

   THE COVER IS THE HINGE. It is the only thing on the pill
   big enough to be recognised, so it is the thing the eye
   tracks, and it never disappears or crossfades — it travels
   from a 44px square at the left of a bar to a 220px square
   at the top of a card. Everything else takes its lead from
   where the cover went.

   The width never changes. A pill that also got wider would
   be growing in two directions at once, and the second one
   adds nothing: what a player does when it opens is show you
   more, downward. Holding the width still also means the
   right-hand controls only have to travel, not resize and
   travel — they slide in from the end of the bar and settle
   into a row under the art. */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/* ── eased, NOT sprung ─────────────────────────────────────
   The bench's shared useSpring is the wrong tool for this one
   thing, and the reason is the corner. A spring past its
   target takes every value derived from it along — measured
   at the tuned default it reached 492 against a target of
   404, and the radius went with it, dipping under 26 and
   coming back. That is a wobble, not a bounce, and it is the
   same mistake the create menu made and had removed.

   So: a curve that is quick off the mark and lands without
   ever passing the number it is going to. Quart-out is
   cubic-bezier(0.22, 1, 0.36, 1) in all but name, which is
   what every other one-shot morph on this bench uses.

   It reads its start from wherever it currently IS, so
   pressing again mid-flight turns the object around rather
   than snapping it to an end it never reached. */
const BASE = 460;

const QUART = (t: number) => 1 - (1 - t) ** 4;
/* the swell's clock — see the note where it is used */
const FLAT = (t: number) => t;
/* in AND out, for the one thing here that is a round trip
   between two shapes rather than an arrival at one */
const SWING = (t: number) =>
  t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;

function useTween(to: number, ms: number, instant = false, ease = QUART) {
  const [at, setAt] = useState(to);
  const cur = useRef(to);
  const raf = useRef(0);

  useEffect(() => {
    if (instant) {
      cur.current = to;
      setAt(to);
      return;
    }
    const from = cur.current;
    if (from === to) return;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      cur.current = from + (to - from) * ease(t);
      setAt(cur.current);
      raf.current = t < 1 ? requestAnimationFrame(step) : 0;
    };
    raf.current = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf.current);
      raf.current = 0;
    };
  }, [to, ms, instant, ease]);

  return at;
}

/* One width for both states, and the frame's width too. */
/* 300, the width most blocks are (2026-11-19: at 260 with 13px type the
   player read as the smallest thing on the wall) */
const W = 300;
/* the bar, and the card. The frame is sized to the CARD —
   the wall fits a component by its bounding box, so a frame
   that grew would rescale the whole card mid-morph. */
/* 78, not 70. The track needs a band of its own at the foot —
   at 70 it cleared the sleeve by seven pixels, which reads as
   crowding it rather than as a line of its own. */
const SHUT = 92;
/* ── the card is the bar, grown ────────────────────────────
   It used to put a 232px sleeve across the top with the words
   underneath — a different LAYOUT at the far end of the morph,
   which meant the words had to travel from beside the cover to
   below it while the cover itself moved and quadrupled. Three
   things rearranging at once is a transition you watch rather
   than an object you opened.

   So the arrangement is the same at both ends: sleeve left,
   words beside it, and the only thing that MOVES between the
   two is the transport — from the end of the row down to the
   middle, which is the one change worth reading. Everything
   else simply gets bigger.

   398 to 218 as a side effect, and that is not a small one:
   the wall fits a component by its bounding box, so the frame
   is what decided how small the bar was drawn. At 260x398 the
   longest side was the height and everything rendered at 0.64.
   At 260x218 the width wins and it draws at full size.

   Its HEIGHT is declared under the stack it falls out of. */

/* ── ONE margin, both states ───────────────────────────────
   Not one per state. It was 10 on the bar and 16 on the card,
   which meant the sleeve, the track and the transport all
   slid inward as the thing opened — a fourth motion nobody
   asked for, on top of the three that are the point. The
   object grows; its frame does not move.

   Everything answers to it: the sleeve's inset, the rail's
   inset, where the transport row ends, and the room under it.
   These used to be four numbers agreeing by luck — 8 here, 10
   there, 16 for the vertical — which is also why nothing
   looked tight.

   The sleeve is square, so one number is its width and its
   height at each end — and on the card it is the number the
   whole stack below is measured from. */
const PAD = 12;
const ART = { s: [48, 72] } as const;

/* ── the two corners, and they are CONCENTRIC ──────────────
   The box's radius is the sleeve's plus the margin between
   them. That is not a preference, it is what makes a corner
   hug what is inside it: two curves offset by a constant
   distance stay parallel, and any other pair pinches at 45°.

   32 was picked by eye and it was 6 too many — the card's
   curve swept wider than the sleeve's and left the artwork's
   top-left sitting inside a bend that had already turned.
   26 = 16 + 10 hugs it, and the bar's 20 = 10 + 10 does the
   same at its own size.

   ── AND THAT IS WHY IT CAN BE A KNOB AGAIN ────────────────
   It was a control once and it was removed, because what it
   set was the BOX's corner on its own: turn it down and the
   card squared off around a sleeve that had not, turn it up
   and the card's curve swept wide of the picture inside it.
   Every setting but one was wrong, so the honest fix was to
   delete the knob and keep the one.

   What the knob sets now is the SLEEVE, and the box is
   derived from it — `sleeve + PAD`, the same rule as before.
   So the two corners stay concentric at every value, and
   there is no setting that pinches. The knob moves a
   relationship rather than one of its two halves.

   It runs to 32 and stops there because that is where the
   64px sleeve becomes a circle; there is nothing past it but
   the same shape with a bigger number. The bar's sleeve
   scales by the ratio of the two squares, so it reaches its
   own circle at exactly the same setting. Square at one end
   of the slider, pill at the other, and the default sits
   where it always was. */
const CORNER = 16;
/* half the 72px sleeve, where it becomes a circle (was 32 for 64) */
const CORNER_MAX = 36;

/* ── the card's stack, measured from the sleeve down ───────
   Each gap is the distance from the thing above it, and the
   card's HEIGHT falls out of the sum rather than being a
   number somebody kept in step by hand. Change the sleeve and
   the rail, the times, the transport and the foot all follow.

   The bar needs none of this: it is one row and a track, and
   both are placed off the same margin. */
const RAIL_GAP = 22;
const CLOCK_GAP = 8;   /* also .snd-bar's own gap */
const OPS_GAP = 16;
const RAIL_H = 3;
const CLOCK_H = 12;
const LEAD = 52;       /* the play button, opened */

const RAIL_Y = PAD + ART.s[1] + RAIL_GAP;
const OPS_Y = RAIL_Y + RAIL_H + CLOCK_GAP + CLOCK_H + OPS_GAP + LEAD / 2;
/* the transport's own bottom, and one more margin under it */
const OPEN = Math.round(OPS_Y + LEAD / 2 + PAD);

const TOTAL = 214;
/* the transport row's width on the bar: side + gap + lead + gap + side */
const SHUT_ROW = 28 + 6 + 36 + 6 + 28;

/* ── the play mark is DRAWN, not swapped ───────────────────
   Two icons exchanged is a cut, however short you make the
   crossfade, and a transport button is the one control here
   you press more than once — a cut you see forty times is the
   thing you end up looking at.

   So both marks are the SAME two quadrilaterals, and the
   difference between them is where eight points are. The
   pause is a pair of bars; the play is that pair with the
   inner edges pulled to the middle and collapsed to a point,
   which is a triangle split down its own axis. Nothing
   appears and nothing leaves — the shapes are continuous the
   whole way, so there is no frame where the button is
   ambiguous about what it does.

   The points are lucide's own, so it sits at the same weight
   as the skip glyphs beside it: bars at x 6..10 and 14..18,
   a triangle from 6.5 to 20, stroked 2 with a round join,
   which is where the softened corners come from.

   Wound the same way in both — top-left, top-right,
   bottom-right, bottom-left — or the halves would turn
   inside out on the way across. The play's right half is a
   triangle written as a quad with its two right points on
   top of each other. */
const PAUSE_L = [6, 4, 10, 4, 10, 20, 6, 20] as const;
const PLAY_L = [6.5, 4, 13.25, 8, 13.25, 16, 6.5, 20] as const;
const PAUSE_R = [14, 4, 18, 4, 18, 20, 14, 20] as const;
const PLAY_R = [13.25, 8, 20, 12, 20, 12, 13.25, 16] as const;

const quad = (a: readonly number[], b: readonly number[], t: number) => {
  let d = "";
  for (let i = 0; i < 8; i += 2)
    d += `${i ? "L" : "M"}${mix(a[i], b[i], t).toFixed(2)} ${mix(
      a[i + 1],
      b[i + 1],
      t,
    ).toFixed(2)}`;
  return `${d}Z`;
};

export function Mark({
  playing,
  size,
  still,
}: {
  playing: boolean;
  size: number;
  still: boolean;
}) {
  /* 0 is the pause, 1 is the play. Eased both ends, unlike
     the box's own move: this one leaves a shape as well as
     arriving at one, and a curve that only softens the
     landing snaps out of the shape it was. */
  const t = useTween(playing ? 0 : 1, 300, still, SWING);

  /* ── the goo ─────────────────────────────────────────────
     Zero at both ends and one in the middle, so everything
     below is a bulge on the way rather than a difference
     between the two states — press twice and it lands on
     exactly what it started as.

     Three things ride it, and they are all the same idea:
     the mark squashes across as it stretches up, the two
     halves lean into each other until they touch, and the
     whole thing tips a few degrees and comes back level. A
     shape that changes size without ever changing volume is
     what makes something read as soft rather than as
     redrawn. The tilt swaps sign with the direction, so
     pausing is not just playing run backwards. */
  const goo = Math.sin(clamp(t, 0, 1) * Math.PI);
  const pull = 1.6 * goo;
  const tip = (playing ? -9 : 9) * goo;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap="round"
      /* per cent, not pixels: this is the element's own box
         and the box is whatever size the morph is at. */
      style={{
        transformOrigin: "50% 50%",
        transform: `rotate(${tip}deg) scale(${1 - 0.13 * goo}, ${1 + 0.11 * goo})`,
      }}
    >
      <path d={quad(PAUSE_L, PLAY_L, t)} transform={`translate(${pull} 0)`} />
      <path d={quad(PAUSE_R, PLAY_R, t)} transform={`translate(${-pull} 0)`} />
    </svg>
  );
}

/* the heart's box, and the room the words give up for it */
/* 34 with a 24px heart, the Heart rate block's own (2026-11-19) */
const LIKE = 34;

const clock = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function Sound({
  /* how quickly the shape changes, 0..100 — 50 is the tuned
     460ms, and neither end is broken: 736 reads as deliberate
     and 184 as brisk. */
  morph = 50,
  /* the sleeve's corner on the card, 0..32, and the box's
     corner follows it — see the note above */
  corner = CORNER,
}: { morph?: number; corner?: number } = {}) {
  const skin = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [going, setGoing] = useState(false);
  const [liked, setLiked] = useState(false);
  const [at, setAt] = useState(52);
  const still = stillness();

  const dur = BASE * rate(clamp(morph, 0, 100));

  /* the sleeve's corner at each end, and the box's from it.
     The bar's sleeve is the smaller square, so it takes the
     same fraction of its own side — a 16 on a 64 and a 10 on
     a 40 are the same corner at two sizes. */
  const cr = clamp(corner, 0, CORNER_MAX);
  const artR = [(cr * ART.s[0]) / ART.s[1], cr] as const;

  /* ── the offset FADES IN, it is not a constant ───────────
     `outer = inner + margin` is the right rule for a corner
     hugging what is inside it, and it was applied flat: ten
     pixels of offset at every setting, including zero. Which
     meant the bottom of the slider drew a perfectly sharp
     picture inside a card that was still visibly rounded —
     geometrically concentric and, to look at, two different
     decisions in the same object. The rule was answering a
     question nobody had asked there: at radius zero there is
     no curve to stay parallel to.

     So the offset is scaled by how far up the slider you are,
     and reaches its full ten by the default. Below that the
     two corners converge until they are both square together;
     above it the rule takes over, which is where it earns its
     keep — a mismatch at 32 pinches, a mismatch at 2 is just
     a card that did not follow.

     The default and the top of the range are untouched: at
     16 the offset is exactly 10 and at 32 it is capped there,
     so the shipping shape is the shape it always was. */
  const off = PAD * Math.min(1, cr / CORNER);
  const boxR = [artR[0] + off, artR[1] + off] as const;

  /* 0 shut, 1 open. Tweened once, read everywhere. */
  const p = useTween(open ? 1 : 0, dur, still);

  /* ── the swell, and why it is a SECOND number ────────────
     The bench had this as a spring once and it was removed,
     for the reason written at the top of this file: a value
     past its target takes everything derived from it along,
     and what is derived here is the corner. The radius dipped
     under its own end value and came back — the box arrived,
     and then its corner arrived. That is a wobble.

     So the bounce is not put back into `p`. `p` stays
     monotonic and the composition stays internally consistent
     at every frame — the sleeve, the box and the margin
     between them are always in the ratio that makes the
     corners concentric.

     What bounces is the whole object, uniformly. A scale
     takes the box, the sleeve, the corners and the type
     together, so nothing can get out of step with anything
     else: it is the same picture, briefly larger. All the
     life, none of the wobble.

     It rides its own LINEAR clock rather than `p`, because
     `p` is quart-out and near its end for most of the move —
     a swell read off it would spike in the first two frames
     and be flat for the rest. And the peak is pushed late
     (^1.5 puts it at 0.63) so the object gathers on the way
     out and releases as it lands, which is what reads as a
     bounce rather than as a pulse.

     Zero at BOTH ends by construction, so it costs the
     resting shape nothing — sin(0) and sin(π) are the same
     number.

     ── ON THE CLOSE ONLY ────────────────────────────────────
     It grew on the way out too, and that was one motion too
     many. Opening already HAS its event: the box goes from 78
     to 189 and that is the whole thing you are meant to
     watch. A scale on top of it is a second size change
     running at the same time in the same direction, and two
     of those do not add up to more life — they read as the
     card being unsure how big it is.

     Closing is the opposite problem. The card collapses into
     a bar and most of it simply stops existing, so there is
     nothing to watch except the disappearance. The dip gives
     it a gather to go with it — the object pulls in on itself
     before it lands — and because it is subtractive it is
     working WITH the shrink rather than against it.

     An object coming towards you and one folding away are not
     the same move run backwards. */
  const u = useTween(open ? 1 : 0, dur, still, FLAT);
  const swell = Math.sin(Math.PI * clamp(u, 0, 1) ** 1.5);
  const zoom = open ? 1 : 1 - 0.035 * swell;

  /* ── the clock ───────────────────────────────────────────
     Nothing moves until somebody presses play, which is the
     difference between a component and a screensaver. It is
     also why the wall can hold twenty of these: at rest this
     component has no timer at all. */
  useEffect(() => {
    if (!going) return;
    const id = window.setInterval(
      () => setAt((s) => (s >= TOTAL ? 0 : s + 1)),
      1000,
    );
    return () => window.clearInterval(id);
  }, [going]);

  /* ── outside closes it ───────────────────────────────────
     Only while it is open, and only for a press that started
     outside the box. `pointerdown` rather than click: a press
     that begins outside and drifts in is still somebody
     reaching past this component, and waiting for the click
     lets it land on whatever is underneath first.

     Bound on the document because the thing being dismissed
     has no idea what is around it — the wall, the canvas and
     the detail overlay all show this block and none of them
     should have to know it can be open. */
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      /* ── isTrusted, or the demonstrations close it ────────
         Every card on the wall that carries a `demo` drives a
         scripted pointer at its own component, and those
         events bubble to the document like any other. Without
         this guard, a rehearsal anywhere on the page — this
         block's own included — read as somebody reaching past
         this player and shut it a frame after it opened.
         Measured: it climbed to 403 and then turned around on
         its own.

         The same guard Orbit's ring carries, for the same
         reason. Only a real hand dismisses this. */
      if (!e.isTrusted) return;
      const el = skin.current;
      if (el && !el.contains(e.target as Node)) setOpen(false);
    };
    /* the next tick, or the press that opened it closes it */
    const id = window.setTimeout(
      () => document.addEventListener("pointerdown", away),
      0,
    );
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("pointerdown", away);
    };
  }, [open]);

  const art = {
    x: PAD,
    /* At the margin in both states, and NOT centred in the bar
       any more: the bar is not symmetric top to bottom, because
       the track has a band of its own down there. The sleeve,
       the words and the transport are one row against the top
       margin; everything below them belongs to the track. */
    y: PAD,
    s: mix(ART.s[0], ART.s[1], p),
  };

  /* Everything below is derived, never stored. A second piece
     of state describing the same transformation is a second
     thing that can be out of step with the first. */
  const h = mix(SHUT, OPEN, p);

  /* the transport: at the end of the bar, then centred under
     the art. The row's own width changes, so it is placed by
     its centre rather than by an edge. */
  /* ── the transport, at both ends ─────────────────────────
     All three buttons exist in both states now. Shut they are
     smaller and almost touching — 24, 30, 24 with a single
     pixel between — and the row is pinned to the right so the
     play button lands where a thumb goes without looking.
     Open they spread and the play grows.

     Placed by the row's CENTRE, because the row's own width
     changes: an edge would move even in the frames where the
     middle of it did not. 212 is the box less 8 of margin and
     half of the 80 the row is when shut. */
  const side = mix(28, 38, p);
  const lead = mix(36, LEAD, p);
  /* 1 was three controls touching, which reads as one object
     with three parts rather than as three things you press */
  const gap = mix(6, 16, p);
  /* the box, less its margin and half of the 88 the row is
     when shut */
  /* half of the shut row: 28 + 6 + 36 + 6 + 28 */
  const opsX = mix(W - PAD - SHUT_ROW / 2, W / 2, p);
  /* the type grows with the sleeve rather than on its own */
  /* level with the sleeve on the bar, and under everything on
     the card */
  /* 360, and it is measured rather than picked: the times sit
     under the rail and the row has to clear them. At 358 with
     the clock at its natural line height the two overlapped by
     7px — the buttons sat BESIDE the numbers rather than under
     them, which only reads as intentional if you never look at
     the left end of the row. */
  const opsY = mix(PAD + ART.s[0] / 2, OPS_Y, p);

  /* the deep half of the morph, for the things that only
     exist in the card. Held back to the last 40% so they
     arrive into a shape that has stopped growing rather than
     sliding about inside one that has not. */
  const late = clamp((p - 0.6) / 0.4, 0, 1);

  const flip = () => {
    setOpen((v) => !v);
  };

  return (
    <div className="snd" style={{ width: W, height: OPEN }}>
      <div
        className="snd-box"
        ref={skin}
        data-open={open || undefined}
        style={{
          width: W,
          height: h,
          borderRadius: mix(boxR[0], boxR[1], p),
          scale: zoom,
        }}
      >
        {/* the hinge. The sleeve is inlined rather than linked
            — see scripts/cover.sh — because the bundle is one
            file and a linked image is a dead square the moment
            it leaves this machine. */}
        <span
          className="snd-art"
          aria-hidden="true"
          style={{
            backgroundImage: `url(${COVER})`,
            left: art.x,
            top: art.y,
            width: art.s,
            height: art.s,
            /* Squared, and near enough constant: the sleeve
               belongs to the same family as the box around it,
               and a disc inside a rounded rectangle is a
               different object. */
            borderRadius: mix(artR[0], artR[1], p),
          }}
        />

        <span
          className="snd-say"
          style={{
            /* beside the sleeve at BOTH ends — the gap grows
               with everything else and nothing reflows */
            left: mix(PAD + ART.s[0] + 12, PAD + ART.s[1] + 12, p),
            /* Level with the sleeve, and centred BY it: same
               top, same height, and the words centre
               themselves inside that. It was a top edge
               placed against a guess at how tall two lines
               are, which held until the type sizes changed —
               see the note in the stylesheet. */
            top: PAD,
            height: art.s,
            /* what is left between the sleeve and the row */
            /* what the smaller sleeve gives back */
            /* less the heart, which lives in the corner the
               words would otherwise run into. On the bar
               there is no heart and nothing to give up. */
            width: mix(W - PAD - SHUT_ROW - 8 - (PAD + ART.s[0] + 12), W - PAD - (PAD + ART.s[1] + 12) - (LIKE + 10), p),
          }}
        >
          <span className="snd-title" style={{ fontSize: mix(15, 17, p) }}>
            Cabra Field
          </span>
          <span className="snd-by" style={{ fontSize: mix(13, 14, p) }}>
            Side B
          </span>
        </span>

        {/* ── the track ─────────────────────────────────────
            Only in the card, and it says so by not being
            there: opacity AND height, so it cannot leave a
            gap in the bar that nothing occupies. */}
        {/* ── the track ─────────────────────────────────────
            It is on the bar too, along the foot, edge to edge
            — a bar with no sense of how far through it is is
            missing the one thing a bar is for. Full bleed
            rather than tucked under the words: at 60px tall
            there is no room for a fourth line, and the pill's
            own corner clips the ends for free.

            The TIMES are the part that only belongs to the
            card. They fade with the deep half of the move and
            are clipped by the box until then, so they cost the
            bar no room at all. */}
        <span
          className="snd-bar"
          style={{
            /* OFF the edge on the bar too. It sat flush at the
               foot, which is a different object — a loading
               line belongs to the box's edge, and a track
               belongs to the thing playing. Inset by the same
               margin as everything else, it reads as part of
               the composition rather than as the box's own
               bottom border. */
            top: mix(SHUT - PAD - RAIL_H, RAIL_Y, p),
            /* one margin, so the track's ends never move */
            left: PAD,
            width: W - PAD * 2,
          }}
        >
          <span className="snd-rail">
            <span className="snd-run" style={{ width: `${(at / TOTAL) * 100}%` }} />
          </span>
          <span className="snd-clock" style={{ opacity: late }}>
            <span>{clock(at)}</span>
            <span>−{clock(TOTAL - at)}</span>
          </span>
        </span>

        {/* ── the one thing you press to change shape ───────
            Invisible, and it is the WHOLE bar when shut — the
            track's band at the foot is part of the object, and
            a bar that only answers along the row its sleeve is
            in has a dead third nobody can see the edge of.

            Opened, it is the sleeve and the words only, so a
            player you have opened does not collapse because
            you reached for the title.

            Declared BEFORE the transport on purpose: both are
            positioned, so the later one paints on top, and the
            buttons have to win a press that lands on both. */}
        <button
          className="snd-tap"
          onClick={flip}
          aria-expanded={open}
          aria-label={open ? "Collapse the player" : "Open the player"}
          style={{
            left: mix(0, PAD, p),
            top: mix(0, PAD, p),
            width: mix(W, W - PAD * 2, p),
            /* every pixel of the bar, and the sleeve's own
               height once it is a card */
            height: mix(SHUT, ART.s[1], p),
            borderRadius: mix(boxR[0], artR[1], p),
          }}
        />

        {/* ── the heart ─────────────────────────────────────
            The card's one control that is not transport, and
            the only reason the card has a top-right corner
            worth anything: everything else here is a row.

            It belongs to the card alone. On the bar there is
            no room for a fourth control beside three that are
            already touching, and a heart is not what a pill
            is for — so it rides `late`, arriving after the
            box has stopped growing, and takes its hit area
            with it rather than sitting invisible over the
            words.

            After the tap, like the transport, so a press in
            the corner reaches the heart rather than closing
            the player underneath it. */}
        <button
          className="snd-like"
          data-on={liked || undefined}
          onClick={() => {
            setLiked((v) => !v);
          }}
          aria-label={liked ? "Remove from liked songs" : "Add to liked songs"}
          aria-pressed={liked}
          tabIndex={open ? 0 : -1}
          style={{
            /* the glyph about 18px in from the top and the side
               (2026-11-19): pulled into the corner it read cramped
               against the card's rounded edge */
            left: W - PAD - LIKE - 2,
            top: PAD,
            width: LIKE,
            height: LIKE,
            opacity: late,
            pointerEvents: late > 0.9 ? "auto" : "none",
          }}
        >
          <Heart size={24} strokeWidth={2} fill={liked ? "currentColor" : "none"} />
        </button>

        <span
          className="snd-ops"
          style={{ left: opsX, top: opsY, gap }}
        >
          {/* DRAWN, not filled — unlike the play. Three solid
              marks in a row of eighty pixels is a lot of ink
              for two controls you press rarely, and the
              difference in weight is what says which one is
              the button and which two are beside it. */}
          <button
            className="snd-op"
            style={{ width: side, height: side }}
            onClick={() => { setAt(0); }}
            aria-label="Restart"
          >
            <SkipBack size={mix(16, 18, p)} strokeWidth={2} fill="currentColor" />
          </button>

          <button
            className="snd-op"
            data-lead
            style={{ width: lead, height: lead }}
            onClick={() => { setGoing((v) => !v); }}
            aria-label={going ? "Pause" : "Play"}
            aria-pressed={going}
          >
            {/* ── FILLED, not drawn ─────────────────────────
                Transport marks are solid everywhere a person
                has met them, and an outlined triangle reads as
                a diagram of play rather than as play. The skip
                glyphs keep their stroke for a different
                reason: the bar beside each triangle is a line
                with no area, and dropping the stroke would
                drop the bar.

                This one is not a lucide icon at all — see
                Mark, above — because it is the only mark here
                that changes into another one. */}
            <Mark playing={going} size={mix(16, 20, p)} still={still} />
          </button>

          <button
            className="snd-op"
            style={{ width: side, height: side }}
            onClick={() => { setAt(0); }}
            aria-label="Next"
          >
            <SkipForward size={mix(16, 18, p)} strokeWidth={2} fill="currentColor" />
          </button>
        </span>

      </div>
    </div>
  );
}

--- css ---

@media (prefers-reduced-motion: reduce) {
  .snd-op, .snd-art, .snd-like { transition-duration: 160ms; }
}

@media (prefers-reduced-motion: reduce) {
  .snd-like[data-on] .lucide { animation: none; }
}

/* ══ Sound board ════════════════════════════════════════════
   A canvas tool, not a component: twelve keys, numbered by
   their order in site/sound.ts, so a voice can be auditioned
   and then referred to by number. */
.snd {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 460px;
  font-family: var(--font-ui);}

.snd-wake {
  align-self: flex-start;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: var(--slab);
  color: var(--on-slab);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  letter-spacing: 0em;}

.snd-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;}

.snd-key {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 4px;
  /* 78, and it was 62. The key gained a band at the foot for
     the waveform, and the number and name above it did not
     move — growing the key is what kept them where they were,
     rather than tightening three things to fit a fourth in the
     same box. */
  height: 75px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent);
  cursor: pointer;
  transition: background 160ms ease, transform 160ms cubic-bezier(0.24, 1.34, 0.38, 1);}

.snd-key:hover { background: color-mix(in srgb, var(--fill-on, #17181a) 12%, transparent); }

.snd-key:active { transform: scale(0.96); }

/* the one that carries a position says so — drag across it */
.snd-key[data-pitched] { background: color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent); cursor: ew-resize; }

.snd-key[data-pitched]:hover { background: color-mix(in srgb, var(--fill-on, #17181a) 12%, transparent); }

.snd-num {
  font-family: var(--font-ui);
  font-size: 16px;
  line-height: 1;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;}

.snd-name {
  font-size: 11px;
  letter-spacing: 0em;
  color: var(--ink-4);}

/* name on the left, length on the right, one row */
.snd-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  width: 100%;}

/* Quieter than the name and in the figure face, because it is
   a measurement sitting next to a label and the two should not
   read as equals. Tabular, so 38ms and 360ms line up down the
   column and the eye can compare them without reading. */
.snd-ms {
  flex: none;
  font-family: var(--font-ui);
  font-size: 11px;
  color: var(--ink-5);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0em;}

/* ── the waveform ──────────────────────────────────────────
   A band across the foot of the key. Stretched to the key's
   width rather than letting the bars keep their ratio: the
   strip is a shape to compare against its neighbours, and
   eight of them at different widths would be a worse picture
   than eight stretched the same amount.

   --ink-4 and not --ink: it sits under the name and must not
   outrank the number, which is the thing you actually press
   the key by. It lifts with the key on hover, like everything
   else in here. */
.snd-wave {
  align-self: stretch;
  width: 100%;
  height: 18px;
  margin-top: 1px;
  /* --ink-3 at 0.8, and it was --ink-4 at 0.55. At the key's
     real size a 22-bar strip is about three pixels a bar, and
     a light grey at half opacity across three pixels is a
     smudge — it read as a hairline rather than as a waveform.
     Still under the number, which is what you press the key
     by; no longer under the threshold of being seen. */
  fill: var(--ink-3);
  opacity: 0.8;
  pointer-events: none;
  transition: opacity 160ms ease;}

.snd-key:hover .snd-wave { opacity: 1; }

/* ══ Sound ══════════════════════════════════════════════════
   A now-playing bar that opens into a player.

   There is almost nothing here, and that is deliberate: every
   position, size and radius in this component is written by
   the spring in Sound.tsx and arrives as an inline style. A
   transition on any of these rules would be a SECOND opinion
   about where a thing is, fighting the first one every frame.

   What is left is the material — the surfaces, the type and
   the two hover states — which never animates with the shape
   and so has nothing to fight. */

.snd {
  position: relative;
  display: grid;
  place-items: center;
  font-family: var(--font-ui);}

/* The object. It is the only thing on the card, so it is the
   quietest surface that still reads as one: the pane the rest
   of the bench uses, and a hairline. */
.snd-box {
  position: relative;
  background: var(--pane);
  -webkit-backdrop-filter: blur(2px) saturate(150%);
  backdrop-filter: blur(2px) saturate(150%);
  overflow: hidden;}

/* NO BORDER of its own. The hairline is the Stroke control's
   to give, the way it is for every other block — a spread
   shadow rather than a border, because the box has
   `overflow: hidden` and a border would be one more thing the
   morph has to carry through every frame. See the Stroke
   section above. */
[data-stroke="on"] .snd-box { box-shadow: 0 0 0 1px var(--pane-edge); }

/* ── the cover ──────────────────────────────────────────────
   A real sleeve, inlined by scripts/cover.sh. It was drawn in
   CSS first, on the reasoning that the morph is about the
   SQUARE rather than about what is printed on it — which is
   true of the animation and not true of the component: a
   player with a grey gradient where the artwork goes is a
   wireframe of a player.

   `cover`, not `contain`: the square is the fixed thing here
   and the picture is cropped to it, so the sleeve is never
   letterboxed at either end of the morph.

   The gradient stays underneath as the ground. It is what
   shows for the frame before a 464px image has decoded, and
   it is what the shape is if the file is ever missing. */
.snd-art {
  position: absolute;
  background-color: var(--surface-2);
  background-image:
    linear-gradient(148deg, var(--surface-3), var(--surface-2));
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;}

/* ── the words ──────────────────────────────────────────────
   One block that travels from beside the cover to under it.
   Both lines are in it, so the pair moves as a unit and the
   artist never arrives before the title. */
/* ── the words ──────────────────────────────────────────────
   Centred by the BOX, not by a number. It used to be placed
   by its top edge against a hard-coded guess at how tall two
   lines of type are — which was right until the type sizes
   changed, and then the words sat 1.8px above the middle of
   the sleeve at one end of the morph and somewhere else at
   the other.

   Now it is given the sleeve's own height and told to centre
   inside it, so the two are level at every size the morph
   passes through and nothing has to be kept in step by hand.
   Two magic numbers gone with it. */
.snd-say {
  position: absolute;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  pointer-events: none;}

.snd-title {
  color: var(--ink);
  font-weight: 500;
  letter-spacing: -0.01em;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;}

.snd-by {
  color: var(--ink-4);
  line-height: 1.25;
  white-space: nowrap;}

/* ── the track ──────────────────────────────────────────────
   A rail and a run, and the times at either end under it.
   Nothing here is interactive: this component is about the
   shape changing, and a scrubber you can drag is a different
   component that happens to live in the same box. */
.snd-bar {
  position: absolute;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;}

.snd-rail {
  display: block;
  height: 3px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fill-on, #17181a) 12%, transparent);
  overflow: hidden;}

.snd-run {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--ink);}

.snd-clock {
  display: flex;
  justify-content: space-between;
  /* ── the interface face, with tabular figures ─────────────
     It was the mono stack, for the reason clocks usually are:
     a proportional 1 is narrower than a 0, so a counter set in
     one shifts on its own every second — which on a track
     that reads 0:57 → 0:58 → 0:59 is a number that fidgets
     while you watch it.

     `tabular-nums` is the same guarantee without the second
     typeface. It asks the UI font for its fixed-width figures,
     which it has, so the digits stop moving and the component
     stops carrying a face nothing else here uses. */
  font-family: var(--font-ui);
  font-variant-numeric: tabular-nums;
  /* 12, the caption step (2026-11-19, from 11) */
  font-size: 12px;
  /* 1, so the row is the height of the digits and not of the
     font's own leading — nineteen pixels for a ten pixel
     number is eight of empty space the layout above has to
     find room for */
  line-height: 1;
  letter-spacing: 0em;
  color: var(--ink-4);}

/* ── the transport ──────────────────────────────────────────
   Placed by its CENTRE — the row's own width changes between
   the two states, so an edge would move even when the middle
   of it did not. */
.snd-ops {
  position: absolute;
  display: flex;
  align-items: center;
  translate: -50% -50%;}

.snd-op {
  flex: none;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--ink-3);
  cursor: pointer;
  overflow: hidden;
  transition: color 160ms ease, background 160ms ease, scale 160ms cubic-bezier(0.22, 1, 0.36, 1);}

.snd-op:hover { color: var(--ink); background: color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent); }

/* ── the press ──────────────────────────────────────────────
   It yields before it acts. A control that only changes state
   reads as having been triggered; one that gives under the
   finger first reads as having been pushed, and the whole
   difference is about 40ms and four per cent.

   `scale` as its own property, not inside a transform: the
   row is placed with `translate` and the play button's size
   is written by the tween, so anything sharing the transform
   shorthand here would be overwritten every frame. */
.snd-op:active { scale: 0.96; }

/* the one you press most, and the only one that is filled */
.snd-op[data-lead] {
  background: var(--ink);
  color: var(--on-ink);}

.snd-op[data-lead]:hover { background: var(--ink); opacity: 0.88; }

.snd-op:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--card), 0 0 0 4px rgba(var(--ink-rgb), 0.35);}

/* ── the heart ──────────────────────────────────────────────
   Built off .snd-op rather than sharing it: it is the same
   size and the same give, but it is not in the transport row
   and it is the only control here that stays on after you let
   go — so it needs a state the row has no use for.

   Ink when it is on, not red. A heart is already the shape
   that carries the meaning, so the colour has only one job
   left — to say FILLED — and the loudest ink on the block is
   what does that without introducing a hue nothing else here
   uses. It also puts the heart at the same weight as the play
   button, which is the other solid mark on the card, so the
   two read as the same kind of thing rather than as a control
   and a warning. */
.snd-like {
  position: absolute;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  /* Heart rate's mute grey (2026-11-19), so the two hearts match */
  color: color-mix(in srgb, var(--fill-on, #17181a) 52%, var(--fill-slab, #fff));
  cursor: pointer;
  transition: color 160ms ease, background 160ms ease,
    scale 160ms cubic-bezier(0.22, 1, 0.36, 1);}

.snd-like:hover { color: var(--ink); background: color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent); }

.snd-like:active { scale: 0.96; }

.snd-like[data-on] { color: var(--ink); }

.snd-like[data-on]:hover { color: var(--ink); background: color-mix(in srgb, var(--fill-on, #17181a) 6%, transparent); }

/* ── the beat ───────────────────────────────────────────────
   On the way ON only, which is why it is keyed to the state
   and not to the press: unliking something does not deserve a
   flourish, and one that plays both ways reads as a button
   animating rather than as a thing being liked.

   Overshoot is the whole effect — 1.34 and back, on a curve
   that passes its target — so it lands as a pulse rather than
   as a grow. */
.snd-like[data-on] .lucide {
  animation: snd-beat 340ms cubic-bezier(0.3, 1.4, 0.5, 1);}

.snd-like:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--card), 0 0 0 4px rgba(var(--ink-rgb), 0.35);}

/* the hit area, and nothing else — see the note in Sound.tsx */
.snd-tap {
  position: absolute;
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;}

/* the cover gives too — it is the thing you press to change
   the shape, so it should answer the same way the transport
   does. Scoped to the ART, not to this: the hit area is
   invisible and scaling nothing looks like nothing. */
.snd-box:has(.snd-tap:active) .snd-art { scale: 0.96; }

.snd-art { transition: scale 160ms cubic-bezier(0.22, 1, 0.36, 1); }

.snd-tap:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--card), 0 0 0 4px rgba(var(--ink-rgb), 0.35);}

/* ══ PORTED WITH THE SOUNDS PAGE ══════════════════════════
   The whole `sfx-` section, taken across as one block and
   appended rather than woven in, so nothing above it moved
   and the seam is visible. It is a namespace of its own and
   collides with nothing here: main had no sfx- rule at all.

   Two strays came with it and are at the bottom: the
   reduced-motion line for .sfx-seat, in a media query of
   its own rather than reaching into the one upstairs, and
   .dtl-kind.sfx-said, which is the detail overlay learning
   one word about sounds. */


/* ══ Sounds (the page) ══════════════════════════
   The library wall. `sfx-` and not `snd-`, which is taken:
   lab/Sound.tsx and lab/Sounds.tsx are two BLOCKS that own
   that prefix, and a .snd-name here was quietly restyling one
   of them on the other wall. One namespace, one owner.

   A GRID rather than the block wall's columns. That wall packs
   into columns because a component decides how tall its card
   is; a sound has no height. Nine equal tiles say "nine of one
   thing", where masonry of equal boxes is a grid with worse
   arithmetic. */
/* ── the families, as pills ────────────────────────────────
   The block wall's chips are tabs: a word with a rule under
   the chosen one, which is right over a wall that fills the
   page and is read as a heading. This row sits over ten tiles
   and is read as a set of buttons, so it is drawn as one —
   a grey pill each, and the chosen one filled.

   Scoped to this wall rather than changed on `.bench-chip`
   itself: two walls, two jobs, and the Blocks filter has no
   business changing shape because this one wanted pills.

   FILLED IS `--slab`, not `--ink`. That pair is what this
   bench uses for anything large and solid, and it does not
   invert: on the dark page `--ink` would make the chosen pill
   a near-white lozenge, the brightest thing on a page of soft
   grey tiles, for the mildest fact on it. See the note on
   filled blocks in index.css. */
/* tighter than the tab row it borrows from: `.bench-chips`
   holds its words 24 apart because a gap is the only thing
   separating them there. These have an edge each, so the gap
   is only a gap — at 24 the row read as nine separate
   controls rather than as one set of nine. Two classes, so
   this beats the 24 whichever order the two rules land in. */
/* ── and the row stands clear of the wall ─────────────────
   The tiles are 12 apart, so a row sitting the same distance
   above them reads as another row of the grid rather than as
   the control over it. 16 is half a tile-gap more than that:
   enough to be a different thing, and no more, because the
   pills are about the wall directly under them. */
/* ══ a wall's lede ═════════════════════════════════════════
   One headline and a line under it, above the family row.

   NOT .sfx- any more. It was named for the sound wall because
   that is where it was built, and the finds wall wears the
   same two lines now — a class named after the first page to
   need it is a class the second page has to explain.

   The body type comes from .hero-sub — see the note in
   Sounds.tsx on why it borrows that rather than restating its
   numbers. What is here is the spacing and the centring, which
   are the things that genuinely differ: the blocks hero opens
   a landing page and this opens a tab you have already chosen,
   so it sits closer to the bar and gives the wall back the
   difference. */
.bench-lede {
  /* ── air, and it is bought from the wall ────────────────
     24px clear of the bar and 26 to the chips was the lede
     sitting between two things it belonged to neither of. At
     60 and 56 it is its own band: the wall starts lower, which
     on a tab you have already chosen is a fair price for the
     page having an opening rather than just a first row.

     .bench-body already lays 92px under the floating bar — 72
     of bar and 20 of its own — so the 40 here is what clears
     it, not the whole distance. Changing the bar's height
     moves this with it. */
  margin: 40px 0 56px;
  text-align: center;}

@keyframes snd-beat {
  0% { scale: 1; }
  38% { scale: 1.34; }
  100% { scale: 1; }}
```

