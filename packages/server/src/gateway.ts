import { Worker } from 'node:worker_threads';
import type { WireStats } from './connection';
import { errorText } from './errors';
import { GatewayBridge, GatewayMetrics, type FromGateway } from './gatewayBridge';
import type { WorldProfile } from './metrics';
import type { Accept } from './socketEndpoint';
import type { SharedGateway } from './gatewayHttp';

/** 线程故障等价于本批连接断开。新线程独占新的通道，不能按重用的连接号回放旧消息。 */
export class Gateway {
  readonly metrics = new GatewayMetrics();
  private worker?: Worker;
  private bridge?: GatewayBridge;
  private retry?: NodeJS.Timeout;
  private stopped = false;
  private online = false;
  private shared?: SharedGateway;

  constructor(private listenPort: number, private readonly limit: number, private readonly accept: Accept,
    private readonly wire: Required<WireStats>, private readonly profile?: WorldProfile,
    private readonly earlyAck = false) {}

  get bufferedBytes() { return this.bridge?.buffered ?? 0; }
  get activeMs() { return this.worker?.performance.eventLoopUtilization().active ?? 0; }
  get stats() { return { port: this.listenPort, sharedPort: !!this.shared, online: this.online, earlyAck: this.earlyAck, ...this.metrics.counts }; }

  listen(shared = this.shared): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.worker || this.stopped) throw new Error('网关已启动或关闭');
      // 网关线程退出后复用原 HTTP 服务和入口端口。
      this.shared = shared;
      const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
        env: {}, workerData: { role: 'gateway', listenPort: this.listenPort, limit: this.limit, shared },
      });
      this.worker = worker;
      const bridge = new GatewayBridge(this.accept, msg => {
        worker.postMessage(msg, msg.type === 'write' ? [msg.ops.buffer, msg.frames.buffer] : []);
      }, this.wire, this.metrics, this.profile, this.earlyAck);
      this.bridge = bridge;
      let last = performance.now(), ready = false;
      const watchdog = setInterval(() => {
        if (performance.now() - last > 10000) void worker.terminate();
      }, 2000);
      worker.on('message', (msg: FromGateway) => {
        if (this.stopped || worker !== this.worker) return;
        last = performance.now();
        if (msg.type === 'ready') {
          this.listenPort = msg.port;
          this.online = ready = true;
          resolve();
        } else bridge.receive(msg);
      });
      worker.on('error', err => console.error(`[网关] 线程异常：${errorText(err)}`));
      worker.once('exit', () => {
        clearInterval(watchdog);
        this.worker = this.bridge = undefined;
        this.online = false;
        bridge.stop();
        if (!ready) reject(new Error('网关无法启动'));
        else this.restart();
      });
    });
  }

  private restart(): void {
    if (this.stopped) return;
    this.metrics.counts.restarts++;
    this.retry = setTimeout(() => void this.listen().catch(err => {
      if (this.stopped) return;
      console.error(`[网关] 重启失败：${errorText(err)}`);
      this.restart();
    }), 1000);
  }

  close(): void {
    this.stopped = true;
    this.online = false;
    clearTimeout(this.retry);
    this.bridge?.stop();
    const worker = this.worker;
    if (worker) {
      worker.postMessage({ type: 'stop' });
      const timeout = setTimeout(() => void worker.terminate(), 1000);
      worker.once('exit', () => clearTimeout(timeout));
    }
  }
}
