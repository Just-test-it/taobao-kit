# taobao-kit

基于 **OpenCLI 上游淘宝适配器** 的淘宝检索 CLI / MCP，带"上游同步"机制：上游改了什么，这里能看到、能合、能升级。

- 运行时引擎：官方 [`@jackwener/opencli`](https://github.com/jackwener/OpenCLI)（Apache-2.0），淘宝逻辑全部来自它
- 本仓库只做三件事：
  1. **薄封装**：`src/` 把 `opencli taobao ...` 包成 CLI 和 stdio MCP Server（默认只读、10 秒节流、加购需显式开关）
  2. **上游镜像**：`upstream/opencli/` 保存 OpenCLI `clis/taobao` 的最新快照，用于 review / diff
  3. **自动同步**：`scripts/sync-upstream.mjs` + `.github/workflows/sync-upstream.yml` 每日抓上游、必要时升级依赖并开 PR；`.upstream.json` 记录同步状态

## 目录

```
src/
  opencli.js     调用本仓 node_modules 里的 @jackwener/opencli（或 OPENCLI_BIN / PATH 上的 opencli）
  taobao.js      参数构造 + 节流 + 客户端
  cli.js         命令行入口（bin: taobao-kit）
  mcp.js         MCP stdio server
scripts/
  sync-upstream.mjs   拉取上游 clis/taobao 快照、对比 npm 版本、可选 --bump
upstream/opencli/     上游快照（Apache-2.0，见其中 LICENSE / NOTICE.md）
test/                 node:test 单测
.upstream.json        上次同步记录（commit / npm 版本 / 是否 main 领先 npm）
```

## 前置条件

1. Node.js >= 20.18.1（本机 v22 可直接用）
2. 已安装并登录 **Chrome 里的淘宝**
3. 已装 **OpenCLI Browser Bridge 扩展**（Chrome 商店搜 "OpenCLI"，或 OpenCLI Releases 里的 zip）
4. 首次登录可在终端跑一次 `node node_modules/@jackwener/opencli/dist/src/main.js taobao login`

> OpenCLI 的淘宝命令依赖真实登录的 Chrome（通过本地浏览器桥），遇登录/安全验证时会在浏览器里停下等你处理。

## 指定浏览器 / Chrome profile

OpenCLI 的 Browser Bridge 是 Chromium 扩展，官方支持 Chrome / Chromium（Edge、Brave 等 Chromium 内核浏览器装同一个扩展通常也能连上，官方文档只写了 Chrome/Chromium）。

当你同时开了多个 Chrome profile 或多个装了扩展的浏览器时，需要指定用哪一个：

```powershell
node src/cli.js profiles                 # 等同于 opencli profile list，看已连接/保存的 profile
opencli profile rename <contextId> work  # 给 contextId 起个本地别名
opencli profile use work                 # 设为默认 profile
opencli --profile work taobao whoami     # 或单条命令指定
```

taobao-kit 的用法：

- CLI：`node src/cli.js search "机械键盘" --profile work`
- MCP / 环境变量：启动前设 `TAOBAO_KIT_PROFILE=work`（等价于给每条 opencli 调用加 `--profile work`）
- 不指定且同时连接了多个 profile 时，OpenCLI 会直接报错：`Multiple Browser Bridge profiles are connected`

窗口位置可用 `OPENCLI_WINDOW=foreground|background` 控制（adapter 默认后台窗口）；更高级的 `OPENCLI_CDP_ENDPOINT` 可以让 OpenCLI 走 CDP 连远程 Chrome。

## 快速开始

```powershell
cd E:\vibe\taobao-kit
npm install
npm run doctor                      # 看引擎路径、版本、上游命令列表、同步状态

node src/cli.js search "机械键盘" --limit 5 --sort sale
node src/cli.js detail 827563850178
node src/cli.js reviews 827563850178 --limit 10
node src/cli.js cart --limit 20
node src/cli.js whoami
```

加购（默认 CLI 也要显式 `--allow-write`；`--dry-run` 可单独预览）：

```powershell
node src/cli.js add-cart 827563850178 --spec "红色 XL" --dry-run
node src/cli.js add-cart 827563850178 --spec "红色 XL" --allow-write
```

## 作为 MCP Server 使用

启动（stdio）：

```powershell
node E:\vibe\taobao-kit\src\mcp.js
```

Claude Desktop / 其他 MCP 客户端配置示例：

```json
{
  "mcpServers": {
    "taobao": {
      "command": "node",
      "args": ["E:\\vibe\\taobao-kit\\src\\mcp.js"],
      "env": {
        "TAOBAO_KIT_ALLOW_WRITE": "0",
        "TAOBAO_KIT_MIN_INTERVAL_MS": "10000"
      }
    }
  }
}
```

### 暴露的工具

服务启动时先跑 `opencli taobao --help -f json`，**按当前安装的 OpenCLI 实际支持的命令动态注册**（所以上游新增 `sku` 之类的命令后，无需改本仓库即可生效）：

| 工具 | 只读 | 说明 |
|---|---|---|
| `taobao_search` | ✓ | 关键词搜索：`query`、`limit`(1-40)、`sort`(default/sale/price) |
| `taobao_detail` | ✓ | 商品详情（field/value） |
| `taobao_sku` | ✓ | SKU 规格价格/库存（OpenCLI 2.1.0 还没有此命令，上游发版后自动出现） |
| `taobao_reviews` | ✓ | 商品评价，`limit`(1-20) |
| `taobao_cart` | ✓ | 只读购物车列表，`limit`(1-50) |
| `taobao_whoami` | ✓ | 当前登录状态/昵称 |
| `taobao_add_cart` | ✗ | 仅当 `TAOBAO_KIT_ALLOW_WRITE=1` 时注册；支持 `dry_run` |

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `TAOBAO_KIT_MIN_INTERVAL_MS` | `10000` | 两次淘宝调用之间的最小间隔（节流，降低风控概率） |
| `TAOBAO_KIT_TIMEOUT_MS` | `180000` | 单次 opencli 调用超时 |
| `TAOBAO_KIT_ALLOW_WRITE` | 关 | 设为 `1` 才在 MCP 中注册 `taobao_add_cart` |
| `OPENCLI_BIN` | 自动 | 指定其它 opencli 入口（`.js` 会用 node 启动；否则当可执行文件） |
| `TAOBAO_KIT_PROFILE` | — | 选择 Chrome profile（别名或 contextId），会给每条 opencli 命令前置 `--profile <name>` |

## 上游同步机制

"始终跟最新"分三层：

1. **依赖**：`package.json` 精确固定 `@jackwener/opencli` 的版本，运行时用的就是官方 npm 包里的淘宝适配器。
2. **快照**：`npm run sync` 会读取 `jackwener/OpenCLI@main` 最新提交，把 `clis/taobao/*`、`docs/adapters/browser/taobao.md`、`clis/_shared/common.js`、`LICENSE` 拉到 `upstream/opencli/`，并写入 `.upstream.json`：
   ```json
   {
     "commit": "…", "commitDate": "…", "commitMessage": "…",
     "taobaoFiles": ["add-cart.js", "cart.js", "…"],
     "npmVersion": "2.1.0", "npmPublishedAt": "…",
     "npmBehindMain": true,
     "packageSpec": "2.1.0"
   }
   ```
   `npmBehindMain: true` 表示上游 main 的淘宝改动还没进 npm 正式版（比如 12-13 的修复，npm 2.1.0 还没有）。
3. **升级**：
   - `npm run sync` 只更新快照和记录，不动依赖；
   - `npm run sync:bump` 在 npm 有新版本时自动 `npm install @jackwener/opencli@latest --save-exact`；
   - `.github/workflows/sync-upstream.yml` 每天 04:00（北京时间）自动跑 `--bump` + 测试，有变化就开 PR。

推到 GitHub 后无需额外配置，`GITHUB_TOKEN` 由 Actions 提供；本地运行可用 `GITHUB_TOKEN` 环境变量避免匿名 API 限流（60 次/小时）。

## 跟 chengkit-taobao 的区别

- 不复用、不复制 chengkit-taobao 的代码（它的自写部分是 PolyForm Noncommercial 许可，且适配器是它自己重写并锁在 OpenCLI 2.0.2 上的，不会随上游更新）。
- chengkit-taobao 的额外能力（动态筛选、商品卡片、购物车优惠预览、已读缓存）没有搬进来；需要的话在 `src/extras/` 用本仓库自身的 MIT 代码重新实现，而不是 import 它。
- 本仓库的定位是"贴上游 + 薄壳"，本质更新交给 OpenCLI。

## 隐私与脱敏

- 仓库里不含任何淘宝登录凭据。淘宝登录态只在 Edge 自己的 profile（`…\Edge\User Data\Default\Network\Cookies`）里，OpenCLI 每次命令通过扩展现取现用，不复制、不落盘；本仓库也不保存 whoami/搜索结果。
- `npm run privacy`：扫描所有被跟踪文件 + 完整 git 历史，命中淘宝 cookie 赋值（如 `tracknick=<值>`）、whoami 风格的 `user_id`/`nickname` 字段，或 `.privacy-denylist.local` 里的本机词表（该文件被 gitignore，仅本机存在）就退出码 1。
- `npm run hooks`：把 `core.hooksPath` 指向 `.githooks`，`git push` 前自动跑隐私扫描 + 单测；CI（`.github/workflows/ci.yml`）在 push/PR 时同样跑这两项。

## 声明

- 仅供个人学习/自用；自动化操作淘宝可能触发平台风控，账号风险自负。
- 本仓库与淘宝、OpenCLI 均无官方隶属关系。
- 自有代码 MIT；`upstream/opencli/` 快照为 Apache-2.0（OpenCLI）。