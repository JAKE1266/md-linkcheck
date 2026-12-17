> **宸插苟鍏?[devkit](https://github.com/JAKE1266/devkit)锛岃浣跨敤 `devkit links`** 鈥?鏈粨搴撲繚鐣欎负鍘嗗彶鍙傝€冦€俙n
# md-linkcheck

> 零依赖的 Markdown 链接检查器 —— 找出**本地死链、损坏锚点、未定义引用**，支持目录递归扫描。

## 为什么需要它

[`link-checkr`](https://github.com/JAKE1266/link-checkr) 检查的是**网站**上的链接（爬取、重定向、4xx/5xx）。但写作时最常踩的坑其实是本地 Markdown：

- 文件改名后，其它文档里的 `./old-name.md` 全断了
- 标题改了，`#安装指南` 这种锚点悄悄失效
- `[文档][ref]` 的引用定义被误删
- 目录链接指向的文件夹里没有 `README.md`

这些 `link-checkr` 管不到——它只爬 HTTP。`md-linkcheck` 补上这一块。

## 快速开始

```bash
git clone https://github.com/JAKE1266/md-linkcheck.git
cd md-linkcheck
node cli.js . --root .

# 或全局安装
npm install -g .
md-linkcheck docs/ --root .
```

## 用法

```
md-linkcheck [路径...] [选项]

选项:
  -r, --root <dir>      根目录(解析 /absolute 链接及相对路径输出)
      --http            同时检查 http(s) 链接(默认跳过外网)
      --timeout <ms>    HTTP 超时(默认 8000)
      --json            JSON 输出
      --quiet           只输出断链,不打印汇总
      --no-ignore       不跳过默认忽略目录
      --version / -h    版本 / 帮助

退出码: 0 无断链 / 1 有断链 / 2 用法错误
```

默认忽略:`node_modules` `.git` `vendor` `dist` `build` `.next` `.cache` `.dsh-tmp`。

## 检查什么

```bash
$ md-linkcheck . --root .
✗ README.md:9:7  missing-file: 文件不存在: old-name.md
   [旧文档](./old-name.md)
✗ README.md:12:3  anchor: 本文档中没有锚点 #install-guide
   [安装](#install-guide)
✗ docs/a.md:4:1  unresolved-reference: 未定义的引用 [ref]
   [文档][ref]

扫描 24 个文件,检查 131 个链接,发现 3 个断链,跳过 18 个。
```

能识别并验证:

| 链接类型 | 行为 |
|---|---|
| 相对路径 `./a.md` | 相对当前文件解析,检查文件是否存在 |
| 绝对路径 `/docs/a.md` | 相对 `--root` 解析 |
| 同文档锚点 `#sec` | 按 GitHub slug 规则匹配标题 |
| 跨文档锚点 `./a.md#sec` | 读取目标文件并验证标题 |
| 目录链接 `./docs` | 要求目录内有 `README.md`,并验证其锚点 |
| 引用链接 `[x][ref]` | 解析 `[ref]:` 定义,报告未定义引用 |
| 图片 `![alt](img.png)` | 与普通链接同样检查 |
| 自动链接 `<https://...>` | 默认跳过,`--http` 时探测 |
| `mailto:` / `ftp:` 等 | 跳过（无可靠的验证方式） |

## 设计取舍

**代码块里的链接不算链接。** fenced code（```）和行内 code span（`` ` ``）里的内容会被掩码掉——示例代码里的 URL 是文档，不是需要验证的链接。

**锚点用 GitHub slug 规则。** 小写、去标点（保留 CJK/连字符/下划线）、空格转连字符、重复标题追加 `-1`/`-2`。遵循 YAML 1.2 精神的「不做魔改」：不把 `no`/`yes` 这类边界情况猜成布尔值（这是姊妹项目 `conf-check` 的取舍，这里同样避免猜测）。

**外网默认不检查。** 文档里几十个 GitHub 链接，每次本地跑都去请求既不快也不礼貌。`--http` 显式开启。若文档全是外链（比如本项目仓库索引），默认运行会显示「检查 0 个，跳过 66 个」——这是正确的会计，不是 bug。

**统计口径严格区分「已检查」与「已跳过」。** 跳过的链接不会重复计入已检查。

## 作为库使用

```js
import { extractLinks, extractHeadings } from 'md-linkcheck/parse';
import { resolveAll, splitTarget } from 'md-linkcheck/resolve';

const md = fs.readFileSync('README.md', 'utf8');
const { links, definitions } = extractLinks(md);
const headings = extractHeadings(md);

const { broken, skipped } = await resolveAll(['README.md'], { root: process.cwd() });
```

## 文件结构

```
md-linkcheck/
├── cli.js               命令行入口
├── lib/
│   ├── parse.js         链接/标题解析、slug 规则、代码掩码
│   └── resolve.js       路径解析、锚点验证、HTTP 探测
└── test/
    ├── parse.test.mjs     21 项
    ├── resolve.test.mjs   14 项
    ├── cli.test.mjs       13 项(真实进程 E2E)
    └── run.mjs
```

## 测试

```bash
npm test
```

48 项测试，含 13 项真实进程 E2E。

## License

MIT
