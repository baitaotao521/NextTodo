# Write a plugin

Plugins add pages, folder views, panels, menu items, task badges, a settings page, a background and themes to NextTodo, on the web and in every app. A plugin is web code: each of its pages runs in a sandboxed iframe and reaches NextTodo only through the global `nt`, to read and write data and to use NextTodo's interface.

A plugin is a public GitHub repository, and each version is a release whose `plugin.zip` holds `plugin.json` with the pages, icon, screenshots and description it names. People install it by entering the repository in Add plugin, and it updates by itself every day: see [Use plugins](./using-plugins).

## Write a plugin with AI

You can make a plugin without writing code, with an AI tool that edits files on your computer, such as Claude Code or Codex:

1. Give it the address of this page and say what you want, such as "a panel to keep track of the water I drink each day". All it needs to know is here, and the full types are in `@nexttodo/plugin`.
2. Have it build the plugin (`npm run build`), then choose the `dist/plugin.zip` it makes in Settings → Plugins → Add plugin → Install from file to try it.
3. Have it run `npm run dev` and leave it running, then turn on [developer mode](#dev-mode). From then on, tell it what to change if you want something different: a few seconds after it changes the code, NextTodo shows the change, with nothing to build or install each time. Phones have no developer mode: build and install after every change.
4. To share it, have it publish the plugin on GitHub as in [Publishing](#publishing), then open a pull request to the community list: a request for the list's repository to take the entry you added. Once it is merged, others find your plugin under Add plugin.

The template's `AGENTS.md` has it read this page first and, where the NextTodo command line is installed, run `nexttodo skill install` once: that gives it the skill for writing plugins, so later sessions know where all this is. [Connect agents](./agent) installs the command line.

## Five minutes to your first plugin

You need Node.js 22.12 or later. Without a NextTodo yet, install the desktop app and choose Use on this device to develop on it.

1. Open the template, [nexttodo-plugin-template](https://github.com/JunieXD/nexttodo-plugin-template), click "Use this template" to make your own repository, and clone it. It is a plugin itself: "Due today".
2. `npm install`, then `npm run build`, which makes `dist/plugin.zip`.
3. In NextTodo, pick it in Settings → Plugins → Add plugin → Install from file. "Due today" now shows in the sidebar (on a phone, in the bottom bar before Settings).
4. Turn on [developer mode](#dev-mode): a few seconds after you change the code, the plugin reloads, with nothing to build or install.

Two complete examples: the Pomodoro timer [nexttodo-pomodoro](https://github.com/JunieXD/nexttodo-pomodoro) uses a panel, a menu item, a settings page, badges and notifications, and habits [nexttodo-habits](https://github.com/JunieXD/nexttodo-habits) a panel, a `hidden` folder of its own, completions and actions for agents.

## Developer mode {#dev-mode}

No need to build and install after every change: in developer mode NextTodo takes the pages straight from the plugin's folder on your computer, and reloads them a few seconds after you change a file. It is on the web and in the desktop app.

1. Build the plugin and install it from the file once, as above. Developer mode only swaps a plugin installed from a file, found by the English name in `plugin.json`; one of the same name installed from GitHub stays as it is.
2. Run `npm run dev` in the plugin's folder and leave it running. It keeps going and builds again whenever a file changes; close the terminal and the preview stops. When an AI tool runs it, ask it to keep it running in the background.
3. Turn on Developer mode at the bottom of Settings → Plugins in NextTodo, and read the status under the switch:

| Status | What to do |
|---|---|
| Previewing “Due today”; it reloads when you change its files | You're set: go and change the code |
| Can't reach the dev server | `npm run dev` isn't running, or the address is wrong: the address it prints when it starts must match the Dev server row, `http://127.0.0.1:5174` unless changed. If the port is taken, use `npm run dev -- --port 5175` and change the address to that port |
| “Due today” isn't installed from a file | It isn't installed yet, or came from GitHub: `npm run build`, then install it from the file |
| The theme didn't pass the check, so the installed version is used | Fix the theme for the reason given |

The preview covers pages, views, panels, dialogs, the background and themes, on this device only; turn developer mode off or stop `npm run dev` and the installed version is back. After changing anything else in `plugin.json` (the name, permissions, sites, or adding a page or another extension point), run `npm run build` and install from the file again. `npm run dev` only lets programs on this computer connect, so NextTodo must run on the same computer: the desktop app, or the web version opened in this computer's browser. Phones have no developer mode: build and install from the file after every change.

## plugin.json

VS Code suggests and checks its fields (the schema comes with `@nexttodo/plugin`).

| Field | What it is |
|---|---|
| `name`, `description` | The name and a one-line description, in Chinese and English: `{"zh": "番茄钟", "en": "Pomodoro"}`. Write more in `README.md` (in English in `README.en.md`), which shows in the install dialog and on the plugin's page. Only its first 4 lines show at first, so start with what the plugin does; the title it starts with and the links to the README in other languages don't show |
| `author` | `{name, url}`; `url` is optional |
| `version` | A semantic version, the same as the release's tag |
| `api` | The API version it needs, as `"1.2"`: 1.2 or a later 1.x. The plugin's folders, actions for agents and `nt.context.plugin` are since 1.1, what says "since 1.2" or "since 1.3" below since that version. Write the latest version of what it uses: devices with an older NextTodo can't install or run the plugin, and an older server won't install it |
| `categories` | 1 to 3 of `view` `focus` `habit` `stats` `reminder` `integration` `theme` `tool`, and from API 1.4 `entertainment` (games and the like) and `other` (none of these) |
| `icon`, `screenshots` | The icon (an SVG line icon: only its shape is used, drawn in the interface's text color) and up to 5 screenshots (PNG or JPEG) |
| `screens` | The devices it is made for: `phone` for phones and tablets, `computer`; only those you tried |
| `one_device` | `true` when it should be on one device only, as a background that syncs with another service |
| `permissions` | What it may do, see [Permissions](#permissions) |
| `network`, `network_reason` | The sites it connects to (`["api.example.com", "*.example.org"]`, `["*"]` for any) and why, for the user to read |
| `pages`, `views`, `panels`, `menus`, `dialogs`, `settings`, `background` | The pages of each extension point, see below |
| `themes` | Themes, see [Themes](#themes) |
| `badges` | Its badges to filter and sort by: `{filter, sort}`; with `filter: true` the filters of Next, the calendar and the recap get a group listing its badges; `sort` names an item in a folder's sort menu (`{"zh": "按象限", "en": "By quadrant"}`) that lists the folder on this device by the badges' `rank` (from API 1.2) |
| `agent` | What it tells agents and the actions it offers them, see [For agents](#for-agents) |

A plugin installed from GitHub has the ID `owner/repository`; one installed from a file, `file/` and its English name made into lowercase letters, digits and hyphens (`file/api-test` for `API test`). In the plugin, use `nt.context.plugin` rather than putting it together yourself.

## Extension points

Each extension point names an HTML file. A plugin's interface loads when it shows; its background, as NextTodo opens.

<img src="../../../../docs/images/en/guide-plugin-places.webp" width="560" alt="Above Next, the Pomodoro and Habits panels; a badge with the number of pomodoros on a task's row; the plugins' pages under Plugins in the bottom bar; Focus on this as a menu item under … at the top right of a task's details">

| Extension point | How | Where |
|---|---|---|
| Page | `pages: [{id, title, icon, file}]` | In the sidebar on a computer, the bottom bar's item before Settings on a phone |
| Folder view | `views: [{id, title, icon, file}]` | Beside List and Graph on a folder's page; `nt.context.folder` is the folder |
| Panel | `panels: [{id, at, file}]`, `at` being `detail`, `next` or `tray` (since 1.2) | Under the description in a task's details, above the list in Next, or above the list in the desktop app's menu bar mini window (in all three of its views, Next, the agenda and the calendar, loaded as it opens) |
| Menu item | `menus: [{id, on, title, file}]`, `on` being `task` or `folder` | In a task's or a folder's menu; it opens the plugin in a dialog |
| Dialog | `dialogs: [{id, file}]` (since 1.2) | Opened by the plugin with `nt.ui.dialog`, over the whole window as NextTodo's dialogs are (a sheet from the bottom on phones); put forms here, not in half of the page |
| Badge | `nt.badges.set(task ID, {text, color, place?})` | On a task's row and in its details, up to 8 characters, drawn by NextTodo |
| Mark in the calendar | `nt.marks.set(day, {text, color})` | Under the day's date in the calendar, up to 4 characters, drawn by NextTodo (from API 1.2) |
| Settings | `settings: "settings.html"` | On the plugin's page in Settings → Plugins, and from Settings beside its pages' titles |
| Background | `background: "background.html"` | Unseen; runs while NextTodo is open, in one page at a time on each device (on a web page opened over plain HTTP, one in each tab); paused on phones while the app is in the background |

A panel is as tall as what it shows, up to half the screen. A dialog's title bar and close button are NextTodo's.

## The API

Pages have a global `nt`; its full types and notes are in `@nexttodo/plugin` (`types/plugins/api.d.ts`), which your editor shows. A call that fails throws an error with a `code`: `forbidden` (no permission), `invalid`, `not_found`, `conflict`, `too_fast`, `unsupported` (this device can't), `failed`.

| API | What it does |
|---|---|
| `nt.context` | The plugin's own ID (`plugin`), where it shows, on which task or folder, the user, the interface's language (`zh`, `en`), the theme and whether it is dark, the layout (`narrow`, `wide`) and what this device can do (`can.notify`; since 1.2 also `can.notifyActions`, `can.notifyWindow`, `can.paste`, `can.share`, `can.vibrate`, `can.keepAwake`; since 1.3 also `can.location`), and in a dialog what it was opened with (`args`, since 1.2); the `context` event tells of a change |
| `nt.data()` | The data on this device: tasks (with their status, as ready or waiting), folders, dependencies, completions (deleted ones too, with `deleted: true`, no longer counted; a task's `completions` is how often it was done, deleted ones included), shares and people, since 1.2 also attachments `attachments` (without their files, which `nt.files.read` reads), and with `read` the account's settings `prefs`, the plugins `plugins` (built in and installed, `{id, name, version?, on}`, `on` being whether it is on on this device) and AI's jobs `ai_jobs`; needs `read`, except for the plugin's [own folders](#the-plugin-s-folders); where the user chose a [scope](#permissions), only what is in those folders |
| `nt.on(event, listener)` | Listens to [events](#events); returns how to stop listening |
| `nt.apply(ops)` | Makes changes, the [ops](https://github.com/JunieXD/NextTodo/blob/main/docs/api.md#改动) of the API to tasks, folders, dependencies, tags and completions (`task.*`, `folder.*`, `dep.*`, `tag.*`, `completion.*`: a completion can have its day changed, be deleted and restored, and `completion.undo` takes back the latest, with `write` and no scope), all or none, undone in one step; needs `write`, except when changing only the plugin's own folders. Since 1.2 also attachments (`attachment.update`, `attachment.delete`, with `attach`), the account's settings (`prefs.set`, with `settings`), sharing (`share.*`, with `share`) and AI's jobs (`ai_job.*`, with `ai` and `write`, and AI on on this device), which need these permissions in its own folders too; `share.*` goes on its own, straight to the server: it needs a connection and returns once the server has it, this device's data following as it syncs, and what this device hasn't synced yet (a folder just made, say) the server doesn't know |
| `nt.id()` | An ID for a new task or folder (a UUIDv7, the only kind the server takes); don't use `crypto.randomUUID()` |
| `nt.storage` | The plugin's own data: `get`, `set`, `remove`, `keys`; JSON values (not `null`: `remove` deletes), up to 1 MB, synced to the user's devices |
| `nt.badges` | `set(task ID, {text, color, place?, rank?})` puts a badge on a task, `color` being `primary`, `error`, `warn` or `neutral`; `place: "title"` puts it right after the title on the task's row, where a long title is cut short first (from API 1.2), and without it, it goes with the tags; `rank`, a 32-bit integer, negative too, is what the task sorts by where the user lists a folder by this plugin's badges, the smallest first, and orders the badges in the filters (from API 1.2); `null` takes it off; `set({task ID: badge or null, …})` sets several at once; `list()` lists those it put |
| `nt.marks` | `set(day, {text, color})` puts a mark on a day in the calendar, the day being `YYYY-MM-DD` and `color` as a badge's; `null` takes it off; `set({day: mark or null, …})` sets up to 1000 days at once; `list(from, to)` lists those it put on those days. 2000 days a plugin at most; a day with a tag's calendar mark or several plugins' shows one, the tag's first, then by the order the plugins were installed (from API 1.2) |
| `nt.notify` | `schedule({id, at, title, body, actions, card, window})` sends a notification on this device when it is due, `cancel(id)` takes it back, `list()` gives those still scheduled (from API 1.2); needs `notify`, see [Notifications](#notifications) |
| `nt.ui` | `open(ID)` opens a task or folder, `toast`, `confirm`, `pickTask`, `pickFolder` and `pickDate` show NextTodo's pickers, `pickLook` the colour and icon dialog folders have (since 1.2), `choose` a dropdown menu under an element, `openUrl` opens a site in the browser once the user agrees, `close` closes the plugin's dialog (in one `dialog` opened, `close(result)` hands the result back), `onBack` registers a level to [go back](#going-back) from (since 1.2), `dialog(ID, {title, args})` opens a dialog of the plugin's own and gives what it hands back, `null` when it is dismissed, its arguments and result JSON of up to 100 KB each (since 1.2), `pickTime({at, value, optional})` NextTodo's time picker, giving `HH:MM`, starting at the next five minutes without a `value`, an empty string for “no time” with `optional`, or `null` when closed on the `value` it started from (since 1.2). A page has one picker, menu, `pickTime` or `dialog` open at a time: asking for another meanwhile gives `null` at once |
| `nt.actions` | `handle(action ID, handler)` implements an action for agents in the background, see [For agents](#for-agents) |
| `nt.format` | Writes dates and due dates as NextTodo does: `date("2026-11-27")` is "Nov 27", `due(due, true)` "5 days left", and from 1.4 a due date with a span "Dec 21 14:00–15:00"; `markdown(text)` turns Markdown into HTML as a task's description shows it |
| `nt.dates` | NextTodo's own reckoning of days, as its lists and calendar have it, with no permission: `next(repeat, due, today)` the due date after one done that day, `null` after the last time; `times(due, from, to)` each day between two days (both in) it is due, as the calendar shows; `day(date)` that day's lunar date, festival, solar term and day off or working day (`holiday` is `off` or `work`), in the region the settings have for days off. Since 1.2 |
| `nt.files` | `read(attachment ID)` reads an attachment's file as a `Blob`; needs `read`, except in its own folders. `attach(task ID, file, name)` uploads a file and adds it to the task, giving the attachment's ID, named as one added in the app is (a photo's system-made name, or none, becomes a numbered one), up to 20 MB, returning once made on this device, the file uploaded as it syncs; needs `attach`. `open({accept, multiple})` asks the user for files, giving a list of `File`s, empty when they cancel; `save(file, name)` asks the user to keep a file, a download on the web; for both, see [This device](#this-device) below. Since 1.2 |
| `nt.device` | `copy(text)` copies; `paste()` reads the text on the clipboard, `null` with none, needs `clipboard`; `share({title, text, url, files})` uses the system's sharing; `vibrate(ms)` vibrates 1 to 5000 ms; `keepAwake(on)` keeps the screen on while the plugin shows; `location()` gives the rough location `{latitude, longitude}` to two decimals (about a kilometre), needs `location`, since 1.3; `storage` keeps data on this device alone, used as `nt.storage`, up to 20 KB, not synced, emptied when the plugin is rolled back or removed and installed again. See [This device](#this-device). Since 1.2 |
| `nt.history(options)` | The history, as agents' `log` has it: newest first, `{limit, before}` to page back, `batch` for one batch in full, `plugin` for what one plugin did, `deleted` for those that deleted; needs `read`, not with a scope. Since 1.2 |
| `nt.undo(batch)` | Undoes a batch of `nt.history`, as the history does, online; gives the batch undoing it, `null` when nothing was left to undo; needs `undo`, not with a scope. As in the history, except in plugins' folders: what is in hidden ones stays, and view-only ones of other plugins can't change. Since 1.2 |
| `nt.plugins` | Other plugins' public data: `keys(plugin ID)`, `get(plugin ID, key)`, see [Designing the data](#designing-the-data); needs `read`, not with a scope. Since 1.2 |
| `nt.ai` | `complete({system, messages, images, json, thinking})` answers with the model the user has in use for AI, giving `{text, json?, usage?}`; `thinking` is `off`, `low` or `high`, the config's when left out. `available()` gives the model in use, `{model, images}`, `null` with none set up. Needs `ai`, see [Calling AI](#calling-ai). Since 1.2 |
| `nt.auth` | `signIn(authorization address)` asks the user to sign in to an account on another site, giving what the site sends back; `redirect` is the callback address to register with the site. Needs `network`, see [Signing in to other sites](#signing-in-to-other-sites). Since 1.3 |
| `nt.backup()` | gives the same file as Export backup in Settings, `{name, file}` (a `.tar`, `file` a `Blob`): the account's tasks, attachments, settings and plugin data, without folders others share, for plugins that back up to a cloud drive; works in the background too. Throws `failed` when the server can't be reached, `too_fast` while the last one isn't done. To restore, the plugin hands the file it downloaded to the user with `nt.files.save`, who picks it in Import backup. Throws `unsupported` in local mode, the devices paired with a computer in local mode included. Needs `backup`, not with a scope chosen. Since 1.3 |

On each device, a plugin writes (`nt.apply`, `nt.storage`, `nt.badges`, `nt.marks`, `nt.notify`) at most 60 times a minute, each call counting once: badge many tasks in one call.

```ts
import type { Badge, TaskId } from "@nexttodo/plugin";

// Badges on the tasks due today and not done yet, off those no longer due today, in one call
const now = new Date();
const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
const badges: Record<TaskId, Badge | null> = {};
for (const { task } of await nt.badges.list()) badges[task] = null;
for (const t of (await nt.data()).tasks) {
  if (t.due?.date === today && (t.status === "ready" || t.status === "waiting")) badges[t.id] = { text: "Today", color: "warn" };
}
await nt.badges.set(badges);
```

For working out "today", see [Pitfalls](#pitfalls).

### Events

| Event | Sent when | Heard by |
|---|---|---|
| `context` | `nt.context` changes: the place, language, theme, layout and so on | Pages running, the background too |
| `data` | What it can read changes, from other devices and agents too, and its own `nt.storage`, changed on another of its pages too; without `read`, its own data only | Interfaces on show, not the background |
| `task.created`, `task.completed`, `task.updated`, `task.deleted` | The user adds, completes, changes or deletes a task in this device's interface; with `read`, not with a scope | Pages running, the background too |
| `changed` | What it can read was changed, on whichever device and by whoever, once the server has it and this device has synced it, with `{tasks, folders, by}`: the IDs of the tasks and folders changed (deleted ones too), and `by` is `user` (the user, AI organizing too), `agent` (the user's agents and command line) or `member` (another member of a shared folder); not plugins' changes; with `read`, not with a scope. Since 1.2 | Pages running, the background too |
| `notification` | The user tapped one of the plugin's notifications or a button on it, with `{id, action}`; see [Notifications](#notifications). Since 1.2 | The background |

Use `data` to draw again only, not to write. `task.*` leave out changes from other devices, agents and plugins, and missed ones don't come later: work from `nt.data()`, taking events as a hint. `changed` comes once on each device open, and not for changes while the plugin wasn't running: to do something once for each change (syncing it to another service, say), set `one_device` and catch up from the data as it starts. When the whole copy is downloaded again (joining or leaving a shared folder, offline too long), changes don't come one by one as `changed`: the background loads again, and catches up as it starts.

### Notifications

`nt.notify.schedule({id, at, title, body, actions, card, window})`: `id` is yours, and scheduling the same `id` again replaces the one before; `at` is in Unix milliseconds, up to 30 days ahead, and one before now (such as `Date.now()`) is sent now; `title` is up to 100 characters and `body` up to 500, plain text. A plugin can have 20 scheduled on a device at most. `nt.notify.list()` lists those still scheduled on this device: when a background starts again, compare against it to find those it asked for before and no longer wants. Each notification says which plugin it is from, and tapping it opens the plugin's first page; where the user hides notification content, it shows only the plugin's name.

`actions` are the notification's buttons (since 1.2), two `{action, title}` at most: `action` is yours, 1 to 32 characters, each once in a notification; `title` is 1 to 20 characters; both are one line, not blank. A button opens NextTodo (not on a computer's card), and the background hears the `notification` event `{id, action}`; tapping the notification itself opens the plugin's page, and the background hears it too, with `action` `null`. A notification tapped goes away. A background not running hears it once it has loaded; not once that notification has been cancelled or replaced by a new one. A plugin with buttons needs a background. The buttons are on Android's and iOS's notifications and on the pop-up card on computers: check `nt.context.can.notifyActions`; elsewhere the notification comes without them, as it does where the user hides notification content.

Where the user has "Pop-up reminders" on, on computers and Android, a notification pops up on a card as NextTodo's reminders do, staying until dealt with, and on computers showing in Do Not Disturb too: for what has to be seen on time, like the end of a Pomodoro or a habit to check in. For a message that can wait, like "sync done", give `card: false` (since 1.2) to send a notification only.

For what the user should stop for, like the end of a Pomodoro or time to get up and move, you can give `window: true` (since 1.2): when it's time, the notification comes as usual, and NextTodo's main window opens on the plugin's page in front of the other windows, without taking the focus. Only the apps on Mac and Windows do this; check `nt.context.can.notifyWindow`. It doesn't while an app is full screen for a presentation or a game, while the user is in NextTodo (one of its windows has the focus), nor when a minute or more late (due while the computer slept). Where something is being typed or a dialog is open in the main window, the window still comes to the front but stays on its page. Opening the window isn't tapping the notification: the background doesn't hear `notification`.

The apps send them, the web doesn't: check `nt.context.can.notify` and hide what needs them elsewhere. When the plugin is turned off on the device or removed, or the user signs out, those scheduled and those shown go.

### Going back

When a page has sub-pages or opens a detail, register a level with `nt.ui.onBack(function, {title})`, and the user goes back as elsewhere in NextTodo: the phone's back button and gesture, the back button at the top left of the title bar (on computers, the path above the title; folder views have none there, so give them a back button of your own), and Esc in a dialog. Going back calls the latest level's function and drops the level; `title` goes in the title bar. To go back with your own button, call the function `onBack` returns to drop the level. Up to 20 levels, and the first 100 characters of a title. Since 1.2, in pages, folder views, menu items' dialogs and the plugin's own dialogs.

```js
function openHabit(habit) {
  showDetail(habit);
  const off = nt.ui.onBack(() => showList(), { title: habit.name });
  // Your own back button: drop the level, then go back to the list
  backButton.onclick = () => {
    off();
    showList();
  };
}
```

An Esc the plugin doesn't take (no `preventDefault()`) goes to NextTodo: it closes the dialog the plugin is in, and on computers the task's details too.

### This device

`nt.files.open`, `nt.files.save`, `nt.device.paste` and `nt.device.share` work only while the user is in the plugin (tapped into it, or moved into it with Tab): call them right in the tap's handler, without `await`ing anything first, as the browser counts a tap only for a moment; the plugin has to be showing, not in the background. Otherwise they throw `forbidden`. Show one picker or share sheet per tap: asking for another before the last one returns may throw or never return, depending on the device; wait for it to return and ask the user to tap again.

```js
pasteButton.onclick = async () => {
  const text = await nt.device.paste(); // needs the clipboard permission
  if (text) input.value = text;
};
```

What this device can't do is `false` in `nt.context.can` and throws `unsupported`: check it first and hide what can't work. Reading the clipboard can't on HarmonyOS and Linux, sharing can't on Linux and in browsers without the system's sharing, nor share text and files together on HarmonyOS, vibrating can't on computers, keeping the screen on needs the browser's support. `copy`, `open` and `save` work everywhere; some browsers let `copy` only as the user taps too. On a device with no vibration motor (an iPad) `vibrate` does nothing.

### Calling AI

`nt.ai.complete` answers with the model the user has in use in Settings → AI; the key and the API address stay out of the plugin's reach. `messages` is the chat, the user's last: put the answers so far in to ask on. `images` are pictures (PNG, JPEG, WebP, GIF, each up to 5 MB, at most 10 and 20 MB together); when the model doesn't have “Read images” on it throws `unsupported`, which `available()` tells beforehand. With `json: true`, say the JSON's shape in the prompt: an answer that is JSON comes in `json` too, one that isn't only in `text`.

```js
const { json } = await nt.ai.complete({
  system: 'Think of three next steps for this, and output only JSON: {"steps": ["..."]}',
  messages: [{ role: "user", content: task.title }],
  json: true,
});
```

A plugin has one call at a time: calling again before the last is answered throws `too_fast`, as do more than 60 calls an hour or 300 a day; a call is waited for 5 minutes at most. Where AI is off on the device it throws `forbidden`; with no model set up, offline, or when the API fails or takes too long, `failed`. Calls are billed by the user's own provider, and each goes into the usage, where the plugin's page shows the user how many tokens it took: don't call it over and over in the background.

### Signing in to other sites

`nt.auth.signIn` asks the user to sign in to an account on another site (OAuth 2.0 authorization code with PKCE), for plugins that import from other to-do apps, back up to cloud drives and the like. NextTodo only opens the site's sign-in page and takes the result back; exchanging and refreshing tokens and calling the site's API the plugin does itself, which needs `network`.

- Register an app with the site, with `nt.auth.redirect` (`https://juniexd.github.io/NextTodo/oauth/`) as the redirect address, the same on every platform and server. With Microsoft register it as a single-page application (refresh tokens last 24 hours); with Dropbox add `token_access_type=offline` for long-lived access. Google doesn't work: with a web redirect address it must be a web application, whose token requests need the client secret, which Google requires to be kept confidential, so it can't go in a published plugin.
- The authorization address carries `client_id`, `scope`, `response_type=code`, the PKCE `code_challenge` (`S256`) and `redirect_uri`; NextTodo fills in `state`. It must be HTTPS, its site in `network` and `redirect_uri` `nt.auth.redirect`, or it throws `invalid`.
- Once the user confirms, NextTodo opens the sign-in page in the system's browser (a new tab on the web); after signing in and agreeing the user comes back to NextTodo, and the plugin gets what the site sent: `{code}`, or `{error, error_description}`. It gets `null` when the user cancels, doesn't come back within 10 minutes, or the plugin calls `signIn` again. The plugin isn't told when the user cancels in the browser, so don't disable the sign-in button while waiting: tapping it again ends the last one.
- Exchange `code` with the PKCE verifier for tokens. Keep tokens every device needs in `nt.storage` (synced with the account, not encrypted), ones for this device only in `nt.device.storage`.
- Only in the plugin's pages, panels and dialogs; in the background and in the desktop's menu bar mini window it throws `unsupported`. `crypto.subtle` is there only on HTTPS pages and in the apps: on a server over plain HTTP the web page can't work out `code_challenge`, so ask the user to use the app or an HTTPS address.

```js
// Signs in to a personal Microsoft account (consumers; organizations for work or school accounts, registered for those), giving the tokens; null when canceled, throwing when it fails
async function signInToMicrosoft() {
  const CLIENT_ID = "the app ID registered with Microsoft";
  const verifier = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const challenge = btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const site = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
  const url = new URL(`${site}/authorize`);
  url.search = new URLSearchParams({
    client_id: CLIENT_ID, response_type: "code", redirect_uri: nt.auth.redirect,
    scope: "Tasks.Read offline_access", code_challenge: challenge, code_challenge_method: "S256",
  }).toString();
  const back = await nt.auth.signIn(url.href);
  if (!back) return null;
  if (!back.code) throw new Error(back.error_description ?? back.error);
  const res = await fetch(`${site}/token`, {
    method: "POST",
    body: new URLSearchParams({ client_id: CLIENT_ID, grant_type: "authorization_code", code: back.code, redirect_uri: nt.auth.redirect, code_verifier: verifier }),
  });
  if (!res.ok) throw new Error(`Token request failed: ${res.status}`);
  return res.json(); // { access_token, refresh_token, expires_in }
}

// The button stays enabled while waiting: tapping it again signs in anew, and only the last one's result is kept
let latest = 0;
document.querySelector("#sign-in").addEventListener("click", async () => {
  const mine = ++latest;
  try {
    const tokens = await signInToMicrosoft();
    if (tokens && mine === latest) await nt.storage.set("microsoft", tokens);
  } catch (e) {
    if (mine === latest) nt.ui.toast("Sign-in failed. Please try again.");
  }
});
```

## Permissions

Ask only for what you use; calls without the permission fail. Installing and updating show the user what a plugin asks for, and a version asking for more permissions or sites, or a background for the first time, waits for the user to agree.

| Permission | What it allows | Shown as |
|---|---|---|
| None | Its own interface, `nt.storage`, `nt.badges`, `nt.marks`, its [own folders](#the-plugin-s-folders), themes | |
| `read` | `nt.data()`, task events | Read your tasks, folders and shares |
| `write` | `nt.apply` for tasks, folders, dependencies and tags; includes `read` | Change your tasks and folders |
| `network` | The sites in `network`, over HTTPS only | Connect to api.example.com, with `network_reason` |
| `notify` | `nt.notify` | Send notifications |
| `undo` | `nt.undo`, with `write` too, since 1.2 | Undo changes |
| `attach` | `nt.files.attach`, and `attachment.update` and `attachment.delete` in `nt.apply` (moving one to another task, only one it can read), since 1.2 | Add and delete attachments |
| `settings` | `prefs.set` in `nt.apply`, since 1.2 | Change settings |
| `share` | `share.*` in `nt.apply`, with `read` or `write` too, since 1.2 | Manage sharing: share folders with others and remove members |
| `ai` | `nt.ai`; `ai_job.*` in `nt.apply`, and `attachment.update` handing a file to a request (with `job_id`, `attach` too), these two with `write` too, since 1.2 | Use AI: what the plugin hands it, tasks perhaps among it, goes to the AI service you set up, billed by your provider |
| `clipboard` | `nt.device.paste`, since 1.2 | Read the text on the clipboard |
| `backup` | `nt.backup`, since 1.3 | Read a full backup: all tasks, attachments, settings and other plugins' data |
| `location` | `nt.device.location`, since 1.3 | Get your approximate location |

Shared folders keep their members' permissions: a plugin can't change a folder its user can only read.

For plugins asking for `read` or `write`, the user can choose a **scope** when installing and on the plugin's page: all tasks, or some folders (with their subfolders). With folders chosen:

- `nt.data()`, `data` events and `nt.files.read` have only what is in them and in the plugin's own folders, not the tasks at the top; folders whose parent it can't read are at the top (`parent_id` is `null`); pickers list only those, the plugin's panels, menu items and folder views show only on those tasks and folders, and badges go only on those tasks; there's no `ai_jobs`.
- `nt.apply` can change only those, and elsewhere only what follows from that: tasks waiting on a task it completes become ready, and dependencies between tasks elsewhere and a task it deletes, or a task or folder it moves into or out of a shared folder, go. Global `tag.*` ops aren't allowed: change tags with `task.update`; nor is `completion.undo`, while `completion.delete` removes only the completion record, leaving the task's status and due date as they are. Attachment ops and `nt.files.attach` reach only those tasks; `share.*` isn't allowed, as sharing goes straight to the server and counts its folders as they are there; nor is `ai_job.*`, as AI puts tasks in and moves them to folders of its choosing; `prefs.set` is as before.
- `nt.history`, `nt.undo` and `nt.plugins` throw `forbidden`, and `task.*` and `changed` don't come: read `nt.data()` again on `data` events.

The plugin runs as before, seeing less: don't count on the top or any folder being there.

## Designing the data

Decide where the data goes before you start, and you will redo less later.

**Use NextTodo's data first.** Tasks, folders, tags, dependencies, start and due dates, repeats, completions and descriptions (Markdown, with checkboxes) are already there. What can be written as these, write as these with `nt.apply` rather than keeping a copy of your own in `nt.storage`: the user's other devices, undo, history, agents, the people a folder is shared with and other plugins all see and use it, and the data stays when the plugin is removed. Keep what NextTodo has no meaning for on the plugin's side, tied to NextTodo's data: for reading progress, a book is a task, and the page it is read up to goes in `nt.storage`, keyed by the task's ID.

| To keep | Where | For example |
|---|---|---|
| The user's own tasks, the plugin offering another view of them or a quicker way | The user's folders: read with `nt.data()`, write with `nt.apply`; needs `read`, `write` | A board, an Eisenhower matrix |
| Tasks the plugin makes for the user, who then looks after them | The plugin's `edit` [folder](#the-plugin-s-folders) | The tasks of a revision plan made in one go |
| Tasks the plugin makes for the user to look at only | The plugin's `view` folder | Weekly reports, statistics |
| The plugin's inner data that can be written as tasks | The plugin's `hidden` folder | Habits and each check-in |
| What can't be written as tasks | `nt.storage` | The plugin's settings, focus sessions, the page a book is read up to |
| What belongs to this device alone | `nt.device.storage` | The width a pane was dragged to, the view picked on this device |
| A little state on a task for people to see | `nt.badges` | The number of pomodoros, "Today" |
| A little state on a day for people to see | `nt.marks` | A check-in's "✓", the day's pomodoros |

**IDs**

- Make the IDs of new tasks and folders with `nt.id()` (a UUIDv7, the only kind the server takes), not `crypto.randomUUID()`.
- Never use a deleted ID again: deleting can be undone, and an ID used twice puts undo, sync and history out of step. To replace a task, make a new one.
- Refer to tasks and folders by ID, not by number or title, and don't put IDs inside other text: when the data is imported into another account, the IDs kept as they are become the new ones.

**One action, one `nt.apply`.** Its changes take effect together or not at all, and the user undoes them in one step. Split over several `nt.apply` calls, an error halfway leaves half done, and undoing takes several taps. `nt.apply` returns once the changes are made on this device; syncing comes after. Not with `share.*`: see the table above.

**Several devices writing**

- When several devices write the same `nt.storage` key, the last to reach the server wins, and what was written offline gets there once back online. So keep one thing in a key, not a whole list or a count: when two devices each record one, the later whole replaces the earlier.
- For something to be recorded once (a pomodoro ending, say), give it an ID fixed when it starts, and write one record keyed by that ID: written from several devices and pages, it is still the same value under the same key. Count from the records rather than keeping a count.
- For what should happen on one device only (syncing with another service, say), set `"one_device": true` in `plugin.json`.

**Data for other plugins**

- Keys in `nt.storage` starting with `public:` other plugins can read with `nt.plugins.get(plugin ID, key)`, not write. Since 1.2.
- Write what is for other plugins under such keys, such as the minutes focused each day or a week's check-ins; put the format in the README, and change the key's name when it changes.
- Reading them: a plugin not installed, or not written yet, gives `undefined`, and yours runs on; one turned off on this device can still be read.

## The plugin's folders

A plugin can have folders of its own to keep its tasks in. NextTodo looks after those tasks as ever (repeats, completions, undo), and the plugin decides whether the user and agents see them and can change them. Since API 1.1.

```ts
import type { PluginOp } from "@nexttodo/plugin";

/** Adds a habit to the plugin's hidden folder of habits: the one made before, or one made in the same change */
export async function addHabit(title: string) {
  const { folders } = await nt.data();
  const mine = folders.find((f) => f.plugin?.id === nt.context.plugin && f.plugin.access === "hidden" && f.name === "Habits");
  const folder = mine?.id ?? nt.id();
  const ops: PluginOp[] = mine ? [] : [{ op: "folder.create", id: folder, name: "Habits", access: "hidden" }];
  await nt.apply([...ops, { op: "task.create", id: nt.id(), title, folder_id: folder }]);
}
```

- A `folder.create` with `access` makes the folder the plugin's, and its `access` can't change later; the folders and tasks in it are the plugin's too, those the user puts there included. In `nt.data()` such a folder has `plugin: {id, access}`, and `nt.context.plugin` is the plugin's own ID: `folders.filter((f) => f.plugin?.id === nt.context.plugin)`.
- `access` says what others than the plugin (the user, agents, other plugins) can do:

  | `access` | In NextTodo | What others can do | For example |
  |---|---|---|---|
  | `edit` | Shown as usual | As in any folder | The tasks a revision plan made, which the user then adjusts |
  | `view` | Shown as usual | Look only, as a read-only member of a shared folder | Weekly reports, statistics |
  | `hidden` | Not shown | Nothing | Habits and check-ins |

- Reading and writing its own folders needs no permission: `nt.data()` always has them and all in them, and only them without `read`; `nt.apply` changing only them needs no `write`.
- With `show`, an `edit` or `view` folder chooses where in NextTodo its tasks appear (since 1.2); everywhere without it:

  | In `show` | Appears in |
  |---|---|
  | `tree` | The folder tree and folder pages, the attachments page, search, Completed and recaps, the folders in folder pickers and filters, `@` in quick add; agents' `tree`, `ls` and `search` |
  | `next` | Next, the Next widget and tray panel, the app icon's number; agents' `next` |
  | `calendar` | The calendar and calendar widget, calendar subscriptions, writing to the system calendar; agents' `agenda` |
  | `reminders` | Reminders and the daily digest, emails and pushes |

  `folder.create` and `folder.update` both take it, only the plugin itself can change it, and `null` sets it back to everywhere; whether it has `tree` is set when the folder is made, for good. A timetable plugin, say, makes its classes as tasks in a `view` folder with `show: ["calendar", "reminders"]`: they are on the calendar and remind the user on all their devices, and are not in the folder tree or Next. The user can't complete a task in a `view` folder: with `next` or without, it is not in Next, and its reminders have no Complete. Opening such a task shows its details as usual; to show more there, use a `detail` panel. A folder whose `show` lacks `tree` has no folder page, and `nt.ui.open` can't open it.
- NextTodo treats a `hidden` folder as if it weren't there: it is not in the folder list, Next, the calendar, search, widgets, the daily digest, reminders, the app icon's number or history, agents' tools don't see it, and other plugins can't read it even with `read`. It can't be shared, nor take what AI makes. To remind the user, make another folder whose `show` has `reminders` for the tasks to remind of, or use `nt.notify`, which sounds on this device only.
- Tasks in a `hidden` folder are wholly the plugin's, their description too: what the core has no field for (how many times a week for a habit, say) can go in it, made, synced and imported along with the task, and kept as it is when the plugin is rolled back. Put no IDs of other tasks or folders in it: an import gives them new IDs, and those in a description stay as they were.
- `view` and `hidden` folders, and those whose `show` lacks `tree`, are made at the top level only, can't be moved, and hold no other plugin folders; what is in them can't move out, nor anything from outside move in, only between the plugin's folders of the same `access` and `show`. A folder without `tree` can't be shared, as a `hidden` one can't. To change `access`, or whether it has `tree`, make a new folder and make the tasks again in it, with new IDs. The user can move an `edit` folder elsewhere, and it is still the plugin's.
- Folders side by side can't share a name, and `nt.apply` fails with `conflict` if they would: an `edit` or `view` folder is compared with the user's top-level folders, a `hidden` one or one whose `show` lacks `tree` only with the plugin's other such folders.
- Dependencies don't cross into `hidden`: a task in a `hidden` folder links only with tasks in the plugin's `hidden` folders.
- When the user undoes a plugin's changes, `access` holds: those in `view` can't be undone, and those in `hidden` aren't in history.
- Removing the plugin deletes its `hidden` folders with its data (kept if the user chose to keep the data, to go on with when it is installed again); `edit` and `view` folders stay, as ordinary folders, one whose `show` lacked `tree` renamed to “name copy” should the user have one of its name.
- The data is still the user's: backups, exports and the API include the plugin's folders.

## For agents

Agents (Claude Code, Codex and the like, through NextTodo's API, command line or MCP) don't change a plugin's data or `hidden` folders themselves: they run actions the plugin offers, as a person uses the plugin's interface. Whatever agents should be able to do, offer as actions. Since API 1.1; needs a background.

```json
"permissions": ["read"],
"background": "background.html",
"agent": {
  "about": { "zh": "记录每本书读到第几页。书是带“读书”标签的事项。", "en": "Keeps the page each book is read up to. Books are the tasks tagged Reading." },
  "actions": [
    {
      "id": "read_to",
      "description": { "zh": "记下一本书读到了第几页", "en": "Logs the page a book is read up to" },
      "params": {
        "type": "object",
        "properties": { "book": { "type": "string", "description": "The book's task ID" }, "page": { "type": "integer", "minimum": 1 } },
        "required": ["book", "page"]
      }
    },
    { "id": "books", "description": { "zh": "列出所有的书、它们的 ID 和读到第几页", "en": "Lists every book, its ID and the page read up to" }, "params": { "type": "object" }, "changes": false }
  ]
}
```

```ts
// background.ts
// Books are the tasks tagged Reading; progress is kept under a book's task ID, so the key changes with the ID when imported into another account
const books = async () => (await nt.data()).tasks.filter((t) => t.tags?.includes("Reading"));

nt.actions.handle("read_to", async (args) => {
  const { book, page } = args as { book: string; page: number }; // args were checked against params
  if (!(await books()).some((t) => t.id === book)) throw new Error(`No book has the ID ${book}: look it up with books`);
  await nt.storage.set(book, page);
  return { book, page };
});

nt.actions.handle("books", async () =>
  Promise.all((await books()).map(async (t) => ({ book: t.id, title: t.title, page: (await nt.storage.get(t.id)) ?? null }))),
);
```

- `about` tells agents what the plugin does and how to use the data they can see; it is optional. Each action in `actions` is `{id, description, params, changes?, queue?}`: `id` is 1 to 32 lowercase letters, digits and `_`; `description` says what it does and when to use it, in Chinese and English; `params` is the JSON Schema of its arguments, an object, which NextTodo checks `args` against before handing them over.
- `changes: false` makes a read-only action, which read-only tokens can run too; while it runs, the writes of the plugin's background, and its scheduling and cancelling of notifications, fail, its other pages going on as usual.
- One with `queue: true` waits on the server while the user has no device with NextTodo open, and runs once one opens, for up to 7 days; the agent only hears that it is queued. Read-only ones can't queue. Ones that don't queue fail then, asking the user to open NextTodo.
- An action runs on one of the user's devices with NextTodo open, the plugin on and not locked, and the agent waits up to 30 seconds. A plugin's actions run one at a time; when one hasn't returned in 30 seconds, the background loads anew.
- What it returns, JSON up to 100 KB, goes to the agent; so does the `message` of what it throws: say what is wrong and how to put it right.
- Make the changes before returning: from the start of a run until it returns, what the background changes (`nt.apply`, `nt.storage`, `nt.badges`, `nt.marks`) belongs to the run; what it changes after returning doesn't. NextTodo answers the agent once the server has taken or turned down those changes, and tells it the action failed if any didn't take effect. History shows the changes of `nt.apply` as Plugin "Reading" (Claude Code).
- An action and the interface do the same thing with the same code: what the interface doesn't allow, the action doesn't do either.

## Pitfalls

- "Today" is in this device's time zone: build `YYYY-MM-DD` from `getFullYear()`, `getMonth()` and `getDate()`; `toISOString()` gives the date in UTC, a day off in Beijing before 8 in the morning. A page showing "today" draws itself again when the day changes: the data hasn't changed, so no `data` comes. Timers may stop while the phone app is in the background, so rather than a timer for midnight, compare the date every minute and on coming back to the front (`visibilitychange`).
- Use `data` to draw again only, not to write: the plugin's own writes bring it too, and writing again then never stops. Take `task.*` as a hint only: see [Events](#events).
- Don't poll: draw again on `data`. When the settings page changes `nt.storage`, the plugin's other pages on show get `data` too: read it again there. Keep background timers to a minute or longer.
- Don't fix corners: blocks of content go in `<nt-card>`, progress bars and chips as in the filters are `<nt-progress>` and `<nt-chip>` (since 1.4), and what you draw yourself takes `--nt-radius` (cards), `--nt-radius-button` (buttons) or `--nt-radius-small` (fields). A fixed `border-radius` doesn't match NextTodo in the Plain and Paper themes; only dots and circles, which stay round in every theme, are fixed.
- To do something as the app opens (fetch the weather, say): do it as the background loads, and again on `visibilitychange` when `document.visibilityState` turns `visible`, which is coming back to the front; on phones the background usually doesn't load again then. Back online while open, it gets `online`: do it again then too. Keep when you last asked in `nt.device.storage`, and ask again only after a while, half an hour say.
- Badges don't go by themselves: pass `null` when a task no longer fits, checking `nt.badges.list()` for those you put. Badge many tasks in one call, not one `set` each; a call takes up to 1000, as `nt.apply` takes up to 1000 ops.
- A plugin writes (`nt.apply`, `nt.storage`, `nt.badges`, `nt.marks`, `nt.notify`) at most 60 times a minute on each device, each call counting once.

## Writing pages

- Scripts, styles and pictures go into the page (`npm run build` does it); don't load scripts from the internet.
- Forms in a page can't be submitted: use a button's click and the Enter key in an input (check `e.isComposing`, so as not to cut an input method short).
- Build the interface with the components NextTodo puts in the page, which look and work as NextTodo's and are drawn in the user's theme of the moment (corners, edges and shadows, how checkboxes and switches look), and moving as NextTodo's do when pressed, hovered or switched, with nothing to write for each theme. Plain `input` and `textarea` already look like NextTodo's, and a plain `button` has the colours and corners of NextTodo's main buttons, without their edges and shadows, so cells and circles you draw with it need only a background of their own; for a button like NextTodo's use `<nt-button>`; for a dropdown use `<nt-select>`, as a plain `select` opens the system's list.

  | Component | For | Attributes, slots and events |
  |---|---|---|
  | `<nt-card>` | A group (since 1.2): a small title above, a card, small print below; put `<nt-row>`s in it; holding `<nt-task>`s alone, each is a small card of its own where the theme's task rows are (since 1.3) | `label`; slot `note` |
  | `<nt-button>` | A button | `variant`: `tonal`, `text`, `danger` |
  | `<nt-row>` | A row of a list | `clickable`, `chevron`; slots `sub`, `end` |
  | `<nt-switch>` | A switch | `checked`; `change` |
  | `<nt-segmented>` | A segmented choice, `<option>`s inside | `value`; `change` |
  | `<nt-select>` | A dropdown, `<option>`s inside | `value`; `change` |
  | `<nt-stepper>` | A number | `value`, `min`, `max`, `step`; `change` |
  | `<nt-time>` | A time, opening NextTodo's time picker (since 1.2) | `value` (`HH:MM`), `optional`, `disabled`; `change` |
  | `<nt-wheel>` | A wheel, `<option>`s inside; a few side by side make a set, as “every [week] [3] days” (since 1.2) | `value`; `change` |
  | `<nt-badge>` | A badge | `color` |
  | `<nt-chip>` | A chip as in the filters (since 1.4); the plugin sets `selected` as it is tapped, one chosen or several | `selected`, `disabled`; `click` |
  | `<nt-progress>` | A progress bar (since 1.4), 6px tall unless styled otherwise | `value`, `max` (default 1), `color`: as `<nt-badge>`'s or a folder colour, the primary colour by default |
  | `<nt-icon>` | An icon | `name` |
  | `<nt-glyph>` | A folder's icon (since 1.2) | `icon`: `briefcase`, `graduation-cap`, `book`, `pen`, `file`, `laptop`, `code`, `flask`, `calculator`, `lightbulb`, `target`, `house`, `cart`, `utensils`, `coffee`, `shirt`, `baby`, `paw`, `heart`, `gift`, `dumbbell`, `bike`, `heart-pulse`, `pill`, `wallet`, `piggy-bank`, `plane`, `car`, `map-pin`, `music`, `camera`, `palette`, `gamepad`, `star`, `flag`, `rocket`, `trophy`, `wrench`, `leaf`, `users`; `color`: `red`, `orange`, `amber`, `yellow`, `lime`, `green`, `teal`, `cyan`, `blue`, `indigo`, `purple`, `pink`, `brown`, `gray` or `#rrggbb`; `size` |
  | `<nt-empty>` | An empty state | `icon`; slot `sub` |
  | `<nt-task>` | A task's row as the lists have it, with `read` | `task`: the task's ID |
  | `<nt-markdown>` | Markdown as a task's description shows it | `text`; with `checkable`, checkboxes can be ticked, and `change`'s `detail.text` is the new text, for the plugin to save |
- As in NextTodo, dragging or double-clicking picks out no text, except in inputs, editable places and `<nt-markdown>`; give other text that should be selectable and copyable `user-select: text`.
- For colours, text sizes, corners and spacing, use the theme variables starting with `--nt-`: `--nt-surface`, `--nt-surface-low`, `--nt-surface-container`, `--nt-surface-high`, `--nt-group`, `--nt-text`, `--nt-text-variant`, `--nt-outline`, `--nt-outline-variant`, `--nt-primary`, `--nt-on-primary`, `--nt-primary-container`, `--nt-on-primary-container`, `--nt-success`, `--nt-warn`, `--nt-on-warn`, `--nt-error`, `--nt-error-container`, `--nt-press`, `--nt-chart-1` to `--nt-chart-5` for charts, the 14 such as `--nt-color-red` for folders' preset colours (since 1.2), `--nt-selection` and `--nt-on-selection` for what is selected, `--nt-inverse-surface`, `--nt-on-inverse-surface` and `--nt-inverse-primary` for the toasts' background, text and button, `--nt-rail` for the rail, `--nt-graph-ready`, `--nt-graph-waiting`, `--nt-graph-done` and `--nt-graph-edge` for the graph's nodes and edges (since 1.3), and `--nt-font`, `--nt-font-size`, `--nt-font-weight` (API 1.3 or later), `--nt-line-height`, `--nt-space`; shapes as the theme has them (since 1.2): a card's corners `--nt-radius`, edge and shadow `--nt-card-edge` (a `box-shadow` value), its distance from the page's sides `--nt-card-margin` (in a panel the page's root element holds the panel's room around it as `padding`: leave that be, and fill the content's width with `100%`, as `100vw` takes in the room on both sides; a panel is as tall as what it shows, so a height that follows the page's, such as `100vh`, makes it ever taller), where separators in a card start `--nt-separator-inset`, the corners of inputs `--nt-radius-small` and of buttons `--nt-radius-button`, large titles' `--nt-title-font`, `--nt-title-weight` and `--nt-title-tracking`, icons' stroke `--nt-icon-stroke`, cards' frosting `--nt-card-backdrop` (a `backdrop-filter` value). The page then follows the theme, light or dark and the text size.
- Leave the page's background unpainted: NextTodo's own, its glass and the theme's background show through; for a surface use `<nt-card>` or `--nt-group`. On glass, NextTodo paints the same background under plugin pages and folder views, so `<nt-card>` is frosted as NextTodo's cards are; give cards of your own `-webkit-backdrop-filter: var(--nt-card-backdrop); backdrop-filter: var(--nt-card-backdrop)` (Safari before 18 needs the prefix). In panels, settings and menus, and over a picture the user picked, cards are see-through, not frosted.
- Style by theme only for what the components and variables can't do (since 1.2): the page's root element has `data-nt-theme` (`default`, `plain`, `paper`, `glass`; a plugin's theme's `base` when one is in use), `data-nt-controls` (whose controls; a plugin's theme can take another's), `data-nt-motion` (as whose dialogs and menus move, since 1.3) and `data-nt-scheme` (`light`, `dark`), and `nt.context.theme` is `{base, controls, motion, dark}` too.

## Themes

Each theme in `themes` is `{id, name, base, light, dark, images, style, fonts, sound, folders, sounds, icons, empty, header, options}`. A theme writes no CSS: it gives values for what NextTodo lets it change, over the built-in theme `base` (`default`, `plain`, `paper` or `glass`), which it keeps for everything it doesn't give. Glass as the base, `images`, `style`, `fonts`, and the title font, accent and gradient below need API 1.2 or later, the primary, selection, toast, rail, chart and graph colours, `folders`, `sounds`, `icons`, `empty`, `header`, `options` and the entries of `style` so marked 1.3 or later.

A plugin with only themes needs no pages. Here is a whole one, ready to install, with warm colours in light and dark. Starting from the template, replace its `plugin.json` with this (the template's `index.html` and `src/` aren't in `plugin.json`, so they don't go into the package), run `npm run build`, install it from the file, then pick it in Settings → Appearance:

```json
{
  "name": { "zh": "暖纸", "en": "Warm paper" },
  "description": { "zh": "米色的底，暖色的字", "en": "Cream backgrounds with warm text" },
  "author": { "name": "Your name" },
  "version": "1.0.0",
  "api": "1.0",
  "categories": ["theme"],
  "icon": "icon.svg",
  "screens": ["phone", "computer"],
  "themes": [
    {
      "id": "warm",
      "name": { "zh": "暖纸", "en": "Warm paper" },
      "base": "default",
      "light": {
        "surface": "#FBF8F2", "surface-low": "#F5F1EA", "surface-container": "#EFEAE2", "surface-high": "#E9E4DC", "group": "#FFFFFF",
        "text": "#1F1B16", "text-variant": "#4D463C", "outline": "#7F7667", "outline-variant": "#D0C5B4",
        "warn": "#8A5100", "on-warn": "#FFFFFF", "error": "#BA1A1A", "error-container": "#FFDAD6"
      },
      "dark": {
        "surface": "#16130F", "surface-low": "#1E1A16", "surface-container": "#25211C", "surface-high": "#2D2924", "group": "#221E1A",
        "text": "#ECE1D4", "text-variant": "#D0C5B4", "outline": "#99907F", "outline-variant": "#4D463C",
        "warn": "#FFB870", "on-warn": "#4A2800", "error": "#FFB4AB", "error-container": "#93000A"
      }
    }
  ]
}
```

`light` and `dark` give the same entries, each group all or none of it:

- Colours: `surface`, `surface-low`, `surface-container`, `surface-high`, `group`, `text`, `text-variant`, `outline`, `outline-variant`, `warn`, `on-warn`, `error`, `error-container`, as `#RRGGBB`
- Font: `font`, 1 to 5 font names separated by commas, put before those of `base`; `title-font`, written the same, for the pages' large titles alone
- Accent: `accent`, in place of the accent the user picked while the theme is on; the primary and container colours come from it as from any accent
- Gradient: `background-1` to `background-4`, the colours of the page's top left, top right, bottom left and bottom right corners, with the colours given too
- Primary: `primary`, `on-primary`, `primary-container`, `on-primary-container`, in place of the primary and container colours made from the accent and what is written on them; a theme gives these or `accent`, not both
- Selection: `selection`, `on-selection`, the background and text of selected rows, the side bar's current page, pressed buttons and filters; the bottom bar's current page has them only when marked by `pill` (see `bar`), and the text in selected rows keeps its own colours
- Toasts: `inverse-surface`, `on-inverse-surface`, `inverse-primary`, the background, text and button of the toasts at the bottom
- Rail: `rail`, the rail's line and the dashed circles of what is waiting
- Charts: `chart-1` to `chart-5`, the colours of data in plugins' charts
- Graph: `graph-ready`, `graph-waiting`, `graph-done`, `graph-edge`, the backgrounds of the nodes that can be done, are waiting and are done, and the edges

Primary, selection, toasts, charts and graph come with the colours, as the gradient does; the rail, which nothing is written on, can come alone. Those not given are still worked out from the accent and the colours.

The 14 preset colours of folders go in `folders`, the same in light and dark, such as `{"red": "#C0392B", "blue": "#2E6DB4"}`: `red`, `orange`, `amber`, `yellow`, `lime`, `green`, `teal`, `cyan`, `blue`, `indigo`, `purple`, `pink`, `brown`, `gray`, any of them. Folders, tasks and tags in such a colour, the colour picker and plugins' `--nt-color-*` take the theme's; they are drawn as the user's own colours are, darker or lighter wherever they would be hard to see, so no contrast is checked.

Background pictures go in `images: {light, dark}`: PNG, JPEG or WebP files in the package, 4 MB at most, covering the page under a veil of 30% white in light and 35% black in dark; a theme gives either these or a gradient. Over glass, the background is the glass's.

`style` holds for light and dark alike, each entry optional:

| Entry | Values |
|---|---|
| `radius` | `{card, control, dialog}`: cards and the quick add bar 0–28; buttons, segmented controls, fields and menus 0–20 (20 rounds the ends); sheets, dialogs and the computer's reminder cards 0–32 |
| `cards` | `inset`, cards inside the page's edges, or `flush`, edge to edge |
| `edge` | Round the cards: `none`, `line`, or `shadow`, a line and a soft shadow; not over glass |
| `separators` | The lines between rows: `inset`, starting under the text, or `full`, across |
| `controls` | `default`, `plain`, `paper` or `glass`: the checkboxes, switches, markers of what is picked, how they press and move, as a whole from that theme |
| `title` | The large titles, `{weight, tracking}`: a weight from 400 to 900 in hundreds, tracking from −4 to 12 hundredths of the size |
| `icons` | How heavy the icons' lines are: `light`, `regular` or `bold` |
| `rows` | Task rows `{look, density, done}` (this and those below need API 1.3): `look` is `list`, one card with lines between the rows, or `cards`, a small card each; `density` is `compact`, `standard` or `relaxed`, compact rows still 44 high; `done` is how tasks done or given up look: `strike` struck through, `fade` faded or `both` |
| `checkbox` | Check boxes `{shape, stroke, mark}`: `circle`, `rounded` or `square`; lines 1–3 wide; checked is `check` a tick, `fill` filled with a tick or `dot` a solid dot; what isn't given follows `controls` |
| `badges` | Tags and badges on tasks: `tonal`, a light tint, or `outlined`, a fine line round them |
| `text` | Body text `{weight, leading}`: weight 400 or 500, line spacing `standard` or `relaxed`; its size follows the system as ever |
| `bar` | The phone's tab bar `{look, marker}`: `solid` along the bottom or `floating`, a capsule over it; the page it is on marked by `pill`, a tint under its icon, `underline`, a short line under it, or `icon`, its icon and name in the primary colour, as the `controls` mark it without `marker`; with `look` given, glass's Floating tab bar switch is gone |
| `panels` | The sidebar and the details on a computer: `solid` against the window's edges, `floating` apart from them |
| `buttons` | The main buttons (OK, adding): `filled` in the primary colour, `tonal` a light tint, `outlined` a fine line round them |
| `inputs` | Fields, dropdowns and search boxes: `filled` a light tint, `outlined` a fine line round them, `underlined` a line under them |
| `shadow` | Cards' shadow `{x, y, blur, opacity}`, with `edge` set to `shadow` too: `x` −8–8, `y` 0–16, `blur` 0–32 (0 for a hard shadow as in pixel art), `opacity` 0–40 (percent), in the `text` colour; with a small card for each task, a small one under each, as strong and as hard, 3 at most |
| `today` | Today in the calendars and the timeline: `circle` (the default), `square`, `underline`, a line under it, or `outline`, a thin ring; the timeline has no circle to begin with, only `underline` adds a line there |
| `graph` | The dependency graph `{radius, edges, width}`: the tasks' corners 0–20; lines `curved` (the default), `straight` or `elbow`, at right angles; their width 1–3 |
| `motion` | Motion `{look, speed}`: `look` borrows how dialogs, bottom sheets and menus come and go, and their easing, from `default`, `plain`, `paper` or `glass`, the `controls`' without it, while markers of what is picked and switches move as their `controls` draw them; `speed` is how fast all these, those markers, switches and ticking go, 50–150 (percent, 150 the fastest); none of it plays where the system asks for reduced motion, as before |
| `done` | What ticking a task does: `none`, `pop`, a bounce, `burst`, a bounce with a ring of dots bursting out, or `ink`, the tick drawn in one stroke and the title struck through; the `controls`' without it; with a dot for a ticked box (`checkbox.mark` `dot`), `ink` only strikes the title through |

`fonts` lists font files in the package, `[{family, file, weight, style}]`: WOFF2, 4 at most, 4 MB each at most, `weight` from 100 to 900 in hundreds (400 if not given), `style` `normal` or `italic`; `font` and `title-font` name them by `family`. Plugins' pages get them too; the native widgets and notifications use the colours alone; the computer's reminder cards take the colours, the buttons' and checkboxes' style, the dialogs' corners and the fonts named after the package's in `font`, not the background pictures, font files or icons.

A theme whose text can't be read on its backgrounds can't be installed, and `npm run check` says which pair and by how much: `text` on the five surfaces, `text-variant` on `surface` and `group`, `on-warn` on `warn` and `error` on `error-container` need 4.5:1; `text-variant` on the other three surfaces, `error` and `warn` on the five surfaces and `outline` on `surface` and `group` need 3:1; every accent's primary colour needs 4.5:1 on the five surfaces too, and on the accent's container colour (days with completions in the month view) `text` needs 4.5:1 and `text-variant` 3:1; where a theme gives the primary colours, those it gives are checked, and `on-primary` on `primary` and `on-primary-container` on `primary-container` need 4.5:1 too, and `primary`, `error` and `warn` 3:1 on `primary-container` (the dots on those days in the month view), as well as on the month's busiest days (`primary-container` with 24% of `primary` showing through, 14% in dark), where `text` needs 4.5:1, and `text-variant` and `on-primary-container` (festivals and solar terms on those days) 3:1. `selection` is checked as the other three surfaces are (selected rows still show titles, small text and dates), with 3:1 for `outline` (what is done) on it too and 4.5:1 for `on-selection`; `on-inverse-surface` and `inverse-primary` need 4.5:1 on `inverse-surface`; `chart-1` to `chart-5` need 3:1 on the five surfaces; in the graph, `on-primary-container` (the accent's, where the theme gives no primary colours) on `graph-ready` and `text` on `graph-waiting` need 4.5:1, and `error` and `warn` on both of those nodes, `outline` on `graph-done` and `graph-edge` on `surface` 3:1. The gradient's four colours count as `surface` does; over glass, with colours and no background, `text` and `text-variant` need 4.5:1 on the gradient made from the accent too. So light surfaces have to be light enough, and dark ones dark enough with light enough text.

A theme can also bring a completion sound (API 1.2 and later): `sound` names an MP3 or WAV file in the package, 200 KB at most, of which the first 3 seconds play. While the user has the theme on, the "Sound when done" setting gets a "Theme sound" choice, which plays it once picked. A theme of a sound alone, without colours or a font, is fine too, with `{}` for `light` and `dark`.

From API 1.3, the sounds can be written `sounds: {done, unlock, clear}`, each as `sound` is: `done` is `sound`, and a theme gives one of the two; `unlock` plays when ticking a task unlocks tasks of the user's (as the snackbar then says), `clear` when everything Next lists is done, in place of the sound the user picked. Those two play only once the user turns on "Theme's other sounds" under "Sound when done", off by default.

From API 1.3, a theme can also bring icons and decorative pictures:

- `icons`: such as `{"add": "icons/add.svg"}`, replacing NextTodo's icons by the names below; those not given stay. As a plugin page's icon, only the SVG's shape is taken, drawn in the text's colour, in the line width you drew (`style.icons` only changes those not replaced). Folders' own icons stay.
- `empty`: the picture over what is said when Next has nothing to do, a folder or Done has no tasks, or a search found nothing, 160×160 at most.
- `header`: a strip above each page's large title on phones, as wide as the page and 120 high at most, scrolling away with it; not on pages whose title stays at the top (the timeline, the month with titles) or that fill the screen (the graph, plugins' pages), nor in computers' wide windows, which have no large titles.

`empty` and `header` are each `{light, dark}`, as background pictures are. The icons' names, and where they are used:

| Name | Used for |
|---|---|
| `next` | Next: tab bar, sidebar |
| `calendar` | Calendar: tab bar, sidebar; picking a date |
| `folder` | Folders: tab bar; picking a folder |
| `done` | Done: sidebar, top right of Next |
| `plugins` | Plugins |
| `search` | Search |
| `settings` | A plugin's settings |
| `add` | Adding |
| `more` | More |
| `filter` | Filtering |
| `list` | List view, Agenda |
| `graph` | Graph view |
| `back` | Back to the page above |
| `close` | Closing, removing |
| `delete` | Deleting |
| `undo` | Undoing |
| `reminder` | Reminders |
| `repeat` | Repeating |
| `due` | Due times |
| `start` | Available from |
| `from` | The start of a span, from 1.4 |
| `tag` | Tags |
| `attachment` | Attachments |
| `people` | Assignees, sharing |

Names are only ever added, never renamed.

From API 1.3, a theme can also leave a few choices to the user in `options`, which they make under "Theme options" in the Appearance settings, kept on the device:

```json
"options": [
  { "id": "compact", "name": { "zh": "紧凑", "en": "Compact" }, "on": { "style": { "rows": { "density": "compact" } } } },
  { "id": "paper", "name": { "zh": "纸色", "en": "Paper" }, "choices": [
    { "id": "white", "name": { "zh": "白", "en": "White" } },
    { "id": "cream", "name": { "zh": "米黄", "en": "Cream" }, "light": { "surface": "#FBF6EA", "surface-low": "#F6F0E2" } }
  ] }
]
```

There are 8 at most, each a switch or one of a few: a switch gives `on`, what it changes when turned on, off at first; one of a few gives `choices`, 2 to 8 of them, the first picked at first. What they change is written in `light`, `dark`, `style`, `images` and `folders` as the theme writes them, and goes over the theme's values once picked: objects key by key (Compact above changes `density` alone, keeping the theme's `look`), anything else in place of the theme's; where several change the same value, they go on in the order `options` lists them, the later one winning. All the options together make 256 combinations at most; the theme and each combination must be readable with whole groups given, which `npm run check` checks for each, naming the options of one that isn't.

## Platforms

Plugins run on the web and in the Android, iOS, HarmonyOS, macOS, Windows and Linux apps, from the same code. The differences:

- Notifications: none on the web; none from the desktop app once it has quit, coming as it opens again, and its system notifications can't be taken back once shown nor have buttons (the pop-up reminder cards on Mac and Windows have them and can be), opening the window only on those two; on HarmonyOS the system calendar shows them, tapping one opens the event in the calendar without the background hearing of it, and one sent now doesn't come.
- Background: may pause on phones while the app is in the background, going on when it comes back, usually without loading again.
- Location: not in the desktop app (`can.location` is `false`); let the user pick a city in the plugin's settings.
- Signing in to other sites: a web app opened from an iPhone's home screen doesn't get the result (it doesn't share Safari's storage); ask the user to sign in in the app or in Safari.
- Developer mode: on the web and in the desktop app only.
- The desktop app's menu bar mini window runs only the panels put there (`at: "tray"`); the desktop widgets and Android's quick add card run no plugins, the widgets drawing only badges and marks on the calendar.

## Rules

Following these, a plugin feels like part of NextTodo. `npm run check -- --strict` finds what it can.

- Design for a phone in one hand first, with tap targets of at least 44 px; work in narrow and wide windows alike (see `nt.context.layout`).
- No colours, fonts or shapes of your own: put blocks of content in `<nt-card>` and leave the page's background unpainted; look at it in each of the built-in themes; follow light and dark, the theme, the system text size and the interface's language. Use `nt.ui` for toasts, confirmations and picking tasks, folders and days, and `nt.format` for dates.
- Use NextTodo's words: task, folder, due, start, done; give the name, the description and the interface in Chinese and English at least.
- Make the `description` one sentence on what the plugin does, at most 40 characters in Chinese and 120 in English: the lists show two lines of it at most; put the details in `README.md`.
- Ask only for the permissions you use; name the sites you connect to, and use `*` only when any site is truly needed.
- `window: true` interrupts the user: use it only where the user turned it on in the plugin's settings, off by default.

## Versions

- The API has versions, and `api` says which one a plugin needs. Within a major version, things are only added; incompatible changes wait for the next major version, at most once a year, and older plugins keep working for 12 months after it.
- New APIs are tried under `nt.experimental` first, in developer mode and in plugins installed from a file only.
- When a new version changes how its data is kept, have it convert the old form as it reads it. When the user rolls a plugin back, its data (`nt.storage` and badges) goes back to before the update; tasks and folders stay as they are. Moving data from `nt.storage` onto the core's, leave the old keys and, each time the background starts, move only what wasn't moved yet: what is added in the old version after a rollback, or added by a device offline on it and synced late, still moves; habits does so.

## Publishing

The repository needs to be public for others to install from GitHub; a plugin kept private can be installed from a file.

1. First update to the newest check tool with `npm i -D @nexttodo/plugin@latest` (the community list checks with the newest, and its rules grow); `npm run build` has no errors and `npm run check -- --strict` nothing to say; look at it on a phone and a computer, light and dark, in Chinese and English, with no data and with a lot.
2. Change `version` in `plugin.json` and commit, `package-lock.json` included, as publishing installs from it; tag with a message and push: `git tag -a v1.0.1 -m "What changed"`, `git push origin v1.0.1`. The template's GitHub Actions check it and publish the release, the tag's message being the release notes.
3. To be in the community list under Add plugin, check first: `npx --yes --allow-git=root github:JunieXD/nexttodo-plugins check your-name/repository` prints the file to add and says whether it would pass and be merged automatically, and if not, how to fix it. Then open a pull request to [nexttodo-plugins](https://github.com/JunieXD/nexttodo-plugins) adding that file (`plugins/<owner>/<repository>.json`). The rest is automatic: a bot replies on the pull request within minutes; if it fails, the reply says why and how to fix it, and pushing the fix checks it again; if it meets the conditions in the list's README, it is merged. The list checks the format and the rules; it doesn't review plugins.

For what people can do when a plugin goes wrong, see [Use plugins](./using-plugins#when-something-goes-wrong).
