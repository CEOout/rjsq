# 软件授权长连接配套 Worker

这是寶麗國際软件授权的长连接配套 Worker，只负责把「立刻重新验证」推送给在线软件。买家电脑和服务器拉一条长连接线挂着，平时不发请求、不花额度；卖家在后台删除/吊销/暂停/解绑/换码，服务器顺着这条线推一个消息，软件立刻重新验证、锁死并弹激活窗。

这个仓库只有配套长连接代码，没有密钥、没有授权数据、没有授权逻辑。锁不锁由授权服务器的签名租约决定，这个 Worker 不存授权数据。

## 一键部署（只做一次）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/CEOout/rjsq)

1. 点上面的按钮，登录 GitHub 和 Cloudflare，点部署。配套 Worker 和耐用对象（Durable Object）会自动建好，不用装任何东西、不用敲命令。
2. 到授权服务器的 Pages 项目：设置 → 绑定 → 添加 → 耐用对象（列表第三项，在 D1 数据库下面，英文名 Durable Object）。变量名填 `LICENSE_DO`（一字不差），下拉选刚建好的那一项（名字里带 license-realtime 或 LicenseRealtime），保存。生产和预览两个环境都加。
3. 再次部署 Pages（新建部署重新上传部署包，不要点旧部署的重试）。
4. 回授权后台「软件长连接部署」页点「测试连接」，显示已绑定成功就完成了。

按钮打不开怎么办：GitHub 有时访问不稳定，换个网络或稍后再试。没部署好也不影响使用：软件会自动走 R2 状态文件兜底，吊销照样几秒内弹窗，部署好后自动切回一条线。

注意：不要只在 Cloudflare 网页里新建 Worker 粘贴代码。光粘贴代码建不出耐用对象，绑定时下拉会显示「未找到耐用对象」。必须用上面的按钮部署一次。
