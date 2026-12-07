#!/usr/bin/env node
// 生成一对 VAPID 密钥并打印；不会修改 .env，也不会写日志或数据库。
import { generateVapidKeys } from '../src/push/webpush.js';

const keys = generateVapidKeys();
console.log('# 把下面两行写入 .env（不要提交到仓库，不要发到公开渠道）：');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('VAPID_SUBJECT=mailto:you@example.com');
console.log('\n# 配置后重启服务，在「自选与提醒」页点击「开启后台推送」。');
