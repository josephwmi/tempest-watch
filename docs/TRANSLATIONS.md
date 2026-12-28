# Translation status

The watch page and the phone settings page use the same nine languages. Every
string in `page/i18n/*.po` and `setting/i18n/*.po` must be translated:
`npm run check` runs `scripts/check-i18n.cjs`, and CI fails on a missing or unused
string.

| Language | Code | Watch page | Phone settings | Native review |
|---|---|---:|---:|---|
| English | `en-US` | 67 / 67 | 50 / 50 | Source language |
| Spanish | `es-ES` | 67 / 67 | 50 / 50 | Not recorded |
| German | `de-DE` | 67 / 67 | 50 / 50 | Not recorded |
| French | `fr-FR` | 67 / 67 | 50 / 50 | Not recorded |
| Brazilian Portuguese | `pt-BR` | 67 / 67 | 50 / 50 | Not recorded |
| Italian | `it-IT` | 67 / 67 | 50 / 50 | **Needs native review** |
| Japanese | `ja-JP` | 67 / 67 | 50 / 50 | **Needs native review** |
| Korean | `ko-KR` | 67 / 67 | 50 / 50 | **Needs native review** |
| Simplified Chinese | `zh-CN` | 67 / 67 | 50 / 50 | **Needs native review** |

## What the counts mean

- "Watch page" counts the strings the watch app asks for through `@zos/i18n`'s
  `getText` in `page/`, `page/content.js`, `utils/lastreading.js` and the shortcut
  card. This includes the translated forecast condition words (`fcClear`,
  `fcPartlyCloudy`, and so on) and the History, Stations and card-line labels.
- "Phone settings" counts the strings the settings page asks for through
  `gettext`. `scripts/check-i18n.cjs` compares both lists with the `.po` files on
  every check and fails if a key is missing or dead.
- A line in the "Native review" column says only what has been recorded. "Not
  recorded" means no review by a native speaker is documented. It does not mean
  the text was checked by one.

## Italian, Japanese, Korean and Simplified Chinese

These four languages are new. Their strings are complete and checked for key
coverage, length and simple wording, but they were written with machine assistance
and have **not** been reviewed by a native speaker. A native review should check:

- the setup instructions in the settings page (`whereToFind`, `intro`,
  `tokenHidden`, `clearHint`), especially the Tempest website menu names, which
  stay in English (`Settings › Data Authorizations › Create Token`);
- the comfort words (`comfortPleasant`, `comfortMuggy`, `comfortChilly` and the
  rest) and the forecast words (`fcPartlyCloudy`, `fcDrizzle`, `fcSevere`, and the
  rest), where a short natural word is better than a literal one;
- the background alert notice (`bgHint`, `bgOn`) and the permission wording.

If you review a language, update its two `.po` files and replace "Needs native
review" in this table with the date and your name or handle.
