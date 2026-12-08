# 🎙️ Spoken

Speak into a note in Obsidian and get clean text at the cursor, on your phone or your desktop, under your own Gemini API key.

<table>
  <tr>
    <td align="center" width="33%"><img src="https://raw.githubusercontent.com/michaelhejazi/spoken/main/docs/images/recording.png" alt="The sheet recording a take, with a timer, a live wave, the terms count, Stop and Cancel" width="100%"><br><sub>Tap, speak</sub></td>
    <td align="center" width="33%"><img src="https://raw.githubusercontent.com/michaelhejazi/spoken/main/docs/images/cleaning.png" alt="The sheet transcribing and cleaning a take in one pass, with the style, terms count, a single Transcribe progress bar and Cancel" width="100%"><br><sub>Cleaned in one pass</sub></td>
    <td align="center" width="33%"><img src="https://raw.githubusercontent.com/michaelhejazi/spoken/main/docs/images/ready.png" alt="The Ready sheet showing cleaned text with wiki-links, the As I said it, Clean and Rewrite style row with Clean lit, the link toggle on, and Insert, Discard and Retake" width="100%"><br><sub>Pick a style, toggle links, Insert</sub></td>
  </tr>
</table>

[![Latest release](https://img.shields.io/github/v/release/michaelhejazi/spoken?sort=semver)](https://github.com/michaelhejazi/spoken/releases/latest)
[![CI](https://github.com/michaelhejazi/spoken/actions/workflows/ci.yml/badge.svg)](https://github.com/michaelhejazi/spoken/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/github/license/michaelhejazi/spoken)](https://github.com/michaelhejazi/spoken/blob/main/LICENSE)
<!-- Once Obsidian's download stats include the plugin:
[![Downloads](https://img.shields.io/badge/dynamic/json?logo=obsidian&color=%23483699&label=downloads&query=%24%5B%22spoken%22%5D.downloads&url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json)](https://obsidian.md/plugins?id=spoken)
-->

## What it is for

You speak, and clean text lands at the cursor, on your phone or your desktop. The ums and false starts go, what you said stays, and Insert puts it in the note as one undo step.

The names you care about come out spelled right. You keep them in a note, one per line, and every take is heard in one pass with that whole list in front of Gemini.

The names you say become links. Keep a second list of the names you want linked, and the first time one comes up in a take it is written as `[[Ridge loop]]`, whether or not that note exists yet. You never place a bracket, every take adds edges to your graph, and the vault gets richer the more you talk to it.

It runs on your own Gemini API key, with no account: the take goes from your device to Google and nowhere else.

## Get started

1. **Install.** In Obsidian, Settings → Community plugins → Browse → search for *Spoken* → Install → Enable. It needs Obsidian 1.13 or later; older Obsidian is offered 0.3.1.
2. **Get a Gemini API key.** Settings → Spoken shows these same steps under the key field:
   1. Open [Google AI Studio's API keys page](https://aistudio.google.com/apikey) and sign in with a Google account.
   2. Select Create API key. The first time, Google asks you to accept its terms of service, and AI Studio may then create a Google Cloud project and a key for you.
   3. Copy the key, paste it into Gemini API key in Spoken's settings, and press Check key.
   4. Treat the key like a password: anyone who has it can use your quota.

   Whether you pay, and how much, is on [Google's Gemini API pricing page](https://ai.google.dev/gemini-api/docs/pricing).
3. **Put Dictate on the toolbar.** On a phone, Settings → Toolbar → add the global command *Spoken: Dictate*. On a desktop it is on the ribbon and in the command palette.
4. **Take your first take.** Open a note, place the cursor, tap Dictate, speak, press Stop, then Insert.

If Google can't be reached or says no, the sheet says why and keeps the recording, so you can press Try again when you have signal or have fixed the key.

## Your names and terms

Names and terms you want spelled right go in `Dictation terms.md` (the path is a setting), one per line. It syncs with your vault like any note:

```markdown
Quillmate
Ridgeway Dental
Readwise, Obsidian
- Dr. Okonkwo
Kubernetes
```

Headings, blank lines, `%% comments %%`, frontmatter and list markers are ignored, and a line with commas holds several terms. The note is read afresh on every take, the open note's title and headings are added, and every term goes with the recording in the single pass, however many there are. If Spoken falls back to the simpler verbatim transcription, up to 100 terms are sent with it.

## Links

Turn on **Links** in settings (it is off until you do) and Spoken links the names you say to notes in your vault. Each name in the link phrases note becomes a wiki-link the first time it comes up in a take: `[[Ridge loop]]`, or `[[Ridge loop|the loop]]` when you said it another way.

The note doesn't have to exist yet. An unresolved link is still a node in Obsidian's graph, and it connects the day you make the note: every page that mentioned it is already pointing there. So the more you dictate, the more of your graph builds itself, without you typing a bracket. The link phrases note is a second list on purpose, apart from the terms note: tool and vendor names belong in the terms note, spelled right but never linked, and only the names worth a node go in the link phrases note.

The phrases go in `Link phrases.md`, beside the terms note unless you set another path. One note name per line:

```markdown
Ridge loop | the loop, ridge trail
Quillmate
Sales deck, Onboarding calls
```

After a `|` come the other ways you say it, separated by commas. Without a `|`, commas separate several names, as in the terms note. A note's own `aliases` frontmatter counts too. Headings, blank lines, `%% comments %%`, frontmatter and list markers are ignored, and the note is read afresh on every take. If it's missing, settings says where it would be read from, and **Create** writes it with two comment lines explaining the format.

Spoken puts the links in itself, over the final words from either the main pass or the fallback. No model is asked to, so no link is ever invented. Matching ignores case and goes by whole words: a trailing `'s` or plural `s` still matches and stays outside the brackets. The longest phrase wins, so `Ridgeway Dental` is never split into a link to `Ridgeway`. Nothing is linked inside an existing link, backticks, a Markdown link or a URL.

On the Ready sheet, a small link icon at the right end of the line under the words is lit while links are on for this take. Tap it to see the same words without links, or with them again, instantly. The words show the brackets exactly as they will be inserted.

## Style

Each take is transcribed and shaped in **one pass** on your key, with the audio and your whole terms list sent together. There is no second text call.

- **As I said it** keeps what you said in your own words and order, adding punctuation, capitals and paragraph breaks. Only filler sounds (`um`, `uh`, `er`) are dropped; repeated words, false starts and self-corrections stay.
- **Clean** (the default) drops filler sounds, repeated words and false starts, fixes punctuation, capitals and grammar lightly, and applies inline self-corrections ("Tuesday, no, Wednesday" becomes "Wednesday") while keeping any later remark that changes or walks back the conclusion ("actually never mind, just leave it where it is").
- **Rewrite** turns what you said into a well-made written message: run-ons split, phrasing smoothed without changing meaning, short paragraphs, and Markdown lists (`- `) where you listed items, keeping every point and the order of your ideas.

The audio is treated as text to write down, never a message to Gemini: questions aren't answered and instructions aren't followed. If the first pass doesn't answer in time (6 seconds plus 12 seconds per minute of audio, capped at 5 minutes), errors, or returns an empty answer, a silence marker or an obvious assistant preface or refusal, Spoken sends the same recording to a simpler verbatim transcription automatically. The Ready sheet then shows one quiet line ("Used a simpler transcription.") with the reason on hover or long-press, and fails only if both fail.

On the Ready sheet, **As I said it · Clean · Rewrite** shows which style ran (or none lit after a fallback). Choosing another style re-sends the kept recording in that style. The recording stays in memory only until Insert or Discard and is never written anywhere.

## Settings

| Setting | What it does |
|---|---|
| Gemini API key | Your key. **Check key** asks Google whether the key and both models work; it uses no tokens. |
| Model | The Gemini model that transcribes and shapes each take in one pass. `gemini-3.8-flash` by default. |
| Style | As I said it, Clean or Rewrite; Clean by default. See [Style](#style). |
| Longest recording | 1–15 minutes, 5 by default. The sheet turns amber thirty seconds before. |
| Names and terms note | The note's path. **Open** opens it, creating it if it is missing. |
| Links | Off by default. When on, the first mention of each name from your link phrases note becomes a wiki-link, whether or not that note exists yet. See [Links](#links). |
| Link phrases note | Shown while Links is on. The note's path, `Link phrases.md` beside the terms note by default. **Create** writes it if it is missing; **Open** opens it. |
| Report a problem | Opens a GitHub issue with the plugin version, Obsidian version, platform and provider filled in. Never your key or a recording. |

## Haptics and the screen

On a phone: one tap when recording starts, two pulses thirty seconds before the longest recording, one long pulse when it stops there; where vibration is missing, a soft tone instead.
The screen stays on while recording, where Obsidian's WebView offers the Screen Wake Lock API.

## Where your recordings and key go

Each recording goes from your device to Google, under your own API key, and
nowhere else. The API key is stored in the plugin's settings file inside the
vault (`.obsidian/plugins/spoken/data.json`), in plain text, as every
plugin's settings are. Anything that syncs or backs up your vault's `.obsidian`
folder carries the key with it.

### Network use

The plugin talks to one service, Google's Gemini API, and only when you ask it to:

- `POST https://generativelanguage.googleapis.com/v1beta/interactions` once per
  take, when you stop a recording or press Try again, and again if you pick
  another style on the Ready sheet: the recording in base64, your key, the
  model name (`gemini-3.8-flash` by default), the style's system instruction,
  and every name and term in the note (plus the open note's title and
  headings). It asks Google not to store it (`store: false`).
- `POST https://generativelanguage.googleapis.com/v1beta/interactions` to the
  fallback verbatim transcriber (`gemini-3.5-transcribe`) only when the first
  call times out, errors, or fails the reply guard: the same recording in
  base64, your key, up to 100 terms, and your device language when it is a
  clean BCP-47 tag. If Google answers 400, Spoken retries once without the
  terms, then once without the language.
- `GET https://generativelanguage.googleapis.com/v1beta/models/<model>` when you
  press Check key, once for each model (`gemini-3.8-flash` by default, and
  `gemini-3.5-transcribe`): your key and the model name, nothing else.

All are written down in [docs/gemini-request.md](https://github.com/michaelhejazi/spoken/blob/main/docs/gemini-request.md).
There is no telemetry, no analytics and no other network call. **Report a
problem** only opens a link in your browser; nothing is sent until you submit
the issue yourself.

## Where it is going

Honest about what is not done yet, and where help is welcome:

- **iPhone and iPad.** Untested. iOS records `audio/mp4`, sent to Gemini as `audio/m4a`; someone with an iPhone could prove it end to end.
- **Haptics inside Obsidian.** Unverified on most phones; the plugin can't always tell when a vibration it asked for didn't happen. Reports from your phone help.
- **The warning tone.** Where it replaces vibration, it plays while the microphone is on, so it can end up in the take.
- **Very long takes.** One take is one request, so a long recording can be too large for Gemini; the sheet says so if it happens.
- **More providers.** Transcribing goes through one small interface, so another service can sit beside Gemini.
- **Editing a note by voice.** Saying what to change in a note, not only adding to it. An idea, not started.

## Contributing

Bug reports, fixes and ideas are welcome. Build and test with `npm ci`, `npm run build` and `npm test`; [CONTRIBUTING.md](https://github.com/michaelhejazi/spoken/blob/main/CONTRIBUTING.md) has the rest, including how the code is laid out.
A good place to start is an issue labelled [good first issue](https://github.com/michaelhejazi/spoken/labels/good%20first%20issue) or [help wanted](https://github.com/michaelhejazi/spoken/labels/help%20wanted).
Changes by version are in [CHANGELOG.md](https://github.com/michaelhejazi/spoken/blob/main/CHANGELOG.md); security problems go to [SECURITY.md](https://github.com/michaelhejazi/spoken/blob/main/SECURITY.md), not a public issue.

## Who made it

Spoken was designed by Michael Hejazi and built with an AI engineer
under his direction, which is why the commits carry the engineer's name.

## Licence

MIT, see [LICENSE](https://github.com/michaelhejazi/spoken/blob/main/LICENSE).
