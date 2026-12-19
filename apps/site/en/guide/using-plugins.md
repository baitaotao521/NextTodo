# Use plugins

Plugins add features to NextTodo, such as a Pomodoro timer or habits. Plugins are installed on your account: install one on a device and all your devices have it, along with the data it keeps. You choose which devices it is on.

Built-in features such as the calendar, the Chinese calendar, holidays, countdowns and AI are plugins too, turned on and off in Settings → Plugins.

## Add a plugin

In Settings → Plugins → Add plugin:

- **Community plugins**: plugins other people publish. Search them by name, filter them by category, sort them by downloads, stars or when they were last updated, and tap one to install it.
- **Install from GitHub**: enter the plugin's repository, such as `https://github.com/JunieXD/nexttodo-pomodoro`, or just `JunieXD/nexttodo-pomodoro`.
- **Install from file**: pick the `plugin.zip` its author gave you. Plugins installed from a file don't update by themselves: when there is a new version, use Update from file on the plugin's page.

The web app used on this device can only install from a file.

Before installing, a dialog shows the plugin's introduction and screenshots, and lists the pages and panels it adds, the permissions it needs, and the devices it will be on. Community plugins aren't reviewed: only install plugins from authors you trust.

<img src="../../../../docs/images/en/guide-plugin-add.webp" width="560" alt="The Add plugin page lists Install from GitHub, Install from file and the community plugins; after tapping Pomodoro, a dialog shows its introduction and lists the page, panel and menu item it adds and the access it needs">

| Permission | What it means |
|---|---|
| No permissions | It only shows its own interface and badges on tasks, and keeps its own data |
| Read your tasks, folders and shares | It can read all your tasks and folders, shared folders and their members included |
| Change your tasks and folders | It can add, change and delete tasks and folders; each change can be undone |
| Connect to a website | It can send data to and get data from that website, for the reason its author gives in the dialog. If it can also read your tasks, they may be sent there |
| Send notifications | It can send notifications on this device at the times it sets |

For plugins that read or change tasks, set **Can read and change** when installing or on the plugin's page: all tasks by default; with **Chosen folders**, the plugin can only read and change tasks in those folders, their subfolders and its own folders.

## Where plugins show up

<img src="../../../../docs/images/en/guide-plugin-places.webp" width="560" alt="Above Next, the Pomodoro and Habits panels; a badge with the number of pomodoros on a task's row; the plugins' pages under Plugins in the bottom bar; Focus on this as a menu item under … at the top right of a task's details">

| What a plugin adds | Where |
|---|---|
| Pages | On a computer, in the sidebar under Calendar; on a phone, the bottom bar's item before Settings: a tap opens the page you used last; tap again or press and hold for a grid of your pages, which you can drag to reorder. Reorder them in Settings → Plugins → Pages too, or hide them there to leave them out of the sidebar and the grid |
| Folder views | In the List and Graph switch on a folder's page |
| Panels | At the top of Next, or under the description in a task's details |
| Menu items | In tasks' and folders' menus; on a phone, under "…" at the top right of a task's details |
| Badges | On tasks' rows and in their details |
| Settings | On the plugin's page, and under Settings next to the title of its pages |

The desktop app's menu bar mini window has only the panels plugins put there; plugins don't run in the desktop widgets or Android's quick add card, the widgets showing only their badges and marks on the calendar.

## Which devices a plugin is on

- Each plugin's switch in Settings → Plugins turns it on or off on this device. One on no device yet turns on for all devices, except plugins meant to run on one device and the Daily digest, which turn on for this one. Calendar subscription and Email and push run on the server, so their switches are for all devices.
- With more than one device, tap a plugin to open its page, where Enabled on can be all devices, all phones, all computers or chosen devices; the first three include devices you sign in on later.
- A plugin's panels can be turned off under Show on its page, on this device only.

## Updates and rolling back

- Plugins installed from GitHub update by themselves every day. On their page, Check for updates looks now, and Release notes says what changed. A new version that needs more permissions waits for you to confirm it there. To update a plugin only when you say so, turn off Auto-update on its page: new versions then wait for you to confirm them too.
- If a new version has problems, roll back to the one before on the plugin's page: the plugin's data goes back to what it was before the update, and it won't update again to the version you rolled back from.
- Plugins found to be malicious go on a block list: they turn off on every device, and their page says why.

## Remove a plugin

Remove plugin on its page removes it from every device. If it has kept data, you can keep the data, to carry on if you install it again.

## When something goes wrong

- When a plugin runs into an error, its place says so, with Retry and Turn off on this device.
- If a plugin stopped NextTodo from running properly, loading plugins is paused the next time it opens, naming the plugin, so you can turn it off and carry on (not on a web page opened over plain HTTP: use the next way).
- On the web, open NextTodo with `?plugins=off` after the address to load no plugins, then turn off the one with problems in Settings → Plugins.
- Errors of plugins running in the background are listed under Errors at the bottom of the plugin's page.
- For plugins installed from GitHub, Report an issue on their page lets you tell the author.

Agents can list, install, turn on, roll back and remove plugins too, through the command line and MCP: see [Connect agents](./agent).

To write your own plugin, see [Write a plugin](./plugins).
