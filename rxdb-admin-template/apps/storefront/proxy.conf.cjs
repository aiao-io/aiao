// 公开配置（Supabase 地址与公开密钥）与管理端同一个来源：协作命令服务的 /collaboration-api/config。用户端只读这一项，不调用任何协作命令。
module.exports = {
  '/collaboration-api/**': { target: process.env['ADMIN_API_URL'] ?? 'http://127.0.0.1:8088', changeOrigin: true }
};
