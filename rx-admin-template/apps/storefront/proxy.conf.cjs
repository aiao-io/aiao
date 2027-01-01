// 公开配置（Supabase 地址与公开密钥）与管理端同一个来源：协作命令服务的 /collaboration-api/config。用户端只读这一项，不调用任何协作命令。
// 公开目录的版本清单与共享快照来自商城服务，它不认得 /shop-api 这个前缀，转发时去掉。
module.exports = {
  '/collaboration-api/**': { target: process.env['ADMIN_API_URL'] ?? 'http://127.0.0.1:8088', changeOrigin: true },
  '/shop-api/**': {
    target: process.env['ADMIN_SHOP_URL'] ?? 'http://127.0.0.1:8089',
    changeOrigin: true,
    pathRewrite: { '^/shop-api': '' }
  }
};
