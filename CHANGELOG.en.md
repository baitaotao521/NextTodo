# Changelog

A section for each release, the latest first, the same as [CHANGELOG.md](CHANGELOG.md) in Chinese.

## 1.1.1010 · 2026-12-17

### New features

#### Tasks

- "Reschedule" moves a task's due date to today, tomorrow, next Monday or a day you pick in one step, from the task menu, a swipe or batch actions.
- Repeating tasks still to do can be paused: while paused they stay out of Next and the calendar and don't remind, and once restored they go on repeating, the next time from today if the due date has passed.
- With "Show description" on in "Settings → Appearance", tasks in lists show the first line of their description under the title.
- A new built-in plugin, "Recap", adds a view to the "Done" page listing, by day, week, month, quarter, year or a custom date range, what was done in it and the tasks due in it that are still overdue.
- The desktop app can link files and folders on the computer into a description; on Mac and Windows, folders can also be dragged in from Finder or File Explorer.
- On computers, tasks in Next, "Done" and search results can be dragged onto folders in the left column.

#### Next

- Batch actions work in Next too.

#### Folders and tags

- Tasks in a folder can be sorted by due date, start or date created.

#### Reminders

- Android adds "Keep ringing", "Persistent notifications" and "Alarm mode": a reminder can ring until dealt with, survive clearing all notifications, and be set as a system alarm to come on time.
- The app icon can show the number of tasks to do, chosen in "Number on the app icon" in "Settings → Reminders" (on Android, only on Huawei's and Honor's home screens).

#### Widgets and quick windows

- The quick window on computers can stay on top, and opening details, rescheduling and the like happen in the quick window instead of the main window.
- Clicking a task in a desktop widget opens its details in the widget (in the main window when the widget is too small).
- Desktop widgets can turn off the quick add bar, and turn on click-through to be just for looking.

#### Plugins

- The plugin API is now 1.3.
- Plugins can have folders of their own, deciding whether users can see and change them and where their tasks appear.
- Plugins can read more data, undo changes, manage attachments, settings and sharing, and be limited to some folders.
- Plugins can open their own dialogs, keep data on this device, use the AI models the user set up, and pick files, use the clipboard, share, vibrate and keep the screen on.
- Plugin notifications can pop up as reminder cards on Android, Mac and Windows, have buttons in Android and iOS notifications and on Mac and Windows cards, and on Mac and Windows bring up the main window on time; plugins can also put panels in the quick window on computers.
- Plugin badges can sit after the title and be used to filter tasks and sort the tasks in folders; plugins can also add marks to the calendar.
- Plugins can sign in to accounts on other sites, read backups and get an approximate location.
- Theme plugins can change the accent color, background, fonts, task rows, buttons, icons, sounds and motion, and leave a few options to the user.
- Plugin pages can be hidden and reordered, and on phones the plugin item in the bottom bar opens a grid of pages.
- The community plugin list shows categories, authors, downloads and stars, can be filtered by category, and its screenshots can be paged through.
- Automatic updates can be turned off for a single plugin.
- In developer mode, changes to a plugin's theme show within seconds.

#### AI and agents

- "Re-add with AI" hands a passage added as a plain task, when ✦ was forgotten, to the AI to tidy again.
- Agents can call actions that plugins provide, and get a recap of a period with the recap tool.
- Agents and plugins can delete and restore a single completion, and undo the last completion.

#### Accounts and sync

- Usernames can be changed.
- Signed-in devices can have a note; sign-ins unused for 90 days expire, and all other devices can be signed out at once.

#### Apps

- The Mac and Windows apps notice text with a time in the clipboard when you switch back and offer to add it; on Android, selected text can be sent with "Add to NextTodo".

### Improvements

#### Tasks

- Due date, start and reminders are set together in one "Dates and reminders" dialog.
- The task menu has a row of icons for common actions at the top.
- Quick add picks up relative times like "in half an hour" and "in 3 days", and the end of the month or year (in Chinese also the start of the next month or year).
- A long piece of text added as it is takes its first 200 characters as the title, with the whole text in the description.
- Ticking a task off draws the check and strikes the title through, and it stays a moment before going away.
- Repeating tasks done today have a faded title.
- In a repeat's days of the month, the 31st now reads "Last day".
- On computers, a task dragged to a folder in the left column carries its row along.
- When a private window can't keep attachments, you're told to use a normal window.

#### Calendar

- Done and dropped tasks have a pale background in their folder's color.
- Days in the month view list unfinished tasks first, and on computers "+N" shows all of that day's tasks.
- The calendar's add bar says how many days away the picked day is.
- The "Overdue" group in the calendar can be folded.
- In calendar subscriptions and the system calendar on Android and HarmonyOS, tasks starting and due on the same day, the start at an earlier time than the due, run from start to due.

#### Folders and tags

- The folder menu has a row of icons for common actions at the top, with the rest under "More".

#### Reminders

- "Got it" and snoozing on one device take care of the reminder on your other devices too.
- Snooze adds "Tomorrow 09:00".
- Android 13 and later no longer need exact alarms allowed by hand.
- Reminders on HarmonyOS can remind again when not dealt with.
- On computers, reminder cards due at the same time stack up, which "Stack cards" in the settings can turn off.

#### Widgets and quick windows

- Widgets, notifications and reminder cards follow the theme's colors; with the Paper theme, Android's widgets and reminder cards use a serif font too.
- Month widgets draw bars for tasks spanning several days.
- Widgets show plugin badges and calendar marks too.
- Android widgets count down to due dates by tags with countdown on too.
- Opening the main window from the quick window or a reminder clears its search.
- Refreshing widgets on Android no longer slows the app's start.

#### Plugins

- Components in plugin pages follow the theme, cards are frosted in the Glass theme, and buttons and rows respond to presses.
- The "Add plugin" page shows plugins' icons, lists them in batches, and picks categories from a dropdown with counts.
- Plugin descriptions show on one line in the community list.
- A plugin needing a newer NextTodo than this device has says so.
- Turning on a plugin with settings points you to them.
- Plugin packages zipped with their outer folder install too.

#### Appearance

- More distinct icons, with the same icon for the same meaning everywhere.
- The theme, accent color, tasks in folder colors and timeline view are set on each device, so a phone and a computer can have different themes.
- The "Ding" completion sound is now two clear notes.
- Lists in the Glass theme scroll more smoothly on Android and HarmonyOS.
- Narrower computer windows use the computer layout too, with details over the middle column.

#### AI and agents

- When an agent adds several tasks at once, "View" on the notice opens the new ones.
- An AI API that times out says "The API timed out. Please try again later".
- Without an encryption key set on the server, the AI setup's storage options say why.
- Double-clicking the command-line tool on Windows explains what it is instead of flashing by.

#### Accounts and sync

- When the app can't reach the server, it says whether the certificate is the problem.
- When the computer can't be reached, you're told to check the firewall.
- When an older server can't save a new setting, you're told to upgrade the server instead of seeing the raw English error.

#### Apps

- Updating inside the app shows the download progress.
- The apps stay upright on phones (on HarmonyOS, as the home screen is set); tablets still turn.
- The changelog is grouped by area, and "About" shows one version at a time.
- The Windows app uses less memory.
- On phones, the quick add bar, cards and floating bottom bar line up left and right.

#### Server

- The QQ bot's share link is now optional.

### Fixes

#### Tasks

- Fixed tasks repeating on set weekdays, days of the month or legal workdays, counted from the day done, keeping their due date and looking unticked when done early.
- Fixed a task picked up with a long press on phones moving or scrolling away when the finger shook slightly.
- Fixed the background scrolling first when a dialog slid in on phones.

#### Calendar

- Fixed the number in today's circle in the calendar not being centered.

#### Reminders

- Fixed scheduled reminders still going off on Android after the sign-in expired.
- Fixed an error when picking "Custom" to snooze in a reminder card on computers.
- Fixed open cards staying up on Android after turning off "Pop-up reminders".

#### Widgets and quick windows

- Fixed a desktop widget docked below the menu bar on Mac folding and popping out again and again.
- Fixed the content of a docked desktop widget appearing seconds late when it slid out.
- Fixed the quick window closing when it opened a file picker.
- Fixed Android widgets still showing the old list after the sign-in expired or signing out.

#### Plugins

- Fixed a false notice that plugins didn't run properly, after swiping the app away from recent apps on Android, or quitting the desktop app or HarmonyOS app normally.
- Fixed members of a shared folder still learning that a plugin badge was removed from a task deleted after it left the share.

#### Appearance

- Fixed pale tags showing as solid blocks of color on older WebViews.
- Fixed the lens on the Glass theme's bottom bar showing as a solid block on older WebViews.
- Fixed notes such as the one under "Autostart and battery" in the settings being cut to one line.

#### Accounts and sync

- Fixed Android and iOS possibly sending the sign-in token to another server while switching to an account on that server.
- Fixed syncing through a drive failing when its endpoint already held the bucket name, as with Tencent Cloud COS.

#### Apps

- Fixed the web version erroring when opened over HTTP.
- Fixed a pinch being taken for a swipe on phones, and pinching zooming the whole page on Android and HarmonyOS.

#### Server

- Fixed the web version saying "Signed out; please sign in again" right after signing in, behind a reverse proxy that changed the Host.

## 1.0.822 · 2026-12-11

### New features

#### Tasks

- An Attachments page lists the attachments of every task in a folder; search finds tasks by their attachments' names too.
- A "Keep chains until all done" setting keeps the done tasks of a chain of dependent tasks in place in their folder until the whole chain is done.
- Completing a task can play a sound, picked in "Sound when done" in "Settings → Lists and adding".
- The quick add bar recognizes times in the title, written in Chinese characters too, and can set the due time, reminders and more before adding.
- Attachments opened and changed in the desktop app are saved back once saved.
- A folder or file path on the computer written in a description, clicked in the desktop app, is selected in Finder or File Explorer.

#### Next

- Next can be grouped by folder.
- Folders can be hidden from Next.

#### Calendar

- In the calendar, tasks can be dragged to another day, and in the timeline to another time, or a block stretched or shortened to change its start and due time.
- The timeline draws tasks with a start and due time on the same day from start to due, side by side where they overlap and there's room; with titles shown, the month view can draw tasks spanning several days as bars.

#### Folders and tags

- Tags can be grouped, ordered and set to count down, which shows the days left for their tasks' due dates.
- Folders can have a description, which AI adding and organizing take into account.

#### Reminders

- Besides email, reminders can go to QQ, Feishu, DingTalk, WeCom groups and Webhooks.
- Email reminders have a settings page of their own, with the daily digest, only some folders and tags, hidden content and quiet hours.
- In the phone and computer apps, a reminder not dealt with can come again every 5, 10 or 30 minutes (not on HarmonyOS).
- On Mac and Windows, reminders pop up as cards in a corner of the screen by default, staying until dealt with, without taking the focus from the window in use.

#### Widgets and quick windows

- Each widget can have its own folders and tags; a Next widget can list only tasks due today or within 7 days, and can be set to show the folder or not, and the due time as a date or as days left.

#### Plugins

- A new Plugins page in the settings, where built-in features such as the lunar calendar, holidays, countdown, AI, the daily digest and the privacy lock can be turned on or off for each device.
- Community plugins can be installed from GitHub or a file; they can add panels, pages, badges, themes and notifications, those from GitHub update themselves daily, and they can be rolled back to the previous version.

#### Appearance

- Whole themes to pick from, Default, Plain, Paper and Glass, in "Settings → Appearance".
- The app icon can be changed on Mac and Windows too.

#### AI and agents

- Copy one sentence to an agent, and it connects by itself.

#### Accounts and sync

- The phone and computer apps can sign in to several accounts and switch between them in the settings.
- Signed-in devices can be renamed, and devices without a PIN can be locked from elsewhere too.

#### Apps

- A HarmonyOS app, for phones and tablets on HarmonyOS 5 or later, installed with a sideloading tool, with reminders written into the system calendar and five home screen cards: Next, Agenda, Week, Timeline and Month.
- Linux installers for ARM64 computers (deb and rpm).

#### Server

- Server packages for Linux, to run a server without Docker.
- The server's daily snapshots can be uploaded to a cloud drive, and the settings show when and where the last one was made.
- Admins can set up the sending mailbox, and whether private network addresses may be reached, in the settings.

### Improvements

#### Tasks

- Task details are laid out anew: the folder path above the title, the due time, reminders and the rest that are set as chips, those not set under "+", so the description shows in the half-open sheet on phones.
- New tasks go at the top of their folder by default, which the settings can change to the bottom.
- Times are picked with wheels; custom repeats and reminders pick their unit from a menu, and "Interval" is now "Frequency".
- The bar with "Undo" can be turned off, to undo from the change history instead; the bar after quick adding can undo too.
- The change history is grouped into today, yesterday and earlier.
- Lists in descriptions can be nested, and the editor has a "Done" button.
- Links such as obsidian:// and weixin:// in descriptions open the app they're for, after confirming.
- #tags and @folders are recognized right after Chinese text too.

#### Next

- Next's filter, the calendar's filter and the quick add folder are each kept on their own.

#### Calendar

- The calendar's filter can leave out later times of repeating tasks and done tasks.
- The calendar's week and month views can be swiped to change page anywhere on the page.
- Observed holidays read just "Observed" in the calendar's cells.

#### Folders and tags

- Subfolders can be expanded in place on a folder's page.

#### Reminders

- Default reminders can count from the start time, follow when a time is added to or removed from the due date, and come with tasks agents add too.

#### Widgets and quick windows

- Narrow widgets show a shorter due time instead of none; desktop widgets docked to an edge show only a short bar in the middle.
- The Android month widget shows the tags marked on the month calendar too.

#### Appearance

- The interface's wording is plainer.

#### AI and agents

- AI adding puts tasks in suitable folders.

#### Accounts and sync

- When a computer's address changes, phone apps paired with it find it again on the local network.
- Changing a cloud drive's account can no longer switch to another kind of drive; to change drives, stop syncing first.
- A locked file on a WebDAV drive is explained; a model API dropping the connection right away is retried once; AI and cloud drive errors name the real cause.

#### Apps

- On phones, the bottom bar hides while the keyboard is up and while searching.
- The app page and the web version opened over HTTPS check for new versions themselves and reload when idle once one is downloaded; they can also be checked by hand in About.
- Apps connected to a computer check the computer's version too; an app connected to a server too old asks to upgrade the server first.
- When GitHub is slow, the apps download updates from AtomGit instead.
- The desktop app's main window remembers its position, size and whether maximized; on Windows, double-clicking the tray icon opens it.
- When the web page's files fail to download, it says why and can retry, instead of a blank page.

### Fixes

#### Tasks

- Fixed "Take photo" opening the photo picker on Android.
- Fixed pasting Excel cells turning them into an image attachment.

#### Calendar

- Fixed the calendar's title row wrapping onto two lines on narrow phone screens.
- Fixed the list under the calendar leaving out tasks due that day that were done.

#### Folders and tags

- Fixed folders with long names not lining up in the left column on computers.

#### Reminders

- Fixed the Android and computer apps, when not running, reminding of tasks done, deleted or rescheduled elsewhere as they were.

#### Widgets and quick windows

- Fixed the quick add window closing itself while taking a photo or picking an attachment.
- Fixed the quick add window staying on "Saving…" on unreliable networks.
- Fixed a black screen behind the quick add window on some phones, leaving an extra NextTodo in the background once closed.
- Fixed the month widget still marking the day before as today after midnight.
- Fixed the 2-cell-wide Next widget showing no completion circles on some home screens.

#### Appearance

- Fixed text cut off in many places, and bottom bar labels pushed off the screen, with a larger system font size.
- Fixed the top of the left column overlapping the status bar on tablets in landscape, and menus reaching under the status and navigation bars.

#### Apps

- Fixed the web version and the app page staying on the old version after a refresh, and not updating when added to the home screen.
- Fixed the whole page being pushed up when the keyboard opens in Android browsers such as Chrome and Edge.
- Fixed opening the app page from the iPhone home screen for the first time showing only "Load failed", with no retry, when the network dropped.

#### Server

- Fixed upgrading a server deployed from a mirror or Docker Hub in the settings getting stuck.
- Fixed the server failing to reach AI APIs, cloud drives, bots and the like with certificates from their own CA.

## 0.1.625 · 2026-12-05

### New features

- Added a Linux desktop app.
- Added the app page: open it on the website to use NextTodo in a browser, without installing an app or deploying a server; the data stays in that browser, and on a phone it can be added to the home screen.
- Local mode on a computer can "Let other devices connect": phones, computers and browsers on the same network connect with a pairing code and sync in real time, and the phone apps can also connect by QR code.
- Added tags to sort tasks across folders: Next and the calendar can filter by tag and save common filters, and tags can have colors and be marked on the month calendar.
- Added an English interface; widgets, notifications, the command line, messages from the server, the website and the changelog are in English too.
- Shared folders can make members view only.
- The calendar also shows tasks given to others in shared folders, which can be turned off by folder.
- Due dates can be subscribed to from other calendar apps with a link, when connected to a server or when local mode on a computer lets other devices connect.
- With a sender email set up on the server, reminders can also be sent by email when they're due.
- Added "Duplicate", which copies a task as it is.
- Changing the date of a repeating task can apply to "This time only".
- Quick add takes @folder to add straight to that folder.
- Added "Countdown": when on, due dates show the days left or overdue.
- Web and desktop apps with the privacy lock on can be locked and unlocked remotely from other devices.
- The calendar's week can start on Sunday, and the lunar calendar can be turned off.
- The calendar can mark the holidays of other regions.
- The phone apps can change their icon in the settings.
- Done tasks show the time from creation to completion.
- Admins can list accounts, reset passwords and delete accounts in the settings and on the command line.
- When self-hosting, the first admin can be created in the web page or the app with a setup code.
- Cloud drive sync supports Qiniu, Aliyun OSS and WebDAV without a password.
- Cloud drive sync can change its account without turning sync off and on again.
- Images AI read can be kept, dropped or left for AI to decide.
- The desktop app shows reminders missed while it wasn't running at its next start, up to 72 hours back.
- Desktop widgets on macOS and Windows tuck in when dragged to a screen edge, which can be turned off in the settings, and can stay always on top.
- With cloud drive sync, the desktop mini window and widgets can sync at once.
- Added the setting "Clicking the menu bar icon" ("Clicking the tray icon" on Windows), which can open the main window instead.
- Running the Windows installer as an administrator installs for all users.
- Android's reminder card has "Got it".
- On Android, the nexttodo://add link and a home screen shortcut open quick add.
- Added "Sponsor" to About in the settings.

### Improvements

- The privacy lock's idle time adds 1 hour, never and custom, and the desktop app starts locked.
- Tasks without a repeat also have a "Repeat" row in the details, reading "Never", that opens to set one.
- The calendar's month is its title, phones keep the views in a menu, and on computers Esc or a click on empty space closes the details.
- Today is in a filled circle in the calendar, and "Today" goes back to it when another day is selected; Android's month widget has "Today" on other months too.
- AI organize also looks at tasks in subfolders.
- When AI organize adds tasks that haven't started yet, it says when they show up.
- When there are over 200 tasks, AI organize says it looks at the first 200 only.
- When AI can't see images, the message can go straight to the settings.
- Passwords no longer need at least 8 characters.
- Password fields can show the password.
- Each group in the filter dialog can fold up, showing how many are picked in it.
- Local mode's account is named "Me" instead of "This device".
- Signing in with a cloud drive's address as the server points to "Use on this device", and a failed sign-in at Nutstore suggests an app password.
- When the system turns reminder notifications down on Android, the settings warn they may not sound or pop up.
- Tapping the circle on Android's reminder card completes the task.
- Android's Next and Week widgets leave out folder names when colors already tell the folders apart, fitting more tasks.
- Android's month widget writes as many tasks in a day as fit, no longer three at most.
- Android's month widget saves height and shows a line of titles at 4×3 too.
- Android's widget settings explain how to add a widget.
- When Android's system WebView is too old, the app explains it needs updating instead of showing a blank page.
- On Windows, the first start at login shows a notification that the app is running in the background.
- The Android and desktop installers are smaller.

### Fixes

- Fixed some vivo phones refusing to install the Android app for lacking a developer certificate.
- Fixed due dates staying on an unselected day when set to repeat on certain weekdays or days of the Gregorian month.
- Fixed Android widgets often missing tasks added on other devices with cloud drive sync.
- Fixed Android widget refreshes being put off for hours after errors that won't go away by themselves.
- Fixed the phone apps' sign-in and other buttons staying disabled when the server doesn't answer.
- Fixed iOS taking back a reminder already shown after its task's title changed.
- Fixed AI organize still deleting by default a task that changed after organizing, such as a repeating task done once.
- Fixed applying AI's done suggestion completing a repeating task once more when that time was already done elsewhere.
- Fixed AI replies not being read when text followed a code block.
- Fixed the image's reference getting lost when typing right after pasting an image into the description.
- Fixed the description's button bar covering text in the editor.
- Fixed the message bar covering the quick add bar while writing in it on phones.
- Fixed options popping up when swiping the task details starting from the "Reminders" row.
- Fixed the details still showing the old task after switching to another day in the phone calendar.
- Fixed the calendar timeline's hours not fitting with a larger system font on Android.
- Fixed the add bar's buttons flickering when switching pages.
- Fixed a flash of light colors when opening in dark mode.
- Fixed an error message sometimes popping up after switching themes.
- Fixed Android's reminder card jumping up and down when opening "Snooze".
- Fixed the Windows tray mini window opening at the wrong size after the screen scaling changed.
- Fixed windows on Windows not reconnecting or updating reminders at once when coming back from hidden or minimized.
- Fixed the desktop app's backup dialogs still saving and opening .db files, so .tar backups couldn't be picked on macOS.
- Fixed connected devices still syncing after a password reset on the server's command line.
- Fixed create-admin wrongly complaining about the password length when run without a terminal.

## 0.1.473 · 2026-12-01

### New features

- AI organize can apply its changes to a folder straight away, without confirming each; they can be undone afterwards.
- AI can keep several model setups to switch between at any time.
- Added AI usage, showing each call's tokens and time by period, kind and model.
- AI organize has quick prompts that fill in common requests with a tap; they sync with the account.
- Custom providers can use the Responses API format.
- Added "Tasks in folder colors", on by default: check circles and tasks in the calendar and graph take their folder's color, while states such as overdue and waiting keep theirs.
- Added gray to the accent colors.
- App reminders can show the first line of the description.
- The command line and agents can see AI usage and change the quick prompts; the agenda can start from an earlier day and list done tasks.

### Improvements

- Tap the description's text to edit it in place, and tap elsewhere to save; an empty description opens for editing with the details.
- AI add only adds new tasks; the parts of the text that change existing tasks can go to AI organize with a tap.
- AI organize can set, change and clear start times in a folder.
- The date picker can pick the month and year directly, and swipes between months on touch screens.
- Swiping the calendar on a phone moves the grid with your finger, and the next page slides in.
- Tapping an empty slot in the timeline only selects the hour; typing starts with "+", so the keyboard no longer covers the grid.
- The month view with titles keeps its header in place when scrolling down.
- On computers the calendar's month joins the title bar, and the month view fits the whole month on one screen.
- The calendar's and widgets' month views show 4 to 6 rows as needed, and the day-off and workday marks have a background.
- Titles that don't fit in the calendar's timeline and month views are cut off without an ellipsis; the same on Android's timeline widget and month widget (Android 12 and later).
- Swiping tasks left and right is off by default; in the settings choose complete or delete for each direction.
- On phones the quick add bar's buttons come and go with the keyboard.
- Turning off the privacy lock, changing the PIN and renewing the recovery code first ask you to verify it's you.
- Cloud drive sync fetches many changes at once more quickly, without updating the page one by one.
- Cloud drive sync tells failed authentication apart from refused access, with the status code.
- Android and desktop widgets follow the accent and folder colors; Android's notifications and reminder card follow the accent color.
- Android's month widget can go to the previous month and the next two, with done tasks struck through.
- Android's quick add card says where a task went when it closes.
- The Android widget list shows a fixed preview when it can't make one.

### Fixes

- Fixed Android widgets turning into another kind of widget after refreshing.
- Fixed Android's month widget not laying itself out again after being resized.
- Fixed Android's timeline widget cutting off hours and tasks with a large system font.
- Fixed the calendar's title being squeezed into a column on phones with a large system font.
- Fixed the grid showing through the top bar for a moment when switching to the timeline on phones.
- Fixed browsers' password managers filling the username into the search box.
- Fixed "New folder" not lining up with the folders' icons and names in the folder list.
- Fixed reminders in the Windows notification center not opening their task.
- Fixed the app crashing on Windows when opened again just after starting.
- Fixed Esc closing a dialog while picking characters in an input method.

## 0.1.429 · 2026-11-28

### New features

- Added dropping: a task you won't do can end and stay on record, no longer holding up its follow-ups.
- A due date can be within some days after the prerequisites are done.
- Reminders can go off from the due time, from the start, or at a set moment.
- Added the "Every official workday" repeat, following the Chinese mainland's days off and made-up workdays.
- The calendar shows festivals and solar terms, and marks the Chinese mainland's days off and made-up workdays.
- Added the calendar's timeline view, to see a week by the hour.
- The month view can show tasks' titles in its cells.
- The calendar can add tasks straight to the day picked, or hand them to AI, which puts what names no day on that day.
- Done times can be changed, to record the day a task was really done.
- Next can expand the chain of tasks after one in place.
- Added "Show in folder", to go from anywhere to a task's folder.
- The graph can quick add tasks.
- Added "Chain" to batch actions, linking the tasks picked in order.
- The description editor has checklist, bulleted list and numbered list buttons.
- Added exporting and importing backups, to move data between local mode and a server.
- Common settings such as default reminders, the accent color and the calendar's switches follow the account across devices.
- In local mode with cloud drive sync, the app shows when it last synced and can sync now.
- In local mode with cloud drive sync, the AI setup can sync through the drive, so any device that's on can organize.
- Accent colors can be your own.
- Folders can have colors of your own, and the preset colors are brighter and easier to tell apart.
- AI organize can set folders' colors and icons.
- AI and agents can write lunar dates, which the server works out.
- Added Android's quick add card, opened from widgets, the icon's menu, the quick settings and the system share sheet.
- Added Android's Week, Timeline and Month widgets.
- Widgets' look can be adjusted in the settings.
- Added desktop widgets, up to 6, staying on the desktop to show Next, the agenda, a week, a month, the timeline or a folder.
- The menu bar mini window can switch to the agenda, a week, a month and the timeline.
- The web and desktop apps have a send key setting for AI, which can send with Enter.

### Improvements

- Tasks in order sit together in a folder, each follow-up right after its prerequisite.
- Next sorts by the due dates of the follow-ups a task holds up, and points out a prerequisite due later than its follow-up.
- Next's groups can be collapsed; start times can count back from the due date.
- With today picked, the calendar lists overdue tasks first.
- In the details, the due time shows how long is left or how long it's overdue.
- After drawing a line in the graph, you stay in drawing mode for the next one.
- Dialog buttons stay at the bottom, reachable without scrolling.
- Picking a time starts at the nearest five minutes after now.
- A single line break in the description's preview shows as one.
- Tapping a title starts editing where you tapped.
- Picking prerequisites and follow-ups, the search box offers to add a new one.
- On phones in portrait, the quick add bar has two rows with a button to attach files, and images alone can go to AI.
- On computers, dropping files anywhere on a page with a quick add bar puts them in the bar.
- The path above a folder page can be tapped to go back to that level.
- Quick add remembers the folder picked last, or one set in the settings.
- Default reminders can be at a time of your own.
- Tasks AI makes take the default reminders too.
- The settings are grouped anew by topic.
- Cloud drive sync reads other devices' changes more quickly.
- The top bar on phones is shorter, showing more.
- The folder tree in the computer's left column remembers which folders are collapsed, and can expand or collapse all at once.
- The Next and Agenda widgets can shrink to one cell.
- From Android 15, the launcher's widget list shows the widgets' previews.
- Widgets on Android 11 and earlier have rounded corners too.
- Android's settings can open reminders' sound and vibration directly.
- When a page fails, a bar tells you, with the error's details to see and copy.

### Fixes

- Fixed edits to a title being lost when closing the details while editing it (by pulling down, going back, or switching to another task).
- Fixed AI setting things that have to wait until a day as their due date.
- Fixed attachments being lost when adding the original text after AI failed.
- Fixed Android widgets not showing the next time after a repeating task was done offline.
- Fixed AI failing altogether when the model wrote reminders in a format that wasn't accepted.
- Fixed Android in local mode not telling of updates when only the web app or the server was updated.
- Fixed a gray band in the system bars, with hard-to-see icons, on some Android phones.
- Fixed Esc not leaving the graph's drawing mode on computers.
- Fixed right-clicking a task selecting the text above it on computers.

## 0.1.329 · 2026-11-23

### New features

- Added the calendar, showing each day's due and done tasks by month or week, with lunar dates; the year view is shaded by how many tasks were done.
- Added the done record: each time a repeating task is done is noted, and can be seen in its details.
- Monthly and yearly repeats can follow the lunar calendar, and the date picker's month shows lunar dates.
- Repeating tasks can repeat until a set day, and are done after the last time.
- Added "Skip this time", to skip a repeating task once without counting it done.
- A task can have several reminders, and tasks with only a date can have reminders by the day.
- Added default reminders, added when a due date is first set.
- Added the daily digest: the app notifies you once a day, at a set time, of open tasks due today and overdue.
- Added "Hide notification content", which keeps tasks' titles out of the app's notifications.
- Added the privacy lock: the web and desktop apps lock after being idle for a while, and unlock with a PIN.
- Added the history page, listing 90 days of changes, with before and after for each part, to undo them, or to see only deletions.
- Folders can have a color and an icon.
- Added copying folders, with their tasks, attachments and dependencies.
- Added accent colors, from 7 presets.
- Added Android's Agenda widget, listing tasks that are overdue or due in 7 days.
- The command line and agents can copy folders, set folders' colors and icons, skip a time, and see the agenda and a batch's changes in detail.
- Servers using HTTP can be connected to.
- AI can use models running on the computer or the local network, such as Ollama; with a server, the admin turns this on.

### Improvements

- An app newer than its server asks you to have the admin upgrade it, and About shows the server's version.
- The cloud drive sync page links to a setup guide.
- The interface's wording is now consistently plain and written.

### Fixes

- Fixed repeating tasks being done twice when completed (also from notifications and widgets) while the list hadn't synced.
- Fixed a reminder coming back after completing its task from the notification and opening the app offline.
- Fixed catching up on an overdue task repeating by due date skipping past today and missing today's time.
- Fixed undoing a new folder also deleting the tasks and folders put in it afterwards.
- Fixed the command line's and agents' history leaving out start time changes and showing some repeating tasks' completions as "No change".
- Fixed tasks in the Next widget not turning red past their due time.
- Fixed "Use on this device" being out of reach on the sign-in page while the keyboard was up.
- Fixed the names on the left of a task's details being squeezed.
- Fixed a strip of the list staying above the quick add bar when switching from the settings to a folder on Android.
- Fixed AI's model name flickering when opening the settings.

## 0.1.287 · 2026-11-19

### New features

- Added attachments: tasks can have images and files, which every app can view and save.
- The command line and agents can add, read and delete attachments too.
- With "Read images" on, AI can read the images among the attachments.
- Added cloud drive sync: devices in local mode can sync through WebDAV (like Nutstore) or S3.
- Added the iOS app, with local mode and due reminders, installed with SideStore.
- Next can show only some folders' tasks, and the command line and agents can query by folder.
- A repeating task's last completion can be undone in its details.
- On computers, the left column and the details can be dragged wider or narrower.
- The desktop app's main window and menu bar mini window can be zoomed separately; the mini window starts a step smaller.
- Added the installer for Intel Macs.

### Improvements

- A repeating prerequisite done this time unlocks its follow-ups until its next start.
- Done tasks can be picked as prerequisites and follow-ups too.
- AI sets repeats for what the text says is done regularly.
- Folders' counts include open tasks in their subfolders.
- Bars that only tell a result go away after 3 seconds, and one with Undo goes away at the next change.
- With pop-up reminders on, Android shows reminders that came due while locked and weren't handled after unlocking.
- When the system keeps Android's local mode off the network, the app says why and offers to open the settings.
- Updating across several versions shows their changelogs together; opened from outside, as from a widget, the app shows it when you come back.
- Agents' and the command line's writes can be sent again with the same change ID without taking effect twice.
- Text on the pages lines up on the left, and guide links are underlined.
- Added the GitHub repository to About.

### Fixes

- Fixed the system bars covering the top and bottom bars on some Android phones.
- Fixed local mode not opening after signing out offline.
- Fixed changes possibly being lost when completing from a notification or widget timed out or was rate-limited.
- Fixed long values in the settings squeezing their names onto two lines.
- Fixed both options dimming when picking "Use on this device".
- Fixed closing the menu bar mini window bringing the main window to the front.

## 0.1.224 · 2026-11-16

### Fixes

- Fixed some servers not upgrading to the new version from the settings.

## 0.1.221 · 2026-11-16

### New features

- Added folder sharing, to split up work with others.
- Added the desktop app's menu bar mini window, to see and add tasks without opening the main window.
- Added AI notes, to give AI standing instructions for each folder.
- Start times can have hours and minutes.
- Android can write only some folders to the system calendar.
- Added the changelog, shown after updating.

### Improvements

- The widgets' "+" opens the app's quick add.
- The app starts faster.
- The Android installer is nearly half the size.
- About checks the server's latest version again when the admin opens it.

### Fixes

- Fixed widgets not showing with many tasks.
- Fixed tapping a widget's edge opening the add box by mistake.
- Fixed the reminder and repeat options being squeezed into a column on narrow phones.

## 0.1.201 · 2026-11-14

### New features

- Added start dates: tasks before their start date stay out of Next.
- Added batch actions, to complete, move or delete several tasks at once.
- Tasks and folders can be dragged into other folders, and on computers folders can be dragged to reorder them.
- Added "Keep recently done", leaving done tasks in place.
- Android notifications have Done and Snooze buttons, and pop-up reminders were added.
- Next and the widgets show a task's step in its order.
- Due times can be typed.
- New tasks can be added while picking prerequisites or follow-ups.
- The server has a command to reset a user's password.

### Improvements

- Added transitions when expanding, collapsing and switching.
- Menus are more compact with a mouse.
- Bars can be closed by hand.
- "Move to…" no longer offers the folder a task is already in.
- The graph notes the start dates of tasks not started yet.
- About shows the current version, and links to the QQ group.
- The widgets' "+" opens the add box directly.

### Fixes

- Fixed the desktop app showing reminders that had passed.
- Fixed the model list not loading without a model name.
- Fixed the time box being cleared after picking a time.
- Fixed number boxes not bringing up the number keyboard.

## 0.1.179 · 2026-11-12

### New features

- Reminders can be any time before.

### Improvements

- The settings page on computers is a single centered column.
- "Launch at login" is a switch.
- On macOS the window buttons line up with the top bar's, and no longer overlap in narrow windows.

### Fixes

- Fixed reminder times showing as decimals.
- Fixed large numbers being cut off in number boxes.

## 0.1.176 · 2026-11-12

### New features

- Monthly repeats can pick days of the month.
- Added "Every year" to repeats.
- The command line, MCP and AI support these repeats.

### Improvements

- The guide covers monthly and yearly repeats.

## 0.1.172 · 2026-11-12

### New features

- The admin can upgrade the server with one click in About.

### Improvements

- The deployment guide covers setting up with only a public IP.

## 0.1.170 · 2026-11-12

### New features

- Added repeating tasks.
- Added check-ins, to see how many times a repeating task was done.
- Android can write open tasks with a due date into the system calendar.
- AI organize can change due dates and repeats in a folder, and complete, move, delete and add tasks.
- The admin can see in About whether the server has a new version.

### Improvements

- The settings are a page of their own, with subpages by topic.
- Android widgets lay themselves out by size, and their text size can be adjusted.
- The due date panel is a month calendar, and the controls look the same.
- AI judges the order of tasks in a folder more accurately.
- The deployment guide covers Nginx and server panels.

### Fixes

- Fixed the list jumping while picking prerequisites or follow-ups.
- Fixed going back to the sign-in page when local mode couldn't open its data.
- Fixed Huawei phones without Google services not connecting to the server.
- Fixed an error when pasting text copied from apps like QQ.
- Fixed the view switch covering the details in narrow windows on computers.

## 0.1.145 · 2026-11-08

### New features

- Updates can be checked for by hand in About.

### Improvements

- AI no longer leaves out things the text mentions, and writes shorter descriptions.
- AI says why when it fails.
- Error messages are all in Chinese.

### Fixes

- Fixed AI failing with several tasks in order.
- Fixed models not being reachable in local mode with a fake-ip proxy on.
- Fixed installing the command line failing on macOS.

## 0.1.139 · 2026-11-08

### Fixes

- Fixed an error when installing the command line on macOS.
- Fixed AI leaving things out of short texts.

## 0.1.134 · 2026-11-07

### New features

- Added local mode, to use the app without a server or account, with backup and restore.
- Added AI organizing of existing tasks.
- The desktop app carries the command line, installed with one click.
- Launched the website and guide.

### Improvements

- Folders with many dependencies no longer lag.
- Prerequisites and follow-ups are picked folder by folder.
- AI writes descriptions in written style, and puts new tasks after the existing ones.
- Overlays and done tasks collapse with an animation.
- After the server is restored from a snapshot, devices download the data again by themselves.

### Fixes

- Fixed Enter confirming English in a Chinese input method submitting by mistake.
- Fixed the keyboard flickering when switching to AI on phones.
- Fixed long presses or swipes opening the folder menu by mistake on phones.
- Fixed a task collapsing early when completed, undone and completed again.

## 0.1.77 · 2026-11-04

### New features

- Added AI, which organizes a piece of text into tasks in order.
- Added the command line for macOS, Linux and Windows, which can install a skill for Claude Code and Codex.
- After making a token, the agent setup can be copied directly.
- Agents can change part of a description and query AI requests.
- When a task being edited is changed by another device or an agent, you can choose which version to keep when saving.
- On computers, drag to reorder and right-click for menus.
- Quick add's draft stays across page switches and restarts.

### Fixes

- Fixed Android widgets showing old data or tasks of another account.

## 0.1.59 · 2026-11-04

### New features

- NextTodo's first public release.
