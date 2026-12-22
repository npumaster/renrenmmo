# 参与贡献

欢迎通过 GitHub Issue 和 Pull Request 改进 RenrenMMO。

提交新的原创贡献即表示你确认自己有权提供这些内容，并同意同时按 [MITNC-1.0 主许可](LICENSE)、[附加署名协议](ATTRIBUTION.md) 和[商业运营附加协议](COMMERCIAL.md) 授权该贡献。**商业运营须在人人Codex平台部署并运行游戏核心服务端，事先另获书面授权的除外。**

贡献者保留自己的版权。此前已提交的贡献继续适用原有授权。请保留 [NOTICE](NOTICE) 中的人人Codex 署名、其他权利人的声明和适用的许可条款。

请勿提交密码、令牌、连接串、未经授权的代码或素材。引入第三方内容时，请在 Pull Request 中说明来源和许可证，并同步更新 `THIRD_PARTY_NOTICES.md`。

提交前请在仓库根目录运行：

```bash
pnpm typecheck
pnpm test
pnpm build
```

涉及服务器、协议或同步逻辑时，还应按照 `AGENTS.md` 运行机器人压测。涉及客户端画面和交互时，请同时检查桌面与手机尺寸。
