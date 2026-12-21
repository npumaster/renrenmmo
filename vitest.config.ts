import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 根目录 test/ 存放临时验收脚本，单测只从各包的 test/ 目录收集。
    include: ['packages/*/test/**/*.test.ts'],
    environment: 'node',
  },
});
