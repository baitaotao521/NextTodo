//! Connecting an agent with one sentence (docs/design/agent-setup.md): the codes it gets a token with,
//! the guide it reads, and the scripts that install the command line from this server.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};

use axum::extract::State;
use axum::http::header;
use axum::response::IntoResponse;

use crate::auth::{self, Scope};
use crate::{AppState, VERSION};

/// How long a code lasts.
const VALID_MS: i64 = 10 * 60_000;

/// Each user's code, kept in memory only: none outlasts the server.
#[derive(Default)]
pub struct AgentCodes(Mutex<HashMap<String, Code>>);

struct Code {
    code: String,
    scope: Scope,
    until: i64,
}

impl AgentCodes {
    /// A new code for `user` as of `now`, in place of theirs before.
    pub fn code(&self, user: String, scope: Scope, now: i64) -> (String, i64) {
        let mut codes = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        codes.retain(|_, c| now < c.until);
        let (code, until) = (auth::setup_code(), now + VALID_MS);
        codes.insert(user, Code { code: code.clone(), scope, until });
        (code, until)
    }

    /// Whose code `given` is, still good at `now`, and what it may do; it is used up.
    pub fn redeem(&self, given: &str, now: i64) -> Option<(String, Scope)> {
        let given = auth::typed_code(given);
        let mut codes = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let user = codes.iter().find(|(_, c)| c.code == given && now < c.until)?.0.clone();
        codes.remove(&user).map(|c| (user, c.scope))
    }
}

pub async fn guide(State(st): State<AppState>) -> impl IntoResponse {
    text("text/markdown", if st.local.is_some() { zh_local() } else { zh_server() })
}

pub async fn guide_en(State(st): State<AppState>) -> impl IntoResponse {
    text("text/markdown", if st.local.is_some() { en_local() } else { en_server() })
}

/// The site's script, which downloads from the server `NEXTTODO_FROM` names.
pub async fn install_sh() -> impl IntoResponse {
    text("text/plain", include_str!("../../../apps/site/public/install.sh").to_owned())
}

/// In UTF-8 said in so many words: Windows PowerShell reads a reply without a charset as Latin-1.
pub async fn install_ps1() -> impl IntoResponse {
    text("text/plain", include_str!("../install.ps1").to_owned())
}

fn text(kind: &str, text: String) -> impl IntoResponse {
    ([(header::CONTENT_TYPE, format!("{kind}; charset=utf-8"))], text)
}

fn zh_server() -> String {
    zh(
        "下文的 `<服务器>` 是本页地址去掉末尾的 `/agent.md`，如 `https://todo.example.com`",
        &format!(
            "运行 `nexttodo --version`。未找到该命令，或版本不是 {VERSION} 时，安装该服务器提供的命令行：

- macOS、Linux：`curl -fsSL <服务器>/install.sh | NEXTTODO_FROM=<服务器> sh`
- Windows（PowerShell）：`$env:NEXTTODO_FROM = \"<服务器>\"; irm <服务器>/install.ps1 | iex`

安装后再运行一次 `nexttodo --version`：仍未找到，或版本仍不是 {VERSION}（PATH 中排在前面的是另一个 `nexttodo`）时，下文的 `nexttodo` 都换成安装脚本输出的完整路径。"
        ),
    )
}

fn zh_local() -> String {
    zh(
        "NextTodo 在这台电脑上以本机模式运行，下文的 `<服务器>` 为 `local`",
        &format!(
            "命令行随 NextTodo App 安装。运行 `nexttodo --version`，版本应为 {VERSION}。未找到该命令时，打开新的终端再试；仍未找到，或版本不是 {VERSION}（PATH 中排在前面的是另一个 `nexttodo`）时，请用户在 NextTodo 的“设置 → agent 接入”中安装命令行，并确认终端中运行的是 App 安装的那个。"
        ),
    )
}

fn zh(server: &str, install: &str) -> String {
    format!(
        "# 接入 NextTodo

用户请你接入其 NextTodo：以先后关系为核心的待办应用。接入后，你用命令行 `nexttodo` 查看和修改用户的待办。按以下步骤操作，每条命令运行后查看输出。

{server}；`<接入码>` 是用户随本页链接发来的 8 位码，10 分钟内有效，仅能使用一次。

## 1. 安装命令行

{install}

## 2. 登录

```sh
nexttodo login --url <服务器> --code <接入码> --name \"<你的名字，如 Claude Code>\"
```

这一步生成你专用的令牌，保存到命令行的配置文件；名字显示在你所做的改动旁。提示“接入码错误或已过期”时，请用户在 NextTodo 的“设置 → agent 接入”中重新复制接入指令发给你。

## 3. 学会用法

- 支持 skill（`SKILL.md`）的：运行 `nexttodo skill install`，安装到已有的 `~/.claude/skills`、`~/.codex/skills`；skill 目录在别处的，运行 `nexttodo skill install --dir <目录>`。
- 不支持 skill 的：运行 `nexttodo skill show`，将输出的用法写入你的长期记忆或规则文件。
- 需要 MCP 的：另外添加一个 stdio 的 MCP 服务器，命令为 `nexttodo mcp`，使用同一份登录。

## 4. 确认

运行 `nexttodo ls`，列出文件夹即已接入。告诉用户已接入，以及你可以帮忙做什么：查看当前可做的事项、添加和整理事项、设置先后关系。
"
    )
}

fn en_server() -> String {
    en(
        "Below, `<server>` is this page's address without the trailing `/agent.en.md`, such as `https://todo.example.com`",
        &format!(
            "Run `nexttodo --version`. If there is no such command, or the version isn't {VERSION}, install the command line this server provides:

- macOS, Linux: `curl -fsSL <server>/install.sh | NEXTTODO_FROM=<server> sh`
- Windows (PowerShell): `$env:NEXTTODO_FROM = \"<server>\"; irm <server>/install.ps1 | iex`

Then run `nexttodo --version` again: if it is still missing, or still not {VERSION} (another `nexttodo` comes first in the PATH), use the full path the script printed in place of `nexttodo` below."
        ),
    )
}

fn en_local() -> String {
    en(
        "NextTodo runs on this computer in local mode: below, `<server>` is `local`",
        &format!(
            "The command line comes with the NextTodo app. Run `nexttodo --version`; it should say {VERSION}. If there is no such command, try again in a new terminal; if it is still missing, or isn't {VERSION} (another `nexttodo` comes first in the PATH), ask the user to install the command line in NextTodo's Settings → Agents, and to make sure the terminal runs the one the app installed."
        ),
    )
}

fn en(server: &str, install: &str) -> String {
    format!(
        "# Connect to NextTodo

The user asks you to connect to their NextTodo, a to-do app built around what comes before what. Once connected, you read and change their to-dos with the command line `nexttodo`. Follow the steps below, checking what each command prints.

{server}; `<code>` is the 8-character agent code the user sent you with this page's link, valid for 10 minutes, once only.

## 1. Install the command line

{install}

## 2. Sign in

```sh
nexttodo login --url <server> --code <code> --name \"<your name, such as Claude Code>\"
```

This makes a token for you alone and saves it in the command line's configuration file; the name shows beside the changes you make. If it says the agent code is wrong or expired, ask the user to copy the connect message again in NextTodo's Settings → Agents and send it to you.

## 3. Learn to use it

- If you use skills (`SKILL.md`): run `nexttodo skill install`, which installs into the `~/.claude/skills` and `~/.codex/skills` that exist; if your skills are elsewhere, run `nexttodo skill install --dir <directory>`.
- If you don't: run `nexttodo skill show` and keep what it prints in your long-term memory or rules file.
- For MCP: also add a stdio MCP server with the command `nexttodo mcp`; it uses the same sign-in.

## 4. Check

Run `nexttodo ls`; if it lists folders, you are connected. Tell the user so, and what you can help with: showing what they can do now, adding and organizing to-dos, setting what comes before what.
"
    )
}
