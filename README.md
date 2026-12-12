# Daymark

在 VS Code 侧边栏点击日期，打开或新建当天的 Markdown 日记。默认在本机使用，也可以切换到 GitHub Gist。需要桌面版 VS Code 1.100 或更高版本。

## 开始使用

1. 从 [GitHub Releases](https://github.com/seajoyhill/daymark/releases/latest) 下载 `.vsix` 安装包。在 VS Code 命令面板运行 `Extensions: Install from VSIX...`，选择下载的文件。
2. 在左侧活动栏打开「Daymark」。点日期打开日记，文件不存在时会立即按模板创建。「今天」回到本月，「写今天」直接打开当天日记。
3. 点击月历左下角的文件夹名，选择本地目录或连接 GitHub。切换存储不会复制、同步或删除已有日记。已打开的标签页仍保存到原来的位置。

点月份标题可以输入日期。选中日期后可以用方向键移动、回车打开。日期下的圆点表示已有日记，每个圆点默认代表约 250 字，最多五个。字数估算包含 Markdown 标题，汉字逐字计数，连续的拉丁字母和数字按词计数。

## 本地 Markdown

默认路径为 `~/Daily-Notes/YYYY-MM-DD.md`，首次创建日记时才会创建目录。可以直接选择 Obsidian 仓库中已有的日记目录。插件仅读取该目录第一层中符合日期格式的文件，不改写已有文件的模板。切换 VS Code 工作区时仍使用同一个本机目录。

## GitHub Gist

选择「GitHub Gist」后，通过 VS Code 内置的 GitHub 身份验证授予 `gist` 权限。插件通过 VS Code 获取会话，不需要把令牌写进设置。需要联网。

**持有 Secret Gist 链接的任何人都可以阅读内容。** Gist 保留修订历史。请勿用它记录密码、密钥或其他敏感信息。参阅 [GitHub 对 Secret Gist 的说明](https://docs.github.com/en/get-started/writing-on-github/editing-and-sharing-content-with-gists/creating-gists)。

- 所有云端日记共用一个描述为 `Daymark` 的 Secret Gist，每天一个 `YYYY-MM-DD.md` 文件，跨月、跨年也放在一起。浏览月份不会创建文件。常规保存和自动保存都会上传更改。
- 在另一台设备登录同一 GitHub 账号并选择 Gist，即可按描述找到已有日记。请保留 Gist 描述，改名会导致插件无法发现原来的日记。重复或公开的同名 Gist 会触发提示。
- 点击刷新按钮重新读取月历。已打开的文档不会实时合并其他设备的改动。保存前插件会对比远端内容。如遇冲突，请先将编辑内容另存到本地，再关闭并重开远端日记，手动合并。检查和写入是两次请求，请避免多设备同时编辑同一篇日记。
- Gist 模式要求文件非空，单篇限制为 1,000,000 字节。空白模板会回退到日期标题。超过 300 个文件时，[GitHub API](https://docs.github.com/en/rest/gists/gists#truncation) 可能截断文件列表。此时插件使用本机 Git 在临时目录中读取最新版本，完成后清理。若读取失败或版本变化，会停止该次操作，避免误覆盖。

## 设置和命令

在设置中搜索 `@ext:sjh.daymark`，或在用户设置中添加需要的选项。

```json
{
  "daymark.localFolder": "~/Daily-Notes",
  "daymark.template": "# {{date}} {{weekday}}\n\n## 今日记录\n\n",
  "daymark.weekStart": 1,
  "daymark.wordsPerDot": 250
}
```

`weekStart` 为 1 时从周一开始，0 表示周日。`wordsPerDot` 设为 0 时仅用一个圆点表示文件存在。

在命令面板搜索 `Daymark`，可打开今日日记、按日期打开日记、切换日记存储位置、选择本地日记文件夹或刷新日历。

## 开发与验证

使用 Node.js 22 和 npm。在项目根目录运行 `npm ci`，然后按 F5 启动扩展开发窗口。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 编译，测试日期、本地文件和模拟 GitHub REST 接口 |
| `npm run test:editor` | 在隔离的 VS Code 配置中验证侧边栏、本地和虚拟文档的读写 |
| `npm run package` | 生成可安装的 VSIX |

编辑器测试优先使用 `VSCODE_EXECUTABLE_PATH` 或 macOS 默认安装位置，否则测试工具下载 VS Code。测试不使用真实 GitHub 账号。

## 许可证

Daymark 采用 [MIT License](./LICENSE)。

Copyright (c) 2026 seajoyhill
