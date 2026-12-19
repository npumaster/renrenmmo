# 单世界控制消息合批

`packages/server/src/connection.ts` 按连接保留发送顺序。世界、同盟频道发给旁人的连续消息，以“之前的连续群聊段 + 本条广播对象”为键复用 JSON 片段。下一次 `setImmediate` 清空查找表；尚未发送的连接只保留自己需要的片段。发送者回执、私聊和场景消息都会截断连续段。纯群聊批次复用 UTF-8 `Buffer`，用 `binary: false` 保持 WebSocket 文本帧；混合批次仍按原顺序拼成一个文本帧。不同连接不能合用一次 `ws.send`。

广播最多等待一个快照周期再进入公平队列，普通回执直接入队。每轮最多处理 128 个连接或 4 毫秒。累计消息正文达到 64 KiB 或发送二进制快照前，同步提交该连接的控制消息。超过 1 MiB 时可丢快照和瞬时战斗表现，超过 8 MiB 时断开；每个连接独立检查积压。

`WireStats` 的 `sentSnapshots` 统计二进制快照，`controlWrites` 统计控制帧写入，`controlMessages` 统计这些帧中的消息条数。三者都在 `ws.send` 正常返回后累计，不代表客户端收讫或 TCP 系统调用次数。对照同一稳态区间的增量，`ΔcontrolMessages / ΔcontrolWrites` 是平均每帧的控制消息数（分母为零时不计算）。复用编码不减少广播接收人数或协议字节数。

在开发服设 `WORLD_PROFILE=1` 后，按每 31 次抽一次分别计量：

- `stagesMs.controlWait` 从控制批次首条消息入队到开始拼包，包含主动聚合和主线程调度等待。100 ms 是广播聚合窗口，不是最迟送达时间。
- `profile.encodeControl` 仅含缓存未命中时的序列化和计长；`packControl` 为组帧，`controlWrite`、`snapshotWrite` 为对应的 `ws.send` 同步耗时。合并写入时，`uncork` 可能承担实际写出工作，单列统计。
- `network.bufferedBytes` 是服务端采样时各 WebSocket 的缓冲量，不能用排队毫秒数代替。`snapshotRates` 才是发压端实收，不包含排队但尚未到达的快照。

3000 人单项试验未证明调整控制队列优先级或省去群聊预检查有益，保留原有调度和逐连接背压。快照被拒收时必须放弃该连接的增量基线，其他连接照常推进。

定向验证：`pnpm test packages/server/test/connection.test.ts`。实际吞吐和长稳内存需结合[单世界性能回归](WORLD_PERFORMANCE.md)独立验证。
