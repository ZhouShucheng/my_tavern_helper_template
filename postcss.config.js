/** @type {import('postcss-load-config').Config} */
const config = {
  plugins: [
    require('autoprefixer'),
    require('@tailwindcss/postcss'),
    // 把 Tailwind 工具类限制在玩卡助手的挂载点内，避免污染酒馆页面
    require('./build/postcss-scope-tailwind.cjs'),
    require('postcss-minify'),
  ],
};
module.exports = config;