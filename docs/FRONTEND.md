# Frontend

A React single-page application, built with Vite and styled with Tailwind CSS. It decides nothing: the API checks every permission,
capacity and purchase again. The interface only saves people requests that would be refused.

## Structure

| Folder in [`frontend/src`](../frontend/src) | Holds |
|---|---|
| `App.tsx` | Every address, and who may open it |
| `layouts` | Header, footer, side menu of the artist and administrator areas, frame of the sign-in pages. `navigation.ts` lists the links of each role |
| `pages` | One file per address, with `artist` and `admin` folders |
| `components/ui` | Reusable parts without knowledge of Eventora: buttons, fields, dialogs, tables, notices |
| `components/events`, `booking`, `admin` | Parts that show events, reservations, tickets and administration lists |
| `hooks` | Loading, paging, page titles, theme |
| `lib` | Search in the address, dates, reserving and buying |

There is no state library. The signed-in account lives in `AuthContext`, searches and filters live in the address, and everything else
belongs to its page. Pages for customers, artists and administrators are downloaded when first opened.

| Address | Page |
|---|---|
| `/`, `/events/:id` | Search and event details |
| `/privacy`, `/terms` | The privacy notice and the terms of use. The contact address comes from `/api/config` |
| `/login`, `/register`, `/forgot-password`, `/reset-password` | Signing in. The code form is part of `/register` |
| `/reservations`, `/tickets`, `/account` | Customer pages and account settings |
| `/artist`, `/artist/events`, `/artist/events/new` | Artist overview, own events, new event |
| `/admin`, then `events`, `reservations`, `purchases`, `users`, `venues`, `time-slots`, `audit` | Administration |

## Design system

**Tokens.** Colours are CSS variables in [`index.css`](../frontend/src/index.css), with a light and a night value.
[`tailwind.config.js`](../frontend/tailwind.config.js) gives them class names such as `bg-primary`, `text-muted-foreground` and
`bg-danger-soft`. Use these names instead of raw colours, so that night mode keeps working.

| Token | Use |
|---|---|
| `navy` | Header, footer and hero |
| `primary` | The one main action of a view |
| `success`, `warning`, `danger`, `info` | States. Always with words, never colour alone |

**Main components**

| Component | Use |
|---|---|
| `Button` | Variants `primary`, `secondary`, `ghost`, `danger`, `dangerQuiet`; `loading` disables it and shows progress |
| `Field`, `TextField`, `PasswordField`, `Combobox` | Connect label, hint and error to the control |
| `Dialog`, `ReasonDialog` | Modal windows. `ReasonDialog` asks before a change that affects others |
| `DataTable` | A table from 768 pixels, and a list of cards below |
| `Alert`, `LoadFailed`, `EmptyState`, `Skeleton`, `useToast` | Notices, errors with a retry, empty lists, loading, short confirmations |

**Dates and times** are UK local time, formatted in `lib/dates.ts`. The reservation countdown is only a help: the server decides when a
reservation has expired.

**Overview figures** come from complete answers of the API. If a list has more pages than were loaded, the overview shows no total.

## Screen sizes

Layouts start from 320 pixels and grow at Tailwind's `sm`, `md` and `lg` widths. Below 768 pixels the navigation is a full-screen menu, filters fold
away and tables become cards. Touch screens get controls of at least 44 pixels where space allows.

## Accessibility

The target is WCAG 2.2 AA. This has **not** been formally assessed, and no screen reader test has been done.

- Every page has one main heading, landmarks, its own title and a link that skips the header.
- Changing page moves the focus to the new content. Dialogs keep the focus and return it.
- Errors are connected to their fields and announced. Results of actions are announced.
- Motion is switched off for people who ask their system for less of it.
- The browser tests run [axe](https://github.com/dequelabs/axe-core) on the pages, by day and by night. Automatic checks find only some of the possible problems.

## Pictures, icons and font

| Asset | Source and licence |
|---|---|
| Six event images, logo, favicon | Drawn as vector graphics for Eventora with AI assistance. No third-party material. Sources of the images in [`frontend/artwork`](../frontend/artwork) |
| [DM Sans](https://github.com/googlefonts/dm-fonts) | SIL Open Font License 1.1. Served by Eventora itself through `@fontsource-variable/dm-sans` |
| [Lucide](https://lucide.dev) icons | ISC License |

Each event image exists as JPEG and as WebP in two sizes. Artists choose one of the six or upload a photo, which the browser first makes smaller. An image that can't be
loaded is replaced by a neutral drawing. The API stores the JPEG address, so keep the file names.

The browser's storage holds the theme, only after somebody chose one, and the time of the last sign-in or sign-out, which tells other tabs. An administrator's search is kept in the browser's history entry, not in the address.

The browser loads nothing from other websites, and the content security policy enforces that. The one exception is Cloudflare's bot check, which `components/BotCheck.tsx` loads only on
`/register` and `/forgot-password`. It follows the theme, takes a narrow form below 300 pixels, says in words what it is doing, and keeps what was typed when it fails.
