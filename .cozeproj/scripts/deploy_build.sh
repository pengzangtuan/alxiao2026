#!/bin/bash
set -Eeuo pipefail

cd "${COZE_WORKSPACE_PATH}"
if [ -f "./.cozeproj/scripts/init_env.sh" ]; then
    echo "⚙️ Initializing environment..."
    # 使用 bash 执行，确保即使没有 x 权限也能跑
    bash ./.cozeproj/scripts/init_env.sh
else
    echo "⚠️ Warning: init_env.sh not found, skipping environment init."
fi
echo "Installing dependencies..."
# 安装所有依赖（包含 Taro 核心和 React）
pnpm install

echo "Building the Taro project..."
# 部署时 runtime 和 build_wechatmini 两条流水线并行运行同一份脚本，
# 旧的 7 步全量构建（含 build:web 35s + build:tt 16s）会让两条流水线各自跑一遍全量，
# 双倍内存 + 双倍耗时导致沙箱 OOM 或超时被 kill（"connection closed without exit message"）。
#
# 优化策略：
#   - lint + tsc：快速校验，保留
#   - build:server + build:admin：服务端运行时需要，保留
#   - build:weapp：微信小程序产物，保留
#   - build:web / build:tt：H5 和抖音端，部署 wechatmini 时不需要，跳过
#   - 单进程堆内存从 1536 降到 1024，降低并行双流水线时的总内存峰值
export NODE_OPTIONS="--max-old-space-size=1024 ${NODE_OPTIONS:-}"

echo "[1/5] lint..."
pnpm lint:build

echo "[2/5] tsc..."
pnpm tsc

echo "[3/5] server..."
pnpm build:server

echo "[4/5] admin..."
pnpm build:admin

echo "[5/5] weapp..."
pnpm build:weapp

echo "Build completed successfully! Assets are in /dist"
