#!/usr/bin/env bash
# The app on a server of its own, for an agent to use as a tester would (docs/random-tests.md#ai-探索): built
# from what is committed, two accounts with the command line and MCP, and a browser per device through
# Playwright's agent CLI. Runs until stopped (Ctrl+C or a signal), then stops the server and the browsers.
#   ./explore.sh    prints the brief's path, what the agent reads first
set -euo pipefail

cd "$(dirname "$0")"
repo=$PWD
dir=$(mktemp -d "${TMPDIR%/}/nt-explore.XXXXXX")
# The browsers' names start with it: the agent CLI's sessions are the computer's, not this run's.
run=x${dir##*.}
pass=explore-$run
server=

# From the run's directory, as `pw` is: the CLI keeps its sessions apart by the directory it runs in.
cli() {
  (cd "$dir" && "$repo/apps/web/node_modules/.bin/playwright" cli "$@")
}
stop() {
  local name
  for name in $(cli list 2> /dev/null | sed -n "s/^- \($run-.*\):\$/\1/p"); do
    cli -s="$name" close > /dev/null || true
  done
  [[ -z $server ]] || kill "$server" 2> /dev/null || true
}
trap stop EXIT
trap 'exit 130' INT TERM

# What is committed: the working tree has other sessions' changes, half done. In a worktree and a target of
# their own, kept to build only what changed the next time; a run needs its builds only until it starts.
src=target/explore/src
rev=$(git rev-parse HEAD)
git worktree prune
[[ -d $src ]] || git worktree add -q --detach "$src" "$rev"
git -C "$src" checkout -q --detach "$rev"
# Installed and built in the working tree, not in git.
for m in node_modules apps/web/node_modules packages/plugin/node_modules apps/web/src/browser/wasm; do
  [[ -L $src/$m ]] || ln -s "$repo/$m" "$src/$m"
done
cargo build -q --locked --manifest-path "$src/Cargo.toml" --target-dir target/explore/target -p nexttodo-server -p nexttodo-cli
cp target/explore/target/debug/nexttodo target/explore/target/debug/nexttodo-server "$dir/"
# Not `pnpm exec`, which would install into the worktree.
(cd "$src/apps/web" && ./node_modules/.bin/vite build --outDir "$dir/web" --emptyOutDir --logLevel error)

port=$(python3 -I -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
base=http://127.0.0.1:$port
printf '%s\n%s\n' "$pass" "$pass" | "$dir/nexttodo-server" --data "$dir/data" create-admin admin > /dev/null
# Nothing outside, whatever it is asked to reach: an AI model, a webhook, GitHub.
profile='(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))'
RUST_LOG=info sandbox-exec -p "$profile" "$dir/nexttodo-server" --data "$dir/data" serve --listen "127.0.0.1:$port" --web "$dir/web" > "$dir/server.log" 2>&1 &
server=$!
until grep -q listening "$dir/server.log"; do
  kill -0 "$server" 2> /dev/null || { cat "$dir/server.log" >&2; exit 1; }
  sleep 0.2
done

# The two accounts, 小林 and 阿周, each with a token for the command line and MCP.
python3 -I - "$base" "$pass" "$dir" <<'EOF'
import json, sys, urllib.request
base, password, out = sys.argv[1:]

def call(method, path, body=None, secret=None):
    req = urllib.request.Request(f"{base}/api/v1{path}", method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("content-type", "application/json")
    if secret:
        req.add_header("authorization", f"Bearer {secret}")
    with urllib.request.urlopen(req) as res:
        return json.load(res)

admin = call("POST", "/auth/login", {"username": "admin", "password": password, "device": "explore"})["secret"]
for name, shown in [("lin", "小林"), ("zhou", "阿周")]:
    code = call("POST", "/invites", secret=admin)["code"]
    session = call("POST", "/auth/register", {"invite": code, "username": name, "password": password, "display_name": shown, "device": "explore"})["secret"]
    token = call("POST", "/tokens", {"name": "agent", "scope": "write"}, session)["secret"]
    with open(f"{out}/{name}.token", "w") as f:
        f.write(token)
EOF

# .playwright is what makes the directory the CLI's own: without it the CLI uses one shared by the computer
# until a command (`install`) makes it, and the run's browsers are lost to `pw` and `stop`.
mkdir -p "$dir/bin" "$dir/devices" "$dir/out" "$dir/.playwright"
for name in lin zhou; do
  cat > "$dir/bin/$name" <<EOF
#!/bin/sh
# The command line as $name, its login kept here: never the computer's own.
XDG_CONFIG_HOME='$dir/cli/$name' NEXTTODO_URL='$base' NEXTTODO_TOKEN=\$(cat '$dir/$name.token') exec '$dir/nexttodo' "\$@"
EOF
done
cat > "$dir/bin/mcp" <<EOF
#!/bin/sh
# mcp <lin|zhou> '<JSON-RPC message>'
exec curl -sS '$base/mcp' -H "authorization: Bearer \$(cat '$dir/'"\$1"'.token')" -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d "\$2"
EOF
cat > "$dir/pw" <<EOF
#!/bin/sh
# pw <device> <command> [args]: Playwright's agent CLI, one browser session a device.
device=\$1
shift
cd '$dir' && PLAYWRIGHT_BROWSERS_PATH='${PLAYWRIGHT_BROWSERS_PATH:-}' exec '$repo/apps/web/node_modules/.bin/playwright' cli -s="$run-\$device" "\$@"
EOF
cat > "$dir/net" <<EOF
#!/bin/sh
# net <device> offline|online: as when the device's network goes or comes back.
case \$2 in offline | online) ;; *) echo "net <设备名> offline|online" >&2; exit 2 ;; esac
exec '$dir/pw' "\$1" run-code "async (page) => page.context().nexttodoNet('\$2')"
EOF
# Each device's way to it, set up as it opens (its config's initPage): requests to the server fail, the sync
# connection drops and none opens. The CLI's network-state-set leaves an open WebSocket working.
sed -e "s#@base@#$base#" > "$dir/net.cjs" <<'EOF'
exports.default = async ({ page }) => {
  const context = page.context();
  if (context.nexttodoNet) return;
  let off = false;
  const drops = new Set();
  context.nexttodoNet = (state) => {
    off = state === "offline";
    if (off) for (const drop of [...drops]) drop();
    return off ? "offline" : "online";
  };
  await context.route((u) => u.origin === "@base@" && /^\/(api|mcp)([/?]|$)/.test(u.pathname), (r) => (off ? r.abort("internetdisconnected") : r.fallback()));
  await context.routeWebSocket(() => true, (ws) => {
    if (off) return void ws.close();
    const server = ws.connectToServer();
    let closed = false;
    const drop = () => {
      if (closed) return;
      closed = true;
      drops.delete(drop);
      void ws.close();
      void server.close();
    };
    drops.add(drop);
    ws.onClose(drop);
    server.onClose(drop);
  });
};
EOF
chmod +x "$dir/bin/"* "$dir/pw" "$dir/net"
device() {
  cat > "$dir/devices/$1.json" <<EOF
{
  "browser": {
    "browserName": "$2",
    "contextOptions": { "viewport": { "width": $3, "height": $4 }, $5 "locale": "zh-CN", "timezoneId": "Asia/Shanghai", "colorScheme": "light", "serviceWorkers": "block" },
    "initPage": ["$dir/net.cjs"]
  },
  "network": { "allowedOrigins": ["$base"] },
  "outputDir": "$dir/out"
}
EOF
}
device phone chromium 390 844 '"isMobile": true, "hasTouch": true,'
device iphone webkit 390 844 '"hasTouch": true,'
device desktop chromium 1280 800 ''
device mac webkit 1280 800 ''

sed -e "s#@dir@#$dir#g" -e "s#@base@#$base#g" -e "s#@pass@#$pass#g" -e "s#@repo@#$repo#g" > "$dir/brief.md" <<'EOF'
# NextTodo 试用环境

你在一台只连本机的测试服务端上用 NextTodo，像真实用户一样完成给你的任务，找出问题。这里的数据随便改，用完就删。

## 环境

- 网页：@base@。服务端在沙盒里，连不了外网：AI、推送测试、插件商店、网盘都会说连接失败，这是预期的，不算问题。
- 账号：`lin`（小林）、`zhou`（阿周），密码都是 `@pass@`；管理员 `admin` 同密码，只在任务需要时用。
- 服务端日志：@dir@/server.log

## 设备：浏览器

每台设备是一个浏览器会话，存储各自独立；同一个账号可以登录几台设备，看同步。

    @dir@/pw <设备名> open @base@ --config=@dir@/devices/<种类>.json
    @dir@/pw <设备名> snapshot          # 页面的无障碍树，元素带 ref（如 e12）；操作前先看
    @dir@/pw <设备名> click e12         # 还有 fill e14 "文字"、type "文字"、press Enter、go-back、reload
    @dir@/pw <设备名> screenshot        # 存进 @dir@/out，用看图的工具看样子
    @dir@/net <设备名> offline          # 断网：连不上服务端，同步断开；online 联网。不用 pw 的 network-state-set，它断不开已经连上的同步
    @dir@/pw <设备名> console error     # 页面报的错
    @dir@/pw <设备名> close             # 用完关掉
    @dir@/pw <设备名> --help            # 别的命令

命令里的相对路径从 @dir@ 算。

种类：`phone`（Android 手机，Chromium 390×844）、`iphone`（WebKit 390×844）、`desktop`（Chromium 1280×800）、`mac`（WebKit 1280×800），都是中文、浅色、上海时区；同各端的 App 一样，文件在设备上，断网时只是连不上服务端。要英文、深色或别的尺寸，复制一份，改 `locale`、`colorScheme`、`viewport`，放在 @dir@/devices。

## agent 用户：命令行和 MCP

    @dir@/bin/lin <命令>     # nexttodo 命令行，用小林的令牌；@dir@/bin/zhou 是阿周。先看 --help
    @dir@/bin/mcp lin '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

不要用 `nexttodo login`、`logout`，也不要运行别处的 `nexttodo`：那是这台电脑主人的真实账号。

## 应有的行为

仓库 @repo@ 的文档写了应有的行为：docs/ui.md 和 docs/ui/、docs/data-model.md、docs/agent.md 等。拿不准是不是问题，先查文档；文档没写的，按常理和同类软件判断。不改仓库里的任何文件，自己的东西都放在 @dir@。

## 什么算问题

- 错：结果和文档或常理不符（该能做的事项没出现在“接下来”、完成后没解锁、撤销没恢复、两台设备不一致、断网时的改动联网后丢了）；报错、出错页、卡住。
- 不一致：同一件事在不同地方、不同设备，或界面和命令行之间，叫法、样子或做法不一样。
- 别扭：要绕很多步才能做到、找不到入口、提示看不懂、误操作没法挽回。
- 难看：截图里摆不下、遮挡、错位、看不清。

不算：连不了外网造成的失败；纯属个人口味的。

## 报告

写到 @dir@/report.md：第一行一句话总结，再每个问题一节：

    ### <一句话说问题>
    - 类别：错、不一致、别扭或难看；严重：高（数据错了或丢了、事情做不成）、中、低
    - 设备和账号：
    - 步骤：从登录开始，照着能重做；命令原样写
    - 期望：引用文档的，写文件和小节
    - 实际：
    - 证据：截图路径，snapshot 或命令输出的摘录

每个问题写进报告前，自己重做一遍确认。最后列出试过、没发现问题的地方，一行一个。
EOF
echo "环境好了，先读 $dir/brief.md；Ctrl+C 停下"
wait "$server"
