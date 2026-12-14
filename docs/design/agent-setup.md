# 一句话接入 agent

用户在 App 里复制一句话发给 agent，agent 照着做就接好了：装上命令行、拿到自己的令牌、学会怎么用。和用哪个 agent 无关，只要它能运行终端命令、能读网页（WorkBuddy、Claude Code、Codex、Cursor 等）。只能接 MCP、不能运行命令的客户端照旧用[令牌](../agent.md#mcp)。

## 那句话

设置 → agent 最上面一组“接入 agent”，一行按钮“复制接入指令”：

- 点了弹出“接入 agent”：小字“将以下内容发给电脑上的 agent，如 WorkBuddy、Claude Code，agent 将自行安装命令行并接入。接入码 10 分钟内有效，仅能使用一次。仅支持 MCP、无法运行命令的客户端，请手动生成令牌。”（本机模式下是“这台电脑上的 agent……agent 将自行接入”）；权限（读写、只读，默认读写）；下面是那句话，可复制。底部左边是文字按钮“手动生成令牌”，右边是“完成”。
- agent 用接入码换到令牌后，弹窗自己关上，提示“已接入“<名字>””，令牌列表里多出它：打开时先取一次令牌列表，再生成接入码，之后每 2 秒查一次，多出的 API 令牌就是它，同[添加设备](../local/lan.md#配对)。第一次没取到时弹窗显示“生成接入码失败：<原因>”，不生成；之后某次没取到的，下一次再查。
- 那句话：

  > 请阅读 https://todo.example.com/agent.md ，按说明接入我的 NextTodo，接入码 7KQ4M9XP。

  本机模式下地址是这台电脑上 App 这次运行的地址（`http://127.0.0.1:<端口>/agent.md`），10 分钟内 App 开着就能打开。
- 语言跟界面：英文界面给英文的话，链接 `agent.en.md`。
- 改权限、重新打开弹窗都生成新的接入码，旧的作废。几次生成依次发出，显示的总是最后生成、仍然有效的那个。
- 出现的地方同令牌一组：服务器模式各端都有（手机上复制后发给电脑上的 agent）；本机模式只在桌面 App 上有。经[局域网](../local/lan.md)连到电脑的其他设备上，这一组只有一句“这台设备连接的是电脑上的 NextTodo，接入 agent 在那台电脑上进行。”：那里的说明让 agent 连它所在电脑的本机模式。
- 手动生成令牌：给只支持 MCP、不能运行命令的客户端和自己写的脚本。设置页上不单独放，在这个弹窗底部；点了弹窗换成下一页“手动生成令牌”（名称，小字“显示在它所做的改动旁，如客户端或脚本的名字”；权限），返回回到“接入 agent”，重新生成接入码。生成后换成“令牌已生成”，写法和用哪个客户端无关，不分 Claude Code、Codex 列：
  - 服务器模式：令牌、“MCP 地址”（`<服务器>/mcp`，小字 Streamable HTTP）、“MCP 请求头”（`Authorization: Bearer <令牌>`）、“命令行用的环境变量”。
  - 本机模式：地址每次启动都变，客户端经命令行连接：令牌、“MCP 命令”（`nexttodo mcp`，小字“stdio，环境变量见下”）、“MCP 命令和命令行用的环境变量”（`NEXTTODO_URL=local` 和令牌）。
  - 环境变量都可切换 macOS、Linux（`export`）和 Windows（`setx`）的写法；上面小字说明命令行在哪安装。
- “令牌”一组只列令牌，有令牌时才出现，每个可删除。

## 接入码

- 换一个令牌用的一次性码，8 位，字符同[第一个管理员](../deploy.md#第一个管理员)的设置码（数字和大写字母，去掉 0、1、I、L、O），10 分钟内有效，用一次就作废；只存在服务端内存里，服务端重启就作废。记着生成它的用户和权限。
- 生成：`POST /api/v1/agent-codes {scope}` → `{code, expires_at}`，要登录的会话（令牌不能生成）；同一个用户再生成时，他的旧码作废。
- 换令牌：`POST /api/v1/auth/agent-code {code, name}` → `{secret}`，不用登录。生成一个以 `name` 命名、权限同接入码的令牌，和手动生成的一样，出现在令牌列表里，能删。
- 不另外限速：8 位码约 40 位熵，只活 10 分钟，每个用户同时只有一个，猜中的机会可以忽略。不按输错的次数作废：码不针对某个设备，那样谁都能把别人正在用的码试废。
- 那句话会留在聊天记录里，但接入码用过或过了 10 分钟就没用了；长期的令牌只在命令行的配置文件里。

## 给 agent 读的说明

服务端自己提供 `GET /agent.md`（中文）和 `/agent.en.md`（英文），纯文本 Markdown，版本和服务端一致，地址就是那句话里的。内容写给 agent 看，按[文案](../ui.md#文案)的规则写全、写明白：

1. 服务器地址是这个页面的地址去掉 `/agent.md`（本机模式写的是 `local`）。
2. 运行 `nexttodo --version`。没有，或版本和服务端的不同，就安装：
   - macOS、Linux：`curl -fsSL <服务器>/install.sh | NEXTTODO_FROM=<服务器> sh`
   - Windows（PowerShell）：`$env:NEXTTODO_FROM = "<服务器>"; irm <服务器>/install.ps1 | iex`
   - 装好后再核对一次版本：仍找不到，或 PATH 里排在前面的是另一个 `nexttodo` 的，后面的命令都用脚本打印的完整路径。
3. `nexttodo login --url <服务器> --code <接入码> --name "<你的名字，如 WorkBuddy>"`，令牌存进命令行的配置文件。
4. 学会用：
   - 支持 skill（`SKILL.md`）的：`nexttodo skill install`（认识的 Claude Code、Codex 自动装）或 `nexttodo skill install --dir <你的 skill 目录>`。
   - 不支持的：运行 `nexttodo skill show`，把内容记进你的长期记忆或规则文件。
   - 想用 MCP 的：加一个 stdio 的 MCP 服务器，命令 `nexttodo mcp`，它读同一份配置。
5. 运行 `nexttodo ls` 确认连上了，告诉用户接好了、能做什么。

本机模式的那份第 2 步写“命令行随 App 安装”，版本应同 App；找不到或不对的，请用户在设置里安装、确认终端里用的是它。桌面 App 打开弹窗前先把自带的命令行装好（同“命令行”一组的“安装”；已有另一个 `nexttodo` 时照旧先问是否替换，不替换就不打开）。

内容写在服务端的 `crates/server/src/agent_setup.rs` 里，版本号随服务端；本机模式和服务器各一份。开发时网页的开发服务器把这几个地址转给服务端，同 `/api`。

## 命令行从哪下载

服务端随带各平台的命令行，放在 `/cli/` 下，同 `/app/` 下的 App 更新：

| 平台 | 文件 |
|---|---|
| macOS（Apple 芯片、Intel） | `/cli/nexttodo-macos-arm64`、`/cli/nexttodo-macos-x64` |
| Linux（x64、arm64） | `/cli/nexttodo-linux-x64`、`/cli/nexttodo-linux-arm64` |
| Windows x64 | `/cli/nexttodo-windows-x64.exe` |

- `deploy/build.sh` 把 Releases 里的这几个文件放进镜像的 `web/cli/`。网页的页面地址没有扩展名时回 `index.html`，`/cli/` 下的除外，找不到就是 404。
- 安装脚本也由服务端提供，从哪台服务器下载由 `NEXTTODO_FROM` 指定：脚本经管道运行，不知道自己是从哪下载的；服务端也不知道自己对外的地址（可能在反向代理后面）。
  - `/install.sh` 就是官网的那份（编译时读进服务端），设了 `NEXTTODO_FROM` 时从 `<服务器>/cli/` 下载，不设照旧下载 GitHub 上的最新版。不用 `NEXTTODO_URL`：照令牌页的写法把它写进 shell 配置的人，运行官网的脚本时会被带到自己的服务器上。
  - `/install.ps1` 只由服务端提供（`crates/server/install.ps1`），必须设 `NEXTTODO_FROM`。装到 `%LOCALAPPDATA%\Programs\nexttodo`，不放进桌面 App 的目录（`%LOCALAPPDATA%\NextTodo`，卸载 App 时会一起删掉）；把这个目录加到用户 PATH 的最前面（已在后面的挪上来，排到以前装的命令行前面），也加进当前会话，装完当场能用。运行中的 `nexttodo mcp` 占着的旧文件改名后再换，同[桌面 App](../desktop.md#命令行)。
  - 回复的 `Content-Type` 写明 `charset=utf-8`：Windows PowerShell 5.1 的 `irm` 没有 charset 时按 Latin-1 解码，脚本里的中文会乱。
- 好处：版本一定和服务端一致；国内、内网、连不上 GitHub 的都能装。代价：五个文件共约 27 MB，镜像的下载约多 12 MB。
- 官网的 `install.sh` 和 Releases 照旧，给不经过 App 自己装的人。

## 命令行的改动

- `login --code <接入码>`：不用用户名和密码，用接入码换令牌；`--name` 同原来，`--read-only` 不能和它一起用。
- `login --url local --code <接入码>`：连这台电脑上本机模式的 App 换令牌，配置文件里存 `local`。之后不设环境变量也能连本机模式；配置文件的令牌只发给同一种地址，见[本机模式](../local.md#agent-接入)。
- `skill show`：打印 skill 的内容。
- 同一台电脑上再接一个 agent 时，后接的令牌覆盖配置文件里的；要分开记名的，照旧用环境变量给每个 agent 各自的令牌。
