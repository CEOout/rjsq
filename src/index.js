// 寶麗國際软件授权 —— 软件长连接配套 Worker（耐用对象 Durable Object）
// 用法见授权后台「软件长连接部署」页：点一键部署按钮，登录 GitHub 和
// Cloudflare 点部署，配套 Worker 和耐用对象自动建好，不用装任何东西。
// 部署好再到授权服务器 Pages 项目 设置 > 绑定 > 添加 > 耐用对象：
// 变量名 LICENSE_DO，选刚建好的那一项保存，再重新部署 Pages。
// 这个 Worker 不存授权数据，只负责把「立刻重新验证」推送给在线软件，
// 并用 alarm 帮 WordPress授权待确认失效自动重试（卖家不在线也重试）；
// 软件收到后自己回授权服务器验证，锁不锁由服务器签名租约决定。

import { DurableObject } from 'cloudflare:workers';

export class LicenseRealtime extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // 休眠心跳：软件发文本 ping，运行时自动回 pong，DO 不用醒来，空闲不计费。
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('ping', 'pong')
    );
  }

  async fetch(request) {
    const url = new URL(request.url);

    // 后台「测试连接」和状态检查走这里（授权服务器内部调用）。
    if (url.pathname === '/status') {
      const alarm = await this.ctx.storage.getAlarm();
      return Response.json({
        ok: true,
        service: 'license-realtime',
        connections: this.ctx.getWebSockets().length,
        wp_retry: true,
        features: { wp_retry: true },
        next_alarm: alarm ? Math.floor(alarm / 1000) : null,
      });
    }

    // WordPress授权待确认失效自动重试：授权服务器把下次重试时刻和回调地址
    // 存到这里，DO 用 alarm 到点叫醒自己，再回调授权服务器重试。
    // 卖家不在线也会重试；没有待确认时不设 alarm，平时零请求。
    if (url.pathname === '/wp-retry/schedule' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const next = body && Number(body.next_retry_at);
      if (!next || !body.callback_url || !body.secret) {
        return Response.json({ ok: false, wp_retry: true, code: 'bad_schedule' }, { status: 400 });
      }
      await this.ctx.storage.put('wp_retry', {
        next_retry_at: next,
        callback_url: String(body.callback_url),
        secret: String(body.secret),
      });
      await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, next * 1000));
      return Response.json({ ok: true, wp_retry: true, next_retry_at: next });
    }

    // 后台删除/吊销/暂停/解绑机器/换码/改断网可用时间后，授权服务器调这里，
    // 按 tag 推给在线软件。只推「立刻重新验证」，不推授权结论。
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const tags = body && Array.isArray(body.tags) ? body.tags : [];
      const message = body && body.message ? body.message : { type: 'recheck' };
      const text = JSON.stringify(message);
      let sent = 0;
      const seen = new Set();
      for (const tag of tags) {
        for (const ws of this.ctx.getWebSockets(String(tag))) {
          if (seen.has(ws)) continue;
          seen.add(ws);
          try {
            ws.send(text);
            sent += 1;
          } catch (e) {
            try { ws.close(1011, 'send failed'); } catch (err) {}
          }
        }
      }
      return Response.json({ ok: true, sent });
    }

    // 软件长连接：授权服务器校验通过后转发到这里，X-Lic-Tags 带
    // lic:<授权ID>,product:<产品代号>,machine:<机器码>，广播按 tag 找人。
    if (request.headers.get('Upgrade') === 'websocket') {
      const tags = (request.headers.get('X-Lic-Tags') || '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .slice(0, 10);
      const pair = new WebSocketPair();
      // 休眠 API：连接空闲时 DO 可以休眠，不计费；有广播才醒。
      this.ctx.acceptWebSocket(pair[1], tags);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    return Response.json({ ok: false, code: 'not_found' }, { status: 404 });
  }

  // 到点回调授权服务器重试待确认的 WordPress 站点；服务器回下次时刻就
  // 继续设 alarm，没有待确认了就清掉。回调失败 5 分钟后再试。
  async alarm() {
    const job = await this.ctx.storage.get('wp_retry');
    if (!job || !job.callback_url || !job.secret) return;
    try {
      const res = await fetch(job.callback_url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-wp-retry-secret': job.secret },
        body: '{}',
      });
      const data = await res.json().catch(() => null);
      const next = data && Number(data.next_retry_at);
      if (next) {
        job.next_retry_at = next;
        await this.ctx.storage.put('wp_retry', job);
        await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, next * 1000));
      } else {
        await this.ctx.storage.delete('wp_retry');
      }
    } catch (e) {
      await this.ctx.storage.setAlarm(Date.now() + 5 * 60 * 1000);
    }
  }

  // 软件发来的消息除了 ping（已自动回 pong）都不处理：
  // 授权状态以服务器签名租约为准，不接受软件自报。
  async webSocketMessage(ws, message) {
    if (message === 'ping') {
      try { ws.send('pong'); } catch (e) {}
    }
  }

  async webSocketClose(ws, code, reason, wasClean) {
    try { ws.close(code, reason); } catch (e) {}
  }

  async webSocketError(ws, error) {
    try { ws.close(1011, 'error'); } catch (e) {}
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/status') {
      return Response.json({
        ok: true,
        service: 'license-realtime',
        hint: '配套 Worker 已部署。下一步：到授权服务器 Pages 项目绑定 LICENSE_DO，见授权后台「软件长连接部署」页。',
      });
    }
    return Response.json(
      { ok: false, code: 'not_found', hint: '这个 Worker 只给授权服务器内部调用，不要直接用它。' },
      { status: 404 }
    );
  },
};
